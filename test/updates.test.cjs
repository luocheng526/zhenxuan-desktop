const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {validateManifest,newerVersion,allowedDownloadRedirect,hasMissedReleaseThreshold,FEED_URL} = require('../update-policy.cjs');
const {UpdateService} = require('../update-service.cjs');
const {makeReplacementConfig} = require('../portable-update.cjs');
const bytes=Buffer.concat([Buffer.from('MZ'),Buffer.alloc(2048,7)]);
function manifest() { return {schema:1,version:'0.2.3',notes:['更新说明 <script> remains text'],platforms:{'win32-x64':{
  url:'https://github.com/luocheng526/yunyingbu/releases/download/desktop-v0.2.3/ZhenxuanFuture-0.2.3-win-x64.exe',
  size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}}}; }
function nextManifest() {
  const next = manifest();
  next.version = '0.2.4';
  next.platforms['win32-x64'].url = next.platforms['win32-x64'].url.replaceAll('0.2.3','0.2.4');
  return next;
}
async function service(t,fetch) {
  const cacheDir=await fs.mkdtemp(path.join(os.tmpdir(),'xm-update-test-'));
  t.after(()=>fs.rm(cacheDir,{recursive:true,force:true}));
  return new UpdateService({currentVersion:'0.2.2',supported:true,cacheDir,fetch});
}
test('release ordering handles multi-digit versions and rejects prereleases or malformed manifests',()=>{
  assert.equal(newerVersion('0.2.10','0.2.9'),true);
  assert.equal(newerVersion('0.2.3','0.2.3'),false);
  assert.equal(newerVersion('0.1.99','0.2.3'),false);
  for(const value of ['0.2.4-beta','0.2.3.4','00.2.3','9999999999999999999.0.0']) assert.throws(()=>newerVersion(value,'0.2.3'));
  const bad=manifest();bad.platforms['win32-x64'].url='https://evil.example/update.exe';assert.throws(()=>validateManifest(bad));
  bad.platforms['win32-x64']=manifest().platforms['win32-x64'];bad.platforms['win32-x64'].sha256='bad';assert.throws(()=>validateManifest(bad));
  assert.equal(allowedDownloadRedirect('https://release-assets.githubusercontent.com/a?token=public-download'),true);
  for(const url of ['http://github.com/luocheng526/yunyingbu/releases/download/a','https://github.com/another/repo/releases/download/a','file:///C:/update.exe','https://release-assets.githubusercontent.com.evil.example/a','https://user:pass@objects.githubusercontent.com/a']) assert.equal(allowedDownloadRedirect(url),false);
});
test('update reminders require ten actual releases and tolerate older manifests', () => {
  const feed = manifest();
  const windows = feed.platforms['win32-x64'];
  const mac = { ...windows, url: 'https://github.com/luocheng526/yunyingbu/releases/download/desktop-mac-v0.2.3/ZhenxuanFuture-0.2.3-mac-universal.dmg', edSignature: 'a'.repeat(86) + '==' };
  feed.platforms['darwin-universal'] = mac;
  const history = ['0.2.3', '0.2.2', '0.2.1', '0.1.10', '0.1.8', '0.1.7', '0.1.6', '0.1.5', '0.1.4', '0.1.2'];
  for (const options of [{}, { mac: true }]) {
    feed.recentVersions = history;
    const validated = validateManifest(feed, options);
    assert.equal(hasMissedReleaseThreshold('0.1.1', validated), true);
    assert.equal(hasMissedReleaseThreshold('0.1.2', validated), false);
    assert.equal(hasMissedReleaseThreshold('0.2.3', validated), false);
    for (const invalidHistory of [
      undefined, history.slice(0, 9), [...history.slice(0, 9), history[8]],
      [history[1], history[0], ...history.slice(2)], [...history.slice(0, 9), 'invalid'],
    ]) {
      feed.recentVersions = invalidHistory;
      assert.equal(hasMissedReleaseThreshold('0.1.1', validateManifest(feed, options)), false);
    }
  }
});
test('checking is deduplicated and never downloads or installs without an explicit action',async t=>{
  let calls=0;
  const updater=await service(t,async(url,options)=>{calls++;assert.ok(url.startsWith(FEED_URL));assert.equal(options.credentials,'omit');return Response.json(manifest());});
  await Promise.all([updater.check(),updater.check(),updater.check()]);
  assert.equal(calls,1);assert.equal(updater.state.status,'available');assert.equal(updater.file,null);
  await updater.check();assert.equal(calls,1);
});
test('same or older published versions never offer a downgrade',async t=>{
  const updater=await service(t,async()=>Response.json(manifest()));updater.state.currentVersion='0.3.0';
  await updater.check();assert.equal(updater.state.status,'current');assert.equal(updater.state.update,null);
});
test('verified download reaches ready and tampering is detected again immediately before installation',async t=>{
  const updater=await service(t,async url=>url.startsWith(FEED_URL)?Response.json(manifest()):new Response(bytes));
  await updater.check();await updater.download();assert.equal(updater.state.status,'ready');assert.equal(updater.state.progress,100);
  const prepared=await updater.verifiedPackage();assert.deepEqual(await fs.readFile(prepared.file),bytes);
  await fs.writeFile(prepared.file,Buffer.concat([Buffer.from('MZ'),Buffer.alloc(2048,5)]));await assert.rejects(()=>updater.verifiedPackage(),/校验失败/);
});
test('hash mismatch and excess bytes never leave an installable or resumable file',async t=>{
  for(const body of [Buffer.concat([Buffer.from('MZ'),Buffer.alloc(2048,8)]),Buffer.concat([bytes,Buffer.from('extra')])]) {
    const updater=await service(t,async url=>url.startsWith(FEED_URL)?Response.json(manifest()):new Response(body));
    await updater.check();await updater.download();assert.equal(updater.state.status,'error');assert.equal(updater.file,null);
    assert.deepEqual(await fs.readdir(updater.cacheDir),[]);
  }
});

test('invalid responses switch connections inside the App and verify the complete package', async t => {
  const origin = manifest().platforms['win32-x64'].url;
  const cdn = 'https://release-assets.githubusercontent.com/retry-fixture';
  const failedResponses = [
    () => new Response('<html>bad gateway</html>', { headers: { 'content-type': 'text/html' } }),
    () => new Response(bytes.subarray(20), { status: 206, headers: { 'content-range': 'bytes 20-2049/2050' } }),
    () => new Response(null, { status: 403 }),
  ];
  for (const failedResponse of failedResponses) {
    const updater = await service(t, async url => url === FEED_URL ? Response.json(manifest()) : failedResponse());
    const requests = [];
    const states = [];
    updater.onState = state => states.push(state);
    updater.fetchFallback = async (url, options) => {
      requests.push([url, options.headers.Range]);
      assert.equal(options.credentials, 'omit');
      if (url.startsWith(origin)) {
        assert.ok(new URL(url).searchParams.get('zx_retry'));
        return new Response(null, { status: 302, headers: { location: cdn } });
      }
      if (url === cdn && options.headers.Range === undefined) {
        return new Response(bytes.subarray(0, 1024), { status: 206, headers: { 'content-range': 'bytes 0-1023/2050' } });
      }
      assert.equal(url, cdn);
      assert.equal(options.headers.Range, 'bytes=1024-2049');
      return new Response(bytes.subarray(1024), { status: 206, headers: { 'content-range': 'bytes 1024-2049/2050' } });
    };
    await updater.check();
    const result = await updater.download();
    assert.equal(result.status, 'ready', result.message);
    assert.equal(requests.length, 3);
    assert.ok(states.some(state => state.status === 'downloading' && state.recovering));
    assert.deepEqual(await fs.readFile((await updater.verifiedPackage()).file), bytes);
  }
});

test('switching download connections preserves valid partial data and restarts a corrupt partial once', async t => {
  const split = 1024;
  const expectedRange = 'bytes=' + split + '-' + (bytes.length - 1);
  for (const corrupt of [false, true]) {
    const updater = await service(t, async (url, options) => {
      if (url === FEED_URL) return Response.json(manifest());
      if (!options.headers) return new Response(bytes.subarray(0, split));
      return new Response(null, { status: 404 });
    });
    const ranges = [];
    const clean = corrupt ? Buffer.concat([bytes.subarray(0, split), Buffer.alloc(bytes.length - split, 9)]) : bytes;
    updater.fetchFallback = async (_url, options) => {
      ranges.push(options.headers.Range);
      if (!options.headers.Range) return new Response(bytes);
      assert.equal(options.headers.Range, expectedRange);
      return new Response(clean.subarray(split), { status: 206, headers: { 'content-range': 'bytes 1024-2049/2050' } });
    };
    await updater.check();
    assert.equal((await updater.download()).status, 'ready');
    assert.deepEqual(ranges, corrupt ? [expectedRange, undefined] : [expectedRange]);
    assert.deepEqual(await fs.readFile((await updater.verifiedPackage()).file), bytes);
  }
});

test('the alternate connection neither follows off-site redirects nor installs corrupt data', async t => {
  for (const failoverResponse of [
    () => new Response(null, { status:302, headers:{ location:'https://example.com/package.exe' } }),
    () => new Response(Buffer.concat([Buffer.from('MZ'),Buffer.alloc(bytes.length - 2,8)])),
  ]) {
    const updater = await service(t, async url => url === FEED_URL ? Response.json(manifest()) : new Response(null, {status:403}));
    let calls = 0;
    updater.fetchFallback = async url => {
      calls++;
      assert.equal(new URL(url).origin, 'https://github.com');
      return failoverResponse();
    };
    await updater.check();
    assert.equal((await updater.download()).status, 'error');
    assert.equal(calls, 1);
    assert.equal(updater.file, null);
    assert.deepEqual(await fs.readdir(updater.cacheDir), []);
  }
});

function interruptedBody(prefix) {
  let sent = false;
  return new ReadableStream({
    pull(controller) {
      if (sent) controller.error(new Error('simulated network disconnect'));
      else { sent = true; controller.enqueue(prefix); }
    },
  }, { highWaterMark: 0 });
}

test('a full download retries only the missing bytes and refreshes an expired CDN URL', async t => {
  const origin = manifest().platforms['win32-x64'].url;
  const cdn = 'https://release-assets.githubusercontent.com/fixture';
  const split = 1024;
  const expected = 'bytes=' + split + '-' + (bytes.length - 1);
  let visits = 0;
  const requests = [];
  const updater = await service(t, async (url, options) => {
    if (url === FEED_URL) return Response.json(manifest());
    requests.push([url, options.headers?.Range]);
    if (url === origin) return new Response(null, { status:302, headers:{ location:cdn + '?' + ++visits } });
    if (url === cdn + '?1' && !options.headers) return new Response(interruptedBody(bytes.subarray(0, split)));
    if (url === cdn + '?1') return new Response('Expired', { status:403 });
    assert.equal(url, cdn + '?2');
    assert.equal(options.headers.Range, expected);
    return new Response(bytes.subarray(split), { status:206, headers:{ 'content-range':expected.replace('=', ' ') + '/' + bytes.length } });
  });
  await updater.check();
  await updater.download();
  assert.deepEqual(requests, [[origin, undefined], [cdn + '?1', undefined], [cdn + '?1', expected],
    [origin, expected], [cdn + '?2', expected]]);
  assert.equal(updater.state.status, 'ready', updater.state.message);
  assert.deepEqual(await fs.readFile((await updater.verifiedPackage()).file), bytes);
});

test('an exhausted download stays resumable after the App restarts', async t => {
  const split = 1024;
  const attemptedRanges = [];
  const first = await service(t, async (url, options) => {
    if (url === FEED_URL) return Response.json(manifest());
    if (!options.headers) return new Response(bytes.subarray(0, split));
    attemptedRanges.push(options.headers.Range);
    return new Response(null, { status:503 });
  });
  await first.check();
  await first.download();
  assert.equal(first.state.status, 'error');
  assert.equal(first.state.resumable, true);
  assert.equal(first.state.progress, 49);
  assert.match(first.state.message, /保留下载进度/);
  assert.equal(attemptedRanges.length, 3);
  const expected = 'bytes=' + split + '-' + (bytes.length - 1);
  assert.ok(attemptedRanges.every(range => range === expected));
  await assert.rejects(() => first.verifiedPackage(), /请先下载/);

  const restarted = new UpdateService({ currentVersion:'0.2.2', supported:true, cacheDir:first.cacheDir,
    fetch:async (url, options) => {
      if (url === FEED_URL) return Response.json(manifest());
      assert.equal(options.headers.Range, expected);
      return new Response(bytes.subarray(split), { status:206, headers:{ 'content-range':expected.replace('=', ' ') + '/' + bytes.length } });
    },
  });
  await restarted.check();
  await restarted.download();
  assert.equal(restarted.state.status, 'ready', restarted.state.message);
  assert.deepEqual(await fs.readFile((await restarted.verifiedPackage()).file), bytes);
  assert.deepEqual(await fs.readdir(first.cacheDir), [path.basename(restarted.file)]);
});

test('an invalid content range cannot be appended or installed', async t => {
  const updater = await service(t, async (url, options) => {
    if (url === FEED_URL) return Response.json(manifest());
    if (!options.headers) return new Response(bytes.subarray(0, 100));
    return new Response(bytes.subarray(100), { status:206, headers:{ 'content-range':'bytes 99-2049/2050' } });
  });
  await updater.check();
  await updater.download();
  assert.equal(updater.state.status, 'error');
  assert.equal(updater.state.resumable, false);
  assert.deepEqual(await fs.readdir(updater.cacheDir), []);
});
test('download redirects must stay on the release CDN and never carry authentication',async t=>{
  const calls=[];
  const updater=await service(t,async(url,opts)=>{
    calls.push([url,opts]);
    if(url.startsWith(FEED_URL))return Response.json(manifest());
    if(url.startsWith('https://github.com/'))return new Response(null,{status:302,headers:{location:'https://release-assets.githubusercontent.com/file'}});
    assert.equal(opts.credentials,'omit');assert.equal(opts.headers,undefined);return new Response(bytes);
  });
  await updater.check();await updater.download();assert.equal(updater.state.status,'ready');assert.equal(calls.length,3);
  const blocked=await service(t,async url=>url.startsWith(FEED_URL)?Response.json(manifest()):new Response(null,{status:302,headers:{location:'http://evil.example/update'}}));
  await blocked.check();await blocked.download();assert.equal(blocked.state.status,'error');assert.equal(blocked.file,null);
});
test('cancel interrupts a download, cleans its partial file and allows retry',async t=>{
  let downloadStarted;
  const started=new Promise(resolve=>{downloadStarted=resolve;});
  const updater=await service(t,async(url,opts)=>{
    if(url.startsWith(FEED_URL))return Response.json(manifest());
    downloadStarted();
    return new Response(new ReadableStream({start(controller){controller.enqueue(bytes.subarray(0,50));opts.signal.addEventListener('abort',()=>controller.error(opts.signal.reason),{once:true});}}));
  });
  await updater.check();const downloading=updater.download();await started;updater.cancel();await downloading;
  assert.equal(updater.state.status,'available');assert.equal(updater.file,null);assert.equal(updater.pending,null);
  assert.deepEqual(await fs.readdir(updater.cacheDir), []);
  updater.fetch=async()=>new Response(bytes);await updater.download();assert.equal(updater.state.status,'ready');
});
test('offline checks and unavailable feeds stay recoverable without affecting the running App',async t=>{
  const updater=await service(t,async()=>{throw new Error('network');});
  await updater.check();assert.equal(updater.state.status,'error');assert.equal(updater.state.currentVersion,'0.2.2');
  updater.lastCheck=0;updater.fetch=async()=>new Response('',{status:404});await updater.check();assert.match(updater.state.message,/准备/);
  updater.lastCheck=0;updater.fetch=async()=>Response.json(manifest());await updater.check();assert.equal(updater.state.status,'available');
});
test('a ready package is checked again and reused after app restart', async t => {
  let requests = 0;
  const updater = await service(t, async url => {
    requests++;
    return url.startsWith(FEED_URL) ? Response.json(manifest()) : new Response(bytes);
  });
  await updater.check();
  await updater.download();
  const restarted = new UpdateService({
    currentVersion: '0.2.2', supported: true, cacheDir: updater.cacheDir, fetch: updater.fetch,
  });
  await restarted.check();
  assert.equal(restarted.state.status, 'ready');
  assert.equal(requests, 3);
  assert.equal((await restarted.verifiedPackage()).file, updater.file);
});
test('conditional checks detect a new release while the current update is ready', async t => {
  let published = manifest();
  let etag = '"release-a"';
  let unchanged = 0;
  const updater = await service(t, async (url, options) => {
    if (url !== FEED_URL) return new Response(bytes);
    if (options.headers?.['If-None-Match'] === etag) {
      unchanged++;
      return new Response(null, {status:304});
    }
    return Response.json(published, {headers:{etag}});
  });
  await updater.check();
  await updater.download();
  await updater.check(true);
  assert.equal(unchanged,1);
  assert.equal(updater.state.status,'ready');
  etag = '"release-b"';
  published = nextManifest();
  await updater.check(true);
  assert.equal(updater.state.status,'ready');
  assert.equal(updater.state.update.version,'0.2.4');
});

test('a new feed version can replace an active download and clear a withdrawn release', async t => {
  let published = manifest();
  let downloadStarted;
  const started = new Promise(resolve => { downloadStarted = resolve; });
  const updater = await service(t, async (url, options) => {
    if (url === FEED_URL) return Response.json(published);
    downloadStarted();
    return new Response(new ReadableStream({start(controller) {
      options.signal.addEventListener('abort', () => controller.error(options.signal.reason), {once:true});
    }}));
  });
  await updater.check();
  const downloading = updater.download();
  await started;
  published = nextManifest();
  await updater.check(true);
  await downloading;
  assert.equal(updater.state.status,'available');
  assert.equal(updater.state.update.version,'0.2.4');
  published = manifest();
  published.version = updater.state.currentVersion;
  published.platforms['win32-x64'].url = published.platforms['win32-x64'].url.replaceAll('0.2.3',published.version);
  await updater.check(true);
  assert.equal(updater.state.status,'current');
  assert.equal(updater.state.update,null);
});
test('update helper cannot receive a staged executable outside its own cache',()=>{
  const cacheDir=path.resolve('fixture-updates'),target=path.resolve('fixture-app.exe');
  assert.throws(()=>makeReplacementConfig({target,staged:path.resolve('outside.exe'),cacheDir,update:validateManifest(manifest())}));
  const config=makeReplacementConfig({target,staged:path.join(cacheDir,'download-one','update.exe'),cacheDir,update:validateManifest(manifest())});
  assert.equal(path.dirname(config.incoming),path.dirname(target));assert.equal(path.dirname(config.backup),path.dirname(target));
});
