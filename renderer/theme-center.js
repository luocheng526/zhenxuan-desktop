
(function () {
  'use strict';

  const button = (label, action, className = '') => '<button type="button" class="xd-tc-button ' + className +
    '" data-action="' + action + '">' + label + '</button>';
  const close = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m6 6 12 12M18 6 6 18"/></svg>';
  const paletteIcon = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 3a9 9 0 0 0 0 18h1a2 2 0 0 0 1.4-3.4 1.2 1.2 0 0 1 .9-2H18a3 3 0 0 0 3-3 9 9 0 0 0-9-9.6Z"/><path d="M7.4 11.8h.1M10 7.8h.1m4.5 0h.1m3.2 3.2h.1" stroke-width="2.4" stroke-linecap="round"/></svg>';

  // The comparison is read-only. Switching slides never enters a live preview.
  function createViewer(engine, gallery) {
    const viewer = document.createElement('dialog');
    viewer.id = 'xd-theme-viewer';
    viewer.setAttribute('aria-labelledby', 'xd-tv-name');
    viewer.innerHTML =
      '<header><button data-step="-1" aria-label="上一套主题" title="上一套主题（←）">‹</button>' +
      '<button data-step="1" aria-label="下一套主题" title="下一套主题（→）">›</button>' +
      '<strong id="xd-tv-name" aria-live="polite"></strong><small></small>' +
      '<div role="group" aria-label="预览外观"><button data-look="light">浅色</button>' +
      '<button data-look="dark">深色</button><button data-look="split">明暗对照</button></div>' +
      '<button data-dismiss aria-label="关闭大图" title="关闭大图（Esc）">' + close + '</button></header>' +
      '<div class="xd-tv-stage"><img alt=""><img alt="">' +
      '<div class="xd-tv-split"><i aria-hidden="true"></i>' +
      '<input aria-label="浅色预览占比" type="range" min="0" max="100" value="50"></div></div>' +
      '<footer role="status"></footer>';
    document.body.appendChild(viewer);
    const [light, dark] = viewer.querySelectorAll('img');
    const slider = viewer.querySelector('input');
    const status = viewer.querySelector('footer');
    const stage = viewer.querySelector('.xd-tv-stage');
    let slides, index, look, request = 0;

    function split() {
      stage.style.setProperty('--split', slider.value + '%');
      slider.setAttribute('aria-valuetext', '浅色 ' + slider.value + '%，深色 ' + (100 - slider.value) + '%');
    }

    async function load() {
      const ticket = ++request;
      const { id, name } = slides[index];
      viewer.querySelector('strong').textContent = name;
      viewer.querySelector('small').textContent = (index + 1) + ' / ' + slides.length;
      stage.setAttribute('aria-busy', 'true');
      status.textContent = '正在读取高清预览…';
      const sources = await Promise.all(['light', 'dark'].map(async scheme => {
        try {
          const src = await window.XmDesktop.themePreview(id, scheme);
          if (!src || ticket !== request) return null;
          const image = new Image();
          image.src = src;
          await image.decode();
          return src;
        } catch { return null; }
      }));
      if (ticket !== request || !viewer.open) return;
      const complete = sources.every(Boolean);
      light.src = sources[0] || sources[1] || engine.art[id].preview;
      dark.src = sources[1] || light.src;
      light.alt = name + (complete ? '浅色桌面' : '桌面');
      dark.alt = name + '深色桌面';
      for (const control of viewer.querySelectorAll('[data-look]')) control.disabled = !complete;
      stage.setAttribute('aria-busy', 'false');
      show(look);
    }

    function show(value) {
      look = value;
      const complete = !viewer.querySelector('[data-look]').disabled;
      stage.dataset.look = complete ? look : 'light';
      for (const control of viewer.querySelectorAll('[data-look]')) {
        control.setAttribute('aria-pressed', String(complete && control.dataset.look === look));
      }
      if (stage.getAttribute('aria-busy') === 'true') return;
      status.textContent = !complete ? '仅提供单张预览' : look === 'split'
        ? '左侧浅色 · 右侧深色　拖动分隔线对照外观'
        : '← → 切换主题　·　Esc 返回主题浏览';
    }

    function move(step) {
      index = (index + step + slides.length) % slides.length;
      load();
    }
    viewer.addEventListener('click', event => {
      const control = event.target.closest('button');
      if (!control) return;
      if (control.hasAttribute('data-dismiss')) viewer.close();
      else if (control.dataset.step) move(Number(control.dataset.step));
      else show(control.dataset.look);
    });
    viewer.addEventListener('keydown', event => {
      if (event.target === slider || event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      event.stopPropagation();
      move(event.key === 'ArrowLeft' ? -1 : 1);
    });
    slider.addEventListener('input', split);
    viewer.addEventListener('close', () => {
      if (viewer.open) return;
      request++;
      light.removeAttribute('src');
      dark.removeAttribute('src');
    });
    return id => {
      slides = Array.from(gallery.children, card => engine.themes.find(t => t.id === card.dataset.theme))
        .filter(theme => engine.art[theme.id]?.preview);
      index = slides.findIndex(theme => theme.id === id);
      if (index < 0) return;
      look = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
      slider.value = '50';
      split();
      viewer.showModal();
      load();
    };
  }

  window.XdMountThemeCenter = function (controls, appearanceButton) {
    const engine = window.XdThemeEngine;
    const dialog = document.createElement('dialog');
    dialog.id = 'xd-theme-center';
    dialog.setAttribute('aria-labelledby', 'xd-theme-title');
    dialog.innerHTML =
      '<header class="xd-tc-header"><div><span class="xd-tc-kicker">' + paletteIcon + '桌面设置</span>' +
      '<h1 id="xd-theme-title" tabindex="-1">个性主题</h1><p>挑选桌面外观，选择适合当前工作的主题模式。</p></div>' +
      '<div class="xd-tc-header-tools">' + button('恢复默认主题', 'classic') +
      '<button class="xd-tc-button xd-tc-close" type="button" data-action="close" aria-label="关闭个性主题">' + close + '</button></div></header>' +
      '<nav class="xd-tc-nav" aria-label="主题设置">' + button('主题浏览', 'browse') + button('高级自定义', 'customize') + '</nav>' +
      '<div class="xd-tc-scroll"><section class="xd-tc-gallery" aria-label="主题浏览"></section>' +
      '<section class="xd-tc-settings" aria-label="高级自定义" hidden></section></div>' +
      '<footer class="xd-tc-footer"><span role="status"></span><span class="xd-tc-footer-preview" hidden>' +
      button('取消预览', 'cancel') + button('立即应用', 'commit', 'xd-tc-primary') + '</span></footer>';

    const floating = document.createElement('div');
    floating.id = 'xd-theme-preview-bar';
    floating.setAttribute('role', 'region');
    floating.setAttribute('aria-label', '主题预览');
    floating.hidden = true;
    floating.innerHTML = '<span role="status"></span><div>' + button('主题设置', 'customize') +
      button('取消预览', 'cancel') + button('立即应用', 'commit', 'xd-tc-primary') + '</div>';

    const gallery = dialog.querySelector('.xd-tc-gallery');
    const settings = dialog.querySelector('.xd-tc-settings');
    const scroll = dialog.querySelector('.xd-tc-scroll');
    const focusedGallery = dialog.querySelector('[data-action="browse"]');
    const focusedSettings = dialog.querySelector('[data-action="customize"]');
    const notices = dialog.querySelector('.xd-tc-footer [role="status"]');
    let returnFocus;
    let section = 'browse';
    let lastSettings;
    let lastActive;
    let lastPreview;

    function media(theme) {
      const assets = engine.art[theme.id];
      if (!assets?.cover && !assets?.preview) {
        return '<div class="xd-tc-cover xd-tc-cover-fallback" aria-hidden="true"></div>';
      }
      return '<div class="xd-tc-cover' + (theme.id === 'classic' ? ' xd-tc-cover-classic' : '') + '">' +
        (assets.cover ? '<img class="xd-tc-art" alt="" loading="lazy" decoding="async" src="' + assets.cover + '">' : '') +
        (assets.preview ? '<img class="xd-tc-desktop" loading="lazy" decoding="async" alt="' + theme.name +
          '桌面完整预览" src="' + assets.preview + '">' +
          '<button type="button" class="xd-tc-zoom" data-action="zoom" aria-label="放大查看' + theme.name + '" aria-haspopup="dialog">' +
          '<span><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">' +
          '<path d="M3 8V3h5m4 0h5v5m0 4v5h-5m-4 0H3v-5"/></svg>查看大图</span></button>' : '') + '</div>';
    }

    for (const theme of engine.themes) {
      const card = document.createElement('article');
      card.className = 'xd-tc-card';
      card.dataset.theme = theme.id;
      card.style.setProperty('--cover-main', theme.swatches[0]);
      card.style.setProperty('--cover-sub', theme.swatches[1]);
      card.innerHTML = media(theme) +
        '<div class="xd-tc-card-info"><div class="xd-tc-card-top"><span>' + theme.studio +
        '</span><span class="xd-tc-in-use" hidden>当前使用</span>' +
        (theme.id === 'classic' ? '' : '<button type="button" data-action="favorite">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round">' +
          '<path d="m12 2 3.1 6.6 7.1 1-5.2 5 1.3 7.2-6.3-3.5-6.3 3.5L7 14.6l-5.2-5 7.1-1Z"/></svg></button>') + '</div>' +
        '<h2>' + theme.name + '</h2><p>' + theme.description + '</p>' +
        '<div class="xd-tc-palette" aria-label="主题配色">' + theme.swatches.map(color =>
          '<span title="' + color + '" style="--swatch:' + color + '"></span>').join('') +
        (theme.signature ? '<small>' + theme.signature + '</small>' : '') + '</div>' +
        '<div class="xd-tc-actions">' + button('实时预览', 'preview') +
        button('立即应用', 'apply', 'xd-tc-primary') + '</div></div>';
      gallery.appendChild(card);
    }

    const openViewer = createViewer(engine, gallery);
    const favoriteKey = 'xm-desktop-theme-favorites-v1';
    let favorites = new Set();
    try {
      const saved = JSON.parse(localStorage.getItem(favoriteKey));
      if (Array.isArray(saved)) favorites = new Set(saved.filter(id => engine.themes.some(t => t.id === id)));
    } catch { /* Storage can be unavailable. */ }

    function orderCards() {
      const cards = new Map(Array.from(gallery.children, card => [card.dataset.theme, card]));
      const rank = id => id === 'classic' ? 0 : favorites.has(id) ? 1 : 2;
      const ordered = [...engine.themes].sort((a, b) => rank(a.id) - rank(b.id));
      ordered.forEach(({ id, name }, index) => {
        const card = cards.get(id);
        const star = card.querySelector('[data-action="favorite"]');
        if (star) {
          const saved = favorites.has(id);
          star.setAttribute('aria-pressed', String(saved));
          star.title = saved ? '取消收藏' : '收藏到经典之后';
          star.setAttribute('aria-label', '收藏' + name);
        }
        if (gallery.children[index] !== card) gallery.insertBefore(card, gallery.children[index]);
      });
    }
    orderCards();

    function toggleFavorite(id, control) {
      if (favorites.has(id)) favorites.delete(id);
      else favorites.add(id);
      try { localStorage.setItem(favoriteKey, JSON.stringify([...favorites])); } catch { /* Session only. */ }
      orderCards();
      control.focus({ preventScroll: true });
      control.closest('.xd-tc-card').scrollIntoView({ block: 'nearest' });
    }

    function range(name, label, suffix, step = 1) {
      const [min, max] = engine.model.limits[name];
      return '<label class="xd-tc-range"><span>' + label + '<output data-for="' + name + '"></output></span>' +
        '<input type="range" data-opt="' + name + '" min="' + min + '" max="' + max +
        '" step="' + step + '" data-suffix="' + suffix + '"></label>';
    }

    function toggle(name, label) {
      return '<label class="xd-tc-toggle"><span>' + label + '</span><input type="checkbox" data-opt="' + name + '"></label>';
    }

    function buildSettings(theme) {
      const scheme = '<label class="xd-tc-toggle"><span>外观模式</span><select data-opt="scheme">' +
        '<option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select></label>';
      const economy = toggle('economy', '全局节能模式') + '<p>暂停装饰动画、粒子和跟随高光，降低玻璃模糊开销。</p>';
      const samples = theme.id === 'classic' ? '' : range('sceneDuration', '背景转场时长', ' 秒', 100) +
        '<div class="xd-tc-samples" role="group" aria-label="动效试播"><span>动效试播</span>' +
        button('转场', 'replay') + button('点击', 'sample-click') + button('加载', 'sample-load') +
        button('成功', 'sample-success') + '<small hidden></small></div>';
      if (!theme.light) {
        settings.innerHTML = '<div class="xd-tc-setting-card"><h2>' + theme.name + '</h2><p>这套主题使用基础外观设置。</p>' +
          scheme + toggle('legacyMotion', '动画效果') + economy + samples + button('浏览主题', 'browse') + '</div>';
        return;
      }
      const modeButtons = Object.entries(engine.model.modes).map(([id, item]) =>
        '<label><input type="radio" name="xd-theme-mode" data-opt="mode" value="' + id + '"><strong>' + item.name +
        '</strong><small>' + item.detail + '</small></label>').join('');
      settings.innerHTML =
        '<div class="xd-tc-setting-lead"><div><h2>' + theme.name + '</h2><p>每种模式的调整都会独立保存。</p></div>' +
        button('恢复主题默认设置', 'reset') + '</div>' +
        '<fieldset class="xd-tc-mode"><legend>主题模式</legend>' + modeButtons + '</fieldset>' +
        '<div class="xd-tc-setting-grid"><div class="xd-tc-setting-card"><h3>背景与效果</h3>' +
        toggle('art', '背景图片') +
        (theme.scenes?.length > 1 ? '<label class="xd-tc-toggle"><span>背景场景</span><select data-opt="scene"></select></label>' : '') +
        range('opacity', '背景透明度', '%') + range('blur', '玻璃模糊强度', ' px') +
        toggle('decorations', '主题装饰') + toggle('motion', '动画效果') + range('strength', '动画强度', '%') +
        samples + '</div>' +
        '<div class="xd-tc-setting-card"><h3>界面与阅读</h3>' +
        '<label class="xd-tc-toggle"><span>主题强调色</span><input type="color" data-opt="accent"></label>' +
        range('radius', '界面圆角程度', ' px') + range('density', '界面紧凑度', '') + range('font', '字体大小', ' px') +
        scheme + economy +
        (theme.portraits ? '<div class="xd-tc-portraits"><h3>本地角色图</h3><p>仅导入已获授权的图片。开启主题装饰后显示。</p>' +
          '<div>' + [['sales', '成交额'], ['spend', '推广花费'], ['fee', '费比']].map(([slot, title]) =>
            '<span><button type="button" data-slot="' + slot + '" title="选择' + title + '卡片的角色图">' + title +
            '</button><button type="button" data-clear-slot="' + slot + '" hidden>移除</button></span>').join('') +
          '</div><p role="alert"></p></div>' : '') +
        '<button type="button" class="xd-tc-button xd-tc-peek" data-action="peek">' +
          (engine.previewing() ? '查看实时预览' : '返回工作区') + '</button></div></div>';
      const scenes = settings.querySelector('[data-opt="scene"]');
      if (scenes) {
        for (const item of theme.scenes) scenes.add(new Option(item.label, item.id));
      }
    }

    function sync() {
      const id = engine.current();
      const view = engine.themes.find(theme => theme.id === id);
      const saved = engine.active();
      const preview = engine.previewing();
      const mode = view.light ? engine.model.modes[engine.getProfile(id).mode].name : '';
      const currentLabel = view.name + (mode ? ' · ' + mode : '');
      const label = '个性主题（' + currentLabel + '）';
      appearanceButton.title = label;
      appearanceButton.setAttribute('aria-label', label);
      const status = preview ? '正在预览 ' + currentLabel : '当前使用 ' + currentLabel;
      if (notices.textContent !== status) notices.textContent = status;
      floating.hidden = !preview || dialog.open;
      if (preview && floating.firstElementChild.textContent !== status) floating.firstElementChild.textContent = status;
      dialog.querySelector('.xd-tc-footer-preview').hidden = !preview;
      if (lastActive !== saved || lastPreview !== preview) {
        for (const card of gallery.children) {
          const inUse = card.dataset.theme === saved;
          card.querySelector('.xd-tc-in-use').hidden = !inUse;
          card.querySelector('[data-action="apply"]').disabled = inUse;
          card.querySelector('[data-action="preview"]').disabled = inUse || card.dataset.theme === preview;
        }
        lastActive = saved;
        lastPreview = preview;
      }
      if (lastSettings !== id) {
        buildSettings(view);
        lastSettings = id;
      }
      const peek = settings.querySelector('[data-action="peek"]');
      if (peek) peek.textContent = preview ? '查看实时预览' : '返回工作区';
      const options = view.light ? engine.settings(id) : { legacyMotion: engine.legacyMotion() };
      if (!view.defaults?.scheme) options.scheme = engine.baseScheme();
      options.economy = engine.economy();
      options.sceneDuration = engine.sceneDuration();
      const samples = settings.querySelector('.xd-tc-samples');
      if (samples) {
        const enabled = view.light ? options.motion && options.strength && options.decorations : options.legacyMotion;
        const message = options.economy ? '节能模式已暂停动效试播' : engine.reduced() ? '系统已开启减少动态效果'
          : enabled ? '' : view.light ? '开启装饰与动画并调高强度后可试播' : '开启动画后可试播';
        for (const control of samples.querySelectorAll('button')) control.disabled = !!message;
        const hint = samples.querySelector('small');
        hint.hidden = !message;
        if (hint.textContent !== message) hint.textContent = message;
      }
      if (view.portraits) {
        const pictures = engine.getProfile(id).portraits || {};
        for (const slot of settings.querySelectorAll('[data-slot]')) {
          const img = pictures[slot.dataset.slot];
          slot.style.setProperty('--portrait', img ? 'url("' + img + '")' : 'none');
          slot.classList.toggle('has-image', !!img);
          slot.nextElementSibling.hidden = !img;
        }
      }
      for (const input of settings.querySelectorAll('[data-opt]')) {
        const name = input.dataset.opt;
        if (name === 'mode') {
          input.checked = input.value === engine.getProfile(id).mode;
        } else if (input.type === 'checkbox') {
          input.checked = options[name];
          if (name === 'motion' || name === 'legacyMotion') {
            input.disabled = engine.reduced();
            input.title = input.disabled ? '系统已开启减少动态效果' : '';
          }
        } else {
          if (name === 'blur') {
            input.disabled = options.economy;
            input.title = options.economy ? '节能模式已暂停模糊，关闭后恢复原值' : '';
          }
          if (name === 'scene') input.disabled = !options.art;
          const value = options[name] || (name === 'accent' ? engine.palette(id).accent : options[name]);
          if (input.value !== String(value)) input.value = value;
          const output = settings.querySelector('output[data-for="' + name + '"]');
          if (name === 'sceneDuration') {
            input.title = '仅调节入场时间，沉浸模式下背景会持续播放';
            output.value = (value / 1000).toFixed(1) + input.dataset.suffix;
            input.setAttribute('aria-valuetext', output.value);
            continue;
          }
          if (output) output.value = name === 'blur' && options.economy ? '已暂停' : name === 'density'
            ? (value === 0 ? '标准' : (value < 0 ? '紧凑 ' + -value : '宽松 ' + value))
            : value + input.dataset.suffix;
        }
      }
    }

    function setSection(next) {
      section = next;
      gallery.hidden = next !== 'browse';
      settings.hidden = next !== 'customize';
      focusedGallery.setAttribute('aria-pressed', String(next === 'browse'));
      focusedSettings.setAttribute('aria-pressed', String(next === 'customize'));
      scroll.scrollTop = 0;
    }

    function open(next = section, trigger = appearanceButton) {
      if (!dialog.open) {
        if (!returnFocus || !engine.previewing()) returnFocus = trigger;
        dialog.showModal();
      }
      setSection(next);
      sync();
      dialog.querySelector('h1').focus();
    }

    function finishClose() {
      if (!dialog.open) return;
      dialog.close();
      engine.cancel();
      sync();
      if (returnFocus?.isConnected) returnFocus.focus();
    }

    function reveal() {
      if (dialog.open) dialog.close();
      sync();
      if (engine.previewing()) floating.querySelector('[data-action="customize"]').focus();
      else appearanceButton.focus();
    }

    function handle(event) {
      const control = event.target.closest('button[data-action]');
      if (!control) return;
      const id = control.closest('.xd-tc-card[data-theme]')?.dataset.theme;
      const preview = engine.previewing();
      switch (control.dataset.action) {
        case 'zoom': openViewer(id); break;
        case 'favorite': toggleFavorite(id, control); break;
        case 'preview': engine.preview(id); reveal(); break;
        case 'peek': reveal(); break;
        case 'sample-click':
        case 'sample-load':
        case 'sample-success':
          // A physical press already played the click sample at the pointer.
          if (control.dataset.action === 'sample-click' && event.detail) break;
          control.dispatchEvent(new CustomEvent('xd:sample-motion', { bubbles: true }));
          break;
        case 'replay':
          reveal();
          document.dispatchEvent(new CustomEvent('xd:replay-motion'));
          break;
        case 'apply':
        case 'commit': {
          const next = id || preview;
          if (next) engine.apply(next);
          dialog.dispatchEvent(new CustomEvent('xd:theme-success', { bubbles: true }));
          if (!dialog.open) appearanceButton.focus();
          else focusedGallery.focus();
          break;
        }
        case 'cancel':
          engine.cancel();
          (dialog.open ? focusedGallery : appearanceButton).focus();
          break;
        case 'classic': engine.apply('classic'); setSection('browse'); focusedGallery.focus(); break;
        case 'reset': engine.reset(engine.current()); break;
        case 'close': finishClose(); break;
        case 'browse': setSection('browse'); focusedGallery.focus(); break;
        case 'customize':
          if (dialog.open) { setSection('customize'); focusedSettings.focus(); }
          else open('customize');
          break;
      }
    }

    function updateOption(event) {
      const input = event.target.closest('[data-opt]');
      if (!input || (event.type === 'input') !== ['range', 'color'].includes(input.type)) return;
      const name = input.dataset.opt;
      if (name === 'mode') engine.setMode(engine.current(), input.value);
      else if (name === 'scheme') engine.setScheme(input.value);
      else if (name === 'economy') engine.setEconomy(input.checked);
      else if (name === 'legacyMotion') engine.setLegacyMotion(input.checked);
      else {
        const value = input.type === 'checkbox' ? input.checked : input.type === 'range' ? input.valueAsNumber : input.value;
        engine.setOption(engine.current(), name, value);
      }
    }

    settings.addEventListener('click', event => {
      const { slot, clearSlot } = event.target.dataset;
      const id = engine.current();
      if (clearSlot) engine.setPortrait(id, clearSlot, null);
      if (!slot) return;
      const alert = settings.querySelector('[role="alert"]');
      const preview = engine.previewing();
      const picker = document.createElement('input');
      picker.type = 'file';
      picker.accept = 'image/png,image/webp,image/jpeg';
      picker.onchange = async () => {
        alert.textContent = '';
        const file = picker.files[0];
        if (!file) return;
        if (!picker.accept.split(',').includes(file.type) || file.size > 10 * 1024 * 1024) {
          alert.textContent = '请选择不超过 10 MB 的 PNG、JPG 或 WebP 图片。';
          return;
        }
        try {
          const image = await createImageBitmap(file);
          try {
            if (id !== engine.current() || preview !== engine.previewing() || !dialog.open) return;
            const canvas = document.createElement('canvas');
            const scale = Math.min(1, 320 / Math.max(image.width, image.height));
            canvas.width = Math.max(1, Math.round(image.width * scale));
            canvas.height = Math.max(1, Math.round(image.height * scale));
            canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
            const data = canvas.toDataURL('image/webp', .87);
            if (data.length >= 160000) throw Error('large');
            engine.setPortrait(id, slot, data);
          } finally { image.close(); }
        } catch {
          alert.textContent = '无法读取该图片，请尝试更小的文件。';
        }
      };
      picker.click();
    });
    dialog.addEventListener('click', handle);
    floating.addEventListener('click', handle);
    dialog.addEventListener('input', updateOption);
    dialog.addEventListener('change', updateOption);
    dialog.addEventListener('cancel', event => { event.preventDefault(); finishClose(); });
    dialog.addEventListener('close', sync);
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || dialog.open || !engine.previewing() ||
        event.target.closest?.('dialog[open], [popover]:popover-open')) return;
      engine.cancel();
      appearanceButton.focus();
    });
    document.addEventListener('click', event => {
      const entry = event.target.closest('.me-page [data-soon="界面偏好"]');
      if (!entry) return;
      event.preventDefault();
      event.stopPropagation();
      open('browse', entry);
    }, true);
    function labelSettingsEntry() {
      for (const entry of document.querySelectorAll('.me-page [data-soon="界面偏好"]:not([data-xd-theme-entry])')) {
        const text = [...entry.querySelectorAll('span, strong, b')].find(element => element.textContent === '界面偏好');
        if (text) text.textContent = '个性主题';
        entry.setAttribute('aria-label', '个性主题');
        entry.dataset.xdThemeEntry = '';
      }
    }
    const workspace = document.querySelector('.xm-workspace');
    if (workspace) {
      const observer = new MutationObserver(records => {
        if (records.some(record => [...record.addedNodes].some(node =>
          node.nodeType === 1 && (node.matches('.me-page, [data-soon="界面偏好"]') || node.querySelector('.me-page'))))) labelSettingsEntry();
      });
      observer.observe(workspace, { childList: true, subtree: true });
      labelSettingsEntry();
    }
    controls.prepend(appearanceButton);
    appearanceButton.setAttribute('aria-haspopup', 'dialog');
    appearanceButton.addEventListener('click', () => open('browse'));
    document.body.append(dialog, floating);
    engine.subscribe(sync);
    sync();
  };
})();
