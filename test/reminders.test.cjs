const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Reminders, reminderBounds, updateNotice, workNotice } = require('../reminders.cjs');
const { validateManifest } = require('../update-policy.cjs');

const origin = 'https://zx.xingmaierp.cc';
const task = { id: 'event:one', title: '新任务', text: '准备日报', taskId: '42', url: origin + '/work?tab=taskMine&task=42' };
const report = { id: 'reminder:one', title: '今天的日报还没提交', workDate: '2026-12-05' };
const read = (data, status = 200) => Response.json(data, { status });
function release(revision) {
  const recentVersions = Array.from({ length: 10 }, (_, index) => '0.2.' + (revision - index));
  return { version: recentVersions[0], recentVersions };
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-reminders-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let session = 'A', latest, latestUpdate, activated, now = 100, count = 0, available = [task, report], outage = false;
  const calls = [];
  const setup = () => new Reminders({
    origin, filename: path.join(dir, 'actions.json'), now: () => now,
    getSession: async () => session,
    onChange: (item, size, update) => { latest = item; count = size; latestUpdate = update; },
    fetch: async (url, options) => {
      const pathname = new URL(url).pathname;
      const body = options.body && JSON.parse(options.body);
      calls.push({ pathname, body });
      if (pathname.endsWith('/read')) {
        if (outage) return read({}, 503);
        available = available.filter(row => row.id !== body.id);
        return read({ ok: true });
      }
      if (options.method === 'POST') {
        activated = body.account;
        return read({ ok: true });
      }
      return read({ ok: true, account: session, notices: session === 'A' ? available : [] });
    },
  });
  return { setup, calls, latest: () => latest, latestUpdate: () => latestUpdate, count: () => count, activated: () => activated,
    advance: ms => { now += ms; }, changeAccount: value => { session = value; },
    outage: value => { outage = value; }, replaceNotices: value => { available = value; } };
}

test('holds the visible task across polling and queues the daily report until a click', async t => {
  const fixtureState = fixture(t);
  const client = fixtureState.setup();
  await client.poll();
  assert.equal(fixtureState.activated(), 'A');
  assert.equal(fixtureState.latest().title, task.title);
  assert.equal(fixtureState.count(), 2);
  fixtureState.replaceNotices([report]);
  fixtureState.advance(3600000);
  await client.poll();
  assert.equal(fixtureState.latest().id, task.id);
  assert.equal(client.act(fixtureState.latest().key, 'confirm').id, task.id);
  await client.poll();
  assert.equal(fixtureState.latest().id, report.id);
  assert.deepEqual(fixtureState.calls.find(call => call.pathname.endsWith('/read')).body, { id: task.id, account: 'A' });
});

test('opens and acknowledges a price reminder even without Work Center message permission', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-price-reminders-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const price = { id: '7d510346-4700-458f-b41d-839d106fa753', groupId: '70d73690-34e4-470f-85db-22d51c5d3601',
    sku: '1000000000000', text: '当前 ¥189，建议调至 ¥199' };
  const feed = '/api/stores/same-products/price-reminders/desktop';
  let current, pending = true;
  const acknowledgments = [];
  const reminders = new Reminders({
    origin, filename: path.join(dir, 'actions.json'), getSession: async () => 'recipient-session',
    onChange: item => { current = item; }, fetch: async (url, options) => {
      const endpoint = new URL(url).pathname;
      if (endpoint === feed) return read({ ok: true, account: 'price-recipient', notices: pending ? [price] : [] });
      if (endpoint === feed + '/read') {
        acknowledgments.push(JSON.parse(options.body));
        pending = false;
        return read({ ok: true });
      }
      return read({}, 403);
    }
  });
  await reminders.poll();
  assert.equal(current.category, '改价提醒');
  assert.equal(current.quote, undefined);
  price.quote = { shop: '测试店', priceText: price.text, capturedAt: Date.parse('2026-12-21T10:00:01+08:00'), usedHistory: true };
  await reminders.poll();
  assert.deepEqual(current.quote, { ...price.quote, sku: price.sku });
  price.quote.capturedAt += 10800000;
  price.quote.usedHistory = false;
  await reminders.poll();
  assert.deepEqual(current.quote, { ...price.quote, sku: price.sku });
  price.quote.capturedAt = null;
  await reminders.poll();
  assert.equal(current.quote, undefined);
  assert.equal(current.text, price.text);
  assert.equal(current.url, origin + '/stores?group=' + price.groupId + '&sku=' + price.sku + '#same-product');
  assert.equal(reminders.act(current.key, 'open').id, price.id);
  await reminders.poll();
  assert.deepEqual(acknowledgments, [{ id: price.id, account: 'price-recipient' }]);
  assert.equal(current, null);
});

test('shows the highest-priority pending task while keeping the visible reminder stable', async t => {
  const state = fixture(t);
  const client = state.setup();
  const low = { ...task, id: 'low', priority: '低' };
  const normal = { ...task, id: 'normal', priority: '普通' };
  const urgent = { ...task, id: 'urgent', priority: '紧急' };
  const high = { ...task, id: 'high', card: { fields: [{ label: '优先级', value: '高' }] } };
  state.replaceNotices([low, normal, urgent]);
  await client.poll();
  assert.equal(state.latest().priority, '紧急');
  state.replaceNotices([low, normal, urgent, high]);
  await client.poll();
  assert.equal(state.latest().id, urgent.id);
  for (const [current, next] of [[urgent, high], [high, normal], [normal, low]]) {
    client.act('work:' + current.id, 'confirm');
    await client.poll();
    assert.equal(state.latest().id, next.id);
  }
  assert.equal(workNotice({ ...task, priority: 'unknown' }, origin).priority, undefined);
  assert.equal(workNotice({ ...report, priority: '紧急' }, origin).priority, undefined);
});

test('keeps an offline acknowledgment after restarting and retries only for the matching account', async t => {
  const state = fixture(t);
  const client = state.setup();
  await client.poll();
  state.outage(true);
  client.act(state.latest().key, 'confirm');
  await client.poll();
  state.changeAccount('B');
  const restarted = state.setup();
  state.calls.length = 0;
  await restarted.poll();
  assert.equal(state.latest(), null);
  assert.equal(state.calls.some(call => call.pathname.endsWith('/read')), false);
  state.changeAccount('A');
  state.outage(false);
  await restarted.poll();
  assert.equal(state.latest().id, report.id);
  assert.equal(state.calls.find(call => call.pathname.endsWith('/read')).body.account, 'A');
  state.changeAccount(null);
  await restarted.poll();
  assert.equal(state.latest(), null);
});

test('snoozing an update brings it back without dismissing or acknowledging a work reminder', async t => {
  const state = fixture(t);
  const client = state.setup();
  await client.poll();
  const discovery = updateNotice({ status: 'available', currentVersion: '0.2.7', update: release(17) });
  client.offer(discovery);
  assert.equal(state.latest().id, task.id);
  assert.equal(state.latestUpdate().title, '发现新版');
  const update = updateNotice({ status: 'ready', currentVersion: '0.2.7', update: release(17) });
  client.offer(update);
  assert.equal(discovery.key, update.key);
  assert.equal(state.latestUpdate().title, '新版已就绪');
  assert.equal(state.latestUpdate().version, '0.2.17');
  client.act(update.key, 'later');
  assert.equal(state.latestUpdate(), null);
  assert.equal(state.latest().id, task.id);
  state.advance(30 * 60000);
  await client.poll();
  assert.equal(state.latestUpdate().key, update.key);
  assert.equal(state.calls.some(call => call.pathname.endsWith('/read')), false);
});

test('today dismissal survives new releases, download failures and restarts until local midnight', async t => {
  const state = fixture(t);
  const client = state.setup();
  const start = new Date(2026, 11, 5, 23, 40).getTime();
  state.advance(start - 100);
  const installed = { currentVersion: '0.2.8' };
  const update = updateNotice({ status: 'available', ...installed, update: release(18) });
  client.offer(update);
  client.act(update.key, 'today');
  assert.equal(state.latestUpdate(), null);
  const nextRelease = release(19);
  client.offer(updateNotice({ status: 'available', ...installed, update: nextRelease }));
  assert.equal(state.latestUpdate(), null);
  client.offer(updateNotice({ status: 'error', phase: 'download', ...installed, update: nextRelease }));
  assert.equal(state.latestUpdate(), null);

  const restarted = state.setup();
  const ready = updateNotice({ status: 'ready', ...installed, update: nextRelease });
  restarted.offer(ready);
  assert.equal(state.latestUpdate(), null);
  await restarted.poll();
  assert.equal(state.latest().id, task.id);
  state.advance(20 * 60000 - 1);
  await restarted.poll();
  assert.equal(state.latestUpdate(), null);
  state.advance(1);
  await restarted.poll();
  assert.equal(state.latestUpdate()?.key, ready.key);
});

test('acknowledging a version reminder persists until the installed version changes', t => {
  const state = fixture(t);
  const client = state.setup();
  const notice = updateNotice({ status: 'ready', currentVersion: '0.2.100', update: release(110) });
  client.offer(notice);
  client.act(notice.key, 'open');
  client.defer(notice, 30 * 60000);
  state.advance(30 * 60000);
  const restarted = state.setup();
  restarted.offer(updateNotice({ status: 'ready', currentVersion: '0.2.100', update: release(111) }));
  assert.equal(state.latestUpdate(), null);
  restarted.offer(updateNotice({ status: 'ready', currentVersion: '0.2.101', update: release(111) }));
  assert.equal(state.latestUpdate()?.version, '0.2.111');
});

test('keeps work navigation on the company work route and the window inside the Windows work area', () => {
  assert.equal(workNotice({ ...task, url: 'https://example.com/work' }, origin).url, origin + '/work');
  assert.equal(workNotice({ ...task, url: origin + '/work-admin' }, origin).url, origin + '/work');
  assert.equal(workNotice({ ...report, deliveryStatus: 'cancelled' }, origin), null);
  assert.deepEqual(reminderBounds({ x: -1920, y: 40, width: 1920, height: 1040 }),
    { x: -396, y: 898, width: 380, height: 166 });
  assert.equal(reminderBounds({ x: 0, y: 0, width: 1920, height: 1040 }, true).height, 116);
});

test('installed Windows clients require the source and checksum of the matching setup executable', () => {
  const root = 'https://github.com/luocheng526/yunyingbu/releases/download/desktop-v0.2.7/';
  const portable = { url: root + 'ZhenxuanFuture-0.2.7-win-x64.exe', sha256: 'a'.repeat(64), size: 1500 };
  const installer = { url: root + 'ZhenxuanFuture-Setup-0.2.7-win-x64.exe', sha256: 'b'.repeat(64), size: 2500 };
  const feed = { schema: 1, version: '0.2.7', notes: [], platforms: { 'win32-x64': portable } };
  assert.throws(() => validateManifest(feed, { installer: true }));
  feed.platforms['win32-x64-setup'] = installer;
  assert.equal(validateManifest(feed, { installer: true }).sha256, installer.sha256);
  assert.equal(validateManifest(feed).sha256, portable.sha256);
});
