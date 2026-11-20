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

  // 16 种 32×32 索引石材，只生成一次；纹理和 mip 共 21KiB，不读取外部贴图。
  // 数值代表材质明暗，实际颜色仍由地图色调与场景灯光提供。
  var stoneTextures = [];
  function stoneTexture(variant) {
    if (stoneTextures[variant]) return stoneTextures[variant];
    var size = 32, pixels = new Uint8Array(size * size);
    function noise(x, y, salt) { return G.hash2(x + variant * 47, y - variant * 31, 701 + salt); }
    function cloudy(x, y, step, salt) {
      var gx = Math.floor(x / step), gy = Math.floor(y / step), fx = x / step - gx, fy = y / step - gy;
      fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      var a = noise(gx, gy, salt), b = noise(gx + 1, gy, salt);
      var c = noise(gx, gy + 1, salt), d = noise(gx + 1, gy + 1, salt);
      return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
    }
    for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) {
      var edge = Math.min(x, y, 31 - x, 31 - y);
      var value = 16 + (cloudy(x, y, 9, 0) - .5) * 10 + (cloudy(x, y, 3, 13) - .5) * 4;
      // 矿物细粒成簇而非逐屏幕像素噪点，不随相机或时间重抽样。
      var grain = noise(x >> 1, y >> 1, 29);
      if (grain > .92) value += 2;
      else if (grain < .045) value -= 2;
      var corner = Math.min(x + y, 31 - x + y, x + 31 - y, 62 - x - y);
      if (edge === 0 || corner < 3 + variant % 3) value = 1 + Math.round(noise(x >> 2, y >> 2, 41) * 2);
      else if (edge === 1) value += x === 1 || y === 1 ? 3 : -3;
      // 不连续的小缺口和磨边打破整齐描线，仍保持每块石板的轮廓。
      if (edge < 3 && noise(x >> 2, y >> 2, 53) > .84) value -= 4;
      pixels[y * size + x] = G.clamp(Math.round(value), 0, 31);
    }
    // 仅四分之一石板带短裂隙；方向和分支随变体变化，避免满地重复图案。
    if (variant % 4 === 1) {
      var cx = 6 + Math.floor(noise(0, 0, 67) * 18), cy = 2;
      for (var segment = 0; segment < 4; segment++) {
        var nextX = G.clamp(cx + Math.round((noise(segment, 1, 71) - .5) * 9), 3, 28);
        var nextY = cy + 3 + Math.floor(noise(segment, 2, 73) * 3);
        var steps = Math.max(Math.abs(nextX - cx), nextY - cy);
        for (var n = 0; n <= steps; n++) {
          var px = Math.round(cx + (nextX - cx) * n / steps), py = Math.round(cy + (nextY - cy) * n / steps);
          var rx = px, ry = py;
          for (var turn = 0; turn < (variant >> 2); turn++) { var swap = rx; rx = 31 - ry; ry = swap; }
          pixels[ry * size + rx] = 6;
          if (rx < 29 && pixels[ry * size + rx + 1] > 8) pixels[ry * size + rx + 1] += 2;
        }
        cx = nextX; cy = nextY;
      }
    }
    var levels = [pixels];
    for (var level = 0; level < 2; level++) {
      var previous = levels[level], side = size >> level, half = side >> 1, reduced = new Uint8Array(half * half);
      for (var my = 0; my < half; my++) for (var mx = 0; mx < half; mx++) {
        var at = my * 2 * side + mx * 2;
        reduced[my * half + mx] = Math.round((previous[at] + previous[at + 1] + previous[at + side] + previous[at + side + 1]) / 4);
      }
      levels.push(reduced);
    }
    stoneTextures[variant] = levels;
    return levels;
  }

  // 墙面笔触和藤叶都落在真实表面，和墙一起受光、遮挡及淡出。
  function wallPatch(nx, ny, ax, ay, bx, by, u0, u1, z0, z1, r, g, b, offset) {
    var dx = bx - ax, dy = by - ay, ox = nx * offset, oy = ny * offset;
    P.face(nx, ny, 0, r, g, b,
      ax + dx * u0 + ox, ay + dy * u0 + oy, z0,
      ax + dx * u1 + ox, ay + dy * u1 + oy, z0,
      ax + dx * u1 + ox, ay + dy * u1 + oy, z1,
      ax + dx * u0 + ox, ay + dy * u0 + oy, z1);
  }

  function wallVine(nx, ny, ax, ay, bx, by, zt, seed) {
    var dx = bx - ax, dy = by - ay;
    var u = .22 + seed * .54, lastU = u, lastZ = zt - 1;
    var length = 5 + Math.floor(seed * 5);
    for (var i = 0; i < length; i++) {
      u += Math.sin(seed * 12 + i * .9) * .045;
      var z = zt - 4 - i * 3.7, side = i % 2 ? -1 : 1;
      wallPatch(nx, ny, ax, ay, bx, by, Math.min(u, lastU) - .008,
        Math.max(u, lastU) + .008, z, lastZ, 83, 106, 65, .35);
      var cx = ax + dx * u + nx * .5, cy = ay + dy * u + ny * .5;
      var lx = dx * .13 * side, ly = dy * .13 * side;
      // 一片叶子只是一块菱形，深浅由位置决定，不随机闪烁。
      P.face(nx, ny, 0, 91 + i % 3 * 11, 130 + i % 3 * 10, 79 + i % 2 * 10,
        cx, cy, z - 1, cx + lx * .6, cy + ly * .6, z - 2,
        cx + lx, cy + ly, z + 1.5, cx + lx * .35, cy + ly * .35, z + 2.6);
      lastU = u; lastZ = z;
    }
  }

  function mossPatch(x, y, radius, seed) {
    for (var i = 0; i < 3; i++) {
      var a = seed * 6.28 + i * 2.2, r = radius * (1 - i * .18);
      var cx = x + Math.cos(a) * r * .34, cy = y + Math.sin(a) * r * .3;
      P.face(0, 0, 1, 82 + i * 9, 111 + i * 11, 70 + i * 7,
        cx - r, cy - r * .3, .85 + i * .02,
        cx + r * .25, cy - r * .6, .85 + i * .02,
        cx + r * .85, cy + r * .15, .85 + i * .02,
        cx - r * .25, cy + r * .65, .85 + i * .02, .48, 1);
    }
  }

  function wallSide(nx, ny, r, g, b, ax, ay, bx, by, zt) {
    var ix = bx - ax, iy = by - ay;
    var il = Math.sqrt(ix * ix + iy * iy) || 1;
    var jx = ix / il * .65, jy = iy / il * .65;
    var wash = G.hash2(Math.round(ax), Math.round(ay), 318);

    // 灰绿石基、旧灰泥与薄压顶。降低砖缝反差，形成连续的大色面。
    P.face(nx, ny, 0, r * .63, g * .68, b * .65,
      ax, ay, 0, bx, by, 0, bx, by, zt, ax, ay, zt);
    // 饰面略微离开底面，避免同平面写深度时出现横向条纹。
    var ox = nx * .16, oy = ny * .16;
    P.face(nx, ny, 0, r, g, b,
      ax + jx + ox, ay + jy + oy, 9, bx - jx + ox, by - jy + oy, 9,
      bx - jx + ox, by - jy + oy, zt - 2, ax + jx + ox, ay + jy + oy, zt - 2);
    wallPatch(nx, ny, ax, ay, bx, by, .025, .975, 2, 8, r * .69, g * .74, b * .66, .1);
    // 固定在世界坐标的浅色斑，不把屏幕噪点当成手绘纹理。
    wallPatch(nx, ny, ax, ay, bx, by, .08 + wash * .12, .55 + wash * .27,
      14 + wash * 9, 25 + wash * 11, r * 1.04, g * 1.035, b * 1.02, .23);
    if (wash > .56) wallPatch(nx, ny, ax, ay, bx, by, .60, .93, 10, 16 + wash * 4,
      r * .91, g * .96, b * .91, .25);
    if (wash > .68) wallVine(nx, ny, ax, ay, bx, by, zt, wash);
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
    // 材质使用 32×32 像素纹理；单块地砖不再由四个纯色象限拼成。
    for (ty = ty0; ty <= ty1; ty++) {
      for (tx = bandX0[ty]; tx <= bandX1[ty]; tx++) {
        if (world.isWall(tx, ty)) continue;
        var block = G.hash2(tx >> 2, ty >> 2, seed + 5);
        var tile = G.hash2(tx, ty, seed + 7);
        /* 色相每格一个，不逐小砖换：小砖是同一块石板上的切面。 */
        var tone = G.hash2(tx, ty, seed + 41);
        var kr, kg, kb;
        if (tone > 0.78) { kr = 1.07; kg = 1.02; kb = 0.86; }
        else if (tone < 0.20) { kr = 0.92; kg = 1.03; kb = 1.04; }
        else { kr = 1.00; kg = 1.04; kb = 0.94; }
        var x = tx * T, y = ty * T;

        /* 墙脚接触阴影：贴着墙的地砖整体压暗，靠北（离光远）压得最狠。 */
        var ao = 1;
        if (world.isWall(tx, ty - 1)) ao -= 0.16;
        if (world.isWall(tx, ty + 1)) ao -= 0.10;
        if (world.isWall(tx - 1, ty)) ao -= 0.13;
        if (world.isWall(tx + 1, ty)) ao -= 0.13;
        if (ao < 0.52) ao = 0.52;

        var v = (107 + block * 24 + tile * 10) * ao;
        var texture = stoneTexture(Math.min(15, Math.floor(G.hash2(tx, ty, seed + 61) * 16)));
        if (P.stoneTile) P.stoneTile(x, y, T, v * .94 * kr, v * .97 * kg, v * kb, texture);
        else P.flatQuad(x, y, x + T, y + T, .5, v * .94 * kr, v * .97 * kg, v * kb);
        // 苔痕只沿潮湿的墙根生长，走道中央保留干净的读图空间。
        if (tile > .38 && world.isWall(tx - 1, ty)) mossPatch(x + 3, y + T * .58, 6 + tone * 4, tile);
        else if (tile > .52 && world.isWall(tx, ty - 1)) mossPatch(x + T * .62, y + 3, 5 + tone * 5, tile);
      }
    }

    // ---- 地面装饰（苔藓 / 裂纹）----
    var cam2 = P.camera();
    for (var d = 0; d < world.decor.length; d++) {
      var dc = world.decor[d];
      if (Math.abs(dc.x - cam2.x) > 480 || dc.y < cam2.y - 480 || dc.y > cam2.y + 320) continue;
      var rr = dc.r * 1.6;
      if (dc.kind === 'moss') {
        mossPatch(dc.x, dc.y, rr, G.hash2(d, seed, 73));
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
    var wb = 139 + wh * 13 + wPat * 17;
    var x0 = tx * T, y0 = ty * T;
    var x1 = x0 + T, y1 = y0 + T;
    var zt = P.WALL_H;

    // 只画与空地相邻的侧面，避免内部面互相打架
    if (!world.isWall(tx, ty + 1)) {
      wallSide(0, 1, wb * 1.04, wb * 1.04, wb * .89, x0, y1, x1, y1, zt);
      if (collectTorch && P.torch.count() < 24) {
        var tp = P.torchSpot(world, tx, ty, seed);
        if (tp) P.torch.add(tp.x, tp.y, tp.ph);
      }
    }
    if (!world.isWall(tx, ty - 1)) {
      wallSide(0, -1, wb * .94, wb * 1.02, wb * .94, x1, y0, x0, y0, zt);
    }
    if (!world.isWall(tx + 1, ty)) {
      wallSide(1, 0, wb, wb * 1.04, wb * .92, x1, y0, x1, y1, zt);
    }
    if (!world.isWall(tx - 1, ty)) {
      wallSide(-1, 0, wb, wb * 1.04, wb * .92, x0, y1, x0, y0, zt);
    }

    // 顶面：深色石基上加微抬高的灰绿压顶，留窄缝且避免同面深度冲突。
    var tb = 140 + wh2 * 14;
    P.face(0, 0, 1, tb * .65, tb * .73, tb * .66,
      x0, y0, zt, x1, y0, zt, x1, y1, zt, x0, y1, zt);
    P.face(0, 0, 1, tb * .94, tb * 1.04, tb * .93,
      x0 + 1, y0 + 1, zt + .12, x1 - 1, y0 + 1, zt + .12,
      x1 - 1, y1 - 1, zt + .12, x0 + 1, y1 - 1, zt + .12);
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
