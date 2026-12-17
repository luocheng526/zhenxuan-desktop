
const fs = require('node:fs');
const path = require('node:path');

const directory = path.join(__dirname, 'renderer', 'themes');
const catalog = fs.readdirSync(directory, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => {
    const dir = path.join(directory, entry.name);
    const config = JSON.parse(fs.readFileSync(path.join(dir, 'theme.json'), 'utf8'));
    if (config.id !== entry.name || !/^[a-z][a-z-]+$/.test(config.id)) {
      throw new Error('Invalid desktop theme directory: ' + entry.name);
    }
    return { dir, config };
  })
  .sort((first, second) => (first.config.order ?? 0) - (second.config.order ?? 0));

function imageData(dir, name) {
  if (!/^[a-z0-9-]+\.(webp|png|svg)$/.test(name)) throw new Error('Invalid theme image name');
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) return '';
  const type = name.endsWith('.svg') ? 'svg+xml' : path.extname(name).slice(1);
  return 'data:image/' + type + ';base64,' + fs.readFileSync(file).toString('base64');
}

let cached;
function themeAssets() {
  if (cached) return cached;
  const images = {};
  const css = [];
  for (const { config, dir } of catalog) {
    images[config.id] = {
      cover: imageData(dir, 'cover.svg') || imageData(dir, 'cover.webp'),
      preview: imageData(dir, 'desktop.webp'),
    };
    const poses = ['sales', 'spend', 'fee', 'head', 'mascot'].map(name => {
      const data = imageData(dir, name + '.svg') || imageData(dir, name + '.webp');
      return data ? '--xd-pose-' + name + ':url("' + data + '");' : '';
    }).join('');
    if (config.id === 'shinobi') css.push('html[data-xd-personal="shinobi"]{--xd-energy:url("' + imageData(dir,'sales.svg') + '")}');
    if (poses) css.push('html.xm-native[data-xd-personal="' + config.id + '"][data-xd-decor="on"]{' + poses + '}');
    if (config.scenes?.length) {
      const art = images[config.id];
      art.scenes = {};
      for (const scene of config.scenes) {
        if (!/^[a-z][a-z0-9-]*$/.test(scene.id)) throw new Error('Invalid theme scene');
        const background = imageData(dir, scene.image);
        if (!background) throw new Error('Missing scene image: ' + scene.image);
        if (scene === config.scenes[0]) art.cover = background;
        else art.scenes[scene.id] = background;
        const scope = 'html.xm-native[data-xd-personal="' + config.id + '"][data-xd-scene="' + scene.id + '"]';
        for (const [assets, selector] of [[scene.layers, scope], [scene.decorations, scope + '[data-xd-decor="on"]']]) {
          const rules = Object.entries(assets || {}).map(([token, file]) => {
            if (!/^[a-z][a-z0-9-]*$/.test(token)) throw new Error('Invalid theme variable');
            return '--xd-' + token + ':url("' + imageData(dir, file) + '");';
          });
          if (rules.length) css.push(selector + '{' + rules.join('') + '}');
        }
      }
    }
    css.push(fs.readFileSync(path.join(dir, 'theme.css'), 'utf8'));
  }
  for (const id of ['classic', 'one-piece', 'kuromi']) {
    images[id] = { preview: imageData(path.join(__dirname, 'assets'), 'theme-' + id + '-desktop.webp') };
  }
  cached = { css, images, catalog: catalog.map(({ config }) => config) };
  return cached;
}

const paintKeys = ['bg', 'card', 'ink', 'muted', 'line', 'accent', 'actionInk'];

function validPaint(input) {
  if (!input || !catalog.some(({ config }) => config.id === input.id)) return null;
  if (!paintKeys.every(key => /^#[a-f\d]{6}$/i.test(input[key]))) return null;
  return {
    id: input.id,
    ...Object.fromEntries(paintKeys.map(key => [key, input[key]])),
    radius: Number.isFinite(input.radius) ? Math.max(0, Math.min(28, input.radius)) : 12,
    motion: input.motion === true,
  };
}

module.exports = { themeAssets, validPaint, paintKeys };
