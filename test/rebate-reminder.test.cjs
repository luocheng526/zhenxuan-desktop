const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Reminders } = require('../reminders.cjs');

test('prioritizes store alerts, remembers choices per shop and date, and clears them after access is withdrawn', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-rebate-reminders-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let current;
  let now = Date.parse('2026-12-16T10:00:00+08:00');
  let day = '2026-12-16', enabled = true, alert = true;
  const base = 'https://example.com';
  const feed = '/api/stores/rebate-inactivity/desktop';
  const setup = () => new Reminders({
    origin: base, filename: path.join(dir, 'actions.json'), getSession: async () => 'session',
    now: () => now, onChange: item => { current = item; },
    fetch: async (url, options) => {
      const pathname = new URL(url).pathname;
      if (pathname === feed) {
        if (!enabled) return Response.json({}, { status: 403 });
        const notices = alert ? [{
          day, shopId: 'demo-1', shopName: '演示旗舰店', funds: { redPacket: 300, rebate: 0 },
          from: '2026-12-13', through: '2026-12-15',
        }] : [];
        return Response.json({ ok: true, day, account: 'user', notices });
      }
      if (pathname === '/api/work/center/notices/desktop') return Response.json(options.method === 'POST'
        ? { ok: true }
        : { ok: true, account: 'user', notices: [{ id: 'ordinary', title: '工作提醒', taskId: '1', priority: '紧急' }] });
      return Response.json({}, { status: 404 });
    },
  });
  let client = setup();
  await client.poll();
  assert.equal(current.category, '重大提醒');
  assert.equal(current.url, base + '/stores?rebateShop=demo-1#red-packet-commission');
  assert.deepEqual(current.rebateAlert.funds, [{ label: '红包余额', cents: 300 }]);
  assert.equal(client.act(current.key, 'close-all'), null);
  assert.ok(client.act(current.key, 'later'));
  assert.equal(current.id, 'ordinary');
  now += 30 * 60000;
  await client.poll();
  assert.equal(current.category, '重大提醒');
  assert.ok(client.act(current.key, 'confirm'));
  client = setup();
  await client.poll();
  assert.equal(current.id, 'ordinary');
  now += 86400000;
  day = '2026-12-17';
  await client.poll();
  assert.equal(current.category, '重大提醒');
  alert = false;
  await client.poll();
  assert.equal(current.id, 'ordinary');
  alert = true;
  await client.poll();
  assert.equal(current.category, '重大提醒');
  enabled = false;
  await client.poll();
  assert.equal(current.id, 'ordinary');
});
