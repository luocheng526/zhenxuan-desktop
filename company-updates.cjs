const { FEED_URL, MAC_CHANNEL_URL, releaseAssetUrl, macManifestUrl } = require('./update-policy.cjs');
const root = new URL('/api/desktop-updates/', FEED_URL).href;

// Legacy manifests retain their exact canonical names. Only the transport changes.
function companyUrl(value) {
  if (value === FEED_URL) return root + 'feed.json';
  if (value === MAC_CHANNEL_URL) return root + 'mac-channel.json';
  const url = new URL(value);
  const version = url.pathname.match(/\/desktop-(?:mac-)?v(0\.3\.\d{1,5})\//)?.[1];
  if (version && !url.hash && (!url.search || /^\?zx_retry=[a-f0-9-]+$/.test(url.search))) {
    const plain = url.href.split('?')[0];
    const permitted = [false, true].map(installer => releaseAssetUrl(version, installer));
    permitted.push(releaseAssetUrl(version, false, true));
    if (plain === macManifestUrl(version) || permitted.some(v => plain === v || plain === v + '.blockmap')) {
      return root + version + '/' + url.pathname.split('/').pop() + url.search;
    }
  }
  throw new Error('更新包来源不正确');
}

// The website verifies the current installer and issues a temporary URL. Never
// forward a website session to that host. The updater still verifies the file.
async function offloadInstaller(website, url, signal, fetchPublic) {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 4500);
  try {
    const probeSignal = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
    const ticket = await website.fetch(url + '?direct=link', {
      signal: probeSignal, credentials: 'include', redirect: 'error', cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    if ([401, 403].includes(ticket.status)) return ticket;
    if (!ticket.ok || !ticket.headers.get('content-type')?.includes('application/json')) {
      await ticket.body?.cancel();
      return null;
    }
    const {url: location, size, sha256} = await ticket.json();
    const host = new URL(location);
    if (host.protocol !== 'https:' || host.port || host.username || host.password ||
        !['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(host.hostname) ||
        !Number.isSafeInteger(size) || size <= 0 || !/^[a-f0-9]{64}$/.test(sha256)) return null;
    const response = await fetchPublic(host.href, {
      credentials: 'omit', redirect: 'error', cache: 'no-store', signal: probeSignal,
      headers: { 'Accept-Encoding': 'identity' }
    });
    if (response.status === 200 && response.body && Number(response.headers.get('content-length')) === size) {
      return response;
    }
    await response.body?.cancel();
  } catch {
    signal?.throwIfAborted();
  } finally {
    // Deadline is only for the handshake. The stream retains the update cancellation signal.
    clearTimeout(timer);
  }
  return null;
}

function companyFetch(website, fallback, fetchPublic = globalThis.fetch) {
  return async (value, options = {}) => {
    const url = companyUrl(value);
    const headers = new Headers();
    for (const [name, val] of new Headers(options.headers)) {
      if (['range', 'if-none-match', 'cache-control'].includes(name)) headers.set(name, val);
    }
    const init = { headers, signal: options.signal, cache: 'no-store', redirect: 'error' };
    if (fallback) {
      const [sid] = await website.cookies.get({ url, name: 'mk_sid' });
      if (!sid?.value) return new Response(null, { status: 401 });
      headers.set('Cookie', 'mk_sid=' + sid.value);
      headers.set('Accept-Encoding', 'identity');
      return fallback(url, init);
    }
    // Keep the existing proxy for ranges, block maps, old versions, retries and portable builds.
    if (!headers.has('range') && (url.endsWith('-mac-universal.dmg') ||
        (url.includes('/ZhenxuanFuture-Setup-') && url.endsWith('-win-x64.exe')))) {
      const direct = await offloadInstaller(website, url, options.signal, fetchPublic);
      if (direct) return direct;
    }
    return website.fetch(url, { ...init, credentials: 'include' });
  };
}
module.exports = { companyUrl, companyFetch };
