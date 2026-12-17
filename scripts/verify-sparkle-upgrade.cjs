const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync, sign } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const { once } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream');
const { setTimeout: delay } = require('node:timers/promises');
const { macManifestUrl, releaseAssetUrl } = require('../update-policy.cjs');
const { root, run, prepareSparkle, buildApp, makeDmg, dmgVersion } = require('./pack-sparkle.cjs');

const oldVersion = '0.3.1758';
const newVersion = '0.3.1759';

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

async function waitFor(name, check, timeout = 45_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(150);
  }
  throw new Error('Timed out: ' + name);
}

async function evaluate(target, expression) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  try {
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    const reply = new Promise((resolve, reject) => {
      socket.addEventListener('message', ({ data }) => {
        const message = JSON.parse(data);
        if (message.id !== 1) return;
        if (message.error || message.result.exceptionDetails) reject(new Error(JSON.stringify(message)));
        else resolve(message.result.result.value);
      });
      socket.addEventListener('error', reject, { once: true });
    });
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
      expression, returnByValue: true, awaitPromise: true,
    } }));
    return await reply;
  } finally { socket.close(); }
}

async function main() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'zx-sparkle-parity-'));
  const oldLog = path.join(scratch, 'old-app.log');
  const userData = path.join(scratch, 'user-data');
  fs.mkdirSync(userData);
  const marker = path.join(scratch, 'enable-local-sparkle-test');
  fs.writeFileSync(marker, '');
  const booted = [];
  const clients = new Set();
  let macFeed, zip, activeVersion = oldVersion, serveArchive = false, archiveRequests = 0;
  const hold = [];
  const archiveRoute = new URL(releaseAssetUrl(newVersion, false, true)).pathname;
  const macManifestRoute = new URL(macManifestUrl(newVersion)).pathname;
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/home') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end('<!doctype html><title>Sparkle smoke workspace</title><div class="xm-shell"><aside class="xm-sider"></aside><main class="xm-main"><header class="xm-topbar"></header><div class="xm-workspace"><div id="xm-content"></div></div></main></div>' +
        '<script>if (window.XmDesktop) fetch("/boot?version="+encodeURIComponent(window.XmDesktop.version));</script>');
      return;
    }
    if (url.pathname === '/boot') {
      booted.push(url.searchParams.get('version'));
      response.writeHead(204).end();
      return;
    }
    if (url.pathname === '/api/desktop/release-events') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      clients.add(response);
      response.on('close', () => clients.delete(response));
      response.write('event: release\ndata: ' + JSON.stringify({ version: activeVersion }) + '\n\n');
      return;
    }
    if (url.pathname === '/site-manifest') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ schema: 1, version: activeVersion, notes: ['Sparkle 内测'], platforms: {
        'win32-x64': { url: releaseAssetUrl(activeVersion, false), sha256: '0'.repeat(64), size: 2048 },
      } }));
      return;
    }
    if (url.pathname === macManifestRoute || url.pathname === '/mac-manifest') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(macFeed));
      return;
    }
    if (url.pathname === archiveRoute) {
      archiveRequests++;
      const send = () => {
        if (response.destroyed) return;
        response.writeHead(200, { 'Content-Length': fs.statSync(zip).size, 'Content-Type': 'application/zip' });
        pipeline(fs.createReadStream(zip), response, () => {});
      };
      if (serveArchive) send();
      else hold.push(send);
      return;
    }
    response.writeHead(404).end();
  });
  let installPath;
  try {
    const port = await listen(server);
    const probe = http.createServer();
    const debugPort = await listen(probe);
    await new Promise(resolve => probe.close(resolve));
    const origin = 'http://127.0.0.1:' + port;
    const smoke = { origin, userData, debugPort, marker };
    const pair = generateKeyPairSync('ed25519');
    const publicKey = pair.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
    const sparkle = prepareSparkle(scratch);
    const oldApp = buildApp({ version: oldVersion, publicKey, sparkle, destination: path.join(scratch, 'old'), smoke });
    const newApp = buildApp({ version: newVersion, publicKey, sparkle, destination: path.join(scratch, 'new'), smoke });
    zip = path.join(scratch, dmgVersion(newVersion));
    makeDmg(newApp, zip);
    const archive = fs.readFileSync(zip);
    const edSignature = sign(null, archive, pair.privateKey).toString('base64');
    macFeed = { schema: 1, version: newVersion, notes: ['通过 Sparkle 更新并重启'], platforms: {
      'darwin-universal': { url: releaseAssetUrl(newVersion, false, true), size: archive.length,
        sha256: createHash('sha256').update(archive).digest('hex'), edSignature },
    } };

    installPath = path.join(scratch, 'installed', '甄选未来.app');
    run('/usr/bin/ditto', [oldApp, installPath]);
    run('/usr/bin/open', ['-n', '-a', installPath, '--stdout', oldLog, '--stderr', oldLog]);
    await waitFor('old version workspace and release subscription', () => booted.includes(oldVersion) && clients.size > 0);

    async function find(suffix) {
      try {
        const response = await fetch('http://127.0.0.1:' + debugPort + '/json/list', { signal: AbortSignal.timeout(2000) });
        return (await response.json()).find(target => target.type === 'page' && target.url.split('?')[0].endsWith(suffix));
      } catch { return null; }
    }

    activeVersion = newVersion;
    for (const client of clients) client.write('event: release\ndata: ' + JSON.stringify({ version: newVersion }) + '\n\n');
    serveArchive = true;
    for (const send of hold.splice(0)) send();
    const workspace = await waitFor('toolbar shows the verified update', async () => {
      const target = await find('/home');
      if (target && await evaluate(target, 'document.querySelector("#xd-update-entry")?.textContent') === '新版已就绪') return target;
    });
    assert.ok(!(await find('/reminder.html')), 'A single missed release must not open a reminder');
    assert.ok(archiveRequests > 0);
    await evaluate(workspace, 'document.querySelector("#xd-update-entry").click()');

    const panel = await waitFor('version window shows 更新并重启', async () => {
      const target = await find('/update-window.html');
      if (target && await evaluate(target, 'document.visibilityState === "visible" && document.querySelector("#primary")?.textContent') === '更新并重启') return target;
    });
    console.log('PASS: archive downloaded and the toolbar opened the shared version window');
    await evaluate(panel, 'setTimeout(() => document.querySelector("#primary").click(), 30)');
    await waitFor('Sparkle installed and relaunched the new version', () => booted.includes(newVersion), 125_000);
    const installedVersion = run('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleShortVersionString',
      path.join(installPath, 'Contents', 'Info.plist')], { encoding: 'utf8', stdio: 'pipe' }).trim();
    assert.equal(installedVersion, newVersion);
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', installPath]);
    console.log('PASS: one click installed Sparkle update and relaunched ' + installedVersion);

    const dist = path.join(root, 'dist');
    fs.mkdirSync(dist, { recursive: true });
    const next = zip;
    const report = path.join(scratch, 'Sparkle-QA.txt');
    fs.writeFileSync(report, '0.3.1758 → 0.3.1759\n' +
      'Verified: manual update, download, one click, replacement and app relaunch.\n' +
      'CI-only test key. No employee distribution.\n');
    makeDmg(oldApp, path.join(dist, 'ZhenxuanFuture-Sparkle-QA-mac-universal.dmg'), [next, report]);
  } catch (error) {
    if (fs.existsSync(oldLog)) console.error(fs.readFileSync(oldLog, 'utf8').slice(-14000));
    throw error;
  } finally {
    for (const client of clients) client.end();
    server.closeAllConnections();
    server.close();
    if (installPath) {
      try {
        run('/usr/bin/pkill', ['-f', '^' + installPath + '/Contents/MacOS/甄选未来( |$)'], { stdio: 'ignore' });
      } catch {}
    }
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
