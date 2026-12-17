(function () {
  'use strict';

  const root = document.documentElement;
  const topbar = document.querySelector('.xm-topbar');
  const sidebar = document.querySelector('.xd-sidebar');
  if (!sidebar || sidebar.querySelector('.xd-character-stage')) return;

  if (topbar) {
    const heading = document.createElement('h1');
    heading.className = 'xd-home-heading';
    heading.textContent = '经营总览';
    topbar.prepend(heading);
  }

  const stage = document.createElement('div');
  stage.className = 'xd-character-stage';
  const ambient = document.createElement('span');
  ambient.className = 'xd-character-ambient';
  ambient.setAttribute('aria-hidden', 'true');

  const mascot = document.createElement('button');
  mascot.type = 'button';
  mascot.className = 'xd-scene-mascot';
  const picture = document.createElement('span');
  picture.setAttribute('aria-hidden', 'true');
  mascot.appendChild(picture);
  stage.append(ambient, mascot);
  const footer = sidebar.querySelector('.xm-menu-foot');
  if (footer) footer.before(stage);
  else sidebar.appendChild(stage);

  mascot.addEventListener('click', () => {
    if (root.dataset.xdPersonal) {
      document.dispatchEvent(new CustomEvent('xd:replay-motion'));
      return;
    }
    const greeting = activeAppearance === 'one-piece'
      ? [{ transform: 'translateY(0)' }, { transform: 'translateY(-10px) rotate(-8deg)' }, { transform: 'translateY(0)' }]
      : [{ transform: 'rotate(0)' }, { transform: 'translateY(-7px) rotate(9deg)' }, { transform: 'rotate(0)' }];
    picture.getAnimations().forEach(animation => animation.cancel());
    picture.animate(greeting, { duration: 620, easing: 'cubic-bezier(.24,.8,.31,1)' });
  });

  const glyphs = {
    '/home': ['M6 13 7.5 8c1.3-4 7.7-4 9 0l1.5 5 M6 11.5h12 M7.6 13l-2 .4C3 14 2 15.4 3.5 16.5c3.5 2.6 13.5 2.6 17 0 1.5-1.1.5-2.5-2.1-3.1l-2-.4 M8 16h8', 'M4.8 13.8 3 4l6.3 4a9 9 0 0 1 5.4 0L21 4l-1.8 9.8a7.2 7.2 0 0 1-14.4 0Z M8.5 14h1.2m4.6 0h1.2 M10.3 17c.8 1 2.6 1 3.4 0'],
    '/bound': ['M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18Z M15.8 8.2l-2 5.6-5.6 2 2-5.6z M12 3v2 M21 12h-2 M12 21v-2 M3 12h2', 'M12 3.5a8.5 8.5 0 1 1-7.9 11.6 7.2 7.2 0 0 0 9.6-9.6c-.5-.8-1.1-1.5-1.7-2Z M5.8 4v4.5 M3.5 6.2h4.6'],
    '/data': ['M4 5v14h16 M8 15v-3 M12 15V9 M16 15v-5 M20 15V5m-2 2 2-2 2 2', 'M5 19v-4a1.5 1.5 0 0 1 3 0v4 M10.5 19v-9a1.5 1.5 0 0 1 3 0v9 M16 19v-6a1.5 1.5 0 0 1 3 0v6 M3 19h18 M17 4v4 M15 6h4'],
    '/shen': ['M4 16 8 9l4 4 7-8 M14 5h5v5 M4 20h16', 'M5 16c2-4 4-6 7-5s4 0 7-5 M15 6h4v4 M5 20h14 M7 7v1 M5 8h4'],
    '/han': ['M4 5h16v6H4z M4 14h7v5H4z M14 14h6v5h-6z', 'M6 10c0-2 2-4 4-4h4a4 4 0 1 1 0 8h-3l-4 3v-4c-.7-.8-1-1.8-1-3Z M9 10h6 M10 19h7'],
    '/stores': ['M3 11h18v8H3z M3 11c0-4 3-5 6-5h6c3 0 6 1 6 5 M3 15h18 M10 11h4v5h-4z', 'M4 10h16v9H4z M3 7h18v3H3z M12 7v12 M12 7C9 7 6 6.2 6.3 4.6c.5-2.2 4.2-.1 5.7 2.4Zm0 0c3 0 6-.8 5.7-2.4-.5-2.2-4.2-.1-5.7 2.4Z'],
    '/academy': ['M5 5h12a2 2 0 0 1 2 2v13H6a2 2 0 0 1-2-2V7a2 2 0 0 1 1-2Z M4 17h15 M9 5v6l2-1 2 1V5 M9 14h6', 'M6 4h11a2 2 0 0 1 2 2v14H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M4 17h15 M8 10c0-2 2.3-2.4 3.5-.8C13 7.6 15 8 15 10c0 1.5-2.5 3-3.5 3.7C10 12.8 8 11.2 8 10Z'],
    '/agents': ['M4 16c0-2 1-3 4-3h2c0-3 1.8-5.5 4.7-5.5 3.6 0 5.3 3.2 4.3 6.5l1.8 2v2H5z M14 12.5c0-1.5 2-1.7 2-.3 0 1-1 1.8-2.2 1.8 M5 12V7 M8 12V8 M4 7h2m1 1h2', 'M12 4c1.4 4.6 3.4 6.6 8 8-4.6 1.4-6.6 3.4-8 8-1.4-4.6-3.4-6.6-8-8 4.6-1.4 6.6-3.4 8-8Z M18 4v4 M16 6h4'],
    '/work': ['M5 6h14v14H5z M8 4v4 M16 4v4 M8 13l2 2 5-5', 'M7 5h10a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z M9 5V3 M15 5V3 M8 10h8 M8 15l2 2 4-4'],
    '/meeting': ['M5 20V4h14l-2 4 2 4H5 M9 8h4', 'M6 7h12a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-4l-4 3v-3H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z M8 11h8 M8 4h8'],
    '/feedback': ['M8 4h8v5l4 4v6H4v-6l4-4z M8 7h8 M8 14h8 M8 17h4', 'M5 7h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z M4 9l8 6 8-6 M10 5c0-1.6 1.5-2 2-.9.5-1.1 2-.7 2 .9 0 1-1.2 1.9-2 2.4-.8-.5-2-1.4-2-2.4Z'],
    '/releases': ['M5 12v8h14v-8 M8 8l4-4 4 4 M12 4v11', 'M5 14v3a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3v-3 M8 9l4-4 4 4 M12 5v10'],
    '/people': ['M9 5h3v4H9z M4 19v-4l2-3h9l2 3v4z M16 6h3v4h-3 M18 13h1l2 3v3', 'M9 4a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z M4 19v-2a5 5 0 0 1 10 0v2z M16 5a2.5 2.5 0 0 1 0 5 M17 13a4 4 0 0 1 3 4v2h-2'],
    '/hr': ['M5 4h14v16H5z M9 4v4h6V4 M9 12h6 M9 16h4', 'M8 5h8a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Z M10 4h4v4h-4z M9 13c0-2 2-2 3-.5 1-1.5 3-1.5 3 .5 0 1.4-2 2.6-3 3.4-1-.8-3-2-3-3.4Z'],
    '/me': ['M9 4h6v6H9z M5 20v-4l4-3h6l4 3v4z', 'M12 4a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Z M6 19v-1a6 5 0 0 1 12 0v1z'],
    logout: ['M11 4H5v16h6 M14 8l4 4-4 4 M9 12h10', 'M11 5H8a3 3 0 0 0-3 3v8a3 3 0 0 0 3 3h3 M15 8l4 4-4 4 M10 12h9'],
  };

  const personalIcons = new Map(window.XdThemeEngine.themes.filter(theme => theme.icons).map(theme => [theme.id, theme.icons]));

  function syncIcons(appearance) {
    if (!sidebar || !appearance) return;
    for (const item of sidebar.querySelectorAll('.xm-menu-item:not(.xm-menu-child)')) {
      const href = item.dataset.href || item.getAttribute('href') || item.closest('[data-xm-group]')?.dataset.xmGroup;
      const key = item.classList.contains('xm-logout') ? 'logout' : href?.match(/^\/[^/?#]+/)?.[0];
      const paths = glyphs[key];
      const path = personalIcons.get(appearance)?.[key] || paths?.[appearance === 'kuromi' || appearance === 'ribbon' || appearance === 'glass' ? 1 : 0];
      if (!path) continue;
      let themed = item.querySelector(':scope > .xd-theme-icon');
      if (themed?.dataset.skin === appearance) continue;
      if (!themed) {
        themed = document.createElement('i');
        themed.className = 'xm-ico xd-theme-icon';
        themed.setAttribute('aria-hidden', 'true');
        item.prepend(themed);
      }
      themed.dataset.skin = appearance;
      themed.dataset.destination = key;
      themed.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" ' +
        'stroke-linejoin="round"><path d="' + path + '"/></svg>';
    }
  }

  let activeAppearance;

  function syncAppearance() {
    const appearance = root.dataset.xdAppearance;
    if (activeAppearance !== appearance) {
      activeAppearance = appearance;
      syncIcons(appearance);
      const name = appearance === 'kuromi' ? '库洛米' : '路飞';
      mascot.title = personalIcons.has(appearance) ? '播放动效' : name;
      mascot.setAttribute('aria-label', personalIcons.has(appearance) ? '播放动效' : '和' + name + '打招呼');
    }
    mascot.disabled = root.dataset.xdMotion === 'off' || root.dataset.xdEconomy === 'on';
    if (mascot.disabled) picture.getAnimations().forEach(animation => animation.cancel());
  }

  new MutationObserver(() => syncIcons(activeAppearance)).observe(sidebar, { childList: true, subtree: true });
  new MutationObserver(syncAppearance).observe(root, {
    attributes: true, attributeFilter: ['data-xd-appearance', 'data-xd-motion', 'data-xd-economy'],
  });
  syncAppearance();
})();
