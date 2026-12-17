const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { monitorWorkspace } = require('../workspace-recovery.cjs');

function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const origin = 'https://example.test';
  const initialUrl = origin + '/home';
  const dialogs = [], loads = [];
  let shown = false, quitting = false;
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    loadURL: async url => { loads.push(url); },
  });
  const win = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: () => false,
    isVisible: () => shown,
    hide: () => { shown = false; },
    show: () => { shown = true; win.emit('show'); },
  });
  const monitor = monitorWorkspace(win, {
    origin, initialUrl, stopping: () => quitting,
    ask: options => new Promise(resolve => dialogs.push({ ...options, answer: response => resolve({ response }) })),
  });
  const start = (extras = {}) => contents.emit('did-start-navigation', {
    url: initialUrl, isMainFrame: true, isSameDocument: false, ...extras,
  });
  return { win, contents, dialogs, loads, monitor, start, initialUrl, stop: () => { quitting = true; } };
}

test('slow navigation offers a choice even without a first frame and ignores a stale retry', async t => {
  const { start, monitor, dialogs, loads, win } = fixture(t);
  start();
  t.mock.timers.tick(14999);
  assert.equal(dialogs.length, 0);
  t.mock.timers.tick(1);
  assert.equal(win.isVisible(), true);
  assert.equal(dialogs.length, 1);
  assert.equal(dialogs[0].defaultId, 1);
  monitor.ready();
  assert.equal(dialogs[0].signal.aborted, true);
  dialogs[0].answer(0);
  await Promise.resolve();
  assert.deepEqual(loads, []);
});

test('completed pages, subframes, aborted requests and history updates do not prompt', t => {
  const { win, contents, start, monitor, dialogs } = fixture(t);
  start();
  monitor.ready();
  assert.equal(win.isVisible(), false);
  win.emit('ready-to-show');
  assert.equal(win.isVisible(), true);
  start({ isSameDocument: true });
  start({ isMainFrame: false });
  contents.emit('did-fail-load', {}, -3, '', '', true);
  contents.emit('did-fail-load', {}, -2, '', '', false);
  t.mock.timers.tick(30000);
  assert.equal(dialogs.length, 0);
});

test('hidden window stays in tray on service failure, then offers one retry', async t => {
  const { win, contents, start, monitor, dialogs, loads, initialUrl } = fixture(t);
  monitor.reveal();
  win.hide();
  start();
  contents.emit('did-navigate', {}, initialUrl, 503);
  monitor.ready();
  assert.equal(win.isVisible(), false);
  assert.equal(dialogs.length, 0);
  win.show();
  assert.equal(dialogs.length, 1);
  dialogs[0].answer(0);
  await Promise.resolve();
  assert.deepEqual(loads, [initialUrl]);
});

test('failed navigation cannot redirect recovery outside the configured site', async t => {
  const { contents, dialogs, loads, initialUrl } = fixture(t);
  contents.emit('did-fail-load', {}, -2, '', 'https://elsewhere.test/', true);
  assert.equal(dialogs.length, 1);
  dialogs[0].answer(0);
  await Promise.resolve();
  assert.deepEqual(loads, [initialUrl]);
});

test('responsive pages dismiss the hang prompt without losing edits', async t => {
  const { win, monitor, dialogs, loads } = fixture(t);
  monitor.reveal();
  win.emit('unresponsive');
  win.emit('responsive');
  assert.equal(dialogs[0].signal.aborted, true);
  dialogs[0].answer(0);
  await Promise.resolve();
  assert.deepEqual(loads, []);
});

test('automatic recovery is limited to one per minute and disabled at shutdown', t => {
  const { contents, loads, dialogs, stop, initialUrl } = fixture(t);
  contents.emit('did-navigate-in-page', {}, 'https://elsewhere.test/', true);
  contents.emit('render-process-gone');
  t.mock.timers.tick(61000);
  contents.emit('render-process-gone');
  stop();
  contents.emit('render-process-gone');
  assert.deepEqual(loads, [initialUrl, initialUrl]);
  assert.equal(dialogs.length, 0);
});
