/* 贴地血迹：有界、确定性材质缓存和独立于玩法资源的受击痕迹。 */
(function (window) {
  'use strict';
  var G = window.G, CAPACITY = 48, LIFETIME = 60, FADE_START = 48;
  var textures = [], marks = [], world = null, worldGrid = null, sequence = 0;

  function texture(index) {
    index = (index | 0) & 7;
    if (textures[index]) return textures[index];
    var size = 64, density = new Float32Array(size * size);
    function noise(x, y, salt) { return G.hash2(x + index * 47, y - index * 29, 1901 + salt); }
    function dab(cx, cy, rx, ry, strength) {
      var x0 = Math.max(1, Math.floor(cx - rx)), x1 = Math.min(62, Math.ceil(cx + rx));
      var y0 = Math.max(1, Math.floor(cy - ry)), y1 = Math.min(62, Math.ceil(cy + ry));
      for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) {
        var dx = (x + .5 - cx) / rx, dy = (y + .5 - cy) / ry, d = dx * dx + dy * dy;
        if (d >= 1) continue;
        var edge = G.clamp((1 - d) * 5, 0, 1), at = y * size + x;
        var alpha = strength * edge * edge * (3 - 2 * edge);
        density[at] = Math.max(density[at], alpha);
      }
    }
    // 相互连通的液滴形成不对称血泊，外缘由多个小瓣组成。
    dab(26, 33, 15 + noise(0, 0, 1) * 4, 11 + noise(1, 0, 2) * 4, .93);
    for (var i = 0; i < 7; i++) {
      var angle = i * Math.PI * 2 / 7 + noise(i, 2, 3) * .55;
      dab(26 + Math.cos(angle) * (11 + noise(i, 1, 4) * 5),
        33 + Math.sin(angle) * (8 + noise(i, 1, 5) * 4),
        4 + noise(i, 3, 6) * 7, 3 + noise(i, 4, 7) * 5, .58 + noise(i, 2, 8) * .32);
    }
    // 沿撞击方向伸展的小滴、断续拖痕，保留与主血泊分离的空隙。
    for (i = 0; i < 15; i++) {
      var px = 4 + noise(i, 8, 11) * 55, py = 5 + noise(i, 9, 12) * 53;
      if (i < 7) { px = 42 + noise(i, 7, 13) * 17; py = 17 + noise(i, 5, 14) * 32; }
      var radius = .7 + noise(i, 6, 15) * 1.8;
      dab(px, py, radius * (i < 7 ? 1.5 : 1), radius, .5 + noise(i, 4, 16) * .4);
    }
    var alphaMap = new Uint8Array(size * size), tone = new Uint8Array(size * size), sheen = new Uint8Array(size * size);
    for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) {
      var at = y * size + x, a = density[at];
      if (a <= 0) continue;
      var mottling = noise(x >> 1, y >> 1, 23), fine = noise(x, y, 31);
      // 渗染边缘断续、中心厚重，覆盖仍保留底下石材的粗糙度。
      alphaMap[at] = Math.round(255 * G.clamp(a * (.86 + mottling * .14) - (a < .5 ? fine * .09 : 0), 0, 1));
      tone[at] = Math.round(G.clamp(90 + mottling * 40 + (1 - a) * 95, 0, 255));
      var glint = Math.max(0, 1 - Math.abs(y - (27 + Math.sin(x * .24 + index) * 1.6)) / 1.5);
      sheen[at] = a > .8 && x > 17 && x < 31 ? Math.round(glint * (22 + mottling * 18)) : 0;
    }
    var levels = [{ size: size, alpha: alphaMap, tone: tone, sheen: sheen }];
    for (var level = 0; level < 2; level++) {
      var previous = levels[level], half = previous.size >> 1;
      var next = { size: half, alpha: new Uint8Array(half * half), tone: new Uint8Array(half * half), sheen: new Uint8Array(half * half) };
      for (var my = 0; my < half; my++) for (var mx = 0; mx < half; mx++) {
        var dest = my * half + mx, sumA = 0, sumT = 0, sumS = 0;
        for (var sy = 0; sy < 2; sy++) for (var sx = 0; sx < 2; sx++) {
          var source = (my * 2 + sy) * previous.size + mx * 2 + sx, weight = previous.alpha[source];
          sumA += weight; sumT += previous.tone[source] * weight; sumS += previous.sheen[source] * weight;
        }
        next.alpha[dest] = Math.round(sumA / 4);
        next.tone[dest] = sumA ? Math.round(sumT / sumA) : 0;
        next.sheen[dest] = sumA ? Math.round(sumS / sumA) : 0;
      }
      levels.push(next);
    }
    textures[index] = levels;
    return levels;
  }

  function syncWorld(game) {
    var grid = game.world && game.world.grid;
    if (world === game.world && worldGrid === grid) return;
    world = game.world; worldGrid = grid; marks.length = 0; sequence = 0;
  }
  function floorAt(w, x, y) {
    if (!w) return false;
    var tx = Math.floor(x / G.TILE), ty = Math.floor(y / G.TILE);
    if (w.grid) return tx >= 0 && ty >= 0 && tx < w.W && ty < w.H && w.grid[ty * w.W + tx] === 0;
    return !w.isSolidAt || !w.isSolidAt(x, y);
  }

  G.Blood = {
    texture: texture,
    capture: function (game) {
      if (!game || world !== game.world || worldGrid !== game.world.grid) return null;
      return { world: world, grid: worldGrid, marks: marks.slice(), sequence: sequence };
    },
    restore: function (game, saved) {
      world = game.world; worldGrid = world && world.grid;
      var valid = saved && saved.world === world && saved.grid === worldGrid;
      marks = valid ? saved.marks.slice() : [];
      sequence = valid ? saved.sequence : 0;
    },
    impact: function (game, entity, dx, dy, damage) {
      if (!game || game.state !== 'playing' || !entity || !(damage > 0) || !Number.isFinite(damage) ||
          !Number.isFinite(entity.x + entity.y + dx + dy)) return;
      syncWorld(game);
      if (!floorAt(world, entity.x, entity.y)) return;
      var id = sequence++, variation = G.hash2(Math.round(entity.x), Math.round(entity.y), id + 3203);
      var radius = 10 + Math.min(40, damage) * .18 + (entity.hp <= 0 ? 5 : 0);
      var mark = marks.length === CAPACITY ? marks.shift() : {};
      mark.x = entity.x; mark.y = entity.y;
      mark.rx = radius * (1 + variation * .22); mark.ry = radius * (.72 + variation * .18);
      mark.rotation = Math.atan2(dy, dx) + (variation - .5) * .45;
      mark.variant = id & 7; mark.age = 0;
      texture(mark.variant);
      marks.push(mark);
    },
    update: function (game, dt) {
      syncWorld(game);
      if (game.state !== 'playing' || !(dt > 0) || !Number.isFinite(dt)) return;
      var step = Math.min(dt, .05);
      for (var i = marks.length - 1; i >= 0; i--) {
        marks[i].age += step;
        if (marks[i].age >= LIFETIME) marks.splice(i, 1);
      }
    },
    draw: function (game, port) {
      if (world !== game.world || worldGrid !== (game.world && game.world.grid) || !port.bloodDecal) return;
      // 先绘制最近受击处；达到像素预算时优先保留当前战斗反馈。
      for (var i = marks.length - 1; i >= 0; i--) {
        var m = marks[i], opacity = m.age <= FADE_START ? 1 : (LIFETIME - m.age) / (LIFETIME - FADE_START);
        port.bloodDecal(world, m.x, m.y, m.rx, m.ry, m.rotation, texture(m.variant), opacity, Math.max(0, 1 - m.age / 14));
      }
    },
    stats: function () {
      var bytes = 0;
      textures.forEach(function (levels) { levels.forEach(function (l) { bytes += l.alpha.byteLength + l.tone.byteLength + l.sheen.byteLength; }); });
      return { active: marks.length, capacity: CAPACITY, textureBytes: bytes };
    }
  };
})(window);
