const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { subscribeToReleases } = require('../release-events.cjs');

async function waitFor(condition) {
  const deadline = Date.now() + 4000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, 'Timed out waiting for a release event');
    await delay(20);
  }
}

test('active releases are pushed to open connections and replayed on reconnect', async t => {
  const { createDesktopReleaseEvents } = await import('./fixture.mjs');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'desktop-release-events-'));
  const manifest = path.join(directory, 'desktop-update.json.js');
  const staged = path.join(directory, 'next.json');
  const body = version => JSON.stringify({ schema: 1, version });
  const handleEvents = createDesktopReleaseEvents(manifest);
  const clients = new Set();
  let requests = 0;
  const server = http.createServer((req, res) => {
    assert.equal(req.url, '/api/desktop/release-events');
    assert.equal(req.headers.accept, 'text/event-stream');
    requests++;
    clients.add(res);
    res.on('close', () => clients.delete(res));
    handleEvents(req, res);
  });
  await fs.writeFile(manifest, body('0.2.10'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  const origin = 'http://127.0.0.1:' + server.address().port;
  const first = [], second = [];
  const a = subscribeToReleases({ origin, fetch, onRelease: version => { first.push(version); } });
  const b = subscribeToReleases({ origin, fetch, onRelease: version => { second.push(version); } });
  t.after(async () => {
    a.stop();
    b.stop();
    for (const client of clients) client.destroy();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  });

  await waitFor(() => first.length === 1 && second.length === 1);
  assert.deepEqual(first, ['0.2.10']);
  assert.deepEqual(second, first);
  await fs.writeFile(staged, body('0.2.11'));
  await delay(150);
  assert.deepEqual(first, ['0.2.10']);
  await fs.rename(staged, manifest);
  await waitFor(() => first.length === 2 && second.length === 2);
  assert.deepEqual(first, ['0.2.10', '0.2.11']);
  assert.deepEqual(second, first);
  assert.equal(requests, 2);

  await fs.writeFile(manifest, '{');
  await delay(150);
  await fs.writeFile(manifest, body('0.2.11'));
  await delay(150);
  assert.deepEqual(first, ['0.2.10', '0.2.11']);

  for (const client of clients) client.destroy();
  await waitFor(() => clients.size === 0);
  await fs.writeFile(staged, body('0.2.12'));
  await fs.rename(staged, manifest);
  await waitFor(() => first.length === 3 && second.length === 3);
  assert.deepEqual(first.at(-1), '0.2.12');
  assert.deepEqual(second, first);
  assert.equal(requests, 4);

  // Rolling back changes the active version and reaches both open connections.
  await fs.writeFile(manifest, body('0.2.11'));
  await waitFor(() => first.length === 4 && second.length === 4);
  assert.equal(first.at(-1), '0.2.11');
  assert.deepEqual(second, first);
  assert.equal(requests, 4);
});
