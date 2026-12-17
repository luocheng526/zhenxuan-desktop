
(function () {
  'use strict';
  const root = document.documentElement;
  const map = {
    bg: '--aux-bg', card: '--aux-card', ink: '--aux-ink', muted: '--aux-muted',
    line: '--aux-line', accent: '--aux-accent', actionInk: '--aux-contrast',
  };
  const bridge = window.desktopReminder || window.versionUpdates;
  bridge?.onAppearance(paint => {
    if (!paint) {
      delete root.dataset.xdAuxTheme;
      delete root.dataset.xdAuxMotion;
      for (const property of [...Object.values(map), '--aux-radius']) root.style.removeProperty(property);
      return;
    }
    root.dataset.xdAuxTheme = paint.id;
    root.dataset.xdAuxMotion = paint.motion ? 'on' : 'off';
    for (const [key, property] of Object.entries(map)) root.style.setProperty(property, paint[key]);
    root.style.setProperty('--aux-radius', paint.radius + 'px');
  });
})();
