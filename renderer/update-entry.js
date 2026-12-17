(function () {
  'use strict';
  const api = window.XmDesktop?.updates;
  const controls = document.getElementById('xd-controls');
  if (!api || !controls || document.getElementById('xd-update-entry')) return;
  const entry = document.createElement('button');
  entry.id = 'xd-update-entry';
  entry.type = 'button';
  entry.textContent = 'App 更新';
  entry.setAttribute('aria-haspopup', 'dialog');
  controls.prepend(entry);
  entry.addEventListener('click', () => api.open().catch(() => {}));
  function render({status, currentVersion, update, progress}) {
    entry.textContent = status === 'ready' ? '新版已就绪' : status === 'downloading' ? '更新 ' + progress + '%' : 'App 更新';
    entry.classList.toggle('has-update', status === 'ready');
    entry.title = '当前版本 v' + currentVersion + (update ? '，新版 v' + update.version : '');
  }
  const unsubscribe = api.onState(render);
  window.addEventListener('pagehide', unsubscribe, {once:true});
  api.state().then(render).catch(() => {});
})();
