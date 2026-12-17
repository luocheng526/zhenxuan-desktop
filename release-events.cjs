const { FEED_URL, newerVersion } = require('./update-policy.cjs');

const EVENTS_PATH = '/api/desktop/release-events';
const MAX_FRAME_BYTES = 4096;

function subscribeToReleases({ origin = new URL(FEED_URL).origin, fetch, onRelease }) {
  const url = new URL(EVENTS_PATH, origin).href;
  let connection, retry;
  let stopped = false;
  let failures = 0;

  async function connect() {
    const controller = new AbortController();
    connection = controller;
    let idle;
    function expectData(within) {
      clearTimeout(idle);
      idle = setTimeout(() => controller.abort(), within);
      idle.unref();
    }

    try {
      expectData(15_000);
      const response = await fetch(url, {
        headers: { Accept: 'text/event-stream' }, cache: 'no-store',
        credentials: 'omit', redirect: 'error', signal: controller.signal,
      });
      if (!response.ok || !response.body || !/^text\/event-stream\b/i.test(response.headers.get('content-type') || '')) return;
      let buffer = '';
      const decoder = new TextDecoder();
      for await (const chunk of response.body) {
        if (controller.signal.aborted) return;
        expectData(65_000);
        buffer += decoder.decode(chunk, { stream: true });
        let boundary;
        while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
          if (boundary.index > MAX_FRAME_BYTES) return;
          const frame = buffer.slice(0, boundary.index);
          buffer = buffer.slice(boundary.index + boundary[0].length);
          const release = /^event: release\r?\ndata: (.+)$/.exec(frame);
          if (!release) continue;
          const { version } = JSON.parse(release[1]);
          newerVersion(version, '0.0.0'); // Validate the server's version syntax.
          if (await onRelease(version) === false || controller.signal.aborted) return;
          failures = 0;
        }
        if (buffer.length > MAX_FRAME_BYTES) return;
      }
    } catch {
      // The server includes the active release on every new connection.
    } finally {
      clearTimeout(idle);
      controller.abort();
      if (!stopped && connection === controller) {
        const backoff = Math.min(1000 * 2 ** failures, 30_000);
        failures = Math.min(failures + 1, 5);
        retry = setTimeout(connect, backoff + Math.floor(Math.random() * backoff / 2));
        retry.unref();
      }
    }
  }

  void connect();
  return {
    reconnect() {
      if (stopped) return;
      clearTimeout(retry);
      connection.abort();
      failures = 0;
      void connect();
    },
    stop() {
      stopped = true;
      clearTimeout(retry);
      connection.abort();
    },
  };
}

module.exports = { subscribeToReleases };
