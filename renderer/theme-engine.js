
(function () {
  'use strict';
  const root = document.documentElement;
  const model = window.XdThemePreferences;
  const catalog = __XD_THEME_CATALOG__;
  const art = __XD_THEME_IMAGES__;
  const legacy = [
    { id: 'classic', name: '经典', studio: '甄选未来默认主题', description: '熟悉的蓝白桌面，保留现有浅色和深色外观。', swatches: ['#151d32', '#f0f5fe', '#1677ff'] },
    { id: 'one-piece', name: '海贼王', studio: '现有外观', description: '蓝金航海风格。', swatches: ['#163750', '#fff4d9', '#b4463a'] },
    { id: 'kuromi', name: '库洛米', studio: '现有外观', description: '黑紫卡通风格。', swatches: ['#332641', '#f1e6ff', '#7842b5'] },
  ];
  const themes = [legacy[0], ...catalog, ...legacy.slice(1)];
  const byId = new Map(themes.map(theme => [theme.id, theme]));
  const stateKey = 'xm-desktop-personal-themes-v1';
  const previewKey = 'xm-desktop-theme-preview';
  const appearanceKey = 'xm-desktop-appearance';
  const motionKey = 'xm-desktop-appearance-motion';
  const baseThemeKey = 'xm-desktop-theme';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const system = matchMedia('(prefers-color-scheme: dark)');
  const siteDefault = root.dataset.theme === 'dark' ? 'dark' : 'light';
  const read = key => {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  };
  let baseScheme = read(baseThemeKey) || siteDefault;
  const economyKey = 'xm-desktop-theme-economy';
  let economy = read(economyKey) === 'on';
  let legacyMotion = read(motionKey) !== 'off';
  const isEconomy = () => draft?.economy ?? economy;
  const isLegacyAnimated = () => draft?.legacyMotion ?? legacyMotion;
  let state = model.fromStorage(read(stateKey), read(appearanceKey), byId);
  let draft = loadPreview();
  let lastSilent = '';
  let lastPaint = '';
  const listeners = new Set();
  const paletteKeys = {
    bg: '--xm-bg', card: '--xm-card', top: '--xm-top', ink: '--xm-ink', muted: '--xm-muted', line: '--xm-line',
    accent: '--xm-primary', chart: '--xd-chart-yesterday', rail: '--xd-rail', railLine: '--xd-rail-line',
    railInk: '--xd-rail-ink', railMuted: '--xd-rail-muted', railHover: '--xd-rail-hover',
    railSelected: '--xd-rail-selected', railAccent: '--xd-rail-accent', actionInk: '--xd-action-ink',
  };
  let inlineKeys = [];

  function write(key, value) {
    try { localStorage.setItem(key, value); } catch (_) {}
  }

  function store() {
    write(stateKey, JSON.stringify(state));
    write(appearanceKey, state.active);
  }

  function loadPreview() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(previewKey));
      if (saved && byId.has(saved.id) && saved.id !== state.active) {
        const base = ['light', 'dark', 'system'].includes(saved.base) ? saved.base : undefined;
        return { id: saved.id, profile: model.profile(saved.profile), base,
          economy: typeof saved.economy === 'boolean' ? saved.economy : undefined,
          legacyMotion: typeof saved.legacyMotion === 'boolean' ? saved.legacyMotion : undefined };
      }
    } catch (_) {}
    return undefined;
  }

  function recordPreview() {
    try {
      if (draft) sessionStorage.setItem(previewKey, JSON.stringify(draft));
      else sessionStorage.removeItem(previewKey);
    } catch (_) {}
  }

  function current() {
    return draft?.id ?? state.active;
  }

  function getProfile(id) {
    return draft?.id === id ? draft.profile : model.profile(state.profiles[id]);
  }

  function getScheme(id, options, base = draft?.base ?? baseScheme) {
    const preference = byId.get(id)?.defaults?.scheme ? options.scheme : base;
    if (preference !== 'system') return preference === 'dark' ? 'dark' : 'light';
    return system.matches ? 'dark' : 'light';
  }

  function userMotion(options) {
    return options.motion && options.strength > 0 && !reduce.matches;
  }

  function committedPaint() {
    const config = byId.get(state.active);
    if (!config.light) return null;
    const settings = model.options(config, model.profile(state.profiles[state.active]));
    return model.paint(config, settings, getScheme(config.id, settings, baseScheme), userMotion(settings));
  }

  function setData(key, value) {
    if (value === undefined) {
      if (root.dataset[key] !== undefined) delete root.dataset[key];
    } else if (root.dataset[key] !== value) root.dataset[key] = value;
  }

  function render() {
    const id = current();
    const config = byId.get(id);
    const activeProfile = config.light && getProfile(id);
    const settings = activeProfile && model.options(config, activeProfile);
    const scheme = getScheme(id, settings);
    if (root.dataset.theme !== scheme) root.dataset.theme = scheme;
    root.style.colorScheme = scheme;
    setData('xdAppearance', id === 'classic' ? undefined : id);

    const animated = settings ? userMotion(settings) : isLegacyAnimated() && !reduce.matches;
    const motion = animated && !document.hidden;
    const savingPower = isEconomy();
    setData('xdEconomy', savingPower ? 'on' : undefined);
    setData('xdMotion', motion ? undefined : 'off');

    setData('xdPortrait', config.portraits && settings.decorations && activeProfile.portraits ? Object.keys(activeProfile.portraits).join(' ') : undefined);
    const scene = settings?.art && settings.opacity > 0 ? settings.scene : undefined;
    setData('xdScene', scene);
    let paint = null;
    let style = {};
    if (!settings) {
      for (const key of ['xdPersonal', 'xdMode', 'xdDecor', 'xdArtwork', 'xdParticles']) setData(key);
    } else {
      setData('xdPersonal', id);
      setData('xdMode', activeProfile.mode);
      setData('xdDecor', settings.decorations ? 'on' : 'off');
      setData('xdArtwork', settings.art && settings.opacity > 0 ? 'on' : 'off');
      setData('xdParticles', !savingPower && motion && activeProfile.mode === 'immersive' ? 'on' : 'off');
      const artwork = art[id]?.scenes?.[scene] || art[id]?.cover;
      paint = model.paint(config, settings, scheme, animated);
      style = Object.fromEntries(Object.entries(paletteKeys).map(([key, css]) => [css, paint[key]]));
      if (root.dataset.xdPortrait) {
        for (const [slot, data] of Object.entries(activeProfile.portraits)) {
          style['--xd-pose-' + slot] = 'url("' + data + '")';
        }
      }
      Object.assign(style, {
        '--xd-radius': settings.radius + 'px',
        '--xd-blur': (savingPower ? 0 : settings.blur) + 'px',
        '--xd-art-opacity': settings.opacity / 100,
        '--xd-density': settings.density + 'px',
        '--xd-font-size': settings.font + 'px',
        '--xd-scale-font': settings.font - 14 + 'px',
        '--xd-duration': motion ? (100 + settings.strength * 3) + 'ms' : '0ms',
        '--xd-motion-strength': settings.strength / 100,
        '--xd-artwork': root.dataset.xdArtwork === 'on' && artwork ? 'url("' + artwork + '")' : 'none',
      });
    }
    for (const key of inlineKeys) {
      if (!(key in style)) root.style.removeProperty(key);
    }
    for (const [key, value] of Object.entries(style)) {
      if (root.style.getPropertyValue(key) !== String(value)) root.style.setProperty(key, value);
    }
    inlineKeys = Object.keys(style);

    const silent = JSON.stringify(committedPaint());
    const visible = JSON.stringify(paint);
    if (visible !== lastPaint || silent !== lastSilent) {
      window.XmDesktop.appearancePaint?.(paint, JSON.parse(silent));
      lastPaint = visible;
      lastSilent = silent;
    }
    for (const listener of listeners) listener();
  }

  function change(id, operation, option) {
    const theme = byId.get(id);
    if (!theme || id === 'classic' || (!theme.light && option !== 'sceneDuration')) return;
    if (draft) {
      if (draft.id !== id) return;
      draft.profile = operation(getProfile(id));
      recordPreview();
    } else {
      if (state.active !== id) return;
      state.profiles[id] = operation(getProfile(id));
      store();
    }
    render();
  }

  function preview(id) {
    if (!byId.has(id) || id === state.active) return;
    draft = { id, profile: model.profile(state.profiles[id]) };
    recordPreview();
    render();
  }

  function apply(id) {
    if (!byId.has(id)) return;
    if (draft?.id === id) {
      if (id !== 'classic') state.profiles[id] = draft.profile;
      if (draft.economy !== undefined) { economy = draft.economy; write(economyKey, economy ? 'on' : 'off'); }
      if (draft.legacyMotion !== undefined) { legacyMotion = draft.legacyMotion; write(motionKey, legacyMotion ? 'on' : 'off'); }
      if (draft.base) { baseScheme = draft.base; write(baseThemeKey, baseScheme); }
    }
    state.active = id;
    draft = undefined;
    recordPreview();
    store();
    render();
  }

  function cancel() {
    if (!draft) return;
    draft = undefined;
    recordPreview();
    render();
  }

  function setMode(id, mode) {
    if (!Object.hasOwn(model.modes, mode)) return;
    change(id, saved => ({ ...saved, mode }));
  }

  function setOption(id, name, value) {
    const next = model.sanitize({ [name]: value });
    if (!Object.hasOwn(next, name)) return;
    change(id, saved => ({
      ...saved, options: { ...saved.options, [saved.mode]: { ...saved.options[saved.mode], ...next } },
    }), name);
  }

  function setPortrait(id, slot, data) {
    if (!byId.get(id)?.portraits) return;
    change(id, saved => model.profile({ ...saved, portraits: { ...saved.portraits, [slot]: data } }));
  }

  function toggleScheme() {
    setScheme(root.dataset.theme === 'dark' ? 'light' : 'dark');
  }

  function setEconomy(value) {
    if (draft) { draft.economy = value; recordPreview(); }
    else { economy = value; write(economyKey, value ? 'on' : 'off'); }
    render();
  }

  function setScheme(scheme) {
    if (!['light', 'dark', 'system'].includes(scheme)) return;
    const id = current();
    if (byId.get(id)?.defaults?.scheme) return setOption(id, 'scheme', scheme);
    if (draft) { draft.base = scheme; recordPreview(); }
    else { baseScheme = scheme; write(baseThemeKey, scheme); }
    render();
  }

  function setLegacyMotion(value) {
    if (draft) { draft.legacyMotion = value; recordPreview(); }
    else { legacyMotion = value; write(motionKey, value ? 'on' : 'off'); }
    render();
  }

  new MutationObserver(() => {
    const id = current();
    const config = byId.get(id);
    if (root.dataset.theme !== getScheme(id, config.light && model.options(config, getProfile(id)))) render();
  }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  reduce.addEventListener('change', render);
  system.addEventListener('change', render);
  document.addEventListener('visibilitychange', render);

  window.XdThemeEngine = {
    themes, art, model, current, active: () => state.active, previewing: () => draft?.id,
    sceneDuration: () => model.sceneDuration(getProfile(current())),
    getProfile, settings: id => model.options(byId.get(id), getProfile(id)),
    palette: id => {
      const config = byId.get(id);
      const settings = model.options(config, getProfile(id));
      return config[getScheme(id, settings)];
    },
    preview, apply, cancel, setMode, setOption, setPortrait, toggleScheme, setLegacyMotion,
    setScheme, baseScheme: () => draft?.base ?? baseScheme,
    setEconomy, economy: isEconomy,
    legacyMotion: isLegacyAnimated, reduced: () => reduce.matches,
    reset: id => change(id, () => model.profile()),
    subscribe: listener => listeners.add(listener),
  };
  render();
})();
