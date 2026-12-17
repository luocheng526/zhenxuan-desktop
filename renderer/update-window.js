const api = window.versionUpdates;
const byId = id => document.getElementById(id);
const primary = byId('primary'), later = byId('later'), secondary = byId('secondary');
const notesToggle = byId('notes-toggle'), notesScroll = byId('notes-scroll');
const sweep = byId('update-sweep');
const chrome = new URLSearchParams(location.search).get('chrome');
const windowClose = byId('window-close');
byId('window-bar').hidden = !['overlay', 'mac'].includes(chrome);
windowClose.hidden = chrome !== 'mac';

const headings = {
  idle: '版本更新', checking: '正在检查版本', current: '已是最新版本', available: '发现新版本',
  downloading: '正在准备新版', ready: '新版已就绪', installing: '正在更新',
  error: '更新暂未完成', unsupported: '版本更新',
};
const descriptions = {
  idle: '可以检查是否有新版本。', checking: '正在读取版本清单…', current: '可以继续使用当前版本。',
  available: '可以下载更新包。', downloading: '下载完成后会校验安装包。', ready: '安装包已校验',
  installing: '安装结束后将自动重新打开 App。', unsupported: '当前平台暂不支持应用内更新。',
};

const stepLabels = { waiting: '待开始', done: '已完成', active: '进行中', paused: '已暂停' };
function renderStep(id, state) {
  const step = byId(id);
  step.dataset.step = state;
  step.querySelector('.step-state').textContent = stepLabels[state];
  if (state === 'active') step.setAttribute('aria-current', 'step');
  else step.removeAttribute('aria-current');
}

let action;
let requestPending = false;
let visibleNotes = '';
let wasTransferring = false;

function showNotes(expanded) {
  notesScroll.hidden = !expanded;
  notesToggle.setAttribute('aria-expanded', String(expanded));
  notesToggle.textContent = expanded ? '收起' : '展开';
}

function render(state) {
  if (!state) return;
  const {status, currentVersion, update, supported, progress, message} = state;
  const downloading = status === 'downloading';
  const installing = status === 'installing';
  const paused = status === 'error' && state.resumable;
  const showTransfer = downloading || paused;
  const showProgress = showTransfer || installing;
  document.body.dataset.status = status;
  sweep.hidden = !downloading && !installing;
  if (showProgress) document.body.dataset.progress = paused ? 'paused' : 'active';
  else delete document.body.dataset.progress;

  byId('current-version').textContent = 'v' + currentVersion;
  byId('headline').textContent = headings[status] || headings.idle;
  byId('next-arrow').hidden = byId('next-version-chip').hidden = !update;
  byId('next-version').textContent = update ? 'v' + update.version : '';
  const notes = update?.notes || [];
  const noteKey = JSON.stringify(notes);
  if (noteKey !== visibleNotes) {
    visibleNotes = noteKey;
    byId('notes').replaceChildren(...notes.map(note => {
      const line = document.createElement('li');
      line.textContent = note;
      return line;
    }));
  }
  byId('no-notes').hidden = notes.length > 0;
  byId('no-notes').textContent = update ? '此版本没有附加说明。' : '获取新版后，这里会显示更新说明。';
  byId('notes-section').hidden = installing || (showTransfer && !notes.length);
  notesToggle.hidden = !showTransfer;
  if (wasTransferring !== showTransfer) showNotes(!showTransfer);
  wasTransferring = showTransfer;
  byId('progress-section').hidden = !showProgress;
  byId('progress').hidden = byId('percent').hidden = !showTransfer;
  if (showTransfer) {
    byId('progress').value = progress || 0;
    byId('percent').textContent = (progress || 0) + '%';
  }
  if (showProgress) {
    renderStep('step-package', installing ? 'done' : paused ? 'paused' : 'active');
    renderStep('step-install', installing ? 'active' : 'waiting');
    renderStep('step-reopen', 'waiting');
  }
  const preparingDifference = downloading && state.downloadMode === 'differential';
  const downloadingHint = downloading && state.recovering ? '正在切换下载连接，稍后会重新校验安装包…' :
    downloading && state.retrying ? '连接不稳定，正在自动重试…' :
    preparingDifference ? '正在复用已有文件，仅下载有变化的部分。' : descriptions[status];
  byId('status').textContent = message || downloadingHint || '请稍后重试。';
  byId('status').toggleAttribute('data-verified', status === 'ready' && !message);
  byId('save-hint').hidden = status !== 'ready';
  later.textContent = update ? '稍后' : '关闭';
  later.hidden = later.disabled = windowClose.disabled = installing;
  secondary.hidden = !downloading;
  action = status === 'ready' ? 'install' : update && ['available','error'].includes(status) ? 'download' : 'check';
  primary.hidden = !supported || ['checking','downloading','installing'].includes(status);
  primary.disabled = requestPending;
  const downloadLabel = state.resumable ? '继续下载' : status === 'error' ? '重新下载' : '下载新版';
  primary.textContent = action === 'install' ? '更新并重启' : action === 'download' ? downloadLabel : '检查更新';
}

async function send(command) {
  if (command === 'close') {
    await api.invoke(command).catch(() => {});
    return;
  }
  requestPending = true;
  primary.disabled = true;
  try { render(await api.invoke(command)); }
  catch { byId('status').textContent = '暂时无法完成，请重试。'; }
  finally { requestPending = false; primary.disabled = false; }
}

primary.addEventListener('click', () => send(action));
later.addEventListener('click', () => send('close'));
windowClose.addEventListener('click', () => send('close'));
secondary.addEventListener('click', () => send('cancel'));
notesToggle.addEventListener('click', () => showNotes(notesScroll.hidden));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !later.disabled) send('close');
});
api.onState(render);
send('state');
