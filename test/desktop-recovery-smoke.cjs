const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, dialog } = require('electron');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-recovery-')));
app.on('browser-window-created', (_, win) => {
  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
});
let blocked, hits = 0;
const prompts = [];
dialog.showMessageBox = async (_, options) => {
  prompts.push(options);
  return { response: options.cancelId };
};
const server = http.createServer((req, res) => {
  if (req.url === '/slow.js') {
    blocked = res;
    return;
  }
  if (req.url !== '/home' && req.url !== '/work?task=42') return res.writeHead(404).end();
  hits++;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><title>Workspace</title>
    <div class="xm-shell"><div class="xm-topbar"></div><input value="draft"></div>
    ${hits === 1 ? '<script defer src="/slow.js"></script>' : ''}`);
});

async function waitFor(check, message, timeout = 8000) {
  const end = Date.now() + timeout;
  do {
    if (await check()) return;
    await delay(50);
  } while (Date.now() < end);
  assert.fail(message);
}

server.listen(0, '127.0.0.1', async () => {
  const guard = setTimeout(() => app.exit(2), 35000);
  try {
    process.env.XM_DESKTOP_PREVIEW = 'http://127.0.0.1:' + server.address().port;
    require('../main.cjs');
    await app.whenReady();
    await waitFor(() => blocked, 'deferred resource was not requested');
    const win = BrowserWindow.getAllWindows()[0];
    const wc = win.webContents;
    const evaluate = code => wc.mainFrame.executeJavaScript(code);
    const visible = () => evaluate("getComputedStyle(document.documentElement).opacity === '1'");
    assert.equal(await visible(), false, 'normal first paint should remain masked');
    await waitFor(visible, 'pending script left the document transparent');
    await waitFor(() => win.isVisible(), 'pending script left the window hidden', 1500);
    assert.equal(hits, 1);
    await evaluate("document.querySelector('input').value = 'unsaved'");
    blocked.end('');
    const ready = () => evaluate("document.querySelectorAll('#xd-controls').length === 1");
    await waitFor(ready, 'late layout did not run');
    assert.equal(await evaluate("document.querySelector('input').value"), 'unsaved');
    assert.equal(prompts.length, 0);
    await evaluate("history.pushState({}, '', '/work?task=42')");
    wc.forcefullyCrashRenderer();
    await waitFor(() => hits === 2 && !wc.isLoadingMainFrame(), 'renderer did not recover');
    await waitFor(ready, 'desktop controls missing after crash');
    assert.equal(await visible(), true);
    assert.equal(wc.getURL(), process.env.XM_DESKTOP_PREVIEW + '/work?task=42');
    wc.forcefullyCrashRenderer();
    await waitFor(() => prompts.length, 'repeat crash did not request confirmation');
    assert.equal(hits, 2, 'repeat crash should not start a reload loop');
    console.log('Desktop recovery smoke passed');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  } finally {
    clearTimeout(guard);
    server.closeAllConnections();
    server.close();
  }
});
