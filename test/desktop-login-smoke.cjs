const { app, BrowserWindow, screen } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { centeredBounds } = require('../window-policy.cjs');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'zx-desktop-login-')));
app.on('browser-window-created', (_event, window) => {
  window.setOpacity(0);
  window.setIgnoreMouseEvents(true);
});

let pendingHome, loadingOpacity;
const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/login') {
    res.writeHead(303, { Location: '/home', 'Set-Cookie': 'mk_sid=login-smoke; Path=/; HttpOnly' }).end();
    return;
  }
  if (req.url === '/login') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><form id="login-form" method="POST"><button>登录</button></form>');
    return;
  }
  if (req.url.startsWith('/paint/')) {
    loadingOpacity = req.url.slice('/paint/'.length);
    return res.writeHead(204).end();
  }
  if (req.url !== '/home') return res.writeHead(404).end();
  if (!req.headers.cookie?.includes('mk_sid=login-smoke')) {
    res.writeHead(302, { Location: '/login' }).end();
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.write(`<!doctype html><title>Workspace</title>
    <style>
      body { margin: 0; }
      .xm-topbar, .xm-tabs, .xm-brand, .xm-logo { display: flex; align-items: center; }
      html:has(#xm-content) .xm-shell { height: 100vh !important; min-height: 100vh !important; }
    </style>
    <div class="xm-shell"><aside class="xm-sider">
      <div class="xm-brand"><a class="xm-logo" href="/home">首页</a></div>
    </aside>
      <main class="xm-main"><header class="xm-topbar">
        <div class="xm-tabs" style="flex:1"><div class="xm-tab" role="tab">工作台<button class="xm-tab-close" aria-label="关闭工作台">×</button></div></div>
        <div class="xm-user"><a href="/me">用户</a><button type="button">App 更新</button></div>
      </header>
      <div class="xm-workspace"><div id="xm-content"></div></div></main>
    </div><script>
      requestAnimationFrame(() => fetch('/paint/' + getComputedStyle(document.documentElement).opacity));
    </script>`);
  pendingHome = res;
});

async function assertPointerFeedback(window, evaluate) {
  // Electron sends trusted pointer events, unlike element.click() or dispatchEvent().
  const themes = await evaluate(`(() => {
    const surface = document.createElement('div');
    surface.id = 'click-probe';
    surface.style.cssText = 'position:fixed;left:120px;top:160px;width:500px;height:120px;z-index:999999';
    surface.innerHTML = '<table><tr><td>cell</td></tr></table><input><button disabled>disabled</button><dialog>modal</dialog>';
    document.body.append(surface);
    window.pressResults = [];
    surface.addEventListener('pointerdown', event => {
      const scope = event.target.closest('dialog') || document;
      const hits = [...scope.querySelectorAll('.xd-theme-burst:not(.is-complete)')];
      const hit = hits.at(-1);
      const box = hit?.getBoundingClientRect();
      const ripple = hit?.querySelector('b');
      pressResults.push({
        target: event.target.tagName, count: hits.length,
        aligned: !!hit && Math.abs(box.x - event.clientX) < 1 && Math.abs(box.y - event.clientY) < 1,
        passive: !!hit && hit.inert && getComputedStyle(hit).pointerEvents === 'none',
        overlay: !!hit?.matches(':popover-open'),
        animated: !!ripple && !!ripple.offsetWidth && !!ripple.getAnimations().length,
        quiet: !!hit?.matches('.is-contact') && !hit.getAnimations({subtree:true}).length,
      });
    }, true);
    surface.onpointerdown = e => e.stopPropagation();
    return XdThemeEngine.themes.map(t => t.id);
  })()`);
  async function press(x, y, button = 'left') {
    for (const type of ['mouseDown', 'mouseUp']) window.webContents.sendInputEvent({type, x, y, button, clickCount: 1});
    await waitFor(() => evaluate('pressResults.length > 0'), 'trusted pointer feedback');
    return evaluate('pressResults.shift()');
  }
  for (const theme of themes) {
    if (theme !== 'classic') await evaluate(`XdThemeEngine.preview('${theme}')`);
    const hit = await press(490, 265);
    if (theme === 'classic') assert.equal(hit.count, 0);
    else assert.ok(hit.count === 1 && hit.aligned && hit.passive && (hit.animated || hit.quiet), theme + ' ' + JSON.stringify(hit));
    await evaluate('XdThemeEngine.cancel()');
  }
  await evaluate("XdThemeEngine.preview('glass'); XdThemeEngine.setMode('glass','immersive')");
  for (let i = 0; i < 10; i++) {
    const hit = await press(490 + i, 265);
    assert.ok(hit.count <= 8 && hit.aligned && hit.passive, 'newest press must be visible');
  }
  await evaluate("XdThemeEngine.setMode('glass','simple')");
  for (const selector of ['td', 'input', 'button', 'dialog']) {
    const [x, y] = await evaluate(`(() => {
      const node = document.querySelector('#click-probe ${selector}');
      if (node.showModal) node.showModal();
      const r = node.getBoundingClientRect();
      return [Math.round(r.x+r.width/2), Math.round(r.y+r.height/2)];
    })()`);
    const hit = await press(x, y, selector === 'td' ? 'right' : 'left');
    assert.equal(hit.target, selector.toUpperCase());
    assert.ok(hit.quiet && hit.aligned && hit.passive, JSON.stringify(hit));
    if (selector === 'dialog') assert.ok(hit.overlay);
    if (selector === 'input') assert.equal(await evaluate('document.activeElement.tagName'), 'INPUT');
  }
  await evaluate("document.querySelector('#click-probe dialog').close(); document.querySelector('#click-probe').remove(); delete window.pressResults; XdThemeEngine.cancel()");
  assert.equal(await evaluate("document.querySelectorAll('.xd-theme-burst').length"), 0);
}

async function assertThemeMotion(evaluate) {
  const results = await evaluate(`(async () => {
    const center = document.querySelector('#xd-theme-center');
    const results = [];
    const act = name => center.querySelector('[data-action="' + name + '"]').click();
    for (const theme of XdThemeEngine.themes) {
      if (theme.id === 'classic') continue;
      XdThemeEngine.preview(theme.id);
      if (theme.light) XdThemeEngine.setMode(theme.id, 'immersive');
      document.querySelector('.xd-appearance-toggle').click();
      act('customize');
      const sample = center.querySelector('[data-action="sample-load"]');
      if (XdThemeEngine.reduced()) {
        if (!sample.disabled) throw new Error('System motion preference ignored');
        act('close');
        continue;
      }
      const duration = center.querySelector('[data-opt="sceneDuration"]');
      if (duration.valueAsNumber !== (theme.light ? 3800 : 3000)) throw new Error('Unexpected scene duration');
      duration.value = '4100';
      duration.dispatchEvent(new Event('input', { bubbles: true }));
      act('sample-load');
      const icon = sample.querySelector('.xd-motion-sample');
      if (!icon || !icon.getAnimations().length) throw new Error('Missing loader for ' + theme.id);
      act('sample-success');
      if (!center.querySelector('.xd-theme-burst.is-complete')) throw new Error('Missing success effect');
      act('replay');
      const scene = document.querySelector('.xd-theme-shift');
      if (!scene || !scene.getAnimations({ subtree: true }).length ||
          getComputedStyle(scene).pointerEvents !== 'none') throw new Error('Invalid transition for ' + theme.id);
      const focus = scene.querySelector('.xd-scene-focus');
      const animation = focus.getAnimations()[0];
      if (animation.effect.getTiming().duration !== 4100) throw new Error('Duration setting ignored');
      animation.currentTime = 2550;
      if (+getComputedStyle(focus).opacity < .6) throw new Error('Scene fades too early for ' + theme.id);
      // Only the ambient layer repeats. Finishing the foreground effect must leave it running.
      const ambient = document.querySelector('.xd-ambient');
      const loops = () => ambient.getAnimations({ subtree: true }).filter(a =>
        a.effect.getTiming().iterations === Infinity && a.playState === 'running');
      for (const part of scene.getAnimations({ subtree: true })) part.finish();
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (scene.isConnected || !!loops().length !== !!theme.light) throw new Error('Wrong loop lifetime for ' + theme.id);
      if (theme.light) {
        if (getComputedStyle(ambient).pointerEvents !== 'none') throw new Error('Background intercepts clicks');
        for (const mode of ['standard', 'simple']) {
          XdThemeEngine.setMode(theme.id, mode);
          if (loops().length) throw new Error('Loop running in ' + mode);
        }
        XdThemeEngine.setMode(theme.id, 'immersive');
        for (const key of ['decorations', 'motion']) {
          XdThemeEngine.setOption(theme.id, key, false);
          if (loops().length) throw new Error('Loop ignores ' + key);
          XdThemeEngine.setOption(theme.id, key, true);
          if (!loops().length) throw new Error('Loop did not resume after ' + key);
        }
      }
      XdThemeEngine.setEconomy(true);
      if (loops().length || document.querySelector('.xd-theme-shift,.xd-motion-sample,.xd-theme-burst') || !sample.disabled) {
        throw new Error('Motion did not stop on power saving');
      }
      XdThemeEngine.cancel();
      results.push(theme.id);
    }
    return XdThemeEngine.reduced() || (results.length === XdThemeEngine.themes.length - 1 &&
      !XdThemeEngine.economy() && XdThemeEngine.active() === 'classic');
  })()`);
  assert.equal(results, true, 'all non-classic themes support motion previews and cancellation');
}

// The live dashboard nests the SVG and both axes inside a single plot.
async function assertDashboardCharts(evaluate) {
  await evaluate(`document.getElementById('xm-content').innerHTML = ${JSON.stringify(`
    <style>
      .xm-hm-live-charts { display: grid; width: 480px; }
      .xm-hm-chart { display: grid; grid-row: span 5; grid-template-rows: subgrid;
        grid-template-areas: "head" "figure" "comparison" "plot" "note"; }
      .xm-hm-dashboard-plot { grid-area: plot; display: grid; min-width: 0;
        grid-template: "values plot" 82px ". hours" 16px / 38px minmax(0, 1fr); }
      .xm-hm-dashboard-axis-values { grid-area: values; }
      .xm-hm-dashboard-axis-hours { grid-area: hours; }
      .xm-hm-dashboard-plot .xm-hm-line { grid-area: plot; width: 100%; height: 82px; }
    </style>
    <div id="xm-hm"><section class="xm-hm-live-dashboard"><div class="xm-hm-live-charts">
      <article class="xm-hm-chart" data-chart="jingmai">
        <div class="xm-hm-card-head">Sales</div><div class="xm-hm-index-num">123</div>
        <div class="xm-hm-dashboard-comparison">Yesterday</div>
        <div class="xm-hm-dashboard-plot"><div class="xm-hm-dashboard-axis-values"></div>
          <svg class="xm-hm-line"><polyline points="0,50 20,0"/></svg>
          <div class="xm-hm-dashboard-axis-hours"></div>
        </div>
      </article>
    </div></section></div>`)}`);
  for (const theme of ['glass', 'ribbon', 'shinobi', 'noir', 'plus']) {
    const aligned = await evaluate(`(() => {
      XdThemeEngine.preview('${theme}');
      const plot = document.querySelector('.xm-hm-dashboard-plot');
      const line = plot.querySelector('polyline');
      // Simulate the site's one-shot reveal, not a repeating SVG animation.
      const reveal = line.animate([{clipPath: 'inset(0 100% 0 0)'}, {clipPath: 'inset(0)'}], 1000);
      reveal.pause();
      reveal.currentTime = 500;
      for (const mode of ['simple', 'standard', 'immersive']) {
        XdThemeEngine.setMode('${theme}', mode);
        const visibleReveal = getComputedStyle(line).clipPath !== 'none';
        if (visibleReveal !== (mode !== 'simple' && !XdThemeEngine.reduced())) {
          throw new Error('${theme} ' + mode + ' unexpected chart reveal');
        }
      }
      XdThemeEngine.setOption('${theme}', 'motion', false);
      if (getComputedStyle(line).clipPath !== 'none') throw new Error('Motion disabled');
      XdThemeEngine.setOption('${theme}', 'motion', true);
      reveal.finish();
      // A poll replacing the SVG must not trigger a second CSS entrance.
      plot.innerHTML = plot.innerHTML;
      const svg = plot.querySelector('svg');
      const data = svg.getBoundingClientRect();
      const x = plot.querySelector('.xm-hm-dashboard-axis-hours').getBoundingClientRect();
      const y = plot.querySelector('.xm-hm-dashboard-axis-values').getBoundingClientRect();
      return data.width > 380 && data.left === x.left && data.width === x.width &&
        data.top === y.top && data.height === y.height && data.bottom === x.top &&
        svg.getAnimations({ subtree: true }).length === 0 && getComputedStyle(svg.querySelector('polyline')).clipPath === 'none';
    })()`);
    assert.ok(aligned, theme + ' plot stays visible and aligned with its axes');
  }
  const plusLayout = await evaluate(`(() => {
    XdThemeEngine.preview('plus');
    XdThemeEngine.setMode('plus', 'standard');
    const charts = document.querySelector('.xm-hm-live-charts');
    charts.style.width = '980px';
    charts.style.gridTemplateColumns = '1.4fr 1fr 1fr';
    const hero = charts.firstElementChild;
    for (const kind of ['spend', 'fee']) {
      const copy = hero.cloneNode(true);
      copy.dataset.chart = kind;
      charts.append(copy);
    }
    const [sales, spend, fee] = [...charts.children].map(card => card.getBoundingClientRect());
    const aligned = [...charts.querySelectorAll('.xm-hm-dashboard-plot')].every(plot => {
      const svg = plot.querySelector('svg').getBoundingClientRect();
      const hours = plot.querySelector('.xm-hm-dashboard-axis-hours').getBoundingClientRect();
      return svg.width > 100 && svg.left === hours.left && svg.width === hours.width && svg.bottom === hours.top;
    });
    return aligned && sales.top === spend.top && spend.top === fee.top &&
      sales.right <= spend.left && spend.right <= fee.left && sales.width > spend.width;
  })()`);
  assert.ok(plusLayout, 'PLUS preserves the dashboard’s three side-by-side charts');
  await evaluate('XdThemeEngine.cancel()');
}

function moduleContrast() {
  // Canvas resolves color-mix() and rgb() to the same sRGB representation.
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  function luminance(color) {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, alpha] = ctx.getImageData(0, 0, 1, 1).data;
    if (alpha !== 255) throw new Error('Expected an opaque surface: ' + color);
    const linear = n => n <= 10 ? n / 3294.6 : ((n / 255 + .055) / 1.055) ** 2.4;
    return .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b);
  }
  function ratio(text, surface = text, property = 'color') {
    const ink = luminance(getComputedStyle(document.querySelector(text))[property]);
    const style = getComputedStyle(document.querySelector(surface));
    const bg = luminance(surface === '.xm-workspace' ? style.getPropertyValue('--xm-bg') : style.backgroundColor);
    return (Math.max(ink, bg) + .05) / (Math.min(ink, bg) + .05);
  }
  return {
    heading: ratio('.xm-hm-dashboard-heading h2', '.xm-workspace'),
    podium: ratio('.xm-hm-stand-item strong', '.xm-hm-stand-item'),
    storeLabel: ratio('.han-live .xm-hm-live-filter-lab', '.han-live'),
    group: ratio('.han-live-group h3 span', '.han-live-group'),
    sheet: ratio('.han-sheet-group'),
    profile: ratio('.me-who h2', '.me-profile'),
    toolbar: ratio('.han-rules-batch button'),
    count: ratio('#org-count', '.org-toolbar'),
    button: ratio('.org-toolbar button.ghost'),
    row: ratio('.org-cell'),
    store: ratio('.org-link', '.org-cell'),
    menu: ratio('.org-filter-item', '.org-filter-pop'),
    chart: ratio('.org-donut-value', '.org-chart-card', 'fill'),
    legend: ratio('.org-chart-legend li', '.org-chart-card'),
  };
}

async function assertModuleColors(evaluate) {
  await evaluate(`document.getElementById('xm-content').innerHTML = ${JSON.stringify(`
    <style>
      html:has(.oc-wrap) .xm-content { background: var(--xm-ui-bg, #f2f6fd) !important; }
      .me-profile, .han-rules-batch button { background: #fff; color: white; }
      .me-who h2, .xm-hm-stand-item strong { color: var(--xm-ink); }
      .xm-hm-stand-item.is-1 { background: #fff4d6; }
      .han-live .xm-hm-live-filter-lab, .han-live-group h3 span { color: #262626; }
      .people-page .org-toolbar, .org-table-wrap, .org-filter-pop, button.ghost { background: white; }
      .org-donut-value { fill: #0f172a; }
      .org-chart-legend li { color: #475569; }
    </style>
    <div id="xm-hm"><div class="xm-hm-dashboard-heading"><h2>实时经营指标</h2></div>
      <div class="xm-hm-stand-item is-1"><strong>第一名</strong></div></div>
    <section class="han-live"><strong class="xm-hm-live-filter-lab">店铺列表</strong>
      <div class="han-live-group"><h3><span>店铺</span></h3></div></section>
    <section class="han-goods-stage"><table><thead><tr>
      <th class="han-sheet-group" style="background:#ffe699">商品</th>
    </tr></thead></table></section>
    <div class="me-page"><section class="me-profile"><div class="me-who"><h2>姓名</h2></div></section></div>
    <div class="han-rules"><div class="han-rules-batch"><button>查询</button></div></div>
    <main class="page people-page org-console">
      <div class="org-toolbar"><span class="spacer" id="org-count">24</span><button class="ghost">导入</button></div>
      <article class="org-chart-card"><svg><text class="org-donut-value">24</text></svg>
        <ul class="org-chart-legend"><li>在职人数</li></ul></article>
      <div class="org-table-wrap"><table><tbody><tr><td class="org-cell">
        <input class="org-row-check" type="checkbox"><span class="org-link">店铺</span>
      </td></tr></tbody></table></div>
    </main>`)}`);
  await evaluate(`const pane = document.getElementById('xm-content');
    pane.classList.add('xm-content','xm-pane','is-active');
    pane.insertAdjacentHTML('beforebegin','<div hidden class="xm-pane"><div class="oc-wrap"></div></div>');
    document.body.insertAdjacentHTML('beforeend','<div class="org-filter-pop"><label class="org-filter-item">全选</label></div>');
    XdThemeEngine.apply('classic')`);
  const paneColor = "getComputedStyle(document.getElementById('xm-content')).backgroundColor";
  assert.equal(await evaluate(paneColor), 'rgb(242, 246, 253)', 'classic retains site styles');
  for (const theme of ['plus', 'noir', 'glass', 'shinobi', 'ribbon', 'one-piece', 'kuromi']) {
    await evaluate(`XdThemeEngine.preview('${theme}')`);
    for (const scheme of ['dark', 'light']) {
      await evaluate(`if (document.documentElement.dataset.theme !== '${scheme}') XdThemeEngine.toggleScheme()`);
      assert.equal(await evaluate(paneColor), 'rgba(0, 0, 0, 0)', theme + ' ignores the hidden release tab');
      for (const checked of [false, true]) {
        const ratios = await evaluate(`document.querySelector('.org-row-check').checked = ${checked};
          (${moduleContrast})()`);
        for (const [name, ratio] of Object.entries(ratios)) {
          assert.ok(ratio >= 4.5, `${theme} ${scheme} ${name} contrast ${ratio} (checked=${checked})`);
        }
      }
    }
    await evaluate('XdThemeEngine.cancel()');
  }
  await evaluate("document.querySelector('.org-filter-pop').remove()");
}

async function waitFor(check, description) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(30);
  }
  throw new Error('Timed out: ' + description);
}

async function assertPublishedNoticeForeground(window, evaluate) {
  if (!['win32', 'darwin'].includes(process.platform)) return;
  const coveringWindow = new BrowserWindow({ show: false });
  try {
    for (const state of ['covered', 'minimized', 'hidden']) {
      if (state === 'minimized') window.minimize();
      if (state === 'hidden') window.hide();
      coveringWindow.show();
      coveringWindow.focus();
      await waitFor(() => !window.isFocused(), state + ' workspace');
      await evaluate('window.XmDesktop.showPublishedNotice()');
      await waitFor(() => window.isAlwaysOnTop() && window.isVisible() && !window.isMinimized(),
        'show announcement over the ' + state + ' workspace');
      await waitFor(() => !window.isAlwaysOnTop(), 'restore normal window stacking');
    }
  } finally {
    coveringWindow.destroy();
  }
}

function assertCenteredWindow(window, expected) {
  const actual = window.getBounds();
  const tolerance = process.platform === 'darwin' ? 4 : 0;
  for (const key of ['x', 'y', 'width', 'height']) {
    assert.ok(Math.abs(actual[key] - expected[key]) <= tolerance,
      key + ': expected ' + expected[key] + ', got ' + actual[key]);
  }
}

async function assertWorkspaceFillsWindow(evaluate) {
  assert.equal(await evaluate(`(() => {
    const shell = document.querySelector('.xm-shell');
    const bounds = shell.getBoundingClientRect();
    const style = getComputedStyle(shell);
    return bounds.left === 0 && bounds.top === 0 &&
      bounds.right === innerWidth && bounds.bottom === innerHeight &&
      style.borderTopWidth === '0px' && style.borderRightWidth === '0px' &&
      style.borderBottomWidth === '0px' && style.borderLeftWidth === '0px' &&
      style.borderRadius === '0px';
  })()`), true, 'workspace fills the window without an inset frame');
}

function assertWindowDragRegions(evaluate, workspace) {
  return evaluate(`(() => {
    const region = element => element && getComputedStyle(element).getPropertyValue('app-region');
    const grip = document.querySelector('.xd-window-grip');
    const tabs = document.querySelector('.xm-tabs');
    return {
      grip: region(grip),
      gripWidth: grip?.getBoundingClientRect().width || 0,
      topbar: region(document.querySelector('.xm-topbar')),
      tabs: region(tabs),
      tab: region(tabs?.querySelector('.xm-tab')),
      tabClose: region(tabs?.querySelector('.xm-tab-close')),
      brand: region(document.querySelector('.xd-sidebar .xm-brand')),
      logo: region(document.querySelector('.xd-sidebar .xm-logo')),
      userActions: [...document.querySelectorAll('.xm-topbar .xm-user :is(a, button)')].map(region),
      close: region(document.querySelector('#xd-controls button[title="关闭 App"]'))
    };
  })()`).then(regions => {
    if (process.platform === 'darwin') {
      assert.equal(regions.grip, 'drag');
      assert.ok(regions.gripWidth >= 38);
    } else {
      assert.equal(regions.gripWidth, 0);
    }
    if (workspace) {
      assert.equal(regions.topbar, 'drag');
      assert.equal(regions.tabs, 'drag');
      assert.equal(regions.tab, 'no-drag');
      assert.equal(regions.tabClose, 'no-drag');
      assert.deepEqual(regions.userActions, ['no-drag', 'no-drag']);
      assert.equal(regions.close, 'no-drag');
      if (process.platform === 'win32') {
        assert.equal(regions.brand, 'drag');
        assert.equal(regions.logo, 'no-drag');
      }
    }
  });
}

server.listen(0, '127.0.0.1', async () => {
  const watchdog = setTimeout(() => {
    console.error('Desktop login paint smoke did not complete');
    app.exit(1);
  }, 25000);
  try {
    process.env.XM_DESKTOP_PREVIEW = 'http://127.0.0.1:' + server.address().port;
    require('../main.cjs');
    await app.whenReady();
    await waitFor(() => BrowserWindow.getAllWindows().some(window => window.isVisible()), 'show login');
    const window = BrowserWindow.getAllWindows().find(window => window.isVisible());
    const evaluate = code => window.webContents.mainFrame.executeJavaScript(code);
    const area = screen.getDisplayMatching(window.getBounds()).workArea;
    assertCenteredWindow(window, centeredBounds(area, true));
    assert.equal(await evaluate("!!document.querySelector('#login-form') && !!document.querySelector('#xd-controls') && getComputedStyle(document.documentElement).opacity === '1'"), true);
    await assertWindowDragRegions(evaluate, false);

    const toggleTheme = () => evaluate("document.querySelector('.xd-theme-toggle').click()");
    const currentTheme = () => evaluate("document.documentElement.dataset.theme");
    await toggleTheme();
    const theme = await currentTheme();
    assert.equal(theme, "dark");
    await evaluate("setTimeout(() => document.getElementById('login-form').requestSubmit(), 0)");
    for (const attempt of ['after login', 'after reloading the same URL']) {
      await waitFor(() => pendingHome && loadingOpacity, 'parse home shell ' + attempt);
      assert.equal(window.isVisible(), true);
      assert.equal(loadingOpacity, '0');

      pendingHome.end();
      pendingHome = null;
      loadingOpacity = null;
      await waitFor(() => evaluate("getComputedStyle(document.documentElement).opacity === '1'"), 'show home ' + attempt);
      assert.equal(await evaluate("!!document.querySelector('.xm-topbar #xd-controls') && !!document.querySelector('.xd-sidebar')"), true);
      assertCenteredWindow(window, centeredBounds(area));
      await assertWorkspaceFillsWindow(evaluate);
      await assertWindowDragRegions(evaluate, true);
      assert.equal(await currentTheme(), theme, 'desktop theme persists across login and reload');
      if (attempt === 'after login') window.reload();
    }
    assert.equal(window.isResizable(), true);
    const toggleMaximize = () => evaluate(`document.querySelector('#xd-controls button[title="最大化或还原"]').click()`);
    await toggleMaximize();
    await waitFor(() => window.isMaximized(), 'maximize the workspace');
    await assertWorkspaceFillsWindow(evaluate);
    await toggleMaximize();
    await waitFor(() => !window.isMaximized(), 'restore the workspace');
    await assertWorkspaceFillsWindow(evaluate);
    const firstTheme = await evaluate(`(() => {
      document.querySelector('.xd-appearance-toggle').click();
      const center = document.querySelector('#xd-theme-center');
      const cards = Array.from(center.querySelectorAll('.xd-tc-card'));
      const first = cards.sort((a, b) => a.offsetTop - b.offsetTop)[0];
      center.querySelector('[data-action="close"]').click();
      return first.dataset.theme;
    })()`);
    assert.equal(firstTheme, 'classic', 'Classic appears first in the theme gallery');
    const galleryCheck = await evaluate(`(async () => {
      const center = document.querySelector('#xd-theme-center');
      const viewer = document.querySelector('#xd-theme-viewer');
      const saved = XdThemeEngine.active();
      document.querySelector('.xd-appearance-toggle').click();
      const favorite = center.querySelector('[data-theme="kuromi"] [data-action="favorite"]');
      favorite.click();
      const order = Array.from(center.querySelectorAll('.xd-tc-card'), card => card.dataset.theme);
      center.querySelector('[data-theme="kuromi"] [data-action="zoom"]').click();
      viewer.querySelector('[data-look="split"]').click();
      const ready = async () => {
        for (let i = 0; i < 100; i++) {
          if (viewer.querySelector('[aria-busy="false"]')) break;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        const images = [...viewer.querySelectorAll('img')];
        await Promise.all(images.map(i => i.decode()));
        return images.every(i => i.naturalWidth >= 1280) && images[0].src !== images[1].src &&
          viewer.querySelector('.xd-tv-stage').dataset.look === 'split';
      };
      const full = await ready();
      viewer.dispatchEvent(new KeyboardEvent('keydown', { key:'ArrowRight', bubbles:true }));
      const moved = await ready() && viewer.querySelector('small').textContent.startsWith('3 /');
      viewer.close();
      favorite.click();
      const unchanged = !XdThemeEngine.previewing() && saved === XdThemeEngine.active() && center.open;
      center.querySelector('[data-action="close"]').click();
      XdThemeEngine.preview('glass');
      XdThemeEngine.setMode('glass', 'immersive');
      XdThemeEngine.setEconomy(true);
      const quiet = document.documentElement.dataset.xdParticles === 'off' &&
        document.documentElement.style.getPropertyValue('--xd-blur') === '0px';
      XdThemeEngine.cancel();
      return [order.slice(0, 2), full, moved, unchanged, quiet, XdThemeEngine.economy(),
        await XmDesktop.themePreview('../classic', 'dark'), await XmDesktop.themePreview('classic', '../light')];
    })()`);
    assert.deepEqual(galleryCheck, [['classic', 'kuromi'], true, true, true, true, false, null, null]);
    await assertPointerFeedback(window, evaluate);
    await assertThemeMotion(evaluate);
    await assertDashboardCharts(evaluate);
    await assertModuleColors(evaluate);
    await assertPublishedNoticeForeground(window, evaluate);
    console.log('Desktop login paint smoke passed');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  } finally {
    clearTimeout(watchdog);
    server.closeAllConnections();
    server.close();
  }
});
