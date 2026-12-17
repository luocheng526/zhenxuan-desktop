const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { FEED_URL, MAC_CHANNEL_URL, newerVersion, releaseAssetUrl, macManifestUrl, validateManifest, allowedDownloadRedirect } = require('./update-policy.cjs');
const { assembleUpdate } = require('./differential-update.cjs');
const { downloadFull, InvalidTransfer, TransferInterrupted, UnexpectedAssetResponse } = require('./update-transfer.cjs');

async function limitedText(response, maxBytes) {
  const chunks = []; let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new Error('更新信息过大');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}
async function verifyFile(filename, update, mac = false) {
  const handle = await fs.open(filename, 'r');
  const windowsMagic = '4d5a';
  try {
    if ((await handle.stat()).size !== update.size) throw new InvalidTransfer('更新包大小校验失败，请重新下载');
    if (mac) {
      const trailer = Buffer.alloc(4);
      const { bytesRead } = await handle.read(trailer, 0, trailer.length, update.size - 512);
      if (bytesRead !== trailer.length || trailer.toString('ascii') !== 'koly') throw new InvalidTransfer('更新包格式无效');
    }
    const hash = createHash('sha256'); let first = true;
    for await (const chunk of handle.createReadStream({autoClose:false})) {
      if (!mac && first && chunk.toString('hex', 0, 2) !== windowsMagic) throw new InvalidTransfer('更新包格式无效');
      first = false; hash.update(chunk);
    }
    if (hash.digest('hex') !== update.sha256) throw new InvalidTransfer('更新包校验失败，请重新下载');
  } finally { await handle.close(); }
}

function createAssetFetcher(fetch, fresh = false) {
  const resolved = new Map();
  return async (initialUrl, options) => {
    if (!allowedDownloadRedirect(initialUrl)) throw new InvalidTransfer('更新包跳转来源不正确');
    const source = new URL(initialUrl);
    if (fresh) source.searchParams.set('zx_retry', randomUUID());
    let url = resolved.get(initialUrl) || source.href;
    let refreshed = false;
    for (let hops = 0; hops <= 5; hops++) {
      if (!allowedDownloadRedirect(url)) throw new InvalidTransfer('更新包跳转来源不正确');
      const headers = fresh ? { 'Cache-Control':'no-cache', 'Accept-Encoding':'identity', ...options.headers } : options.headers;
      const response = await fetch(url, { ...options, headers, credentials:'omit', redirect:'manual' });
      if (!refreshed && url !== source.href && [401, 403, 404, 410].includes(response.status)) {
        // Download URLs issued by the release CDN have a limited lifetime.
        resolved.delete(initialUrl);
        refreshed = true;
        await response.body?.cancel();
        if (fresh) source.searchParams.set('zx_retry', randomUUID());
        url = source.href;
        continue;
      }
      if (![301,302,303,307,308].includes(response.status)) {
        if (response.ok) resolved.set(initialUrl, url);
        return response;
      }
      const next = response.headers.get('location');
      await response.body?.cancel();
      if (!next) break;
      url = new URL(next, url).href;
    }
    throw new InvalidTransfer('更新下载地址无效');
  };
}

async function partialSize(filename) {
  try {
    return (await fs.stat(filename)).size;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return 0;
  }
}

class UpdateService {
  constructor({ currentVersion, supported, installer = false, mac = false, baseFile, cacheDir, fetch, fetchFallback, onState = () => {}, onError = () => {} }) {
    this.cacheDir = cacheDir; this.fetch = fetch; this.onState = onState; this.onError = onError;
    this.fetchFallback = fetchFallback;
    this.installer = installer;
    this.mac = mac;
    this.baseFile = baseFile;
    this.state = { status: supported ? 'idle' : 'unsupported', currentVersion, supported, update: null, progress: 0, message: '', checkedAt: null };
    this.pending = null; this.file = null; this.controller = null; this.lastCheck = 0;
    this.checking = null;
    this.feedTag = null;
  }
  snapshot() { return structuredClone(this.state); }
  emit(patch) { Object.assign(this.state, patch); this.onState(this.snapshot()); return this.snapshot(); }
  check(force = false) {
    if (this.checking) return this.checking;
    if (!this.state.supported || this.state.status === 'installing' || (!force && Date.now() - this.lastCheck < 10000)) {
      return Promise.resolve(this.snapshot());
    }
    this.lastCheck = Date.now();
    this.checking = this.checkNow().finally(() => { this.checking = null; });
    return this.checking;
  }
  async checkNow() {
    if (this.state.status === 'idle') this.emit({status:'checking',message:''});
    try {
      const headers = this.feedTag ? { 'If-None-Match': this.feedTag } : undefined;
      const response = await this.fetch(FEED_URL, {
        headers, cache:'no-store', credentials:'omit', redirect:'error', signal:AbortSignal.timeout(12000),
      });
      if (response.status === 304 && this.feedTag) return this.snapshot();
      if ([401, 403].includes(response.status)) throw new Error('更新需要登录，请先登录公司账号');
      if (!response.ok) throw new Error(response.status === 404 ? '更新服务正在准备中，请稍后再试' : '暂时无法检查更新，请稍后重试');
      const manifest = JSON.parse(await limitedText(response, 65536));
      const release = validateManifest(manifest);
      let available = newerVersion(release.version, this.state.currentVersion);
      let update = available && this.installer ? validateManifest(manifest, { installer: true }) : release;
      let tag = response.headers.get('etag');
      if (available && this.mac) {
        const signal = AbortSignal.timeout(12000);
        let asset = await createAssetFetcher(this.fetch)(macManifestUrl(release.version), { signal });
        const waitingForBuild = asset.status === 404;
        if (waitingForBuild) {
          await asset.body?.cancel();
          asset = await this.fetch(MAC_CHANNEL_URL, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal });
          tag = null;
        }
        if (!asset.ok) {
          await asset.body?.cancel();
          throw new Error('更新服务正在准备 Mac 版，请稍后再试');
        }
        update = validateManifest(JSON.parse(await limitedText(asset, 65536)), { mac: true });
        if (waitingForBuild ? newerVersion(update.version, release.version) : update.version !== release.version) {
          throw new Error('更新版本号不匹配');
        }
        available = newerVersion(update.version, this.state.currentVersion);
      }
      if (this.state.status === 'installing') return this.snapshot();
      const previous = this.state.update;
      if ((available && previous?.version === update.version && previous.sha256 === update.sha256) ||
          (!available && this.state.status === 'current')) {
        this.feedTag = tag;
        return this.snapshot();
      }
      if (this.pending) {
        this.cancel();
        await this.pending;
      }
      if (this.state.status === 'installing') return this.snapshot();
      const previousFile = this.file;
      this.file = null;
      if (previousFile && (!available || previousFile !== this.cachedPath(update))) {
        await fs.rm(previousFile, {force:true}).catch(() => {});
      }
      if (available) {
        const cached = this.cachedPath(update);
        try {
          await verifyFile(cached, update, this.mac);
          this.file = cached;
          this.feedTag = tag;
          return this.emit({status:'ready',update,checkedAt:Date.now(),message:'',progress:100});
        } catch (error) {
          if (error.code !== 'ENOENT') await fs.rm(cached, {force:true}).catch(() => {});
        }
      }
      this.feedTag = tag;
      return this.emit({ status:available?'available':'current', update:available?update:null,
        checkedAt:Date.now(), message:'', progress:0, resumable:false, retrying:false });
    } catch (error) {
      this.onError(error);
      if (this.state.update || this.state.status === 'current') return this.snapshot();
      return this.emit({status:'error',phase:'check',message:/^更新|^暂时/.test(error.message)?error.message:'网络连接失败，请稍后重试'});
    }
  }
  download() {
    if (this.pending) return this.pending;
    if (!this.state.supported || !this.state.update || ['ready','installing'].includes(this.state.status)) return Promise.resolve(this.snapshot());
    this.pending = this.downloadNow().finally(() => { this.pending = null; this.controller = null; });
    return this.pending;
  }
  cachedPath(update) {
    return path.join(this.cacheDir, 'ready-' + update.sha256 + (this.mac ? '.dmg' : '.exe'));
  }
  async downloadNow() {
    const update = this.state.update;
    this.controller = new AbortController();
    const signal = this.controller.signal;
    const fetchAsset = createAssetFetcher(this.fetch);
    const full = path.join(this.cacheDir, 'package-' + update.sha256 + '-full.partial');
    const delta = path.join(this.cacheDir, 'package-' + update.sha256 + '-delta-' + this.state.currentVersion + '.partial');
    let partial = full;
    const remove = filename => fs.rm(filename, {force:true}).catch(() => {});
    this.emit({status:'downloading',phase:'download',message:'',retrying:false,recovering:false});
    let lastEmit = 0;
    const progress = bytes => {
      const percent = Math.min(99, Math.floor(bytes / update.size * 100));
      if (this.state.retrying || percent < this.state.progress || Date.now()-lastEmit > 200) {
        lastEmit = Date.now();
        this.emit({progress:percent,retrying:false});
      }
    };
    const onRetry = () => { if (!this.state.retrying) this.emit({retrying:true}); };
    const prepareFull = async fetchAsset => {
      await remove(delta);
      partial = full;
      this.emit({downloadMode:'full',retrying:false});
      await downloadFull({fetchAsset,update,destination:full,signal,onProgress:progress,onRetry});
      await verifyFile(full, update, this.mac);
    };
    try {
      await fs.mkdir(this.cacheDir,{recursive:true});
      // Keep only the current release's files. Installed packages and updater
      // handoff files have different names and are left to their owner.
      const files = await fs.readdir(this.cacheDir);
      await Promise.all(files.filter(name => /^package-[a-f0-9]{64}-(?:full|delta-[0-9.]+)\.partial$/.test(name))
        .filter(name => name !== path.basename(delta) && name !== path.basename(full))
        .map(name => remove(path.join(this.cacheDir, name))));
      signal.throwIfAborted();
      try {
        let verified = false;
        if (this.baseFile && update.blockMap && !(await partialSize(full))) {
          partial = delta;
          this.emit({downloadMode:'differential'});
          try {
            const assembled = await assembleUpdate({
              baseFile:this.baseFile, baseUrl:releaseAssetUrl(this.state.currentVersion, this.installer, this.mac),
              update, destination:partial, fetchAsset, signal, onProgress:progress, onRetry,
            });
            if (assembled) {
              await verifyFile(partial, update, this.mac);
              verified = true;
            }
          } catch (error) {
            signal.throwIfAborted();
            if (error instanceof TransferInterrupted || error instanceof UnexpectedAssetResponse) throw error;
            if (error.code !== 'ENOENT') this.onError(error);
          }
        }
        if (!verified) await prepareFull(fetchAsset);
      } catch (error) {
        signal.throwIfAborted();
        if (!this.fetchFallback || !(error instanceof InvalidTransfer || error instanceof TransferInterrupted)) throw error;
        this.onError(error);
        if (error instanceof InvalidTransfer && !(error instanceof UnexpectedAssetResponse)) await remove(full);
        this.emit({recovering:true});
        const hadPartial = (await partialSize(full)) > 0;
        try {
          await prepareFull(createAssetFetcher(this.fetchFallback, true));
        } catch (fallbackError) {
          signal.throwIfAborted();
          if (!hadPartial || !(fallbackError instanceof InvalidTransfer) || fallbackError instanceof UnexpectedAssetResponse) throw fallbackError;
          await remove(full);
          await prepareFull(createAssetFetcher(this.fetchFallback, true));
        }
      }
      signal.throwIfAborted();
      const readyFile = this.cachedPath(update);
      await fs.rename(partial,readyFile);
      this.file = readyFile;
      await remove(partial === full ? delta : full);
      return this.emit({status:'ready',progress:100,message:'',resumable:false,retrying:false,recovering:false});
    } catch (error) {
      this.file = null;
      if (signal.reason === 'cancelled') {
        await Promise.all([remove(full), remove(delta)]);
        return this.emit({status:'available',progress:0,message:'已取消下载',resumable:false,retrying:false,recovering:false});
      }
      if (!signal.aborted) this.onError(error);
      const canResume = signal.aborted || error instanceof TransferInterrupted ||
        (this.state.recovering && error instanceof UnexpectedAssetResponse);
      const saved = canResume ? await partialSize(partial).catch(() => 0) : 0;
      if (!saved) await remove(partial);
      const resumable = saved > 0;
      return this.emit({status:'error',phase:'download',progress:resumable ? Math.min(99, Math.floor(saved/update.size*100)) : 0,
        resumable,retrying:false,recovering:false,message:resumable ? '连接中断，已保留下载进度。网络恢复后可继续下载。' :
          (/^更新/.test(error.message) ? error.message : '下载未完成，请检查网络后重试')});
    }
  }
  cancel() { if (this.state.status === 'downloading') this.controller?.abort('cancelled'); return this.snapshot(); }
  pause() { if (this.state.status === 'downloading') this.controller?.abort('paused'); }
  async verifiedPackage() {
    const file = this.file, update = this.state.update;
    if (this.state.status !== 'ready' || !file) throw new Error('请先下载更新');
    await verifyFile(file, update, this.mac);
    if (this.state.status !== 'ready' || this.file !== file || this.state.update !== update) {
      throw new Error('更新版本已变化，请稍后重试');
    }
    return { file, update };
  }
}
module.exports = { UpdateService, verifyFile };
