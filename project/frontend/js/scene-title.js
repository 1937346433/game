/* 场景到达标题：使用游戏帧计时，只有一条当前通知，没有异步回调或历史队列。 */
(function (window) {
  'use strict';
  var G = window.G;
  var root = null, name = null, chapter = null, announcement = null;
  var hud = null, toast = null, loot = null, settings = null, hints = null, obstacles = [];
  var motion = null, active = null, lastOpacity = -1, occludedHints = [];
  var DELAY = .16, FADE_IN = .7, HOLD = 2, FADE_OUT = 1;

  function paint(alpha) {
    if (!root) return;
    var value = Math.max(0, Math.min(1, alpha)).toFixed(3);
    if (value === lastOpacity) return;
    lastOpacity = value;
    root.style.opacity = value;
    root.style.visibility = alpha > .001 ? 'visible' : 'hidden';
  }

  function restoreHints() {
    for (var i = 0; i < occludedHints.length; i++) occludedHints[i].classList.remove('scene-title-occluded');
    occludedHints.length = 0;
  }

  function clear() {
    active = null;
    restoreHints();
    paint(0);
    if (announcement) announcement.textContent = '';
  }

  function enter(world) {
    clear(); // 即使重进同名场景，也从透明开始；旧场景的计时无法影响新标题。
    if (!root || !world) return;
    var fullName = world.handmade ? world.mapName || world.mapId : '无尽回廊 · 第 ' + world.floor + ' 层';
    if (!fullName) return;
    fullName = String(fullName).trim();
    var parts = /^([^·]+)\s*·\s*(.+)$/.exec(fullName);
    chapter.textContent = parts ? parts[1].trim() : '';
    chapter.hidden = !parts;
    name.textContent = parts ? parts[2].trim() : fullName;
    root.classList.toggle('is-long', name.textContent.length > 14);
    active = { world: world, fullName: fullName, elapsed: -DELAY, reveal: 1, announced: false };
  }

  function visible(node) {
    if (!node || !node.getClientRects().length) return false;
    var style = window.getComputedStyle(node);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > .01;
  }

  function overlaps(a, b) {
    return a.left < b.right + 10 && a.right > b.left - 10 && a.top < b.bottom + 10 && a.bottom > b.top - 10;
  }

  function occupied(game) {
    if (window.document.hidden || game.doorTransition || game.state !== 'playing') return true;
    if (!hud || hud.classList.contains('hidden') || visible(settings)) return true;
    // 通知正在淡入时也先让位；淡出尾帧仍视为占用，避免两组文字叠在一起。
    if (toast && (toast.classList.contains('show') || visible(toast))) return true;
    if (loot && (loot.classList.contains('show') || visible(loot))) return true;
    if (G.Story && G.Story.flashState && G.Story.flashState().a > .04) return true;

    var area = root.getBoundingClientRect();
    if (!area.width || !area.height) return true;
    for (var i = 0; i < obstacles.length; i++) {
      var node = obstacles[i];
      if (visible(node) && overlaps(area, node.getBoundingClientRect())) return true;
    }
    return false;
  }

  function reserveTitleArea() {
    if (!hints || hints.classList.contains('hidden')) return;
    var area = root.getBoundingClientRect();
    // 只收起与标题重合的世界标记，底部操作卡片和 E 交互照常可用。
    // 到达时门标记通常就在中央上方，不能让它无限推迟场景标题。
    for (var i = 0; i < hints.children.length; i++) {
      var hint = hints.children[i];
      if (overlaps(area, hint.getBoundingClientRect())) {
        hint.classList.add('scene-title-occluded');
        occludedHints.push(hint);
      }
    }
  }

  function ease(t) {
    t = Math.max(0, Math.min(1, t));
    return t * t * (3 - 2 * t);
  }

  function render(game, dt) {
    restoreHints();
    if (!root || !active) return;
    if (!game || game.world !== active.world || game.state === 'menu' || game.state === 'over' ||
        game.state === 'editor' || G.EditorRuntime && G.EditorRuntime.isEditing()) {
      clear();
      return;
    }
    if (occupied(game)) {
      // 还未开始时无需额外的恢复动画，黑幕结束后只等待规定的入场间隔。
      active.reveal = active.elapsed > 0 ? 0 : 1;
      paint(0);
      return; // 暂停可见时长；关掉菜单或通知后继续，不在遮挡期间耗尽标题。
    }

    var step = isFinite(dt) ? Math.max(0, Math.min(dt, .05)) : 0;
    var reduced = motion && motion.matches;
    var fadeIn = reduced ? .15 : FADE_IN, fadeOut = reduced ? .2 : FADE_OUT;
    // 让位后从当前进度柔和恢复，恢复期间不推进原动画，也不重复朗读地名。
    if (active.reveal < 1) active.reveal = Math.min(1, active.reveal + step / .18);
    else active.elapsed += step;
    var t = active.elapsed, alpha;
    if (t < 0) alpha = 0;
    else if (t < fadeIn) alpha = ease(t / fadeIn);
    else if (t < fadeIn + HOLD) alpha = 1;
    else if (t < fadeIn + HOLD + fadeOut) alpha = 1 - ease((t - fadeIn - HOLD) / fadeOut);
    else { clear(); return; }
    alpha *= ease(active.reveal);
    paint(alpha);
    if (alpha > .001) reserveTitleArea();
    if (alpha > .02 && !active.announced) {
      active.announced = true;
      if (announcement) announcement.textContent = '已进入：' + active.fullName;
    }
  }

  G.SceneTitle = {
    init: function () {
      var doc = window.document;
      root = doc.getElementById('scene-title');
      name = doc.getElementById('scene-title-name');
      chapter = doc.getElementById('scene-title-chapter');
      announcement = doc.getElementById('scene-arrival-status');
      if (!root || !name || !chapter) { root = null; return; }
      hud = doc.getElementById('hud');
      toast = doc.getElementById('toast');
      loot = doc.getElementById('loot-popup');
      settings = doc.getElementById('settings');
      hints = doc.getElementById('interaction-hints');
      obstacles = [doc.querySelector('.hud-top'), doc.getElementById('prompt'),
        doc.getElementById('dialogue'), doc.getElementById('portrait')];
      motion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
      clear();
    },
    enter: enter,
    clear: clear,
    render: render
  };
})(window);
