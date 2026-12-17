
(function () {
  'use strict';

  const engine = window.XdThemeEngine;
  const root = document.documentElement;
  const main = document.querySelector('.xm-main');
  const workspace = main?.querySelector('.xm-workspace');
  const particles = new Set();
  const clicks = new Set();
  let activePane;
  let waiting = false;
  let wasTheme = engine.current();
  const active = () => !!root.dataset.xdAppearance && root.dataset.xdMotion !== 'off' && !document.hidden;
  const decorated = () => root.dataset.xdDecor !== 'off' && !engine.economy();
  const motionStrength = () => root.dataset.xdPersonal
    ? Math.max(.15, Number(root.style.getPropertyValue('--xd-motion-strength'))) : .72;
  const success = '#people-save-toast, .wc-toast:not(.error), .xm-ui-toast.is-success, .xm-toast.success, [role="status"][data-type="success"]';
  const decorations = {
    'one-piece': { click: ['wave', 'coin', 'wave'], success: ['coin', 'wave', 'coin', 'wave'], distance: 50 },
    kuromi: { click: ['star', 'heart', 'star'], success: ['heart', 'star', 'heart', 'star'], distance: 54 },
    plus: { click: ['✦', '+', '✧', '+'], success: ['✧', '✦', '+', '✧'], distance: 40 },
    noir: { click: ['✦', '·', '✧', '·'], success: ['✧', '✦', '◆', '·'], distance: 40 },
    shinobi: { click: ['✦', '·', '✦', '·'], success: ['完成', '✦', '·'], distance: 47 },
    glass: { click: ['·', '◌', '·', '◌'], success: ['✓', '·', '◌'], distance: 39 },
    ribbon: { click: ['♡', '✧', '♡', '·'], success: ['♥', '✦', '♡', '✧', '♥'], distance: 56 },
  };

  function clear(effect) {
    particles.delete(effect);
    clicks.delete(effect);
    if (!effect.parentNode) return;
    effect.getAnimations({ subtree: true }).forEach(item => item.cancel());
    effect.remove();
  }

  function burst(target, x, y, completed = false) {
    const skin = decorations[engine.current()];
    if (!skin || document.hidden) return;
    const full = active() && decorated();
    if (completed && (!full || particles.size >= 9)) return;
    // A new press always wins over the oldest one, never over a page transition.
    if (!completed && clicks.size >= 8) clear(clicks.values().next().value);
    const layer = target?.closest?.('dialog[open], [popover]:popover-open');
    const burst = document.createElement('span');
    burst.className = 'xd-theme-burst';
    burst.classList.toggle('is-complete', completed);
    burst.classList.toggle('is-contact', !full);
    burst.setAttribute('aria-hidden', 'true');
    burst.inert = true;
    if (layer) burst.setAttribute('popover', 'manual');
    burst.style.left = x + 'px';
    burst.style.top = y + 'px';
    (layer || document.body).appendChild(burst);
    if (layer) burst.showPopover();
    (completed ? particles : clicks).add(burst);
    if (!full) {
      // Preserve contact feedback without motion, particles or looping effects.
      setTimeout(() => clear(burst), 160);
      return;
    }

    const immersive = root.dataset.xdParticles === 'on';
    const symbols = completed ? skin.success : immersive || !root.dataset.xdPersonal ? skin.click : [];
    const ripple = document.createElement('b');
    burst.appendChild(ripple);
    const strength = motionStrength();
    const animations = symbols.map((character, index) => {
      const glyph = document.createElement('i');
      if (!root.dataset.xdPersonal) {
        glyph.className = 'xd-click-particle';
        glyph.dataset.shape = character;
        glyph.style.setProperty('--xd-particle-size', '18px');
      } else glyph.textContent = character;
      if (character === '完成') glyph.className = 'xd-theme-stamp';
      burst.appendChild(glyph);
      const sweep = (index - (symbols.length - 1) / 2) * 22 * strength;
      const distance = (skin.distance - index * 6) * strength;
      const travel = y < distance && !completed ? distance : -distance;
      return glyph.animate([
        { opacity: 0, transform: 'translate(-50%, -28%) scale(.65)' },
        { opacity: 1, offset: .27 },
        { opacity: 0, transform: 'translate(calc(-50% + ' + sweep + 'px),' + travel + 'px) scale(1.1)' },
      ], { duration: completed ? 740 : 510, easing: 'cubic-bezier(.18,.73,.33,1)' });
    });
    animations.push(ripple.animate([
      { transform: 'translate(-50%, -50%) scale(.24)', opacity: .7 },
      { opacity: .95, offset: .15 },
      { transform: 'translate(-50%, -50%) scale(' + (.72 + strength * .68) + ') rotate(' +
        (root.dataset.xdPersonal === 'shinobi' ? 300 : 0) + 'deg)', opacity: 0 },
    ], { duration: completed ? 740 : immersive ? 530 : 380, easing: 'ease-out' }));
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => clear(burst));
  }

  function confirmEffect(element) {
    const rect = element?.getBoundingClientRect();
    if (rect?.width) burst(element, rect.left + rect.width / 2, rect.top + 8, true);
  }

  let tabLight;
  function accentTab() {
    tabLight?.cancel();
    const tab = main?.querySelector('.xm-tab.is-active');
    if (!tab) return;
    const { left, bottom, width } = tab.getBoundingClientRect();
    if (!width) return;
    const line = document.createElement('span');
    line.className = 'xd-tab-glint';
    line.setAttribute('aria-hidden', 'true');
    Object.assign(line.style, { left: left + 'px', top: (bottom - 2) + 'px', width: width + 'px' });
    document.body.appendChild(line);
    const travel = root.dataset.xdPersonal === 'shinobi' || root.dataset.xdAppearance === 'one-piece';
    tabLight = line.animate([
      { opacity: 0, transform: 'scaleX(.1)', transformOrigin: travel ? 'left' : 'center' },
      { opacity: 1, transform: 'scaleX(1)', offset: .42 },
      { opacity: 0, transform: 'scaleX(.35)', transformOrigin: travel ? 'right' : 'center' },
    ], { duration: 260 + motionStrength() * 240, easing: 'ease-out' });
    tabLight.onfinish = tabLight.oncancel = () => line.remove();
  }

  function animatePane() {
    const pane = workspace?.querySelector('.xm-pane.is-active');
    if (activePane === pane || !pane) return;
    const existingPane = activePane;
    activePane = pane;
    existingPane?.classList.remove('xd-route-enter');
    if (!existingPane || !active() || !decorated()) return;
    accentTab();
    if (!root.dataset.xdPersonal) return;
    pane.classList.add('xd-route-enter');
  }

  if (workspace) {
    function clearEntrance(event) {
      if (event.target.matches('.xm-pane.xd-route-enter')) event.target.classList.remove('xd-route-enter');
    }
    workspace.addEventListener('animationend', clearEntrance);
    workspace.addEventListener('animationcancel', clearEntrance);
    const footer = document.createElement('footer');
    footer.className = 'xd-theme-status';
    footer.innerHTML = '<span></span><span></span>';
    main.appendChild(footer);

    function updateConnection() {
      footer.toggleAttribute('data-offline', !navigator.onLine);
      footer.firstElementChild.textContent = navigator.onLine ? '在线' : '离线';
    }

    let lastLabel;
    function labels() {
      const theme = engine.themes.find(item => item.id === engine.current());
      if (!theme?.light) return;
      const label = theme.name + ' · ' + engine.model.modes[engine.getProfile(theme.id).mode].name;
      if (lastLabel === label) return;
      lastLabel = label;
      footer.lastElementChild.textContent = label;
    }
    window.addEventListener('online', updateConnection);
    window.addEventListener('offline', updateConnection);
    updateConnection();
    labels();
    engine.subscribe(labels);
    const observer = new MutationObserver(records => {
      if (!records.some(record => record.target === workspace ||
        (record.target instanceof HTMLElement && record.target.classList.contains('xm-pane')))) return;
      if (waiting) return;
      waiting = true;
      requestAnimationFrame(() => { waiting = false; animatePane(); });
    });
    observer.observe(workspace, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-xm-href'] });
    animatePane();
  }

  // Some modules update the text and visibility of the same toast on every save.
  const bodyObserver = new MutationObserver(records => {
    if (!active() || !decorated()) return;
    const candidates = new Set();
    for (const record of records) {
      if (record.target.matches(success)) candidates.add(record.target);
      for (const node of record.addedNodes) {
        if (node instanceof HTMLElement && node.matches(success)) candidates.add(node);
      }
    }
    for (const node of candidates) {
      if (node.isConnected && !node.hidden && node.textContent.trim() && !node.closest('[hidden], .xm-pane:not(.is-active)')) {
        confirmEffect(node);
      }
    }
  });
  bodyObserver.observe(document.body, { childList: true, subtree: true });

  // Animate a separate, non-interactive layer. Never rescale the dashboard or its charts.
  function replay() {
    if (!active() || !decorated() || !workspace) return;
    const old = workspace.querySelector('.xd-theme-shift');
    if (old) clear(old);
    const scene = document.createElement('span');
    scene.className = 'xd-theme-shift';
    scene.setAttribute('aria-hidden', 'true');
    const immersive = root.dataset.xdParticles === 'on';
    const count = immersive ? 8 : 4;
    const strength = motionStrength();
    const duration = engine.sceneDuration();
    scene.style.setProperty('--scene-time', duration + 'ms');
    scene.style.opacity = .4 + strength * .58;
    if (!root.dataset.xdPersonal) {
      // Legacy workspaces have no positioned parent. Keep their original layout intact.
      const box = workspace.getBoundingClientRect();
      Object.assign(scene.style, { position: 'fixed', left: box.left + 'px', top: box.top + 'px',
        width: box.width + 'px', height: box.height + 'px' });
    }
    const focus = document.createElement('span');
    focus.className = 'xd-scene-focus';
    scene.appendChild(focus);
    const motes = document.createElement('span');
    motes.className = 'xd-scene-motes';
    scene.appendChild(motes);
    for (let i = 0; i < count; i++) {
      const fleck = document.createElement('span');
      fleck.className = 'xd-scene-fleck';
      // Keep the center of the workspace clear for figures and controls.
      const offset = Math.floor(i / 2);
      if (offset % 2 === 0) {
        fleck.style.left = (i % 2 ? 97 : 1) + '%';
        fleck.style.top = (24 + offset * 18) + '%';
      } else {
        fleck.style.left = (i % 2 ? 56 + offset * 5 : 40 - offset * 5) + '%';
        fleck.style.top = (offset === 1 ? 9 : 14) + '%';
      }
      fleck.style.setProperty('--side', i % 2 ? -1 : 1);
      fleck.style.setProperty('--size', 15 + (i * 11 % 18) + 'px');
      // Let the trailing particles arrive in waves and finish with the focal effect.
      const phase = (i * 3 % count) / (count - 1);
      fleck.style.animationDelay = Math.round(duration * .24 * phase) + 'ms';
      fleck.style.animationDuration = Math.round(duration * .76) + 'ms';
      motes.appendChild(fleck);
    }
    workspace.appendChild(scene);
    particles.add(scene);
    const animations = scene.getAnimations({ subtree: true });
    void Promise.allSettled(animations.map(item => item.finished)).then(() => clear(scene));
  }

  // Audition real feedback without running a business action or faking a successful save.
  let sampleTimer;
  function stopSample() {
    clearTimeout(sampleTimer);
    center?.querySelector('.xd-motion-sample')?.remove();
  }
  document.addEventListener('xd:sample-motion', event => {
    if (!active() || !decorated() || !center.open) return;
    const control = event.target;
    stopSample();
    if (control.dataset.action === 'sample-load') {
      const mark = document.createElement('span');
      mark.className = 'xd-motion-sample';
      mark.setAttribute('aria-hidden', 'true');
      control.appendChild(mark);
      sampleTimer = setTimeout(stopSample, 1800);
    } else {
      const rect = control.getBoundingClientRect();
      burst(control, rect.left + rect.width / 2, rect.top + rect.height / 2, control.dataset.action === 'sample-success');
    }
  });

  document.addEventListener('xd:replay-motion', replay);
  const center = document.querySelector('#xd-theme-center');
  let pendingEntrance = false;
  center?.addEventListener('close', () => {
    stopSample();
    if (pendingEntrance && !center.open && !workspace?.querySelector('.xd-theme-shift')) replay();
    pendingEntrance = false;
  });
  let litCard;
  let lightFrame;
  function resetLight() {
    cancelAnimationFrame(lightFrame);
    litCard?.style.removeProperty('--light-x');
    litCard?.style.removeProperty('--light-y');
    litCard = null;
  }
  document.addEventListener('pointermove', event => {
    if (!['glass', 'noir'].includes(root.dataset.xdPersonal) || !active() || !decorated()) return;
    const card = event.target.closest('.xm-hm-chart, .xm-hm-card, .wc-card, .xm-ui-card');
    if (litCard && litCard !== card) resetLight();
    if (!card) return;
    litCard = card;
    cancelAnimationFrame(lightFrame);
    lightFrame = requestAnimationFrame(() => {
      const bounds = card.getBoundingClientRect();
      card.style.setProperty('--light-x', (event.clientX - bounds.left) + 'px');
      card.style.setProperty('--light-y', (event.clientY - bounds.top) + 'px');
    });
  }, { passive:true });
  document.addEventListener('pointerleave', resetLight);
  engine.subscribe(resetLight);

  const drift = document.createElement('div');
  drift.className = 'xd-theme-drift';
  drift.setAttribute('aria-hidden','true');
  if (workspace) {
    for (let index = 0; index < 10; index++) {
      const mote = document.createElement('i');
      mote.style.left = index % 2 ? 'calc(100% - 23px)' : '-2px';
      mote.style.animationDelay = (-index * 2.3) + 's';
      mote.style.animationDuration = (9 + (index * 7 % 6)) + 's';
      drift.appendChild(mote);
    }
    // Keep the continuous background independent of one-shot transitions and their cleanup.
    const ambient = document.createElement('div');
    ambient.className = 'xd-ambient';
    ambient.setAttribute('aria-hidden', 'true');
    const focus = document.createElement('span');
    focus.className = 'xd-ambient-focus';
    ambient.appendChild(focus);
    for (let i = 0; i < 8; i++) {
      const fleck = document.createElement('span');
      fleck.className = 'xd-ambient-fleck';
      fleck.style.left = (20 + 8 * i) + '%';
      fleck.style.top = (34 + i * 17 % 28) + '%';
      fleck.style.setProperty('--side', i % 2 ? -1 : 1);
      fleck.style.setProperty('--size', (14 + i * 7 % 13) + 'px');
      // Stagger phases from the first frame, including when a hidden window returns.
      fleck.style.animationDelay = -(i * 3 % 8 + .5) * .875 + 's';
      ambient.appendChild(fleck);
    }
    workspace.append(ambient, drift);
  }

  function transitions() {
    const theme = engine.current();
    if (wasTheme !== theme || !active() || !decorated()) {
      for (const effect of clicks) clear(effect);
      activePane?.classList.remove('xd-route-enter');
      tabLight?.cancel();
      stopSample();
      for (const effect of particles) clear(effect);
    }
    if (wasTheme === theme) return;
    wasTheme = theme;
    pendingEntrance = !!center?.open;
    if (!pendingEntrance) replay();
  }
  engine.subscribe(transitions);
  document.addEventListener('xd:theme-success', event => {
    confirmEffect(event.target.open ? event.target.querySelector('.xd-tc-footer') : main?.querySelector('.xm-tab.is-active'));
  });
  // Capture before a module can stop propagation or replace its content.
  // Pointer events also cover disabled controls without replaying keyboard/label clicks.
  window.addEventListener('pointerdown', event => {
    if (!root.dataset.xdAppearance || !event.isTrusted || event.button < 0 || event.button > 2) return;
    burst(event.target, event.clientX, event.clientY);
  }, { capture: true, passive: true });

  const controls = document.querySelector('.xd-controls');
  const tooltip = document.createElement('div');
  tooltip.className = 'xd-hover-tip';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.setAttribute('popover', 'manual');
  document.body.appendChild(tooltip);
  let tipTimer;
  let tipTarget;
  let savedTitle;

  function hideTooltip() {
    clearTimeout(tipTimer);
    if (tooltip.matches(':popover-open')) tooltip.hidePopover();
    if (tipTarget && !tipTarget.hasAttribute('title') && savedTitle) tipTarget.title = savedTitle;
    tipTarget = undefined;
  }

  function suggestTooltip(event) {
    const target = event.target.closest('button[aria-label]');
    if (!target || !root.dataset.xdPersonal || target === tipTarget) return;
    hideTooltip();
    tipTarget = target;
    savedTitle = target.title;
    target.removeAttribute('title');
    tipTimer = setTimeout(() => {
      if (!root.dataset.xdPersonal || document.hidden || document.querySelector('#xd-theme-center[open]')) return;
      const bounds = target.getBoundingClientRect();
      tooltip.textContent = target.getAttribute('aria-label');
      tooltip.showPopover();
      tooltip.style.left = Math.max(4, Math.min(bounds.right - tooltip.offsetWidth, innerWidth - tooltip.offsetWidth - 4)) + 'px';
      tooltip.style.top = (bounds.bottom + 7) + 'px';
    }, 380);
  }
  controls?.addEventListener('pointerover', suggestTooltip);
  controls?.addEventListener('pointerout', event => { if (tipTarget && !tipTarget.contains(event.relatedTarget)) hideTooltip(); });
  controls?.addEventListener('focusin', event => { if (event.target.matches(':focus-visible')) suggestTooltip(event); });
  controls?.addEventListener('focusout', hideTooltip);
  controls?.addEventListener('click', hideTooltip);
  document.addEventListener('visibilitychange', hideTooltip);
  engine.subscribe(() => { if (!root.dataset.xdPersonal) hideTooltip(); });

  const menu = document.createElement('div');
  menu.id = 'xd-edit-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', '文本操作');
  menu.setAttribute('popover', '');
  const editCommands = [
    ['undo', '撤销'], ['redo', '重做'], ['cut', '剪切'], ['copy', '复制'], ['selectAll', '全选'],
  ];
  let editTarget;
  for (const [command, label] of editCommands) {
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.textContent = label;
    item.addEventListener('click', () => {
      menu.hidePopover();
      editTarget?.focus({ preventScroll: true });
      document.execCommand(command);
    });
    menu.appendChild(item);
  }
  document.body.appendChild(menu);
  document.addEventListener('contextmenu', event => {
    if (!root.dataset.xdPersonal || event.defaultPrevented) return;
    const target = event.target.closest('input:is([type="text"],[type="search"],[type="email"],[type="url"],[type="tel"],:not([type])), textarea, [contenteditable="true"]');
    if (!target || target.disabled) return;
    event.preventDefault();
    editTarget = target;
    (target.closest('dialog[open]') || document.body).appendChild(menu);
    target.focus({ preventScroll: true });
    const selected = (target.selectionEnd > target.selectionStart) || !!window.getSelection()?.toString();
    for (const [index, [command]] of editCommands.entries()) {
      menu.children[index].disabled = command === 'copy' ? !selected : command === 'cut'
        ? !selected || target.readOnly : command !== 'selectAll' && !document.queryCommandEnabled(command);
    }
    menu.showPopover();
    const rect = target.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min((event.clientX || rect.left) + 2, innerWidth - menu.offsetWidth - 4)) + 'px';
    menu.style.top = Math.max(4, Math.min((event.clientY || rect.bottom) + 3, innerHeight - menu.offsetHeight - 4)) + 'px';
    menu.querySelector('button:not(:disabled)').focus({ preventScroll: true });
  });
  menu.addEventListener('keydown', event => {
    const items = [...menu.querySelectorAll('button:not(:disabled)')];
    if (event.key === 'Escape') {
      event.preventDefault();
      menu.hidePopover();
      editTarget?.focus();
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const index = items.indexOf(document.activeElement);
      if (event.key === 'Home') items[0]?.focus();
      else if (event.key === 'End') items.at(-1)?.focus();
      else items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    }
  });
})();
