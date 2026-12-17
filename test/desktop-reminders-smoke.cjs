const { app, BrowserWindow, screen } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'zx-desktop-reminders-'));
app.setPath('userData', scratch);
app.on('browser-window-created', (_event, window) => {
  window.setOpacity(0);
  window.setIgnoreMouseEvents(true);
});
const task = { id: 'event:smoke', title: '新的工作任务', taskId: 'sample', priority: '紧急', url: '/work?tab=taskMine&task=sample' };
const daily = { id: 'reminder:smoke', title: '请提交日报', workDate: '2026-12-05', url: '/work?tab=reports' };
const unread = [task, daily];
const acknowledged = new Set();
const mac = process.platform === 'darwin';
const fallbackNavigation = process.argv.includes('--full-navigation');
let workspaceRequests = 0;
let enabled = false;
let update;
let updateState = {status:'idle',currentVersion:'0.2.10',supported:true};
let publishedRelease;
let downloads = 0;
let replacementCount = 0;

const api = require.resolve('../update-service.cjs');
require(api);
require.cache[api].exports.UpdateService = class {
  constructor({onState, cacheDir}) {
    this.cacheDir = cacheDir;
    update = patch => {
      updateState = { ...updateState, ...patch };
      onState(updateState);
    };
  }
  check() {
    if (publishedRelease && publishedRelease.version !== updateState.update?.version) {
      update({status:'available',update:publishedRelease,progress:0});
    }
    return this.snapshot();
  }
  async download() { downloads++; return this.emit({status:'downloading'}); }
  snapshot() { return updateState; }
  get state() { return this.snapshot(); }
  emit(state) { update(state); return this.snapshot(); }
  async verifiedPackage() {
    fs.mkdirSync(this.cacheDir, {recursive: true});
    return { file: path.join(this.cacheDir, mac ? 'verified.dmg' : 'verified.exe'), update: updateState.update };
  }
  cancel() {}
  pause() {}
};
const replacement = require.resolve('../portable-update.cjs');
require(replacement);
require.cache[replacement].exports.startReplacement = async args => {
  assert.equal(path.basename(args.staged), 'verified.exe');
  assert.equal(args.update.version, '0.2.20');
  replacementCount++;
  return {cancel() {}};
};

const macUpdate = require.resolve('../mac-update.cjs');
require(macUpdate);
require.cache[macUpdate].exports.prepareMacUpdate = async args => {
  assert.equal(path.basename(args.file), 'verified.dmg');
  assert.equal(args.update.version, '0.2.20');
  replacementCount++;
  app.quit();
};

const manifest = path.join(scratch, 'desktop-update.json.js');
const writeManifest = (file, version) => fs.writeFileSync(file, JSON.stringify({ schema: 1, version }));
writeManifest(manifest, '0.2.10');
let releaseConnected = false;
const releaseEvents = import('./fixture.mjs')
  .then(({createDesktopReleaseEvents}) => createDesktopReleaseEvents(manifest));
const server = http.createServer(async (req, res) => {
  if (req.url === '/api/desktop/release-events') {
    const handler = await releaseEvents;
    handler(req, res);
    releaseConnected = true;
    return;
  }
  // Store reminder polls must not reset the mock session or count as navigation.
  if (req.url === '/api/stores/same-products/price-reminders/desktop' ||
      req.url === '/api/stores/rebate-inactivity/desktop') {
    res.setHeader('Content-Type', 'application/json');
    if (!req.headers.cookie?.includes('mk_sid=desktop-smoke')) return res.writeHead(401).end('{}');
    return res.end(JSON.stringify({ ok: true, account: '1', day: daily.workDate, notices: [] }));
  }
  if (req.url.startsWith('/api/work/center/notices/')) {
    res.setHeader('Content-Type', 'application/json');
    if (!req.headers.cookie?.includes('mk_sid=desktop-smoke')) {
      res.writeHead(401).end('{}');
      return;
    }
    if (req.method === 'GET') {
      res.end(JSON.stringify({ ok:true, account:'1', notices:unread }));
      return;
    }
    let raw = '';
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    assert.equal(body.account, '1');
    if (req.url.endsWith('/read')) {
      acknowledged.add(body.id);
      const index = unread.findIndex(item => item.id === body.id);
      if (index >= 0) unread.splice(index, 1);
    } else {
      enabled = true;
    }
    res.end('{"ok":true}');
    return;
  }
  res.setHeader('Set-Cookie','mk_sid=desktop-smoke; Path=/; HttpOnly; SameSite=Lax');
  workspaceRequests++;
  const bridge = fallbackNavigation ? '' : `<script>
    window.__xmOpenWorkFromDesktop = url => {
      history.pushState({}, '', url);
      return true;
    };
  </script>`;
  res.end('<!doctype html><meta charset="utf-8"><title>Desktop smoke</title><div id="xm-content"></div>' + bridge);
});

async function waitFor(check, explanation) {
  const timeout = Date.now() + 30000;
  while (Date.now() < timeout) {
    const result = await check();
    if (result) return result;
    await delay(50);
  }
  throw new Error('Timed out: ' + explanation + ' ' + JSON.stringify({
    update: updateState.status, downloads, windows: BrowserWindow.getAllWindows().map(window => ({
      title: window.getTitle(), visible: window.isVisible(), loading: window.webContents.isLoading(),
    })),
  }));
}

server.listen(0, '127.0.0.1', async () => {
  try {
    process.env.XM_DESKTOP_PREVIEW = 'http://127.0.0.1:' + server.address().port;
    require('../main.cjs');
    await app.whenReady();
    const popup = await waitFor(() => BrowserWindow.getAllWindows().find(w => w.getTitle() === '甄选未来提醒' && w.isVisible()), 'native popup');
    const main = await waitFor(() => BrowserWindow.getAllWindows().find(window =>
      window.webContents.getURL() === process.env.XM_DESKTOP_PREVIEW + '/home'), 'desktop workspace');
    const title = () => popup.webContents.executeJavaScript("document.querySelector('h1').textContent");
    await waitFor(async () => await title() === task.title, 'task reminder rendered');
    await waitFor(() => popup.webContents.executeJavaScript(`document.body.dataset.kind === 'task' &&
      document.querySelector('.notice-brand img').naturalWidth > 0`), 'task popup shows the company logo');
    assert.deepEqual(await popup.webContents.executeJavaScript(`[
      document.body.dataset.priority,
      document.querySelector('#priority').textContent,
      getComputedStyle(document.querySelector('main')).borderTopColor,
    ]`), ['紧急', '紧急', 'rgb(198, 92, 112)']);
    const motion = await popup.webContents.executeJavaScript(`({
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
      name: getComputedStyle(document.querySelector('.heading')).animationName,
      scrollbarFree: document.documentElement.clientWidth === innerWidth &&
        document.documentElement.clientHeight === innerHeight,
    })`);
    assert.equal(motion.name, motion.reduced ? 'none' : 'notice-enter');
    assert.equal(motion.scrollbarFree, true);
    assert.equal(popup.isAlwaysOnTop(), true);
    const area = screen.getPrimaryDisplay().workArea;
    const bounds = popup.getBounds();
    assert.equal(bounds.x + bounds.width, area.x + area.width - 16);
    assert.equal(bounds.y + bounds.height, area.y + area.height - 16);
    main.close();
    await waitFor(() => !main.isVisible(), 'workspace closes to background');
    await waitFor(() => releaseConnected, 'release stream connected');
    assert.equal(downloads, 0);
    function publish(version) {
      const revision = Number(version.split('.').at(-1));
      const recentVersions = Array.from({ length: 10 }, (_, index) => '0.2.' + (revision - index));
      publishedRelease = { version, recentVersions, notes: ['版本说明'] };
      writeManifest(manifest + '.next', version);
      fs.renameSync(manifest + '.next', manifest);
    }
    const findUpdateWindow = () => BrowserWindow.getAllWindows().find(w =>
      w.getTitle() === '甄选未来 · 版本更新' && w.isVisible());
    const findReleaseReminder = () => BrowserWindow.getAllWindows().find(w =>
      w.getTitle() === '甄选未来 · 更新提醒' && w.isVisible());
    publish('0.2.19');
    await waitFor(() => downloads === 1, 'nine releases behind downloads in the background');
    update({ status:'ready', progress:100 });
    assert.equal(findReleaseReminder(), undefined);
    main.show();
    await main.webContents.executeJavaScript("document.querySelector('#xd-update-entry').click()");
    const manualPanel = await waitFor(findUpdateWindow, 'toolbar opens updates nine releases behind');
    const manualReady = () => manualPanel.webContents.executeJavaScript(
      "document.querySelector('#next-version').textContent === 'v0.2.19' && document.querySelector('#primary').textContent === '更新并重启'");
    await waitFor(manualReady, 'manual update is ready to install');
    manualPanel.close();
    main.close();
    publish('0.2.20');
    const publishedAt = Date.now();
    await waitFor(() => downloads === 2, 'download triggered by tenth release');
    const releasePopup = await waitFor(findReleaseReminder, 'separate update alert after ten releases');
    const releaseTitle = () => releasePopup.webContents.executeJavaScript("document.querySelector('h1').textContent");
    await waitFor(async () => await releaseTitle() === '发现新版', 'immediate publication alert');
    assert.ok(Date.now() - publishedAt < 5000, 'Release alert arrives before a polling interval');
    assert.equal(downloads,2);
    assert.equal(updateState.status,'downloading');
    const alertBounds = releasePopup.getBounds();
    assert.ok(alertBounds.y + alertBounds.height < popup.getBounds().y);
    assert.equal(popup.isVisible(), true);
    assert.equal(acknowledged.size, 0);
    assert.equal(await title(), task.title);
    assert.equal(enabled, true);
    await popup.webContents.executeJavaScript("document.querySelector('[data-action=confirm]').click()");
    await waitFor(async () => await title() === daily.title &&
      await popup.webContents.executeJavaScript("!document.querySelector('[data-action=open]').disabled"), 'second queued notification');
    assert.equal(await popup.webContents.executeJavaScript("document.body.dataset.kind"), 'daily');
    const requestsBeforeOpening = workspaceRequests;
    await popup.webContents.executeJavaScript("document.querySelector('[data-action=open]').click()");
    await waitFor(() => main.webContents.getURL().includes('/work?tab=reports'), 'report deep link');
    assert.equal(workspaceRequests - requestsBeforeOpening, fallbackNavigation ? 1 : 0);
    await waitFor(() => acknowledged.size === 2, 'server acknowledgment');
    assert.equal(popup.isVisible(),false);
    update({ status:'ready', progress:100 });
    await waitFor(async () => releasePopup.isVisible() && (await releaseTitle()) === '新版已就绪', 'verified desktop update notification');
    await waitFor(() => releasePopup.webContents.executeJavaScript("document.querySelector('.notice-brand img').naturalWidth > 0"), 'update popup shows the company logo');
    assert.equal(releasePopup.isAlwaysOnTop(), true);
    assert.equal(releasePopup.getBounds().height,116);
    assert.equal(await releasePopup.webContents.executeJavaScript("document.querySelector('#version').textContent"),'v0.2.20');
    await releasePopup.webContents.executeJavaScript("document.querySelector('[data-action=today]').click()");
    await waitFor(() => !releasePopup.isVisible(), 'today button hides the update alert');
    update({ status:'error', phase:'download', message:'连接中断' });
    assert.equal(releasePopup.isVisible(), false);
    update({ status:'ready', phase:undefined, message:'' });
    assert.equal(releasePopup.isVisible(), false);
    await main.webContents.executeJavaScript('window.XmDesktop.updates.open()');
    const versionWindow = await waitFor(() => BrowserWindow.getAllWindows().find(w => w.getTitle() === '甄选未来 · 版本更新' && w.isVisible()), 'independent version window');
    const versionUI = () => versionWindow.webContents.executeJavaScript(`({
      title:document.querySelector('h1').textContent, version:document.querySelector('#next-version').textContent,
      status:document.querySelector('#status').textContent, notes:document.querySelector('#notes').textContent,
      button:document.querySelector('#primary').textContent, fits:document.body.scrollHeight <= innerHeight,
      chrome:!document.querySelector('#window-bar').hidden,
    })`);
    await waitFor(async () => (await versionUI()).title === '新版已就绪', 'version window reads ready state');
    assert.deepEqual(await versionUI(),{title:'新版已就绪',version:'v0.2.20',status:'安装包已校验',notes:'版本说明',button:'更新并重启',fits:true,chrome:true});
    const activityUI = () => versionWindow.webContents.executeJavaScript(`({
      visible: !document.querySelector('#update-sweep').hidden,
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
      names: document.getAnimations().map(animation => animation.animationName).sort(),
    })`);
    const readyActivity = await activityUI();
    assert.equal(readyActivity.visible, false);
    assert.deepEqual(readyActivity.names, readyActivity.reduced ? [] : ['detail-light']);
    assert.equal(releasePopup.isVisible(),false);
    assert.deepEqual([...acknowledged], [task.id, daily.id]);
    update({ status:'downloading', progress:64 });
    await waitFor(() => versionWindow.webContents.executeJavaScript(`document.querySelector('#percent').textContent === '64%' &&
      document.querySelector('#step-package').getAttribute('aria-current') === 'step'`), 'download progress uses the update state');
    const downloadingActivity = await activityUI();
    assert.equal(downloadingActivity.visible, true);
    assert.deepEqual(downloadingActivity.names, downloadingActivity.reduced
      ? [] : ['detail-light', 'step-spin', 'update-sweep']);
    await versionWindow.webContents.executeJavaScript("document.querySelector('#notes-toggle').click()");
    assert.equal(await versionWindow.webContents.executeJavaScript("document.querySelector('#notes-scroll').hidden"), false);
    update({ status:'error', progress:64, resumable:true, message:'连接中断' });
    await waitFor(async () => (await versionUI()).button === '继续下载', 'paused download can be resumed');
    const pausedActivity = await activityUI();
    assert.equal(pausedActivity.visible, false);
    assert.deepEqual(pausedActivity.names, []);
    update({ status:'ready', progress:100, resumable:false, message:'' });
    await waitFor(async () => (await versionUI()).title === '新版已就绪', 'verified package returns to details');
    const quit = app.quit.bind(app);
    let restart = 0;
    try {
      app.quit = () => { restart++; };
      await versionWindow.webContents.executeJavaScript("document.querySelector('#primary').click()");
      await waitFor(() => restart === 1, 'one-click confirmed restart');
      await waitFor(() => versionWindow.webContents.executeJavaScript(`document.querySelector('#step-install').getAttribute('aria-current') === 'step' &&
        document.querySelector('#step-package').dataset.step === 'done'`), 'installation progress uses the update state');
      const installingActivity = await activityUI();
      assert.equal(installingActivity.visible, true);
      assert.deepEqual(installingActivity.names, installingActivity.reduced
        ? [] : ['detail-light', 'step-spin', 'update-sweep']);
      assert.equal(replacementCount, 1);
    } finally {
      app.quit = quit;
    }
    console.log('Desktop smoke passed: task, daily, persistent popup, verified-update popup and the independent version window.');
    server.close();
    app.quit();
  } catch (error) {
    console.error(error);
    server.close();
    app.exit(1);
  }
});
