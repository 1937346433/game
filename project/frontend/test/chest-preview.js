(function () {
  'use strict';
  var status = document.getElementById('load-status'), G = window.G, study = window.ChestStudy;
  var entries = [], dirty = new Set(), scheduled = 0, game, chest, lamps;
  var lightMode = 'study', selected = null, drag = null;
  var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var stateNames = { closed: '待开启', open: '已打开', empty: '已取空' };
  var lightDescriptions = {
    study: '三盏游戏内立灯共同照亮材质。切到「旧宅暗光」可观察单灯下的辨识度。',
    room: '只保留一盏暖色立灯，沿用游戏的暗部衰减与阴影，比较箱子在旧宅里的表现。',
    dark: '附近的立灯全部熄灭。保留游戏原有的微光与远处照明，观察暗处轮廓。'
  };
  function fail(error) {
    status.hidden = false; status.classList.add('error');
    status.textContent = '预览载入遇到问题：' + (error && error.message || error) + '。请保持此 HTML 与项目内的 js、assets 文件夹相对位置不变。';
  }
  window.addEventListener('error', function (event) { fail(event.error || event.message); });

  function createScene() {
    var rows = [];
    for (var row = 0; row < 17; row++) rows.push(row === 0 || row === 16 ? '####################' : '#AAAAAAAAAAAAAAAAAA#');
    var def = {
      name: '旧宅 · 道具样机室', seed: 8241, floor: 1, light: .9, showExit: false, spawn: [11, 10], tiles: rows,
      props: [
        { kind: 'chest', chestStyle: 'oak', at: [9, 8], tw: 1.4, th: 1.4, label: '道具箱' },
        { kind: 'lamp', at: [7.5, 9.5], tw: .8, th: .8, lit: true, solid: false },
        { kind: 'lamp', at: [11, 7], tw: .8, th: .8, lit: true, solid: false },
        { kind: 'lamp', at: [11, 11.5], tw: .7, th: .7, lit: true, solid: false },
        { kind: 'shelf', at: [6, 5.5], tw: 1.6, th: .7, rot: 0 },
        { kind: 'barrel', at: [13, 6], tw: .8, th: .8 },
        { kind: 'sack', at: [12.5, 7.3], tw: .8, th: .8 },
        { kind: 'books', at: [6.6, 6.9], tw: .7, th: .7, rot: -.2, solid: false },
        { kind: 'urn', at: [5, 8], tw: .75, th: .75 }
      ]
    };
    G.Map.define('preview.chests', def, true);
    var world = G.Map.build('preview.chests');
    if (!world) throw new Error('无法构建箱子预览房间');
    chest = world.props[0]; lamps = world.props.filter(function (p) { return p.kind === 'lamp'; });
    var canvas = document.createElement('canvas'); canvas.width = 960; canvas.height = 540;
    var player = G.createPlayer(chest.x + 61, chest.y + 49);
    player.dirX = -1; player.dirY = -1; player.grounded = true; player.hurtFlash = 0; player.invuln = 0;
    game = { canvas: canvas, ctx: canvas.getContext('2d', { alpha: false }), world: world, player: player,
      enemies: [], bullets: [], pickups: [], time: 3, elapsed: 0, state: 'playing', portalReady: false, dpr: 1, scale: 1 };
    G.Camera.shake = 0; G.Render3D.coverFade.enabled = false; G.Render3D.setQuality('fine');
    G.PlayerRig.reset(); G.PlayerRig.update(game, 1 / 60);
    G.Cape.reset(); G.Cape.update(game, 1 / 60); G.Lights.reset();
    G.Render3D.snap(player.x, player.y);
  }

  function renderEntry(entry) {
    var s = entry.style;
    chest.chestStyle = s.id; chest.chestOpen = entry.open; chest.chestEmpty = entry.state === 'empty';
    chest.rot = entry.angle;
    G.Render3D.snap(game.player.x, game.player.y); G.Render3D.render(game, 1 / 60);
    var sceneContext = entry.scene.getContext('2d');
    sceneContext.imageSmoothingEnabled = false; sceneContext.drawImage(game.canvas, 0, 0, entry.scene.width, entry.scene.height);
    var target = entry.detail, ctx = target.getContext('2d'); ctx.imageSmoothingEnabled = false;
    if (entry.fullScene) {
      ctx.fillStyle = '#0b130f'; ctx.fillRect(0, 0, target.width, target.height);
      var viewHeight = target.width * 9 / 16;
      ctx.drawImage(game.canvas, 0, (target.height - viewHeight) / 2, target.width, viewHeight);
    } else {
      // This is a crop of the game frame, not a new camera or a rescaled model.
      var point = G.Render3D.project(chest.x, chest.y - 3, 24), scale = game.canvas.width / G.Render3D.SW;
      var cropWidth = 138 * scale, cropHeight = cropWidth * 3 / 4;
      var x = Math.max(0, Math.min(game.canvas.width - cropWidth, point.x * scale - cropWidth / 2));
      var y = Math.max(0, Math.min(game.canvas.height - cropHeight, point.y * scale - cropHeight / 2));
      ctx.drawImage(game.canvas, Math.round(x), Math.round(y), cropWidth, cropHeight, 0, 0, target.width, target.height);
    }
    entry.card.querySelector('.view-label').textContent = entry.fullScene ? '游戏机位 · 角色尺寸参照' : '实机局部 · 像素放大';
    entry.card.querySelector('.state-label').textContent = stateNames[entry.state];
  }

  function drawPending(now) {
    scheduled = 0;
    try {
      entries.forEach(function (entry) {
        if (entry.animation) {
          var a = entry.animation, t = Math.min(1, (now - a.start) / 550), ease = 1 - Math.pow(1 - t, 3);
          entry.open = a.from + (a.to - a.from) * ease; dirty.add(entry);
          if (t === 1) entry.animation = null;
        }
      });
      var batch = Array.from(dirty); dirty.clear(); batch.forEach(renderEntry);
      if (entries.some(function (entry) { return entry.animation; })) scheduled = requestAnimationFrame(drawPending);
      if (!status.classList.contains('error')) status.hidden = true;
    } catch (error) { entries.forEach(function (entry) { entry.animation = null; }); fail(error); }
  }
  function redraw(entry) {
    if (entry) dirty.add(entry); else entries.forEach(function (item) { dirty.add(item); });
    if (!scheduled) scheduled = requestAnimationFrame(drawPending);
  }
  function syncAllStates() {
    var common = entries.length && entries.every(function (entry) { return entry.state === entries[0].state; }) ? entries[0].state : null;
    document.querySelectorAll('[data-all-state]').forEach(function (button) { button.setAttribute('aria-pressed', String(button.dataset.allState === common)); });
  }
  function setState(entry, state, immediate) {
    entry.state = state; var target = state === 'closed' ? 0 : 1;
    entry.card.querySelectorAll('[data-state]').forEach(function (button) { button.setAttribute('aria-pressed', String(button.dataset.state === state)); });
    if (immediate || reducedMotion.matches || Math.abs(target - entry.open) < .001) { entry.open = target; entry.animation = null; }
    else entry.animation = { from: entry.open, to: target, start: performance.now() };
    entry.detail.setAttribute('aria-label', entry.style.name + '，' + stateNames[state] + '，可拖动或按方向键旋转');
    syncAllStates(); redraw(entry);
  }
  function setLight(mode) {
    lightMode = mode;
    lamps.forEach(function (lamp, index) { lamp.lit = mode === 'study' || mode === 'room' && index === 0; });
    game.world.light = mode === 'study' ? .9 : .6;
    G.Lights.reset();
    document.querySelectorAll('[data-light]').forEach(function (button) { button.setAttribute('aria-pressed', String(button.dataset.light === mode)); });
    document.getElementById('light-description').textContent = lightDescriptions[mode]; redraw();
  }
  function choose(entry) {
    selected = entry.style;
    entries.forEach(function (item) {
      var active = item === entry, button = item.card.querySelector('.choose-button');
      item.card.classList.toggle('is-selected', active); button.setAttribute('aria-pressed', String(active));
      button.textContent = active ? '已选择 ' + item.style.code + '  ✓' : '选择此款 ＋';
    });
    document.getElementById('selection-copy').textContent = '已选 ' + selected.code + ' · ' + selected.name + '。告诉我想将哪个箱子换成这款，或在编辑器的「箱子款式」中选择。';
    document.getElementById('copy-choice').disabled = false;
    document.getElementById('copy-choice').textContent = '复制选择';
  }

  function createCard(style) {
    var card = document.getElementById('style-template').content.firstElementChild.cloneNode(true);
    card.id = 'style-' + style.id; card.style.setProperty('--accent', style.accent);
    var text = { '.card-number': style.code, '.card-english': style.english, '.card-name': style.name,
      '.material-label': style.material, '.card-description': style.description, '.detail-copy': style.detail, '.use-copy': style.use };
    Object.keys(text).forEach(function (selector) { card.querySelector(selector).textContent = text[selector]; });
    style.palette.forEach(function (color) { var swatch = document.createElement('i'); swatch.style.background = color; swatch.title = color; card.querySelector('.palette').appendChild(swatch); });
    style.tags.forEach(function (tag) { var span = document.createElement('span'); span.textContent = tag; card.querySelector('.tags').appendChild(span); });
    card.querySelector('.solo-link').href = window.CHEST_STUDY_PORTABLE
      ? 'chest-' + style.id + '.html' : 'chest-preview.html?style=' + style.id;
    var entry = { style: style, card: card, detail: card.querySelector('.detail-canvas'), scene: card.querySelector('.scene-canvas'),
      state: 'closed', open: 0, angle: -Math.PI / 6, animation: null, fullScene: false };
    entry.detail.setAttribute('aria-label', style.name + '，可拖动或按方向键旋转');
    entry.scene.setAttribute('aria-label', style.name + '在游戏场景中的尺寸与角色参照');
    card.querySelectorAll('[data-state]').forEach(function (button) { button.addEventListener('click', function () { setState(entry, button.dataset.state); }); });
    card.querySelector('.rotate-button').addEventListener('click', function () { entry.angle += Math.PI / 4; redraw(entry); });
    card.querySelector('.choose-button').addEventListener('click', function () { choose(entry); });
    var contextButton = card.querySelector('.context-toggle');
    contextButton.addEventListener('click', function () {
      entry.fullScene = !entry.fullScene; contextButton.setAttribute('aria-pressed', String(entry.fullScene));
      contextButton.textContent = entry.fullScene ? '返回箱体近景 ↙' : '游戏机位 / 放大 ↗'; redraw(entry);
    });
    entry.detail.addEventListener('pointerdown', function (event) {
      if (event.button !== 0 || !event.isPrimary) return;
      drag = { entry: entry, pointer: event.pointerId, x: event.clientX, angle: entry.angle };
      entry.detail.setPointerCapture(event.pointerId);
    });
    entry.detail.addEventListener('pointermove', function (event) {
      if (!drag || drag.entry !== entry || drag.pointer !== event.pointerId) return;
      entry.angle = drag.angle + (event.clientX - drag.x) * .012; redraw(entry);
    });
    function endDrag(event) { if (drag && drag.pointer === event.pointerId) drag = null; }
    entry.detail.addEventListener('pointerup', endDrag); entry.detail.addEventListener('pointercancel', endDrag);
    entry.detail.addEventListener('lostpointercapture', endDrag);
    entry.detail.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); entry.angle += event.key === 'ArrowLeft' ? -.15 : .15; redraw(entry); }
      else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setState(entry, entry.state === 'closed' ? 'open' : 'closed'); }
    });
    entries.push(entry); document.getElementById('style-grid').appendChild(card);
  }

  function bindControls() {
    document.querySelectorAll('[data-light]').forEach(function (button) { button.addEventListener('click', function () { setLight(button.dataset.light); }); });
    document.querySelectorAll('[data-all-state]').forEach(function (button) { button.addEventListener('click', function () { entries.forEach(function (entry) { setState(entry, button.dataset.allState); }); }); });
    document.getElementById('angle-control').addEventListener('change', function (event) { entries.forEach(function (entry) { entry.angle = Number(event.target.value) * Math.PI / 180; }); redraw(); });
    document.getElementById('reset-view').addEventListener('click', function () {
      document.getElementById('angle-control').value = '-30';
      entries.forEach(function (entry) {
        entry.angle = -Math.PI / 6; entry.fullScene = false; setState(entry, 'closed', true);
        var button = entry.card.querySelector('.context-toggle'); button.setAttribute('aria-pressed', 'false'); button.textContent = '游戏机位 / 放大 ↗';
      });
      setLight('study');
    });
    document.getElementById('copy-choice').addEventListener('click', async function () {
      if (!selected) return;
      var text = '我希望使用 ' + selected.code + ' · ' + selected.name + '。', copied = false;
      try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); copied = true; } } catch (_) {}
      if (!copied) {
        var area = document.createElement('textarea'); area.value = text; area.style.cssText = 'position:fixed;left:0;top:0;opacity:0;pointer-events:none';
        document.body.appendChild(area); area.select();
        try { copied = document.execCommand('copy'); } catch (_) {} area.remove();
      }
      this.textContent = copied ? '已复制 ✓' : '请手动复制';
      if (!copied) document.getElementById('selection-copy').textContent = text;
    });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && scheduled) { cancelAnimationFrame(scheduled); scheduled = 0; }
      else if (!document.hidden) redraw();
    });
    reducedMotion.addEventListener('change', function () {
      if (reducedMotion.matches) entries.forEach(function (entry) { setState(entry, entry.state, true); });
    });
  }

  try {
    if (!G || !G.Render3D || !study) throw new Error('游戏渲染模块未能加载');
    var params = new URLSearchParams(window.location.search), requested = window.CHEST_PREVIEW_STYLE || params.get('style');
    var solo = study.styles.find(function (style) { return style.id === requested || style.code.toLowerCase() === String(requested).toLowerCase(); });
    if (solo) {
      document.body.classList.add('solo'); document.title = solo.code + ' · ' + solo.name + ' · 深渊回响';
      document.querySelector('h1').textContent = solo.code + ' · ' + solo.name;
    }
    (solo ? [solo] : study.styles).forEach(createCard);
    if (!solo) {
      var note = document.createElement('aside'); note.className = 'curator-note';
      note.innerHTML = '<p class="eyebrow">A NOTE FROM THE WORKSHOP</p><h2>先辨轮廓，<br>再看材质。</h2><p>箱盖、锁扣与包角，需要在游戏的远景里仍然读得出来。近景用于看细节，卡片下方保留完整的游戏机位。</p><dl><div><dt>A</dt><dd>日常补给，温暖而实用</dd></div><div><dt>B</dt><dd>家族遗物，低调的华丽</dd></div><div><dt>C</dt><dd>炼金材料，铜绿与玻璃</dd></div><div><dt>D</dt><dd>仪式线索，石质与月纹</dd></div><div><dt>E</dt><dd>危险收藏，封印与余烬</dd></div></dl><p class="note-foot">五款均已可用，当前领取箱统一使用 A 款。此处采用萤火虫匣的尺寸；可在编辑器里为每个箱子单独选款。</p>';
      document.getElementById('style-grid').appendChild(note);
    }
    createScene(); bindControls(); redraw();
  } catch (error) { fail(error); }
})();
