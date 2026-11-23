(function (window) {
  'use strict';
  var G = window.G, M = window.AbyssEditorModel;
  var query = new URLSearchParams(window.location.search);
  var preview = query.get('editorPreview') === '1' && window.parent !== window;
  var published = query.get('edited') === '1';
  if (!M || (!preview && !published)) return;
  var playing = false, project = null, sceneId = null, lastSequence = -1, session = null, uiRoot = null;
  var originals = [], menuOriginals = [], ready = false, origin = window.location.origin;
  var targets = ['hud-health', 'hud-location', 'hud-hint'];
  var menuButtons = ['btn-story', 'btn-start', 'btn-settings'];
  var adapter = G.EditorRuntime = {
    isPreview: preview,
    canResume: function () { return !preview && (!published || ready); },
    isEditing: function () { return preview && !playing; },
    onMapLoaded: function (id) {
      if (!project) return;
      sceneId = id;
      var scene = project.scenes.find(function (s) { return s.id === id; });
      applyUI(scene);
    }
  };
  if (preview) {
    G.Save.read = function () { return G.Save.defaults(); };
    G.Save.write = function () { return true; };
  }
  function restoreUI() {
    originals.forEach(function (item) {
      if (item.marker.parentNode) item.marker.parentNode.insertBefore(item.el, item.marker);
      item.el.style.cssText = item.style;
      item.marker.remove();
    });
    originals = [];
    if (uiRoot) uiRoot.remove();
    uiRoot = null;
  }
  function restoreMenu() {
    menuOriginals.forEach(function (item) {
      if (item.marker.parentNode) item.marker.parentNode.insertBefore(item.el, item.marker);
      item.el.style.cssText = item.style; item.el.textContent = item.text; item.marker.remove();
    });
    menuOriginals = [];
  }
  function applyMenu(menu) {
    restoreMenu();
    if (!menu || !Array.isArray(menu.nodes)) return;
    var root = document.getElementById('menu');
    if (!root) return;
    menu.nodes.filter(function (n) { return n.type === 'ui' && n.data && n.data.kind === 'builtin'; })
      .sort(function (a, b) { return a.layer - b.layer; }).forEach(function (n) {
        var el = document.getElementById(n.data.target);
        if (!el) return;
        var marker = document.createComment('editor-menu-home');
        el.parentNode.insertBefore(marker, el);
        menuOriginals.push({ el: el, marker: marker, style: el.style.cssText, text: el.textContent });
        root.appendChild(el);
        var c = n.components || {}, p = M.point({ nodes: menu.nodes }, n);
        Object.assign(el.style, { position: 'absolute', left: p.x + 'px', top: p.y + 'px', right: 'auto', bottom: 'auto',
          width: n.width + 'px', height: n.height + 'px', margin: '0', boxSizing: 'border-box',
          transform: 'rotate(' + n.rotation + 'deg)', transformOrigin: '50% 50%', zIndex: String(n.layer + 1000) });
        if (c.UIStyle) Object.assign(el.style, { background: c.UIStyle.background, color: c.UIStyle.color,
          fontSize: c.UIStyle.fontSize + 'px', opacity: String(c.UIStyle.opacity), borderRadius: c.UIStyle.borderRadius + 'px' });
        if (c.Text) el.textContent = c.Text.text;
      });
  }
  function applyUI(scene) {
    restoreUI();
    if (!scene) return;
    uiRoot = document.createElement('div');
    uiRoot.id = 'editor-runtime-ui';
    uiRoot.style.cssText = 'position:absolute;left:0;top:0;width:960px;height:540px;transform-origin:0 0;pointer-events:none;z-index:6;';
    document.getElementById('hud').appendChild(uiRoot);
    scene.nodes.filter(function (n) { return n.type === 'ui'; }).sort(function (a, b) { return a.layer - b.layer; }).forEach(function (n) {
      var el, builtin = n.data.kind === 'builtin';
      if (builtin) {
        el = document.getElementById(n.data.target);
        if (!el) return;
        var marker = document.createComment('editor-ui-home');
        el.parentNode.insertBefore(marker, el);
        originals.push({ el: el, marker: marker, style: el.style.cssText });
      } else el = document.createElement(n.data.kind === 'button' ? 'button' : 'div');
      uiRoot.appendChild(el);
      var p = M.point(scene, n), c = n.components;
      Object.assign(el.style, { position: 'absolute', left: p.x + 'px', top: p.y + 'px', right: 'auto', bottom: 'auto',
        width: n.width + 'px', height: n.height + 'px', margin: '0', boxSizing: 'border-box',
        transform: 'rotate(' + n.rotation + 'deg)', transformOrigin: '50% 50%', zIndex: String(n.layer + 1000),
        pointerEvents: n.data.kind === 'button' ? 'auto' : 'none', display: M.active(scene, n) ? '' : 'none' });
      if (c.UIStyle) Object.assign(el.style, { background: c.UIStyle.background, color: c.UIStyle.color,
        fontSize: c.UIStyle.fontSize + 'px', opacity: String(c.UIStyle.opacity), borderRadius: c.UIStyle.borderRadius + 'px' });
      if (!builtin) {
        el.dataset.editorId = n.id;
        if (c.Text) el.textContent = c.Text.text;
        if (n.data.kind === 'button') {
          el.type = 'button'; el.style.cursor = 'pointer';
          el.addEventListener('click', function () { if (c.Action && (!preview || playing)) G.Game.toast(c.Action.message); });
        }
      }
    });
    resizeUI();
  }
  function resizeUI() {
    if (uiRoot) uiRoot.style.transform = 'scale(' + (document.querySelector('.stage-wrap').clientWidth / 960) + ')';
  }
  window.addEventListener('resize', resizeUI);
  function showWorld() {
    ['menu', 'pause', 'over', 'settings'].forEach(function (id) { document.getElementById(id).classList.add('hidden'); });
    document.getElementById('hud').classList.remove('hidden');
    document.getElementById('errlog').hidden = true;
  }
  function resetScene(id, play) {
    var game = G.Game;
    playing = false;
    if (G.Inventory && G.Inventory.isOpen()) G.Inventory.close(game);
    if (G.Story) { G.Story.stop(game); G.Story.load(G.Save.defaults()); }
    game.stats = { kills: 0, coins: 0, dealt: 0, taken: 0 };
    game.elapsed = 0; game.time = 0; game.seedBase = 1013; game.deathMap = null;
    G.FX.reset(); G.Input.clear();
    if (G.Breakables) G.Breakables.reset();
    if (!game.loadMap(id, { fullHp: true })) throw new Error('场景加载失败：' + id);
    showWorld();
    playing = !!play; game.state = playing ? 'playing' : 'editor';
    game.updateHud(); game.render(0);
    return game;
  }
  function validateRuntime(candidate) {
    M.validate(candidate);
    candidate.scenes.forEach(function (s) {
      var errors = G.Map.validate(s.id, M.compileScene(s));
      if (errors.length) throw new Error(errors.join('；'));
    });
  }
  function apply(candidate, id, play) {
    validateRuntime(candidate);
    if (!candidate.scenes.some(function (s) { return s.id === id; })) throw new Error('场景不存在');
    candidate.scenes.forEach(function (s) { G.Map.replace(s.id, M.compileScene(s)); });
    project = M.clone(candidate); sceneId = id;
    applyMenu(candidate.menu);
    G.Map.config({ entry: candidate.entry });
    resetScene(id, play);
  }
  function send(type, data) {
    if (!session) return;
    window.parent.postMessage(Object.assign({ channel: 'abyss-editor', protocol: 1, session: session, type: type }, data), origin);
  }
  function catalog() {
    var stage = document.querySelector('.stage-wrap').getBoundingClientRect();
    var menu = document.getElementById('menu'), wasHidden = menu.classList.contains('hidden');
    if (wasHidden) menu.classList.remove('hidden');
    var scale = 960 / stage.width;
    var menuItems = menuButtons.map(function (id) {
      var el = document.getElementById(id), rect = el.getBoundingClientRect();
      return { target: id, name: el.textContent.trim(), text: el.textContent.trim(),
        x: (rect.left - stage.left) * scale, y: (rect.top - stage.top) * scale,
        width: Math.max(1, rect.width * scale), height: Math.max(1, rect.height * scale) };
    });
    if (wasHidden) menu.classList.add('hidden');
    return { entry: G.Map.entry(), scenes: G.Map.ids().map(function (id) {
      var d = G.Map.get(id);
      return { id: id, source: G.Map.source(id), parsed: { markers: d.markers, props: d.props, spawns: d.spawns, spawn: d.spawn, portal: d.portal, enter: d.enter } };
    }), ui: targets.map(function (id, i) {
      var rect = document.getElementById(id).getBoundingClientRect();
      return { target: id, name: ['生命面板', '场景信息', '操作提示'][i], x: (rect.left - stage.left) * scale,
        y: (rect.top - stage.top) * scale, width: Math.max(1, rect.width * scale), height: Math.max(1, rect.height * scale) };
    }), menu: menuItems };
  }
  window.addEventListener('message', function (event) {
    if (!preview || event.source !== window.parent || event.origin !== origin || origin === 'null') return;
    var message = event.data;
    if (!message || message.channel !== 'abyss-editor' || message.protocol !== 1 || typeof message.session !== 'string') return;
    if (message.action === 'hello') {
      if (session && session !== message.session) return;
      session = message.session;
      if (ready) send('ready', { catalog: catalog() });
      return;
    }
    if (!ready || message.session !== session || !Number.isSafeInteger(message.sequence) || message.sequence <= lastSequence) return;
    try {
      if (message.action === 'previewUI' && !playing && project && message.sceneId === sceneId) {
        var draft = M.clone(project), draftScene = draft.scenes.find(function (s) { return s.id === sceneId; });
        if (!Array.isArray(message.geometry) || message.geometry.length > 2000) throw new Error('预览布局无效');
        message.geometry.forEach(function (geometry) {
          var n = M.byId(draftScene, geometry.id);
          if (!n || n.type !== 'ui') throw new Error('预览对象无效');
          ['x', 'y', 'width', 'height'].forEach(function (key) { n[key] = geometry[key]; });
        });
        M.validate(draft); applyUI(draftScene); lastSequence = message.sequence;
      }
      if (message.action === 'apply') {
        apply(message.project, message.sceneId, message.play);
        lastSequence = message.sequence;
        send('ack', { sequence: lastSequence, revision: message.revision, playing: playing, sceneId: sceneId });
      }
    } catch (error) {
      lastSequence = message.sequence;
      send('error', { sequence: lastSequence, revision: message.revision, message: error.message });
    }
  });
  window.addEventListener('DOMContentLoaded', function () {
    try {
      if (preview) {
        resetScene(G.Map.entry() || G.Map.ids()[0], false);
        ready = true; send('ready', { catalog: catalog() });
      } else if (published) {
        var raw = window.localStorage.getItem(M.PUBLISHED_KEY);
        if (raw) {
          var bundle = JSON.parse(raw);
          if (bundle.format !== 'abyss-runtime' || bundle.version !== 1) throw new Error('不支持的发布格式');
          validateRuntime(bundle.project);
          project = M.clone(bundle.project);
          project.scenes.forEach(function (s) { G.Map.replace(s.id, M.compileScene(s)); });
          applyMenu(project.menu);
          G.Map.config({ entry: project.entry }); G.Game.syncStoryButton();
          ready = true;
        } else throw new Error('尚未发布工程，请先在编辑器点击“同步到游戏”');
      }
    } catch (error) {
      ready = false;
      var box = document.getElementById('errlog'); box.hidden = false; box.textContent = error.message;
      send('error', { sequence: lastSequence, message: error.message });
    }
  });
  adapter.apply = apply;
})(window);
