const FEED_URL = 'https://zx.xingmaierp.cc/shared/app/desktop-update.json.js';
const MAC_CHANNEL_URL = 'https://raw.githubusercontent.com/luocheng526/yunyingbu/desktop-mac-channel/desktop-update-mac.json';
const DOWNLOAD_ROOT = 'https://github.com/luocheng526/yunyingbu/releases/download/';
const MAX_DOWNLOAD = 350 * 1024 * 1024;
const { edSignature } = require('./mac-update.cjs');
const MAX_BLOCKMAP = 2 * 1024 * 1024;
const UPDATE_REMINDER_THRESHOLD = 10;

function versionParts(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) throw new Error('更新版本号无效');
  const parts = value.split('.').map(Number);
  if (parts.some(n => !Number.isSafeInteger(n))) throw new Error('更新版本号无效');
  return parts;
}
function newerVersion(next, current) {
  const a = versionParts(next), b = versionParts(current);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
function recentPublishedVersions(versions, latest) {
  if (!Array.isArray(versions) || versions.length > UPDATE_REMINDER_THRESHOLD || versions[0] !== latest) return [];
  try {
    return versions.every((version, index) => index === 0 || newerVersion(versions[index - 1], version)) ? versions : [];
  } catch {
    return [];
  }
}
function hasMissedReleaseThreshold(current, update) {
  const versions = recentPublishedVersions(update.recentVersions, update.version);
  return versions.length === UPDATE_REMINDER_THRESHOLD && newerVersion(versions.at(-1), current);
}
function releaseAssetUrl(version, installer, mac = false) {
  versionParts(version);
  if (mac) return DOWNLOAD_ROOT + `desktop-mac-v${version}/ZhenxuanFuture-${version}-mac-universal.dmg`;
  return DOWNLOAD_ROOT + `desktop-v${version}/ZhenxuanFuture-${installer ? 'Setup-' : ''}${version}-win-x64.exe`;
}
function macManifestUrl(version) {
  versionParts(version);
  return DOWNLOAD_ROOT + `desktop-mac-v${version}/desktop-update-mac.json`;
}
function validateManifest(manifest, { installer = false, mac = false } = {}) {
  if (!manifest || manifest.schema !== 1) throw new Error('更新信息格式无效');
  versionParts(manifest.version);
  const artifact = manifest.platforms?.[mac ? 'darwin-universal' : installer ? 'win32-x64-setup' : 'win32-x64'];
  const expected = releaseAssetUrl(manifest.version, installer, mac);
  if (!artifact || artifact.url !== expected) throw new Error('更新包来源不正确');
  if (!/^[a-f0-9]{64}$/.test(artifact.sha256)) throw new Error('更新包校验信息无效');
  if (!Number.isSafeInteger(artifact.size) || artifact.size < 1024 || artifact.size > MAX_DOWNLOAD) throw new Error('更新包大小无效');
  if (!Array.isArray(manifest.notes) || manifest.notes.length > 20 || manifest.notes.some(n => typeof n !== 'string' || n.length > 500)) throw new Error('更新说明格式无效');
  const result = { version: manifest.version, notes: manifest.notes, publishedAt: String(manifest.publishedAt || '').slice(0,40), url:artifact.url, sha256:artifact.sha256, size:artifact.size };
  const recentVersions = recentPublishedVersions(manifest.recentVersions, manifest.version);
  if (recentVersions.length) result.recentVersions = recentVersions;
  if (mac) {
    if (!edSignature.test(artifact.edSignature || '')) throw new Error('Mac 更新包签名信息无效');
    result.edSignature = artifact.edSignature;
  }
  const map = artifact.blockMap;
  if (map && typeof map.sha256 === 'string' && /^[a-f0-9]{64}$/.test(map.sha256) &&
      Number.isSafeInteger(map.size) && map.size > 0 && map.size <= MAX_BLOCKMAP) {
    result.blockMap = { sha256: map.sha256, size: map.size };
  }
  return result;
}
function allowedDownloadRedirect(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
      (u.hostname === 'release-assets.githubusercontent.com' || u.hostname === 'objects.githubusercontent.com' ||
       (u.hostname === 'github.com' && u.pathname.startsWith('/luocheng526/yunyingbu/releases/download/')));
  } catch { return false; }
}
module.exports = { FEED_URL, MAC_CHANNEL_URL, MAX_DOWNLOAD, MAX_BLOCKMAP, newerVersion, hasMissedReleaseThreshold, releaseAssetUrl, macManifestUrl, validateManifest, allowedDownloadRedirect };
