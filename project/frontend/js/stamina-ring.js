/* 角色体力圆环：只读取移动系统的资源，生命周期和投影均留在表现层。 */
(function (window) {
  'use strict';
  var G = window.G;
  var FULL_HOLD = .25, FADE_TIME = .65;
  var SIZE = 22, OFFSET_X = 40, CHEST_Z = 20;
  var root = null, fill = null, player = null, motion = null;
  var ratio = 1, valid = false, alpha = 0, fullTime = 0;

  function hide() {
    if (!root) return;
    root.style.opacity = '0';
    root.style.visibility = 'hidden';
    root.setAttribute('aria-hidden', 'true');
  }

  function sync(p) {
    if (player !== p) {
      player = p;
      alpha = 0;
      fullTime = 0;
    }
    valid = !!(p && Number.isFinite(p.stamina) && Number.isFinite(p.maxStamina) && p.maxStamina > 0);
    if (!valid) { alpha = 0; fullTime = 0; hide(); return; }
    var value = G.clamp(p.stamina, 0, p.maxStamina);
    ratio = value / p.maxStamina;
    // 消耗、恢复中和读取未满体力的存档都显示；再次消耗立即取消正在进行的淡出。
    if (ratio < 1) { alpha = 1; fullTime = 0; }
    if (!root || !fill) return;
    fill.style.strokeDashoffset = String((1 - ratio) * 100);
    // 零长度的圆头描边仍会留下一个点，耗尽时显式隐藏前景弧。
    fill.style.opacity = ratio > 0 ? '1' : '0';
    root.setAttribute('aria-valuenow', Math.min(p.maxStamina, Math.ceil(value)));
    root.setAttribute('aria-valuemax', p.maxStamina);
    root.classList.toggle('low', ratio <= .2);
    root.classList.toggle('exhausted', !!p.runExhausted);
  }

  function render(game, dt) {
    if (!root || !fill) return;
    var p = game.player;
    sync(p);
    if (!valid || !game.world || p.hp <= 0 || game.state === 'menu' || game.state === 'over') {
      alpha = 0; fullTime = 0; hide(); return;
    }
    // 模态界面与编辑状态隐藏圆环并冻结淡出计时，回到游戏时按当前资源继续。
    if (game.state !== 'playing' || game.doorTransition || (G.EditorRuntime && G.EditorRuntime.isEditing())) { hide(); return; }
    if (ratio >= 1 && alpha > 0) {
      fullTime += Number.isFinite(dt) && dt > 0 ? Math.min(dt, .05) : 0;
      var duration = motion && motion.matches ? .12 : FADE_TIME;
      var t = G.clamp((fullTime - FULL_HOLD) / duration, 0, 1);
      alpha = 1 - t * t * (3 - 2 * t); // smoothstep：淡出两端速度为零。
    }
    var renderer = G.Render3D;
    if (alpha <= 0 || !renderer || !renderer.ready || !game.canvas) { hide(); return; }
    var anchor = G.PlayerRig && G.PlayerRig.joint(p, 'chest');
    if (!anchor) anchor = { x: p.x, y: p.y, z: (p.z || 0) + CHEST_Z };
    var point = renderer.project(anchor.x, anchor.y, anchor.z);
    var width = game.canvas.clientWidth, height = game.canvas.clientHeight;
    var x = point.x / renderer.SW * width, y = point.y / renderer.SH * height;
    if (!(width > 0 && height > 0) || !Number.isFinite(x) || !Number.isFinite(y) ||
        !Number.isFinite(point.depth) || point.depth <= 8 || x < 0 || x > width || y < 0 || y > height) {
      hide(); return;
    }
    // 使用 CSS 像素而非后备缓冲像素；DPR、窗口缩放和画布留黑边不会造成偏移。
    var scale = width / G.VIEW_W, size = G.clamp(SIZE * scale, 14, 28), margin = size / 2 + 4;
    var offset = Math.max(OFFSET_X * scale, size / 2 + 18);
    x += x + offset > width - margin ? -offset : offset;
    x = G.clamp(x, margin, width - margin);
    y = G.clamp(y, margin, height - margin);
    root.style.width = size + 'px';
    root.style.height = size + 'px';
    root.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) translate(-50%,-50%)';
    root.style.opacity = String(alpha);
    root.style.visibility = 'visible';
    root.setAttribute('aria-hidden', 'false');
  }

  G.StaminaRing = {
    init: function (element, arc) {
      root = element; fill = arc; player = null; alpha = fullTime = 0; valid = false;
      motion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
      hide();
    },
    sync: sync,
    render: render
  };
})(window);
