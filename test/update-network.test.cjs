const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createUpdateFetch } = require('../update-network.cjs');

function startRequest(signal) {
  const request = Object.assign(new EventEmitter(), {
    setHeader() {},
    end() { this.emit('close'); },
    abort() { this.aborted = true; },
  });
  const fetch = createUpdateFetch({ request: () => request });
  const result = fetch('https://example.com/asset', { redirect: 'manual', signal });
  return { request, result };
}

test('a request times out before headers even if Electron closes its outbound stream', async () => {
  const controller = new AbortController();
  const { request, result } = startRequest(controller.signal);
  controller.abort(new Error('headers timed out'));
  await assert.rejects(result, /headers timed out/);
  assert.equal(request.aborted, true);
});

test('a stalled response body is cancelled after headers have arrived', async () => {
  const controller = new AbortController();
  const { request, result } = startRequest(controller.signal);
  const message = Object.assign(new PassThrough(), { statusCode: 200, headers: {} });
  request.emit('response', message);
  const response = await result;
  const read = response.arrayBuffer();
  message.write('MZ');
  controller.abort(new Error('body timed out'));
  await assert.rejects(read, /body timed out/);
  assert.equal(request.aborted, true);
});
