const { allowedUrl } = require('./window-policy.cjs');

// The main process must remain able to offer recovery even when the renderer
// can't run timers, paint a frame or receive a click.
function monitorWorkspace(window, { origin, initialUrl, stopping, ask }) {
  const contents = window.webContents;
  let page = initialUrl, generation = 0, lastCrash = -Infinity;
  let loading, prompt, pending, initial = true, painted = false, visible = false;
  const inactive = () => stopping() || window.isDestroyed() || contents.isDestroyed();

  function reveal(force = false) {
    visible = true;
    if (!initial || (!painted && !force) || inactive()) return;
    initial = false;
    window.show();
  }
  window.once('ready-to-show', () => {
    painted = true;
    if (visible) reveal();
  });

  function reset() {
    generation++;
    clearTimeout(loading);
    loading = undefined;
    pending = undefined;
    prompt?.controller.abort();
  }

  async function offer(message, retryUrl, slow = false) {
    if (inactive()) return;
    clearTimeout(loading);
    if (!slow) loading = undefined;
    if (prompt) {
      if (prompt.controller.signal.aborted) pending = { message, retryUrl, slow };
      return;
    }
    pending = undefined;
    if (initial) {
      initial = false;
      window.show();
    }
    if (!window.isVisible()) {
      pending = { message, retryUrl, slow };
      return;
    }
    const current = generation;
    const controller = new AbortController();
    prompt = { controller, slow };
    try {
      const { response } = await ask({
        type: 'warning', title: '甄选未来', message,
        detail: slow ? '可以继续等待。重新加载会丢失未保存的内容。' : '可以重新加载，或稍后从托盘重新打开。',
        buttons: ['重新加载', slow ? '继续等待' : '稍后重试'],
        defaultId: slow ? 1 : 0, cancelId: 1, signal: controller.signal,
      });
      if (inactive() || generation !== current) return;
      if (response === 0) {
        contents.loadURL(allowedUrl(retryUrl, origin) ? retryUrl : initialUrl).catch(() => {});
      } else if (!slow) {
        pending = { message, retryUrl, slow };
        window.hide();
      }
    } catch (error) {
      if (!controller.signal.aborted && !inactive()) console.error('Recovery dialog failed:', error);
    } finally {
      prompt = undefined;
      if (pending && !inactive() && window.isVisible()) showPending();
    }
  }
  function showPending() {
    if (pending && !prompt) void offer(pending.message, pending.retryUrl, pending.slow);
  }
  window.on('show', showPending);
  window.once('closed', reset);

  contents.on('did-start-navigation', ({ url, isSameDocument, isMainFrame }) => {
    if (!isMainFrame || isSameDocument || inactive()) return;
    reset();
    visible = false;
    loading = setTimeout(() => offer('页面加载时间较长', url, true), 15000);
  });
  contents.on('did-navigate', (_event, url, status) => {
    if (allowedUrl(url, origin)) page = url;
    if (status >= 500) void offer('公司网站暂时无法响应', page);
  });
  contents.on('did-navigate-in-page', (_event, url, main) => {
    if (main && allowedUrl(url, origin)) page = url;
  });
  contents.on('did-fail-load', (_event, code, _description, url, main) => {
    if (main && code !== -3) void offer('暂时无法连接公司网站', url);
  });
  window.on('unresponsive', () => {
    if (!loading && !prompt && !pending) void offer('页面暂时没有响应', page, true);
  });
  window.on('responsive', () => {
    if (!loading && (prompt || pending)?.slow) reset();
  });
  contents.on('render-process-gone', () => {
    if (inactive()) return;
    reset();
    const now = Date.now();
    const repeated = now - lastCrash < 60000;
    lastCrash = now;
    if (repeated) void offer('页面多次意外关闭', page);
    else contents.loadURL(page).catch(() => {});
  });
  return {
    reveal: () => reveal(true),
    ready() {
      if (loading) reset();
      reveal();
    },
  };
}

module.exports = { monitorWorkspace };
