const { contextBridge, ipcRenderer, webFrame } = require('electron');
const arg = process.argv.find(value => value.startsWith('--xm-window='));
const environment = arg ? JSON.parse(decodeURIComponent(arg.slice('--xm-window='.length))) : {};
contextBridge.exposeInMainWorld('XmDesktop', Object.freeze({
  platform: environment.platform,
  version: environment.version,
  companyUpdates: true,
  independentUpdates: true,
  nativeMacUpdates: environment.nativeMacUpdates === true,
  showPublishedNotice: () => ipcRenderer.send('xm:window', 'show-published-notice'),
  minimize: () => ipcRenderer.send('xm:window', 'minimize'),
  maximize: () => ipcRenderer.send('xm:window', 'maximize'),
  close: () => ipcRenderer.send('xm:window', 'close'),
  center: () => ipcRenderer.send('xm:window', 'center'),
  themePreview: (id, scheme) => ipcRenderer.invoke('xm:desktop:theme-preview', id, scheme),
  appearancePaint: (visible, saved) => ipcRenderer.send('xm:desktop:appearance', visible, saved),
  updates: Object.freeze({
    state: () => ipcRenderer.invoke('xm:update','state'),
    open: () => ipcRenderer.invoke('xm:update','open'),
    onState: callback => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event,state) => callback(state);
      ipcRenderer.on('xm:update-state',listener);
      return () => ipcRenderer.removeListener('xm:update-state',listener);
    },
  }),
}));
if (process.isMainFrame && location.origin === environment.origin) {
  // Mask each new document before it can paint in an already visible window.
  const mask = webFrame.insertCSS(':root { opacity: 0 !important; }', { cssOrigin: 'user' });
  // Deferred scripts can keep DOMContentLoaded pending even after the shell
  // has painted. Reveal it without cancelling the request or losing edits.
  let masked = true;
  function reveal() {
    if (!masked) return;
    webFrame.removeInsertedCSS(mask);
    masked = false;
  }
  const fallback = setTimeout(() => {
    reveal();
    ipcRenderer.send('xm:desktop:visible');
  }, 4000);
  window.addEventListener('DOMContentLoaded', async () => {
    try {
      document.documentElement.classList.add('xm-native');
      const page = document.getElementById('login-form') ? 'login' :
        document.querySelector('.xm-shell') ? 'workspace' : null;
      const { css, script } = await ipcRenderer.invoke('xm:desktop:prepare-layout', page);
      webFrame.insertCSS(css);
      await webFrame.executeJavaScript(script);
    } catch (error) {
      console.error('Could not apply desktop layout:', error);
    } finally {
      clearTimeout(fallback);
      reveal();
      ipcRenderer.send('xm:desktop:layout-ready');
    }
  }, { once: true });
}
