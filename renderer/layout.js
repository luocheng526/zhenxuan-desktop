(function () {
  'use strict';
  if (!window.XmDesktop || document.getElementById('xd-table-nav')) return;
  const workspace = document.querySelector('.xm-workspace');
  if (!workspace) return;
  const root = document.documentElement;
  const entries = new Map();
  const keyboardHosts = new WeakSet();
  let scheduled = false, discoverNeeded = true, widthsNeeded = true, positionNeeded = true;
  let active, pane, activeScrollTop;
  let wide = [];
  const nav = document.createElement('div');
  nav.id = 'xd-table-nav'; nav.className = 'xd-table-nav'; nav.hidden = true;
  nav.setAttribute('role', 'group'); nav.setAttribute('aria-label', '表格横向浏览');
  const label = document.createElement('span'); label.className = 'xd-table-nav-label';
  const range = document.createElement('input'); range.type = 'range'; range.min = '0'; range.step = '1';
  range.setAttribute('aria-label', '表格横向位置');
  function scrollTo(left) { if (active) { active.host.scrollLeft = left; schedule(false); } }
  function action(name, text, run) {
    const b = document.createElement('button'); b.type = 'button'; b.title = name;
    b.setAttribute('aria-label', name); b.textContent = text; b.addEventListener('click', run); return b;
  }
  const first = action('查看最左列', '«', () => scrollTo(0));
  const prev = action('向左查看列', '‹', () => { if (active) scrollTo(active.host.scrollLeft - active.width * .7); });
  const next = action('向右查看列', '›', () => { if (active) scrollTo(active.host.scrollLeft + active.width * .7); });
  const last = action('查看最右列', '»', () => { if (active) scrollTo(active.max); });
  range.addEventListener('input', () => scrollTo(Number(range.value)));
  nav.append(label, first, prev, range, next, last); document.body.appendChild(nav);
  const resize = new ResizeObserver(() => refreshTables());
  resize.observe(workspace);
  const liveWidths = { rank:44, shop:164, feeWarn:94, feeGoal:124, liveAt:144, liveOn:90 };
  function fitLiveTable(table) {
    if (!table.closest('.xm-hm-live')) return;
    // A user-resized table has explicit min/max widths. Respect that preference.
    if (table.style.maxWidth) { table.classList.remove('xd-fit-table'); return; }
    const heads = [...table.querySelectorAll('thead th[data-live-col]')];
    const cols = [...table.querySelectorAll('colgroup col')];
    if (!heads.length || heads.length !== cols.length) return;
    let min = 0;
    heads.forEach((head, i) => {
      const width = liveWidths[head.dataset.liveCol] || 82;
      min += width; cols[i].style.setProperty('--xd-col-width', width + 'px');
    });
    table.style.setProperty('--xd-table-min', min + 'px'); table.classList.add('xd-fit-table');
  }
  function discover() {
    for (const [table, entry] of entries) {
      if (workspace.contains(table) && entry.host === table.parentElement) continue;
      resize.unobserve(table);
      entry.manual.disconnect();
      entries.delete(table);
      if (![...entries.values()].some(other => other.host === entry.host)) resize.unobserve(entry.host);
    }
    pane?.querySelectorAll('table').forEach(table => {
      if (table.closest('table table') || table.getAttribute('role') === 'presentation') return;
      fitLiveTable(table);
      if (entries.has(table)) return;
      let host = table.parentElement;
      // Reuse dedicated existing containers so module listeners and selectors keep working.
      if (!host.matches('.xm-hm-panel,.org-table-wrap,.wc-table-wrap,.xm-ui-table-wrap,.bd-table-wrap,.table-wrap,.table-wrapper,.xd-table-viewport') &&
          !(host.children.length === 1 && host.tagName === 'DIV')) {
        host = document.createElement('div'); host.className = 'xd-table-wrapper';
        table.before(host); host.appendChild(table);
      }
      host.classList.add('xd-table-viewport');
      if (!host.hasAttribute('tabindex')) host.tabIndex = 0;
      if (!host.hasAttribute('role')) host.setAttribute('role', 'region');
      if (!host.hasAttribute('aria-label')) host.setAttribute('aria-label', '数据表格，可左右滚动查看全部列');
      if (!keyboardHosts.has(host)) {
        host.addEventListener('keydown', event => {
          if (event.target !== host) return;
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault(); host.scrollLeft += event.key === 'ArrowLeft' ? -100 : 100;
          }
        });
        keyboardHosts.add(host);
      }
      const manual = new MutationObserver(() => {
        if (table.style.maxWidth && table.classList.contains('xd-fit-table')) table.classList.remove('xd-fit-table');
        refreshTables();
      });
      manual.observe(table, {attributes:true, attributeFilter:['style']});
      entries.set(table, {table, host, manual}); resize.observe(host); resize.observe(table);
    });
  }
  const modalSelector = 'dialog,.org-modal,.work-modal';
  const shownModals = 'dialog[open],.org-modal.show,.work-modal:not([hidden])';

  function hideNav() {
    active = null;
    if (!nav.hidden) nav.hidden = true;
  }

  function measureTables() {
    const shown = workspace.querySelector('.xm-pane.is-active') || document.getElementById('xm-content');
    if (shown !== pane) { pane = shown; discoverNeeded = true; }
    if (discoverNeeded) { discoverNeeded = false; discover(); }
    if (pane && !pane.hasAttribute('tabindex')) pane.tabIndex = 0;

    wide = [];
    for (const { table, host } of entries.values()) {
      if (!pane?.contains(table)) continue;
      const width = host.clientWidth;
      const max = host.scrollWidth - width;
      if (width > 0 && max > 2) wide.push({ table, host, width, max });
    }
    root.classList.toggle('xd-has-wide-table', wide.length > 0);
  }

  function updatePosition() {
    if (!wide.length) { hideNav(); return; }
    const bounds = pane.getBoundingClientRect();
    let best = null, score = 0;
    for (const entry of wide) {
      const rect = entry.table.getBoundingClientRect();
      const visible = Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top);
      if (visible > score) { best = entry; score = visible; }
    }

    if (score < 24 || [...document.querySelectorAll(shownModals)]
      .some(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')) {
      hideNav();
      return;
    }

    active = best;
    activeScrollTop = best.host.scrollTop;
    const left = Math.max(bounds.left, 8);
    nav.style.left = left + 'px';
    nav.style.top = (bounds.bottom + 4) + 'px';
    nav.style.width = Math.max(0, Math.min(bounds.right, innerWidth - 8) - left) + 'px';
    if (nav.hidden) nav.hidden = false;
  }

  function updateRange() {
    if (!active) return;
    const { host, max } = active;
    const left = Math.max(0, Math.min(max, host.scrollLeft));
    const atStart = left <= 1;
    const atEnd = left >= max - 1;
    const position = atStart ? '已到最左侧' : atEnd ? '已到最右侧' : '横向位置 ' + Math.round(left / max * 100) + '%';
    const text = atStart ? '右侧还有列 · 拖动查看' : atEnd ? '已到最右侧' : '左右拖动查看全部列';
    if (range.max !== String(max)) range.max = String(max);
    if (range.valueAsNumber !== Math.round(left)) range.value = String(left);
    if (range.getAttribute('aria-valuetext') !== position) range.setAttribute('aria-valuetext', position);
    if (first.disabled !== atStart) first.disabled = prev.disabled = atStart;
    if (last.disabled !== atEnd) last.disabled = next.disabled = atEnd;
    if (label.textContent !== text) label.textContent = text;
  }

  function schedule(reposition = true) {
    if (reposition) positionNeeded = true;
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      if (widthsNeeded) { widthsNeeded = false; measureTables(); }
      if (positionNeeded) { positionNeeded = false; updatePosition(); }
      updateRange();
    });
  }

  function refreshTables(discoverMore = false) {
    if (discoverMore) discoverNeeded = true;
    widthsNeeded = true;
    schedule();
  }

  function hasContent(node, selector) {
    return node.nodeType === Node.ELEMENT_NODE && (node.matches(selector) || !!node.querySelector(selector));
  }
  // A row refresh can resize a table, but only a new table or changed headers need discovery.
  new MutationObserver(mutations => {
    for (const mutation of mutations) {
      const target = mutation.target;
      if (target === workspace || target.matches('.xm-pane')) refreshTables();
      if (!pane?.contains(target)) continue;

      if (mutation.type === 'childList') {
        const changed = [...mutation.addedNodes, ...mutation.removedNodes];
        const owner = target.closest('table');
        const tableChanged = owner
          ? changed.some(node => hasContent(node, 'thead,colgroup,th,col'))
          : changed.some(node => hasContent(node, 'table'));
        if (tableChanged) refreshTables(true);
        else if (entries.has(owner)) refreshTables();
        else if (changed.some(node => hasContent(node, modalSelector))) schedule();
      } else if (target.matches(modalSelector)) {
        schedule();
      } else if (target.matches('table,.xd-table-viewport') || entries.has(target.closest('table')) ||
          [...entries.keys()].some(table => target.contains(table))) {
        refreshTables();
      }
    }
  }).observe(workspace, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class', 'open'] });

  document.addEventListener('toggle', event => {
    if (event.target instanceof HTMLElement && event.target.matches('dialog') && wide.length) schedule();
  }, true);
  document.addEventListener('scroll', event => {
    if (!wide.length) return;
    const target = event.target;
    if (target === active?.host && target.scrollTop === activeScrollTop) {
      // Horizontal scrolling only changes the slider's position.
      schedule(false);
    } else if (target === document || wide.some(({ table }) => target.contains(table))) {
      schedule();
    }
  }, { capture: true, passive: true });
  window.addEventListener('resize', () => refreshTables());
  window.addEventListener('popstate', () => refreshTables(true));
  refreshTables(true);
})();
