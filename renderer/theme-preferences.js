
(function () {
  'use strict';

  const modes = {
    simple: { name: '简约模式', detail: '配色、图标和基础组件', art: false, decorations: false, motion: false, strength: 0 },
    standard: { name: '标准模式', detail: '主题背景、专属组件和轻量动画', art: true, decorations: true, motion: true, strength: 46 },
    immersive: { name: '沉浸模式', detail: '持续背景动画、粒子和专属交互', art: true, decorations: true, motion: true, strength: 100 },
  };
  const limits = { opacity: [0, 70], blur: [0, 22], strength: [0, 100], sceneDuration: [1600, 6000], radius: [0, 28], density: [-3, 5], font: [12, 17] };
  const toggles = ['art', 'decorations', 'motion'];
  const hex = /^#[a-f\d]{6}$/i;
  const access = new Set(Object.keys(modes));

  function sanitize(input) {
    const result = {};
    for (const name of toggles) {
      if (typeof input?.[name] === 'boolean') result[name] = input[name];
    }
    for (const [name, [min, max]] of Object.entries(limits)) {
      if (Number.isFinite(input?.[name])) result[name] = Math.max(min, Math.min(max, Math.round(input[name])));
    }
    if (typeof input?.scene === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(input.scene)) result.scene = input.scene;
    if (hex.test(input?.accent)) result.accent = input.accent.toLowerCase();
    if (['system', 'light', 'dark'].includes(input?.scheme)) result.scheme = input.scheme;
    return result;
  }

  function profile(input) {
    const mode = access.has(input?.mode) ? input.mode : 'standard';
    const options = {};
    for (const name of access) {
      const saved = sanitize(input?.options?.[name]);
      if (Object.keys(saved).length) options[name] = saved;
    }
    const portraits = {};
    for (const slot of ['sales', 'spend', 'fee']) {
      const data = input?.portraits?.[slot];
      if (typeof data === 'string' && data.length < 160000 && /^data:image\/webp;base64,[a-zA-Z0-9+/]+={0,2}$/.test(data)) {
        portraits[slot] = data;
      }
    }
    return { mode, options, ...(Object.keys(portraits).length && { portraits }) };
  }

  // Duration is independent of opacity and motion strength. Legacy themes use the standard profile.
  function sceneDuration(saved) {
    return saved.options[saved.mode]?.sceneDuration ?? (saved.mode === 'immersive' ? 3800 : 3000);
  }

  function defaults(config, mode) {
    const preset = modes[mode];
    return {
      art: preset.art, decorations: preset.decorations, motion: preset.motion, strength: preset.strength,
      opacity: mode === 'immersive' ? Math.min(70, config.defaults.opacity + 24) : config.defaults.opacity,
      blur: mode === 'simple' ? 0 : config.defaults.blur,
      radius: config.defaults.radius, density: 0, font: 14, scheme: config.defaults.scheme ?? 'system', accent: '',
    };
  }

  function options(config, saved) {
    const settings = { ...defaults(config, saved.mode), ...saved.options[saved.mode] };
    const scene = config.scenes?.find(item => item.id === settings.scene) || config.scenes?.[0];
    if (scene) settings.scene = scene.id;
    else delete settings.scene;
    return settings;
  }

  function fromStorage(raw, legacy, known) {
    let parsed;
    try { parsed = JSON.parse(raw); } catch (_) {}
    const active = known.has(parsed?.active) ? parsed.active : (known.has(legacy) ? legacy : 'classic');
    const profiles = {};
    for (const id of known.keys()) {
      if (parsed?.profiles?.[id]) profiles[id] = profile(parsed.profiles[id]);
    }
    return { active, profiles };
  }

  function luminance(color) {
    const values = color.match(/[\da-f]{2}/gi).map(pair => {
      const normalized = parseInt(pair, 16) / 255;
      return normalized <= .04045 ? normalized / 12.92 : ((normalized + .055) / 1.055) ** 2.4;
    });
    return values[0] * .2126 + values[1] * .7152 + values[2] * .0722;
  }

  function contrast(first, second) {
    const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
    return (values[0] + .05) / (values[1] + .05);
  }

  function readableAccent(requested, palette) {
    if (!requested) return palette.accent;
    const surfaces = [palette.bg, palette.card, palette.top];
    const near = palette.ink.match(/[\da-f]{2}/gi).map(pair => parseInt(pair, 16));
    const raw = requested.match(/[\da-f]{2}/gi).map(pair => parseInt(pair, 16));
    for (let step = 0; step <= 10; step++) {
      const candidate = '#' + raw.map((value, index) => Math.round(value + (near[index] - value) * step / 10)
        .toString(16).padStart(2, '0')).join('');
      if (surfaces.every(surface => contrast(candidate, surface) >= 4.5)) return candidate;
    }
    return palette.accent;
  }

  function paint(config, preferences, colorScheme, motion) {
    const palette = config[colorScheme];
    const accent = readableAccent(preferences.accent, palette);
    const actionInk = contrast(accent, '#ffffff') >= 4.5 ? '#ffffff' : '#080808';
    return { ...palette, accent, actionInk, radius: preferences.radius, motion, id: config.id };
  }

  const api = { modes, limits, sanitize, profile, sceneDuration, defaults, options, fromStorage, paint, contrast };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.XdThemePreferences = api;
})();
