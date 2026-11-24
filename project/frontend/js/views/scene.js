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
  // Mortar courses use the same world-space heights across adjacent wall cells.
  // Breaks alternate so vertical seams do not form continuous columns.
  var WALL_COURSES = [
    { bottom: 4.5, top: 14, cuts: [0, .5, 1] },
    { bottom: 16, top: 29.5, cuts: [0, 1] },
    { bottom: 31.5, top: 43.5, cuts: [0, .5, 1] }
  ];

  // Sixteen reusable 64x96 stone/height materials, including all six mip levels.
  // The four horizontal phases join across cells; the other four variants are
  // selected per wall plane. No frame-time randomness or per-map texture growth.
  var wallTextures = [], wallTextureBytes = 0;
  function wallTexture(variant) {
    if (wallTextures[variant]) return wallTextures[variant];
    var width = 64, height = 96, phase = variant & 3, style = variant >> 2;
    var albedo = new Uint8Array(width * height);
    function noise(x, y, period, salt) {
      return G.hash2((x % period + period) % period, y, 991 + style * 157 + salt);
    }
    function cloud(x, y, step, salt) {
      var gx = Math.floor(x / step), gy = Math.floor(y / step), fx = x / step - gx, fy = y / step - gy;
      fx *= fx * (3 - 2 * fx); fy *= fy * (3 - 2 * fy);
      var a = noise(gx, gy, 256 / step, salt), b = noise(gx + 1, gy, 256 / step, salt);
      var c = noise(gx, gy + 1, 256 / step, salt), d = noise(gx + 1, gy + 1, 256 / step, salt);
      return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
    }
    // Generate a one-texel apron too, so height derivatives meet at tile edges.
    var apron = new Float32Array((width + 2) * (height + 2));
    for (var y = -1; y <= height; y++) for (var x = -1; x <= width; x++) {
      var wx = x + phase * width + .5, wz = G.clamp(y + .5, .5, height - .5);
      var row = Math.floor(wz / 32), cy = wz - row * 32;
      var bx = Math.floor((wx + (row % 2 ? 0 : 32)) / 64);
      var cx = wx + (row % 2 ? 0 : 32) - bx * 64;
      var stone = noise(bx, row, 4, 17), broad = cloud(wx, wz, 32, 29), grain = cloud(wx, wz, 8, 43);
      var edge = Math.min(cx, 64 - cx, cy, 32 - cy) - .85 - (grain - .5) * 1.2;
      // Uneven, rounded mortar lips, plus occasional small missing edge chips.
      if (edge < 4 && cloud(wx, wz, 2, 59) > .65) edge -= 1.5;
      var bevel = G.clamp(edge / 2, 0, 1); bevel *= bevel * (3 - 2 * bevel);
      var value = (.86 + stone * .16 + (broad - .5) * .18 + (grain - .5) * .11) * (.60 + .40 * bevel);
      var h = bevel * (.80 + broad * .14 + grain * .13);
      // Short, irregular hairline fractures occupy only a minority of stones.
      var fracture = noise(bx, row, 4, 71), crackX = 17 + fracture * 29 + Math.sin(cy * .6 + stone * 8) * 1.1;
      var crack = Math.abs(cx - crackX);
      if (fracture > .68 && cy > 4 && cy < 17 + fracture * 9 && crack < 1.1 && edge > 2) {
        var damage = (1 - crack / 1.1) * .20; value -= damage; h -= damage * 1.8;
      }
      // Broad damp staining at the foot stays readable after mip filtering.
      value *= 1 - .16 * Math.pow(1 - wz / height, 3) * (.5 + broad);
      apron[(y + 1) * (width + 2) + x + 1] = h;
      if (x >= 0 && x < width && y >= 0 && y < height) {
        var at = y * width + x;
        albedo[at] = G.clamp(Math.round(value * 128), 32, 160);
      }
    }
    var normalU = new Int8Array(width * height), normalV = new Int8Array(width * height);
    for (var py = 0; py < height; py++) for (var px = 0; px < width; px++) {
      var p = py * width + px, a = (py + 1) * (width + 2) + px + 1;
      normalU[p] = Math.round(G.clamp((apron[a - 1] - apron[a + 1]) * .8, -.65, .65) * 127);
      normalV[p] = Math.round(G.clamp((apron[a - width - 2] - apron[a + width + 2]) * .8, -.65, .65) * 127);
    }
    var levels = [{ width: width, height: height, albedo: albedo, normalU: normalU, normalV: normalV }];
    while (width > 2) {
      var previous = levels[levels.length - 1], halfW = width >> 1, halfH = height >> 1;
      var next = { width: halfW, height: halfH, albedo: new Uint8Array(halfW * halfH),
        normalU: new Int8Array(halfW * halfH), normalV: new Int8Array(halfW * halfH) };
      for (var my = 0; my < halfH; my++) for (var mx = 0; mx < halfW; mx++) {
        var src = my * 2 * width + mx * 2, dst = my * halfW + mx;
        next.albedo[dst] = Math.round((previous.albedo[src] + previous.albedo[src + 1] + previous.albedo[src + width] + previous.albedo[src + width + 1]) / 4);
        next.normalU[dst] = Math.round((previous.normalU[src] + previous.normalU[src + 1] + previous.normalU[src + width] + previous.normalU[src + width + 1]) / 4);
        next.normalV[dst] = Math.round((previous.normalV[src] + previous.normalV[src + 1] + previous.normalV[src + width] + previous.normalV[src + width + 1]) / 4);
      }
      levels.push(next); width = halfW; height = halfH;
    }
    for (var l = 0; l < levels.length; l++) wallTextureBytes += levels[l].albedo.byteLength * 3;
    wallTextures[variant] = levels;
    return levels;
  }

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

  // 室外自然地面复用地砖采样器；取消砖缝，只有固定的土粒与草色斑块。
  var groundTextures = [];
  function groundTexture(variant) {
    if (groundTextures[variant]) return groundTextures[variant];
    var pixels = new Uint8Array(32 * 32);
    for (var y = 0; y < 32; y++) for (var x = 0; x < 32; x++) {
      var grain = G.hash2(x, y, 1201 + variant * 13);
      var patch = G.hash2(x >> 2, y >> 2, 1237 + variant * 17);
      pixels[y * 32 + x] = Math.round(14 + patch * 6 + grain * 3);
    }
    var levels = [pixels];
    for (var level = 0; level < 2; level++) {
      var side = 32 >> level, half = side >> 1, previous = levels[level];
      var next = new Uint8Array(half * half);
      for (var py = 0; py < half; py++) for (var px = 0; px < half; px++) {
        var at = py * 2 * side + px * 2;
        next[py * half + px] = Math.round((previous[at] + previous[at + 1] + previous[at + side] + previous[at + side + 1]) / 4);
      }
      levels.push(next);
    }
    groundTextures[variant] = levels;
    return levels;
  }

  // 草地只保留当前一张室外地图的派生数据；不写入地图、碰撞或存档。
  // 1024 格 / 2048 簇的上限也约束编辑器大地图，超出的区域保留地表材质。
  var grassCache = null, grassBuilds = 0, grassMeshes = [], grassMeshBytes = 0;
  var grassPalette = new Float32Array(256 * 3), grassTriangles = 0, grassDrawn = 0, grassBudget = 1200;
  var GRASS_CELLS = 1024, GRASS_TUFTS = 2048, GRASS_STRIDE = 8;
  for (var gt = 0; gt < 16; gt++) for (var gc = 0; gc < 16; gc++) {
    var mix = gc / 15, shade = .72 + gt * .035, gp = (gt * 16 + gc) * 3;
    grassPalette[gp] = (88 - mix * 16) * shade / 128;
    grassPalette[gp + 1] = (81 + mix * 17) * shade / 128;
    grassPalette[gp + 2] = (64 + mix * 2) * shade / 128;
  }

  function grassCloud(x, y, step, seed) {
    var gx = Math.floor(x / step), gy = Math.floor(y / step), u = x / step - gx, v = y / step - gy;
    u *= u * (3 - 2 * u); v *= v * (3 - 2 * v);
    return (G.hash2(gx, gy, seed) * (1 - u) + G.hash2(gx + 1, gy, seed) * u) * (1 - v) +
      (G.hash2(gx, gy + 1, seed) * (1 - u) + G.hash2(gx + 1, gy + 1, seed) * u) * v;
  }

  function grassSurface(world, x, y) {
    if (x < 0 || y < 0 || x >= world.W || y >= world.H || world.isWall(x, y)) return -1;
    return world.terrainGrid[y * world.W + x];
  }

  // 密林根丛仍用同一套草地材质。九格小核让深草色向可走草肩柔和过渡，
  // 只识别不可通行的草地，不把庭院虚空、泥土或石墙染成深草。
  function thicketDensity(world, tx, ty) {
    if (!world.outdoors || !world.grid || !world.terrainGrid || grassSurface(world, tx, ty) !== 1) return 0;
    var density = 0;
    for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
      var x = tx + dx, y = ty + dy;
      if (x < 0 || y < 0 || x >= world.W || y >= world.H) continue;
      var at = y * world.W + x;
      if (world.grid[at] === 2 && world.terrainGrid[at] === 1)
        density += dx === 0 && dy === 0 ? .25 : dx === 0 || dy === 0 ? .125 : .0625;
    }
    return Math.min(1, density);
  }

  // 最近的异类地面边界，包含对角格，拐角也有连续的稀疏过渡。
  function grassEdge(world, x, y, wantGrass) {
    var T = G.TILE, tx = Math.floor(x / T), ty = Math.floor(y / T), distance = T;
    for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
      var s = grassSurface(world, tx + dx, ty + dy);
      if ((s === 1) !== wantGrass) continue;
      var x0 = (tx + dx) * T, y0 = (ty + dy) * T;
      var ex = Math.max(x0 - x, 0, x - x0 - T), ey = Math.max(y0 - y, 0, y - y0 - T);
      distance = Math.min(distance, Math.hypot(ex, ey));
    }
    return distance;
  }

  function grassBlocked(world, x, y) {
    var T = G.TILE, props = world.props || [], blocks = world.blocks || [], markers = world.markers || {};
    for (var b = 0; b < blocks.length; b++) {
      var box = blocks[b];
      if (x > box.x0 - 2 && x < box.x1 + 2 && y > box.y0 - 2 && y < box.y1 + 2) return true;
    }
    for (var i = 0; i < props.length; i++) {
      var p = props[i], dx = x - p.x, dy = y - p.y;
      if (p.kind === 'tree') {
        if (Math.hypot(dx, dy) < Math.min(p.tw, p.th) * T * .27 + 3) return true;
        continue;
      }
      var c = Math.cos(p.rot || 0), s = Math.sin(p.rot || 0);
      if (Math.abs(dx * c + dy * s) < (p.tw || 1) * T * .5 + 3 &&
          Math.abs(dy * c - dx * s) < (p.th || 1) * T * .5 + 3) return true;
    }
    for (var key in markers) {
      var m = markers[key];
      if (Math.hypot(x - m.x, y - m.y) < 18) return true;
    }
    var spawn = world.spawn, enter = world.enter;
    return !!((spawn && Math.hypot(x - spawn.x, y - spawn.y) < 25) ||
      (enter && Math.hypot(x - enter.x, y - enter.y) < 25));
  }

  function grassMaterial(world, tx, ty, seed) {
    var levels = [], T = G.TILE, surface = grassSurface(world, tx, ty);
    // 边界与根部每格收集一次；低频场每 8 单位采样，再合成 2 单位纹素。
    // 避免首帧对每个纹素重复查九个地图格和全部道具。
    var edges = [], roots = [], props = world.props || [];
    for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
      var other = grassSurface(world, tx + dx, ty + dy);
      if ((other === 1) === (surface === 1)) continue;
      edges.push([(tx + dx) * T, (ty + dy) * T, (tx + dx + 1) * T, (ty + dy + 1) * T]);
    }
    for (var pi = 0; pi < props.length; pi++) if (props[pi].kind === 'tree') {
      var tree = props[pi], radius = Math.min(tree.tw, tree.th) * T * .28;
      if (Math.abs(tree.x - (tx + .5) * T) < T + radius * 2 && Math.abs(tree.y - (ty + .5) * T) < T + radius * 2)
        roots.push([tree.x, tree.y, radius]);
    }
    var field = new Float32Array(5 * 5 * 2);
    for (var fy = 0; fy < 5; fy++) for (var fx = 0; fx < 5; fx++) {
      var wx = tx * T + fx * T / 4, wy = ty * T + fy * T / 4, distance = T;
      for (var e = 0; e < edges.length; e++) {
        var rect = edges[e], ex = Math.max(rect[0] - wx, 0, wx - rect[2]), ey = Math.max(rect[1] - wy, 0, wy - rect[3]);
        distance = Math.min(distance, Math.sqrt(ex * ex + ey * ey));
      }
      var noise = grassCloud(wx, wy, 24, seed + 83), coverage;
      if (surface === 1) coverage = G.clamp((distance - 1 + (noise - .5) * 7) / 12, 0, 1) *
        (.70 + grassCloud(wx, wy, 66, seed + 91) * .30);
      else coverage = G.clamp((7 - distance) / 11, 0, .55) * (.55 + noise * .45);
      for (var root = 0; root < roots.length; root++) {
        var rr = roots[root], rx = wx - rr[0], ry = wy - rr[1];
        coverage *= G.clamp((Math.sqrt(rx * rx + ry * ry) - rr[2] * .7) / (rr[2] + 6), .12, 1);
      }
      var f = (fy * 5 + fx) * 2;
      field[f] = coverage;
      field[f + 1] = (.90 + grassCloud(wx, wy, 72, seed + 61) * .17) * (.88 + noise * .18);
    }
    for (var level = 0; level < 3; level++) {
      var side = 16 >> level, pixels = new Uint8Array(side * side);
      if (!level) {
        for (var iy = 0; iy < side; iy++) for (var ix = 0; ix < side; ix++) {
          var x = (tx + (ix + .5) / side) * T, y = (ty + (iy + .5) / side) * T;
          var u = ix * .25 + .125, v = iy * .25 + .125, cx = Math.floor(u), cy = Math.floor(v), a = (cy * 5 + cx) * 2;
          u -= cx; v -= cy;
          var coverage = (field[a] * (1 - u) + field[a + 2] * u) * (1 - v) + (field[a + 10] * (1 - u) + field[a + 12] * u) * v;
          var shade = (field[a + 1] * (1 - u) + field[a + 3] * u) * (1 - v) + (field[a + 11] * (1 - u) + field[a + 13] * u) * v;
          var grain = G.hash2(Math.floor(x / 2), Math.floor(y / 2), seed + 101);
          shade += grain * .14;
          var tone = G.clamp(Math.round((shade - .72) / .035), 0, 15);
          pixels[iy * side + ix] = tone * 16 + Math.round(coverage * 15);
        }
      } else {
        var prev = levels[level - 1], prevSide = side * 2;
        for (var my = 0; my < side; my++) for (var mx = 0; mx < side; mx++) {
          var at = my * 2 * prevSide + mx * 2, a = prev[at], b = prev[at + 1], c = prev[at + prevSide], d = prev[at + prevSide + 1];
          pixels[my * side + mx] = Math.round(((a >> 4) + (b >> 4) + (c >> 4) + (d >> 4)) / 4) * 16 +
            Math.round(((a & 15) + (b & 15) + (c & 15) + (d & 15)) / 4);
        }
      }
      levels.push(pixels);
    }
    levels.palette = grassPalette; return levels;
  }

  function buildGrass(world) {
    var started = Date.now();
    var cells = Math.min(world.W * world.H, GRASS_CELLS), seed = world.seed || world.floor * 77;
    var cache = { world: world, terrain: world.terrainGrid, props: world.props, cells: cells,
      materials: new Array(cells), zones: new Uint8Array(cells), counts: new Uint8Array(cells), bytes: grassPalette.byteLength, materialCount: 0 };
    var records = [];
    for (var index = 0; index < cells; index++) {
      var tx = index % world.W, ty = Math.floor(index / world.W), s = grassSurface(world, tx, ty);
      if (s <= 0) continue;
      // 最多 384 份 16/8/4 材质；覆盖整个正式庭院，大地图超额格复用基础材质。
      if (cache.materialCount < 384) { cache.materials[index] = grassMaterial(world, tx, ty, seed); cache.bytes += 336; cache.materialCount++; }
      if (s !== 1) continue;
      var thicket = thicketDensity(world, tx, ty);
      var cloud = grassCloud((tx + .5) * G.TILE, (ty + .5) * G.TILE, 80, seed + 13);
      cloud += thicket * .12;
      if (world.isWall(tx - 1, ty) || world.isWall(tx + 1, ty) || world.isWall(tx, ty - 1) || world.isWall(tx, ty + 1)) cloud += .10;
      var zone = cloud < .36 ? 1 : cloud > .61 ? 3 : 2;
      cache.zones[index] = zone;
      var pick = G.hash2(tx, ty, seed + 37), count = zone === 1 ? (pick > .35 ? 1 : 0) :
        zone === 3 ? 3 + Math.floor(pick * 3) : 1 + Math.floor(pick * 3);
      for (var n = 0; n < count && records.length < GRASS_TUFTS; n++) {
        var salt = seed + n * 67, cell = (n * 5 + Math.floor(pick * 6)) % 6;
        var x = tx * G.TILE + 3 + (cell % 3 + G.hash2(tx, ty, salt + 3) * .8) * 8.9;
        var y = ty * G.TILE + 3 + (Math.floor(cell / 3) + G.hash2(tx, ty, salt + 7) * .8) * 13;
        var distance = grassEdge(world, x, y, false);
        if (distance < 2 || grassBlocked(world, x, y)) continue;
        var heightPick = G.hash2(tx, ty, salt + 11), height = heightPick < .65 ? 2 + heightPick / .65 * 2 :
          heightPick < .95 ? 4 + (heightPick - .65) / .30 * 3 : 7 + (heightPick - .95) / .05 * 3;
        height = 2 + (height - 2) * G.clamp(distance / 12, 0, 1);
        height = Math.min(10, height + thicket * .9);
        records.push([x, y, height, 1.6 + G.hash2(tx, ty, salt + 19) * 1.3,
          G.hash2(tx, ty, salt + 23) * Math.PI * 2, (.95 + G.hash2(tx, ty, salt + 29) * .16) * (1 - thicket * .11),
          G.hash2(tx, ty, salt + 31), Math.min(5, Math.floor(G.hash2(tx, ty, salt + 41) * 6))]);
        cache.counts[index]++;
      }
    }
    // 稳定优先级让降档在整片草地均匀抽稀；不依赖瓦片遍历方向。
    records.sort(function (a, b) { return a[6] - b[6]; });
    cache.tufts = new Float32Array(records.length * GRASS_STRIDE);
    for (var r = 0; r < records.length; r++) cache.tufts.set(records[r], r * GRASS_STRIDE);
    cache.weights = new Float32Array(records.length);
    cache.bytes += cache.zones.byteLength + cache.counts.byteLength + cache.tufts.byteLength + cache.weights.byteLength;
    cache.buildMs = Date.now() - started;
    grassBuilds++; grassCache = cache; return cache;
  }

  function grassMesh(variant, detailed) {
    var key = variant * 2 + (detailed ? 1 : 0);
    if (grassMeshes[key]) return grassMeshes[key];
    var vertices = [];
    function triangle(a, b, c) {
      var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      var vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, length = Math.hypot(nx, ny, nz);
      vertices.push(nx / length, ny / length, nz / length, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      vertices.push(-nx / length, -ny / length, -nz / length, c[0], c[1], c[2], b[0], b[1], b[2], a[0], a[1], a[2]);
    }
    for (var blade = 0; blade < 3; blade++) {
      var angle = blade * 2.4 + variant * .37, c = Math.cos(angle), s = Math.sin(angle);
      var height = blade ? .62 + G.hash2(blade, variant, 1371) * .27 : 1;
      var left = [-s * .32, c * .32, 0], right = [s * .32, -c * .32, 0];
      var tip = [c * .83, s * .83, height], mid = [c * .19 - s * .26, s * .19 + c * .26, height * .62];
      if (detailed) { triangle(left, right, mid); triangle(right, tip, mid); }
      else triangle(left, right, tip);
    }
    var mesh = new Float32Array(vertices); grassMeshes[key] = mesh; grassMeshBytes += mesh.byteLength; return mesh;
  }

  function drawGrass(world, ty0, ty1) {
    grassTriangles = grassDrawn = 0;
    if (!grassCache || grassCache.world !== world || !P.tri) return;
    var level = P.qualityLevel ? P.qualityLevel() : 2;
    grassBudget = [360, 720, 1200][level];
    var cam = P.camera(), range = [220, 270, 320][level], cache = grassCache, data = cache.tufts, cost = 0;
    for (var i = 0, tuft = 0; i < data.length; i += GRASS_STRIDE, tuft++) {
      var x = data[i], y = data[i + 1], tx = Math.floor(x / G.TILE), ty = Math.floor(y / G.TILE);
      cache.weights[tuft] = 0;
      if (ty < ty0 || ty > ty1 || tx < bandX0[ty] || tx > bandX1[ty]) continue;
      var dx = x - cam.x, dy = y - cam.y, d2 = dx * dx + dy * dy;
      if (d2 >= range * range) continue;
      var fade = G.clamp((range - Math.sqrt(d2)) / 70, 0, 1);
      cache.weights[tuft] = fade;
      if (fade > 0) cost += level === 2 && d2 < 10000 && data[i + 2] >= 4 ? 12 : 6;
    }
    // 上限留给异常密集机位；正常密度以较小工作预算取样，优先保留底色层次。
    var retention = Math.min(1.12, [240, 420, 660][level] / Math.max(1, cost));
    for (var at = 0, id = 0; at < data.length; at += GRASS_STRIDE, id++) {
      var factor = cache.weights[id] * G.clamp((retention - data[at + 6]) / .12, 0, 1);
      if (factor < .025) continue;
      var px = data[at], py = data[at + 1], ddx = px - cam.x, ddy = py - cam.y;
      var mesh = grassMesh(data[at + 7], level === 2 && ddx * ddx + ddy * ddy < 10000 && data[at + 2] >= 4), tris = mesh.length / 12;
      if (grassTriangles + tris > grassBudget) break;
      var height = data[at + 2] * factor, width = data[at + 3], c = Math.cos(data[at + 4]), s = Math.sin(data[at + 4]);
      var tone = data[at + 5], dry = data[at + 7] === 5;
      for (var m = 0; m < mesh.length; m += 12) {
        var nx = mesh[m] / width, ny = mesh[m + 1] / width, nz = mesh[m + 2] / height, length = Math.sqrt(nx * nx + ny * ny + nz * nz);
        var back = (m / 12) % 2 ? .87 : 1;
        P.tri((nx * c - ny * s) / length, (nx * s + ny * c) / length, nz / length,
          (dry ? 100 : 82) * tone * back, (dry ? 111 : 119) * tone * back, (dry ? 70 : 72) * tone * back,
          px + (mesh[m + 3] * c - mesh[m + 4] * s) * width, py + (mesh[m + 3] * s + mesh[m + 4] * c) * width, .54 + mesh[m + 5] * height,
          px + (mesh[m + 6] * c - mesh[m + 7] * s) * width, py + (mesh[m + 6] * s + mesh[m + 7] * c) * width, .54 + mesh[m + 8] * height,
          px + (mesh[m + 9] * c - mesh[m + 10] * s) * width, py + (mesh[m + 9] * s + mesh[m + 10] * c) * width, .54 + mesh[m + 11] * height);
      }
      grassTriangles += tris; grassDrawn++;
    }
  }

  function outdoorGround(world, tx, ty, surface, seed) {
    var T = G.TILE, x = tx * T, y = ty * T;
    var patch = G.hash2(tx >> 1, ty >> 1, seed + 181), grain = G.hash2(tx, ty, seed + 193);
    var green = surface === 1;
    var r = green ? 65 + patch * 18 : 91 + patch * 18;
    var g = green ? 91 + patch * 19 : 83 + patch * 15;
    var b = green ? 62 + patch * 13 : 65 + patch * 13;
    var texture = groundTexture(Math.min(7, Math.floor(grain * 8)));
    var terrain = grassCache && grassCache.world === world && grassCache.materials[ty * world.W + tx];
    var thicket = green ? thicketDensity(world, tx, ty) : 0;
    // 同时覆盖缓存材质与超出材质预算的基础地表；深处约暗 16–20%，
    // 林缘约暗 12%、相邻草肩约暗 5%，沿用世界空间色斑打散边界。
    var shade = 1 - thicket * (.16 + patch * .04);
    if (P.stoneTile) P.stoneTile(x, y, T, (terrain ? 128 : r) * shade, (terrain ? 128 : g) * shade, (terrain ? 128 : b) * shade, texture, terrain);
    else P.flatQuad(x, y, x + T, y + T, .5, r * shade, g * shade, b * shade);
    if (surface === 3) {
      // 积水只是一层很浅的水面；轮廓不填满瓦片，仍可走过。
      P.face(0, 0, 1, 73, 104, 111,
        x + 3, y + 7, .76, x + 24, y + 2, .76, x + 29, y + 25, .76, x + 9, y + 29, .76);
      P.face(0, 0, 1, 114, 143, 145,
        x + 8, y + 9, .78, x + 22, y + 6, .78, x + 24, y + 7, .78, x + 10, y + 10, .78);
    }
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

  function wallCourseTop(nx, ny, ax, ay, bx, by, u0, u1, z, back, front, r, g, b) {
    var dx = bx - ax, dy = by - ay;
    var x0 = ax + dx * u0, y0 = ay + dy * u0;
    var x1 = ax + dx * u1, y1 = ay + dy * u1;
    P.face(0, 0, 1, r, g, b,
      x0 + nx * back, y0 + ny * back, z,
      x1 + nx * back, y1 + ny * back, z,
      x1 + nx * front, y1 + ny * front, z,
      x0 + nx * front, y0 + ny * front, z);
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

  function wallSide(nx, ny, r, g, b, ax, ay, bx, by, zt, seed) {
    var dx = bx - ax, dy = by - ay;
    var wash = G.hash2(Math.round(ax), Math.round(ay), 318);
    var sideSeed = G.hash2(Math.round(ax), Math.round(ay), 407);

    if (P.wallSurface) {
      var along = nx ? ay * nx : ax * ny;
      var phase = ((Math.round(along / G.TILE) % 4) + 4) % 4;
      var style = Math.min(3, Math.floor(G.hash2(nx ? ax : ay, seed, 853) * 4));
      P.wallSurface(nx, ny, r, g, b, ax, ay, bx, by, zt, wallTexture(style * 4 + phase));
      // Vines stay above the opaque surface and share the cover-fade pass.
      if (wash > .68) wallVine(nx, ny, ax, ay, bx, by, zt, wash);
      return;
    }

    // Dark recessed backing remains visible through the narrow mortar joints.
    P.face(nx, ny, 0, r * .55, g * .59, b * .57,
      ax, ay, 0, bx, by, 0, bx, by, zt, ax, ay, zt);
    wallPatch(nx, ny, ax, ay, bx, by, .01, .99, 2.5, 4.4,
      r * .70, g * .72, b * .68, .14);

    // Each stone is a small lit face, offset from the mortar bed. Narrow top
    // bevels use an upward normal so existing directional and point lights add
    // real relief without texture sampling or per-pixel work.
    var joint = 1.1 / (Math.sqrt(dx * dx + dy * dy) || 1);
    for (var course = 0; course < WALL_COURSES.length; course++) {
      var row = WALL_COURSES[course], cuts = row.cuts;
      for (var brick = 0; brick < cuts.length - 1; brick++) {
        var u0 = cuts[brick] + (brick ? joint * .5 : .008);
        var u1 = cuts[brick + 1] - (brick < cuts.length - 2 ? joint * .5 : .008);
        var stone = G.hash2(Math.round(ax + dx * (u0 + u1) * .5),
          Math.round(ay + dy * (u0 + u1) * .5), 521 + course * 31);
        var relief = .48 + stone * .34;
        var tone = .84 + stone * .16;
        // One short, world-anchored bevel per face carries the raised-stone cue
        // without multiplying geometry across every brick at every quality.
        if (course === 2 && brick === (sideSeed > .5 ? 0 : cuts.length - 2)) {
          wallCourseTop(nx, ny, ax, ay, bx, by, u0, u1, row.top - .45,
            .12, relief, r * tone * 1.08, g * tone * 1.09, b * tone * 1.10);
        }
        wallPatch(nx, ny, ax, ay, bx, by, u0, u1,
          row.bottom + .3, row.top - .45,
          r * tone, g * tone * 1.015, b * tone * 1.025, relief);
      }
    }

    // A pair of deterministic chips and rubbed edges break up the regular
    // stonework. Their world-space positions do not shimmer with the camera.
    for (var chip = 0; chip < 1; chip++) {
      var wear = G.hash2(Math.round(ax), Math.round(ay), 613);
      var u = .16 + wear * .68, half = .018 + G.hash2(Math.round(bx), Math.round(by), 619 + chip) * .025;
      var z = 7 + G.hash2(Math.round(ax), Math.round(ay), 631) * 4;
      wallPatch(nx, ny, ax, ay, bx, by, u - half, u + half,
        z, z + 2.4 + wear * 1.4, r * .53, g * .53, b * .51, .91);
      wallPatch(nx, ny, ax, ay, bx, by, u - half * .8, u - half * .35,
        z + .35, z + 2.0, r * .77, g * .78, b * .76, .98);
    }

    // A sparse cool scuff keeps damp walls varied without the old broad,
    // floating-looking paint swaths.
    if (wash > .70) wallPatch(nx, ny, ax, ay, bx, by, .72, .91,
      20 + wash * 5, 24 + wash * 5, r * .84, g * .91, b * .88, .96);
    if (wash > .68) wallVine(nx, ny, ax, ay, bx, by, zt, wash);
  }

  function drawWorld(world) {
    var T = G.TILE;
    var seed = world.floor * 77;
    P.torch.reset();
    if (world.outdoors && world.terrainGrid && (!grassCache || grassCache.world !== world ||
        grassCache.terrain !== world.terrainGrid || grassCache.props !== world.props)) buildGrass(world);
    grassTriangles = grassDrawn = 0;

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
        var surface = world.outdoors && world.terrainGrid && world.terrainGrid[ty * world.W + tx];
        if (surface) { outdoorGround(world, tx, ty, surface, seed); continue; }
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

    if (world.outdoors && world.terrainGrid) drawGrass(world, ty0, ty1);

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
    var wb = P.wallSurface ? 155 : 139 + wh * 13 + wPat * 17;
    var x0 = tx * T, y0 = ty * T;
    var x1 = x0 + T, y1 = y0 + T;
    var zt = P.WALL_H;

    // 只画与空地相邻的侧面，避免内部面互相打架
    if (!world.isWall(tx, ty + 1)) {
      wallSide(0, 1, wb * 1.04, wb * 1.04, wb * .89, x0, y1, x1, y1, zt, seed);
      if (collectTorch && P.torch.count() < 24) {
        var tp = P.torchSpot(world, tx, ty, seed);
        if (tp) P.torch.add(tp.x, tp.y, tp.ph);
      }
    }
    if (!world.isWall(tx, ty - 1)) {
      wallSide(0, -1, wb * .94, wb * 1.02, wb * .94, x1, y0, x0, y0, zt, seed);
    }
    if (!world.isWall(tx + 1, ty)) {
      wallSide(1, 0, wb, wb * 1.04, wb * .92, x1, y0, x1, y1, zt, seed);
    }
    if (!world.isWall(tx - 1, ty)) {
      wallSide(-1, 0, wb, wb * 1.04, wb * .92, x0, y1, x0, y0, zt, seed);
    }

    // 顶面：深色石基上加微抬高的灰绿压顶，留窄缝且避免同面深度冲突。
    var tb = 140 + wh2 * 14;
    P.face(0, 0, 1, tb * .65, tb * .73, tb * .66,
      x0, y0, zt, x1, y0, zt, x1, y1, zt, x0, y1, zt);
    P.face(0, 0, 1, tb * .94, tb * 1.04, tb * .93,
      x0 + 1, y0 + 1, zt + .65, x1 - 1, y0 + 1, zt + .65,
      x1 - 1, y1 - 1, zt + .65, x0 + 1, y1 - 1, zt + .65);
    // Actual bevel geometry catches light at the skyline and at wall returns.
    var nz = 1 / Math.sqrt(1 + .65 * .65), ns = .65 * nz;
    P.face(0, ns, nz, tb * .90, tb * .99, tb * .88,
      x0, y1, zt, x1, y1, zt, x1 - 1, y1 - 1, zt + .65, x0 + 1, y1 - 1, zt + .65);
    P.face(0, -ns, nz, tb * .90, tb * .99, tb * .88,
      x1, y0, zt, x0, y0, zt, x0 + 1, y0 + 1, zt + .65, x1 - 1, y0 + 1, zt + .65);
    P.face(ns, 0, nz, tb * .90, tb * .99, tb * .88,
      x1, y1, zt, x1, y0, zt, x1 - 1, y0 + 1, zt + .65, x1 - 1, y1 - 1, zt + .65);
    P.face(-ns, 0, nz, tb * .90, tb * .99, tb * .88,
      x0, y0, zt, x0, y1, zt, x0 + 1, y1 - 1, zt + .65, x0 + 1, y0 + 1, zt + .65);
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
      if (P.lightHalo) P.lightHalo(x, y + 4, zBase + 8, 32 * pulse,
        244, 169, 79, .48 + flick * .04, 4, 1.16);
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
    wallMaterialStats: function () { return { variants: wallTextures.filter(Boolean).length, bytes: wallTextureBytes, budget: 393120 }; },
    grassStats: function () {
      var textureBytes = groundTextures.reduce(function (sum, levels) {
        return sum + levels.reduce(function (bytes, pixels) { return bytes + pixels.byteLength; }, 0);
      }, 0);
      return { triangles: grassTriangles, triangleBudget: grassBudget, drawn: grassDrawn, variants: 6,
        tufts: grassCache ? grassCache.tufts.length / GRASS_STRIDE : 0, builds: grassBuilds, buildMs: grassCache ? grassCache.buildMs : 0,
        bytes: (grassCache ? grassCache.bytes : grassPalette.byteLength) + grassMeshBytes + textureBytes,
        byteBudget: 262144, cachedWorlds: grassCache ? 1 : 0 };
    },
    grassDistribution: function () {
      if (!grassCache) return null;
      return { width: grassCache.world.W, height: grassCache.world.H, stride: GRASS_STRIDE,
        tufts: Array.from(grassCache.tufts), zones: Array.from(grassCache.zones), counts: Array.from(grassCache.counts) };
    },
    invalidateGrass: function () { grassCache = null; },
    drawWorld: drawWorld,
    drawFadedWalls: drawFadedWalls,
    drawPortal: drawPortal,
    drawTorchGlow: drawTorchGlow,
    drawTorchFlame: drawTorchFlame
  };
})(window);
