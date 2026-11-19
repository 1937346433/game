/* ============================================================
   views/effects.js —— 交互标记 / 粒子 / 菜单背景
   ------------------------------------------------------------
   这三样都不是世界内容，而是"叠在世界上的东西"：
     · 剧情标记读 G.Story.markers(game)，但只决定画不画、画在哪；
     · 粒子是唯一需要写屏幕像素的视图，通过 prim.pixelAdd 完成，
       它拿不到 pxBuf 本身；
     · 菜单背景在没有 world 时顶上，用的是同一套几何原语。
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G) return;

  var P = null;

  /* 漂浮的发光符文：告诉玩家"这里能按 E"，而不必去翻剧本。
     三个同心加法广告牌做软光晕 + 一个绕 Z 转 45° 的实体方块做本体 ——
     只有光晕的话，站在亮地砖上会看不见。
     z-buffer 会照常遮挡它们，所以墙后的标记不会提前剧透。 */
  function drawStoryMarkers(game) {
    var list = P.storyMarkers(game);
    if (!list.length) return;

    var time = game.time;
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      var bob = Math.sin(time * 1.8 + i * 1.3) * 3;
      var z = 30 + bob;
      var k = m.near ? 1.36 : 1;             // 进入交互半径后变大变亮
      var pulse = 0.82 + Math.sin(time * 2.7 + i) * 0.18;

      P.billboardQuad(m.x, m.y, z, 27 * k * pulse, 58, 46, 128, 0.07, 2);
      P.billboardQuad(m.x, m.y, z, 17 * k * pulse, 96, 78, 190, 0.10, 2);
      P.billboardQuad(m.x, m.y, z, 9 * k, 170, 152, 252, 0.16, 2);

      // 保持饱和的紫罗兰：亮度交给加法光晕去堆，本体太浅会读成一张白纸片
      var cr = m.near ? 198 : 150, cg = m.near ? 168 : 124, cb = 255;
      P.emissive(true);   // 符文自己发光，同时它自己就是光源（见 lights.js）
      P.box(m.x, m.y, z - 4.5, 7 * k, 7 * k, 9 * k, Math.PI * 0.25, cr, cg, cb, 1.26);
      P.emissive(false);
      // 触碰型（走过去就触发）用血色调，跟"要按键"的符文区分开
      if (m.kind === 'touch') {
        P.billboardQuad(m.x, m.y, z + 1, 13 * k * pulse, 190, 60, 54, 0.09, 2);
      }
    }
  }

  function drawParticles(items) {
    for (var i = 0; i < items.length; i++) {
      var p = items[i];
      var z = p.z === undefined ? 12 : p.z;
      var a = G.clamp(p.life / p.max, 0, 1);
      if (a <= 0.02) continue;
      // 加法叠色，做出像素光点；投影与混合由渲染器的端口完成
      P.pixelAdd(p.x, p.y, z, p.r * a, p.g * a, p.b * a);
    }
  }

  function drawDust(items) {
    for (var i = 0; i < items.length; i++) {
      var p = items[i];
      var t = G.clamp(p.life / p.max, 0, 1);
      var age = p.max - p.life;
      var alpha = p.opacity * t * t * Math.min(1, age / 0.035);
      if (alpha < 0.008) continue;
      var radius = p.size + (1 - t) * p.growth;
      // 普通受光 alpha，而非发光加法；测试深度但不写 z，后画的尘不会
      // 被前一粒透明边缘切掉。两层小方片保留像素风的软边，不加新纹理。
      P.billboardQuad(p.x, p.y, p.z, radius, p.r, p.g, p.b, alpha * 0.36, 4);
      P.billboardQuad(p.x, p.y, p.z, radius * 0.58, p.r, p.g, p.b, alpha * 0.64, 4);
    }
  }

  function drawMenuScene(time) {
    var i, a;
    // 地砖网格
    for (var gy = -6; gy <= 6; gy++) {
      for (var gx = -7; gx <= 7; gx++) {
        var v = 30 + G.hash2(gx, gy, 7) * 16;
        var x = gx * 64, y = gy * 64;
        P.flatQuad(x + 3, y + 3, x + 61, y + 61, 0, v * 0.8, v * 0.9, v * 1.2);
      }
    }
    // 漂浮方块
    for (i = 0; i < 5; i++) {
      a = time * 0.5 + i * 1.7;
      var px2 = Math.cos(a) * (150 + i * 34);
      var py2 = Math.sin(a * 1.3) * (110 + i * 22) - 40;
      var pz = 40 + Math.sin(a * 2) * 22;
      var s = 22 + i * 6;
      var yaw = a * 1.4;
      P.box(px2, py2, pz, s, s, s, yaw, 88 + i * 12, 116 + i * 10, 168 + i * 8, 1.16);
    }
  }

  G.Views.effects = {
    init: function (prim) { P = prim; },
    ready: function () { return !!P; },
    drawStoryMarkers: drawStoryMarkers,
    drawParticles: drawParticles,
    drawDust: drawDust,
    drawMenuScene: drawMenuScene
  };
})(window);
