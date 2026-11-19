/* ============================================================
   portrait.js —— 剧情立绘：资源映射、强调状态、双层换图与可取消的退场。
   sources 保持兼容 id → 路径，也接受 { src, side, expressions: { calm: 路径 } }。
   say/choice 可选 portrait: { id, side: 'left'|'right', expression, state }。
   不改变剧情变量；缺少 DOM 时安全返回。布局由 style.css 负责。
   ============================================================ */
(function (window) {
  'use strict';
  var G = window.G;
  if (!G) return;
  var BASE = 'assets/portraits/';
  var sources = { wanderer: BASE + 'cape-swordsman-lantern.png' };
  // 显式 null 不被场景默认值覆盖。
  var speakers = {
    '你': 'wanderer', '主角': 'wanderer', '旁白': 'wanderer',
    '剑士': 'wanderer', '旅人': 'wanderer', '石柱': null, '???': null
  };
  var scenes = { 'ch1.hall': 'wanderer', 'ch1.cellar': 'wanderer' };
  var currentId = null, currentWho = '', currentScene = null, shown = false;
  var expression = 'neutral', side = 'left', state = 'speaking';
  var generation = 0, hideTimer = null, switchTimer = null, pendingImage = null;
  var sceneOptions = null;

  function dom() {
    var d = window.document;
    if (!d || !d.getElementById) return null;
    return {
      root: d.getElementById('portrait'), image: d.getElementById('portrait-image'),
      previous: d.getElementById('portrait-previous'),
      dialogue: d.getElementById('dialogue'), scene: d.getElementById('dialogue-scene')
    };
  }
  function hasOwn(map, key) { return Object.prototype.hasOwnProperty.call(map, key); }
  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function cancelTimer(timer) { if (timer !== null) window.clearTimeout(timer); }
  function cancelLoad() {
    generation++;
    if (pendingImage) pendingImage.onload = pendingImage.onerror = null;
    pendingImage = null;
  }
  function resolve(who, mapId) {
    if (hasOwn(speakers, who || '')) return speakers[who || ''];
    return mapId && hasOwn(scenes, mapId) ? scenes[mapId] : null;
  }
  function setState(value) {
    state = /^(speaking|listening|thinking|tense)$/.test(value) ? value : 'speaking';
    var e = dom();
    if (e && e.root) e.root.setAttribute('data-state', state);
  }
  function finishSwitch(e) {
    e.root.classList.remove('switching');
    if (e.previous) e.previous.removeAttribute('src');
    switchTimer = null;
  }
  function show(id, options) {
    options = options || {};
    var source = id && hasOwn(sources, id) ? sources[id] : null;
    var config = typeof source === 'string' ? { src: source } : source;
    var requested = options.expression || 'neutral';
    var src = config && config.expressions && hasOwn(config.expressions, requested) ? config.expressions[requested] : config && config.src;
    // 未配置的表情退回原图，不请求猜测出来的文件名。
    expression = config && config.expressions && hasOwn(config.expressions, requested) ? requested : 'neutral';
    currentId = id || null;
    var e = dom();
    if (!e || !e.root || !e.image) { shown = false; return false; }
    if (!src) { hide(); return false; }
    cancelTimer(hideTimer); hideTimer = null;
    cancelLoad();
    var token = generation;
    var entering = !shown || e.root.classList.contains('hidden');
    shown = true;
    side = (options.side || config.side) === 'right' ? 'right' : 'left';
    setState(options.state || 'speaking');
    e.root.classList.remove('hidden');
    e.root.classList.add('show');
    if (entering) {
      e.root.classList.remove('entering');
      // 只在首次进入时启动动画；连续台词不强制布局、不反复进场。
      e.root.classList.add('entering');
      e.root.onanimationend = function (event) {
        if (event.target === e.root) e.root.classList.remove('entering');
      };
    }
    e.root.setAttribute('aria-hidden', 'false');
    if (e.dialogue) e.dialogue.classList.add('with-portrait');
    if (e.scene) {
      e.scene.classList.add('has-portrait');
      e.scene.classList.toggle('portrait-right', side === 'right');
    }
    if (e.image.getAttribute('src') === src) {
      e.root.classList.remove('loading');
      return true;
    }
    if (!e.image.getAttribute('src') || entering) e.root.classList.add('loading');

    function commit() {
      if (generation !== token || !shown) return;
      pendingImage = null;
      cancelTimer(switchTimer);
      finishSwitch(e);
      var old = e.image.getAttribute('src');
      if (old && e.previous) e.previous.setAttribute('src', old);
      e.image.setAttribute('src', src);
      e.root.classList.remove('loading');
      if (old && old !== src && e.previous && !reducedMotion()) {
        e.root.classList.add('switching');
        switchTimer = window.setTimeout(function () { finishSwitch(e); }, 200);
      }
    }
    // 预载完成后再换图，失败则收起，避免破图或把旧人物当成新说话人。
    if (window.Image) {
      var preload = new window.Image();
      pendingImage = preload;
      preload.onload = commit;
      preload.onerror = function () { if (generation === token) hide(); };
      preload.src = src;
      if (preload.complete && preload.naturalWidth > 0) {
        preload.onload = preload.onerror = null;
        commit();
      }
    } else commit();
    return true;
  }

  function hide() {
    if (!shown && hideTimer !== null) return;
    var e = dom(), wasShown = shown;
    shown = false;
    cancelLoad();
    cancelTimer(hideTimer); hideTimer = null;
    cancelTimer(switchTimer); switchTimer = null;
    if (!e || !e.root) return;
    e.root.classList.remove('show', 'entering');
    e.root.setAttribute('aria-hidden', 'true');
    finishSwitch(e);
    if (e.dialogue) e.dialogue.classList.remove('with-portrait');
    function finish() {
      if (shown) return;
      e.root.classList.add('hidden');
      if (e.scene) e.scene.classList.remove('has-portrait', 'portrait-right');
      hideTimer = null;
    }
    // 保留构图至透明度过渡结束；新台词可取消本次退场。
    if (wasShown && !reducedMotion() && window.setTimeout) hideTimer = window.setTimeout(finish, 190);
    else finish();
  }

  function showFor(who, mapId, options) {
    currentWho = who || '';
    currentScene = mapId || null;
    sceneOptions = options;
    if (options === false) { hide(); return false; }
    if (typeof options === 'string') options = { id: options };
    options = options || {};
    var id = hasOwn(options, 'id') ? options.id : resolve(currentWho, currentScene);
    if (!id) { hide(); return false; }
    return show(id, {
      side: options.side, expression: options.expression,
      state: options.state || (!currentWho || currentWho === '旁白' ? 'thinking' : 'speaking')
    });
  }
  function setScene(mapId) {
    currentScene = mapId || null;
    if (!shown || hasOwn(speakers, currentWho) || typeof sceneOptions === 'string' ||
        (sceneOptions && hasOwn(sceneOptions, 'id'))) return;
    showFor(currentWho, currentScene, sceneOptions);
  }
  function define(options) {
    if (!options) return;
    var maps = { sources: sources, speakers: speakers, scenes: scenes };
    for (var name in maps) {
      if (!hasOwn(maps, name) || !options[name]) continue;
      for (var key in options[name]) {
        if (hasOwn(options[name], key)) maps[name][key] = options[name][key];
      }
    }
  }
  G.Portrait = {
    define: define, show: show, showFor: showFor, hide: hide, setScene: setScene, setState: setState,
    visible: function () { return shown; },
    current: function () {
      return { id: currentId, who: currentWho, scene: currentScene, visible: shown,
        expression: expression, side: side, state: state };
    }
  };
})(window);
