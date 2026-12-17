
const assert = require('node:assert/strict');
const test = require('node:test');
const { defaults, fromStorage, options, paint, profile, contrast, sceneDuration } = require('../renderer/theme-preferences.js');
const { themeAssets, validPaint } = require('../theme-catalog.cjs');

const catalog = themeAssets().catalog;
const glass = catalog.find(item => item.id === 'glass');
const known = new Map([['classic', {}], ['kuromi', {}], ['one-piece', {}], ...catalog.map(theme => [theme.id, theme])]);

test('saved profiles survive a renderer reload without mixing mode-specific settings', () => {
  const saved = { mode: 'immersive', options: { simple: { radius: 4, art: false }, immersive: { radius: 24, blur: 18 } } };
  const state = fromStorage(JSON.stringify({ active: 'glass', profiles: { glass: saved } }), 'kuromi', known);
  assert.equal(state.active, 'glass');
  assert.equal(options(glass, state.profiles.glass).radius, 24);
  assert.equal(options(glass, { ...state.profiles.glass, mode: 'simple' }).radius, 4);
  assert.equal(options(glass, { ...state.profiles.glass, mode: 'standard' }).radius, glass.defaults.radius);
});

test('scene timing is mode-specific, bounded, and independent of strength', () => {
  assert.equal(sceneDuration(profile()), 3000);
  assert.equal(sceneDuration(profile({ mode: 'immersive' })), 3800);
  const edited = profile({ options: {
    standard: { strength: 4, sceneDuration: 4200 },
    immersive: { sceneDuration: 99999 },
    simple: { sceneDuration: -1 },
  } });
  const saved = fromStorage(JSON.stringify({ profiles: { 'one-piece': edited } }), 'classic', known);
  assert.equal(sceneDuration(saved.profiles['one-piece']), 4200);
  assert.equal(sceneDuration({ ...edited, mode: 'simple' }), 1600);
  assert.equal(sceneDuration({ ...edited, mode: 'immersive' }), 6000);
});

test('the old appearance is used when there is no valid new preference', () => {
  assert.equal(fromStorage(null, 'kuromi', known).active, 'kuromi');
  assert.equal(fromStorage('{', 'one-piece', known).active, 'one-piece');
  assert.equal(fromStorage('{"active":"missing"}', 'missing', known).active, 'classic');
});

test('advanced values are clamped and reduced presets remain visually distinct', () => {
  const edited = profile({ mode: 'invalid', options: { standard: { opacity: 120, blur: -100, font: '15', art: 'off', accent: 'red' } } });
  assert.deepEqual(edited, { mode: 'standard', options: { standard: { opacity: 70, blur: 0 } } });
  assert.deepEqual([defaults(glass, 'simple').art, defaults(glass, 'simple').motion, defaults(glass, 'simple').blur], [false, false, 0]);
  assert.ok(defaults(glass, 'immersive').opacity > defaults(glass, 'standard').opacity);
});

test('a custom accent keeps text readable across each desktop palette', () => {
  for (const theme of catalog) {
    for (const scheme of ['light', 'dark']) {
      for (const accent of ['#ffff00', '#000000', '#ffdddd', '#ffffff']) {
        const resolved = paint(theme, { accent, radius: 18 }, scheme, false);
        assert.ok(contrast(resolved.accent, resolved.card) >= 4.5, theme.id + ' ' + scheme);
        assert.ok(contrast(resolved.accent, resolved.actionInk) >= 4.5, theme.id + ' button');
        assert.ok(validPaint(resolved));
      }
    }
  }
  assert.equal(validPaint({ id: 'glass', bg: 'url(file:///secret)' }), null);
  assert.equal(validPaint({ ...paint(glass, { accent: '', radius: 12 }, 'light', true), id: '../glass' }), null);
});

test('only local webp portraits in defined slots survive storage, without leaking between themes', () => {
  const sample = 'data:image/webp;base64,UklGRg==';
  const portraits = { sales: sample, spend: 'https://invalid.example/art', fee: sample + '")', other: sample };
  const state = fromStorage(JSON.stringify({ profiles: { shinobi: { portraits } } }), 'classic', known);
  assert.deepEqual(state.profiles.shinobi.portraits, { sales: sample });
  assert.equal(profile(state.profiles.ribbon).portraits, undefined);
  assert.equal(profile({ portraits: { fee: sample.repeat(10000) } }).portraits, undefined);
  assert.equal(profile({ portraits: { sales: null } }).portraits, undefined);
});

test('the desktop catalog loads local vector and raster artwork for the theme center', () => {
  const { images } = themeAssets();
  assert.match(images.shinobi.cover, /^data:image\/webp;base64,/);
  assert.match(images.shinobi.scenes.clouds, /^data:image\/svg\+xml;base64,/);
  const styles = themeAssets().css.join('\n');
  assert.ok(styles.includes('--xd-sales-eye:url("data:image/png;base64,'));
  assert.ok(styles.includes('--xd-pose-head:url("data:image/svg+xml;base64,'));
  assert.match(images.glass.cover, /^data:image\/webp;base64,/);
  for (const id of known.keys()) assert.match(images[id].preview, /^data:image\/webp;base64,/, id);
});

test('background scene choices are local to a mode and fall back when a scene disappears', () => {
  const config = { ...glass, scenes: [{ id: 'moon' }, { id: 'clouds' }] };
  const saved = profile({ mode: 'standard', options: {
    standard: { scene: 'clouds' }, immersive: { scene: 'unknown' }, simple: { scene: '../unsafe' }
  } });
  assert.equal(options(config, saved).scene, 'clouds');
  assert.equal(options(config, { ...saved, mode: 'immersive' }).scene, 'moon');
  assert.equal(saved.options.simple, undefined);
  assert.equal(options(glass, saved).scene, undefined);
});

test('Noir starts dark independently of Glass and stores a separate scheme per mode', () => {
  const noir = catalog.find(theme => theme.id === 'noir');
  const saved = profile({ mode: 'standard', options: { standard: { scheme: 'light' } } });
  assert.equal(options(noir, saved).scheme, 'light');
  assert.equal(options(noir, { ...saved, mode: 'immersive' }).scheme, 'dark');
  assert.equal(defaults(noir, 'simple').decorations, false);
  assert.equal(defaults(glass, 'standard').scheme, 'system');
  for (const palette of [noir.dark, noir.light]) {
    for (const color of [palette.accent, palette.muted, palette.ink]) {
      assert.ok(contrast(color, palette.card) >= 4.5);
    }
  }
});

test('PLUS starts light with readable card and navigation text in both schemes', () => {
  const plus = catalog.find(theme => theme.id === 'plus');
  assert.equal(defaults(plus, 'immersive').scheme, 'light');
  assert.ok(themeAssets().css.some(rule => rule.includes('--xd-pose-mascot:url("data:image/webp;base64,')));
  assert.match(themeAssets().images.plus.cover, /^data:image\/svg\+xml;base64,/);
  for (const palette of [plus.light, plus.dark]) {
    for (const color of [palette.accent, palette.muted, palette.ink]) {
      assert.ok(contrast(color, palette.card) >= 4.5);
    }
    assert.ok(contrast(palette.railMuted, palette.rail) >= 4.5);
    assert.ok(contrast(palette.railAccent, palette.railSelected) >= 4.5);
  }
});
