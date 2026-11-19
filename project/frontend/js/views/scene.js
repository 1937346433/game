/* ============================================================
   views/scene.js —— 地牢场景外观：地板 / 墙 / 火把 / 传送门
   ------------------------------------------------------------
   这是 1.2 里最大的一块，也是耦合最深的一块：drawWorld 既遍历世界
   又决定画什么。它特有的两样东西没有塞回渲染器：
     · 可见梯形的行扫描结果 —— 纯数学，用端口给的 planeYSpan/rowXSpan；
     · 火把列表 —— 通过端口的 reset/add/count/at 读写，渲染器里的
       同名数组仍由自测直接检查，所以搬迁不会让那条断言失真。

   绘制顺序逐字保留：地板 → 装饰 → 墙 → 火把光晕（实体之前）→ 火焰（实体之后）。
   顺序在这里不是风格选择，是遮挡正确性。
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G) return;

  var P = null;
  var bandX0 = new Int32Array(64), bandX1 = new Int32Array(64);
  var wallBandY0 = 0, wallBandY1 = 0;

  function wallSide(nx, ny, r, g, b, ax, ay, bx, by, zt) {
    var ix = bx - ax, iy = by - ay;
    var il = Math.sqrt(ix * ix + iy * iy) || 1;
    var jx = ix / il * 2.5, jy = iy / il * 2.5;

    // 砖缝底色 + 墙脚接触阴影：铺满整格，一直通到墙顶。
    P.face(nx, ny, 0, r * 0.40, g * 0.40, b * 0.50,
      ax, ay, 0, bx, by, 0, bx, by, zt, ax, ay, zt);
    // 石块：左右各内缩 2.5 单位，竖缝在屏幕上才站得住
    P.face(nx, ny, 0, r, g, b,
      ax + jx, ay + jy, zt * 0.22, bx - jx, by - jy, zt * 0.22,
      bx - jx, by - jy, zt, ax + jx, ay + jy, zt);
  }

  function drawWorld(world) {
    var T = G.TILE;
    var seed = world.floor * 77;
    P.torch.reset();

    /* 本帧的遍历范围 = 可见梯形，不是"地图有多大"。
       收紧之后画面逐像素不变：只是不再构造看不见的东西。 */
    var ground = P.planeYSpan(0);
    var top = P.planeYSpan(P.WALL_H);
    var ty0, ty1;
    if (ground && top) {
      // ±1 格余量：梯形边界与格子边界正好重合时留一点浮点误差的余地
      ty0 = Math.max(0, Math.floor(ground.lo / T) - 1);
      ty1 = Math.min(world.H - 1, Math.floor(top.hi / T) + 1);
    } else {
      var cam = P.camera();
      ty0 = Math.max(0, Math.floor((cam.y - 500) / T));
      ty1 = Math.min(world.H - 1, Math.floor((cam.y + 320) / T));
    }
    wallBandY0 = ty0; wallBandY1 = ty1;
    if (bandX0.length < world.H) { bandX0 = new Int32Array(world.H); bandX1 = new Int32Array(world.H); }
    var tx, ty, rowLo, rowHi;
    for (ty = ty0; ty <= ty1; ty++) {
      if (P.rowXSpan(ty * T)) {
        var rs = P.rowSpan();
        rowLo = Math.max(0, Math.floor(rs.lo / T) - 1);
        rowHi = Math.min(world.W - 1, Math.floor(rs.hi / T) + 1);
      } else {
        rowLo = 0; rowHi = world.W - 1;
      }
      bandX0[ty] = rowLo;
      bandX1[ty] = rowHi;
    }

    // ---- 地板 ----
    // 每个 tile 细分成 2x2 小砖：像素 3D 的"块面密度"靠这个提上来。
    var HT = T / 2;
    for (ty = ty0; ty <= ty1; ty++) {
      for (tx = bandX0[ty]; tx <= bandX1[ty]; tx++) {
        if (world.isWall(tx, ty)) continue;
        var block = G.hash2(tx >> 2, ty >> 2, seed + 5);
        var tile = G.hash2(tx, ty, seed + 7);
        /* 色相每格一个，不逐小砖换：小砖是同一块石板上的切面。 */
        var tone = G.hash2(tx, ty, seed + 41);
        var kr, kg, kb;
        if (tone > 0.78) { kr = 1.10; kg = 0.99; kb = 0.88; }
        else if (tone < 0.13) { kr = 0.95; kg = 0.98; kb = 1.05; }
        else { kr = 1.03; kg = 0.99; kb = 0.93; }
        var x = tx * T, y = ty * T;

        /* 墙脚接触阴影：贴着墙的地砖整体压暗，靠北（离光远）压得最狠。 */
        var ao = 1;
        if (world.isWall(tx, ty - 1)) ao -= 0.16;
        if (world.isWall(tx, ty + 1)) ao -= 0.10;
        if (world.isWall(tx - 1, ty)) ao -= 0.13;
        if (world.isWall(tx + 1, ty)) ao -= 0.13;
        if (ao < 0.52) ao = 0.52;

        for (var sy = 0; sy < 2; sy++) {
          for (var sx = 0; sx < 2; sx++) {
            var bx = x + sx * HT, by = y + sy * HT;
            var sub = tx * 2 + sx, sub2 = ty * 2 + sy;
            var h = G.hash2(sub, sub2, seed);
            var grain = G.hash2(sub * 3 + 1, sub2 * 5 + 2, seed + 61);
            var v = (66 + block * 40 + tile * 20 + h * 12 + grain * 6 + (sy === 0 ? 6 : 0)) * ao;

            var gx0 = bx + (sx === 0 ? 1.2 : 0);
            var gy0 = by + (sy === 0 ? 1.2 : 0);
            var gx1 = bx + HT - (sx === 1 ? 1.2 : 0);
            var gy1 = by + HT - (sy === 1 ? 1.2 : 0);

            /* 砖面先画，缝底后画 —— 顺序反过来会白写三成像素。 */
            P.flatQuad(gx0, gy0, gx1, gy1, 0.5,
              v * 0.94 * kr, v * 0.97 * kg, v * 1.00 * kb);
            P.flatQuad(bx, by, bx + HT, by + HT, 0, v * 0.50 * kr, v * 0.51 * kg, v * 0.56 * kb);

            if (G.hash2(sub * 7 + 3, sub2 * 11 + 5, seed + 83) > 0.90) {
              P.flatQuad(bx + 3, by + 3, bx + HT - 4, by + HT - 5, 0.7,
                v * 0.30 * kr, v * 0.30 * kg, v * 0.34 * kb, 0.62, 1);
            }
          }
        }
      }
    }

    // ---- 地面装饰（苔藓 / 裂纹）----
    var cam2 = P.camera();
    for (var d = 0; d < world.decor.length; d++) {
      var dc = world.decor[d];
      if (Math.abs(dc.x - cam2.x) > 480 || dc.y < cam2.y - 480 || dc.y > cam2.y + 320) continue;
      var rr = dc.r * 1.6;
      if (dc.kind === 'moss') {
        P.flatQuad(dc.x - rr, dc.y - rr, dc.x + rr, dc.y + rr, 0.6, 46, 96, 74, 0.55, 1);
      } else {
        P.flatQuad(dc.x - rr, dc.y - rr, dc.x + rr, dc.y + rr, 0.6, 26, 30, 42, 0.5, 1);
      }
    }

    // ---- 墙体 ----
    for (ty = ty0; ty <= ty1; ty++) {
      for (tx = bandX0[ty]; tx <= bandX1[ty]; tx++) {
        if (!world.isWall(tx, ty)) continue;
        // 正在淡出的墙从主 pass 跳过，最后再以半透明回绘；否则它会先写 z，
        // 把玩家挡在外面，透明层就再也透不出人。
        if (P.wallFade && P.wallFade(tx, ty) < 0.995) continue;
        paintWall(world, tx, ty, seed, true);
      }
    }
  }

  /* 单块墙的几何。主 pass 和半透明回绘共用，保证形状、颜色、绘制顺序
     完全一致 —— 变的只有渲染器的 alpha 通道。 */
  function paintWall(world, tx, ty, seed, collectTorch) {
    var T = G.TILE;
    var wh = G.hash2(tx, ty, seed + 13);
    var wh2 = G.hash2(tx, ty, seed + 19);
    var wPat = G.hash2(tx >> 1, ty >> 1, seed + 29);
    var wb = 58 + wh * 28 + wPat * 20;
    var x0 = tx * T, y0 = ty * T;
    var x1 = x0 + T, y1 = y0 + T;
    var zt = P.WALL_H;

    // 只画与空地相邻的侧面，避免内部面互相打架
    if (!world.isWall(tx, ty + 1)) {
      wallSide(0, 1, wb, wb * 1.02, wb * 1.14, x0, y1, x1, y1, zt);
      if (collectTorch && P.torch.count() < 24) {
        var tp = P.torchSpot(world, tx, ty, seed);
        if (tp) P.torch.add(tp.x, tp.y, tp.ph);
      }
    }
    if (!world.isWall(tx, ty - 1)) {
      wallSide(0, -1, wb * 0.92, wb * 0.94, wb * 1.08, x1, y0, x0, y0, zt);
    }
    if (!world.isWall(tx + 1, ty)) {
      wallSide(1, 0, wb, wb * 1.02, wb * 1.12, x1, y0, x1, y1, zt);
    }
    if (!world.isWall(tx - 1, ty)) {
      wallSide(-1, 0, wb, wb * 1.02, wb * 1.12, x0, y1, x0, y0, zt);
    }

    // 顶面：先铺暗色底，再压内缩亮面 —— 石块边缘出现"倒角高光"。
    var tb = (128 + wh2 * 30) * (((tx + ty) & 1) ? 1 : 0.945);
    P.face(0, 0, 1, tb * 0.54, tb * 0.59, tb * 0.72,
      x0, y0, zt, x1, y0, zt, x1, y1, zt, x0, y1, zt);
    P.face(0, 0, 1, tb * 0.98, tb, tb * 1.12,
      x0 + 2.5, y0 + 2.5, zt, x1 - 2.5, y0 + 2.5, zt,
      x1 - 2.5, y1 - 2.5, zt, x0 + 2.5, y1 - 2.5, zt);
  }

  /* 主 pass 之后、火焰之前回绘淡出的墙。alpha 由渲染器逐块设置，
     这条通道不写 z，所以火焰、剧情标记和子弹仍按自己的深度正常显示。 */
  function drawFadedWalls(world) {
    if (!P || !P.wallFade || !P.beginCover) return;
    var T = G.TILE, seed = world.floor * 77;
    for (var ty = wallBandY0; ty <= wallBandY1; ty++) {
      for (var tx = bandX0[ty]; tx <= bandX1[ty]; tx++) {
        if (!world.isWall(tx, ty)) continue;
        var alpha = P.wallFade(tx, ty);
        if (alpha >= 0.995) continue;
        P.beginCover(alpha);
        paintWall(world, tx, ty, seed, false);
        P.endCover();
      }
    }
  }

  function drawPortal(world, time, active) {
    var p = world.portal;
    var pulse = Math.sin(time * 2.4) * 0.5 + 0.5;

    var r = 34 + pulse * 5;
    var glowR = active ? 90 : 52;
    var glowG = active ? 220 : 150;
    var glowB = active ? 200 : 190;
    P.flatQuad(p.x - r, p.y - r, p.x + r, p.y + r, 0.3, glowR * 0.4, glowG * 0.5, glowB * 0.5, 0.5, 2);

    var top = 46 + pulse * 6;
    var bw = active ? 26 : 20;
    var tw = active ? 14 : 12;
    var cr = active ? 70 : 46, cg = active ? 210 : 92, cb = active ? 196 : 120;
    var a = active ? 0.36 : 0.16;

    P.face(0, 1, 0, cr, cg, cb,
      p.x - bw, p.y + bw, 0, p.x + bw, p.y + bw, 0, p.x + tw, p.y + tw, top, p.x - tw, p.y + tw, top, a, 2);
    P.face(0, -1, 0, cr, cg, cb,
      p.x + bw, p.y - bw, 0, p.x - bw, p.y - bw, 0, p.x - tw, p.y - tw, top, p.x + tw, p.y - tw, top, a, 2);
    P.face(1, 0, 0, cr, cg, cb,
      p.x + bw, p.y - bw, 0, p.x + bw, p.y + bw, 0, p.x + tw, p.y + tw, top, p.x + tw, p.y - tw, top, a, 2);
    P.face(-1, 0, 0, cr, cg, cb,
      p.x - bw, p.y + bw, 0, p.x - bw, p.y - bw, 0, p.x - tw, p.y - tw, top, p.x - tw, p.y + tw, top, a, 2);

    if (active) {
      P.emissive(true);
      P.box(p.x, p.y, top + 2 + Math.sin(time * 3) * 3, 9, 9, 9, time * 1.4, 140, 246, 226, 1.2);
      P.emissive(false);
    }
  }

  function torchFlick(i, time) {
    return P.lightsFlicker(P.torch.at(i).ph, time);
  }

  function drawTorchGlow(time) {
    var zBase = P.WALL_H * 0.52;
    for (var i = 0; i < P.torch.count(); i++) {
      var t = P.torch.at(i);
      var x = t.x, y = t.y;
      var flick = torchFlick(i, time);

      // 支架：斜插在墙上的深色木柄
      P.box(x, y + 3, zBase - 9, 3, 7, 12, 0, 62, 44, 34, 1.1);

      var pulse = 1 + flick * 0.12;
      P.billboardQuad(x, y + 4, zBase + 6, 30 * pulse, 74, 38, 14, 0.085, 2);
      P.billboardQuad(x, y + 4, zBase + 6, 21 * pulse, 96, 50, 18, 0.11, 2);
      P.billboardQuad(x, y + 4, zBase + 6, 13 * pulse, 128, 74, 28, 0.15, 2);
      P.billboardQuad(x, y + 4, zBase + 6, 7 * pulse, 172, 116, 54, 0.20, 2);
    }
  }

  function drawTorchFlame(time) {
    var zBase = P.WALL_H * 0.52;
    P.emissive(true);
    for (var i = 0; i < P.torch.count(); i++) {
      var t = P.torch.at(i);
      var x = t.x, y = t.y;
      var flick = torchFlick(i, time);
      P.box(x, y + 1.5, zBase + 2 + flick * 2.2, 6.5, 6.5, 7, 0.0, 168, 82, 40, 1.1);
      P.box(x, y + 1.5, zBase + 7 + flick * 2.8, 4.6, 4.6, 6, 0.0, 244, 168, 62, 1.2);
      P.box(x, y + 1.5, zBase + 11.5 + flick * 3.4, 2.6, 2.6, 4, 0.0, 252, 232, 168, 1.2);
    }
    P.emissive(false);
  }

  G.Views.scene = {
    init: function (prim) { P = prim; },
    ready: function () { return !!P; },
    drawWorld: drawWorld,
    drawFadedWalls: drawFadedWalls,
    drawPortal: drawPortal,
    drawTorchGlow: drawTorchGlow,
    drawTorchFlame: drawTorchFlame
  };
})(window);
