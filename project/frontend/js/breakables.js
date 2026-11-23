/* 小木桶：挥砍/奔跑撞击、一次性掉落与有界碎片；不进入敌人计数或物品背包。 */
(function (window) {
  'use strict';
  var G = window.G, T = G.TILE, MAX_SHARDS = 120, SHARD_LIFE = 5;
  var history = new Map(), activeWorld = null, activeGrid = null, record = null, shards = [], serial = 0;
  var config = Object.freeze({ hp: 18, collisionSpeed: 180, coinsMin: 1, coinsMax: 3, heartChance: .2 });

  function isBarrel(p) { return !!p && p.kind === 'barrel' && p.breakable !== false; }
  function bounds(p) {
    var hw = Math.max(2, (p.tw || 1) * T / 2 - (p.pad === undefined ? 1.5 : p.pad));
    var hh = Math.max(2, (p.th || 1) * T / 2 - (p.pad === undefined ? 1.5 : p.pad));
    return { x0: p.x - hw, x1: p.x + hw, y0: p.y - hh, y1: p.y + hh };
  }
  function key(w) {
    var value = [w.mapId || '__procedural', w.seed || 0, w.floor || 1].join(':');
    (w.props || []).forEach(function (p) { if (isBarrel(p)) value += '|' + [p.x,p.y,p.tw,p.th,p.h].join(','); });
    return value;
  }
  function capture(game) {
    if (!game || activeWorld !== game.world || activeGrid !== game.world.grid) return null;
    return { world: activeWorld, grid: activeGrid, shards: shards.slice() };
  }
  function enter(game, saved) {
    var w = game && game.world;
    if (!w) return;
    var restore = saved && saved.world === w && saved.grid === w.grid;
    activeWorld = w; activeGrid = w.grid;
    shards = restore ? saved.shards.slice() : [];
    var id = key(w);
    record = history.get(id);
    if (!record) {
      record = new Set(); history.set(id, record);
      if (history.size > 64) history.delete(history.keys().next().value);
    }
    (w.props || []).forEach(function (p, index) {
      if (!isBarrel(p)) return;
      if (restore) {
        if (p.broken) record.add(index);
        return; // 同一实例保留未击碎木桶的耐久和剩余碎片寿命。
      }
      p.breakable = true; p.breakId = index; p.barrelHp = record.has(index) ? 0 : config.hp;
      p.broken = record.has(index); p.breakFlash = 0;
    });
    if (!w.blocks) w.blocks = [];
    if (G.Map) G.Map.refreshBlocks(w);
  }
  function ensure(game) {
    if (activeWorld !== game.world || activeGrid !== game.world.grid) enter(game);
  }
  function playing(game) { return game && game.state === 'playing' && game.player && game.player.hp > 0 && game.world; }

  // 不穿过墙、关闭的门或其他家具。目标自身的阻挡不参与视线检测。
  function clearPath(w, x0, y0, x1, y1, target) {
    var steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 3));
    for (var i = 0; i <= steps; i++) {
      var t = i / steps, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
      if (w.isSolidAt(x, y)) return false;
      var blocks = w.blocks || [];
      for (var b = 0; b < blocks.length; b++) {
        var block = blocks[b];
        if (block.prop === target) continue;
        if (x > block.x0 && x < block.x1 && y > block.y0 && y < block.y1) return false;
      }
    }
    return true;
  }
  function releaseShards(p, dx, dy) {
    var n = G.norm(dx, dy), seed = ++serial + (p.breakId || 0) * 137;
    for (var i = 0; i < 10; i++) {
      var random = G.hash2(i, seed, 4129), angle = i * Math.PI * 2 / 10 + random;
      var piece = shards.length >= MAX_SHARDS ? shards.shift() : {};
      piece.x = p.x; piece.y = p.y; piece.z = 4 + random * Math.min(16, p.h || 22);
      piece.vx = Math.cos(angle) * (35 + random * 45) + n.x * 25;
      piece.vy = Math.sin(angle) * (35 + random * 45) + n.y * 25;
      piece.vz = 45 + random * 70; piece.yaw = angle;
      piece.spin = (random - .5) * 13; piece.life = SHARD_LIFE;
      piece.length = 4 + random * 5; piece.width = i > 7 ? 1.4 : 2.2;
      piece.metal = i > 7; shards.push(piece);
    }
  }
  function lootPosition(w, p, dx, dy) {
    var n = G.norm(dx, dy), x = p.x + n.x * 5, y = p.y + n.y * 5;
    var safe = w.resolveCircle(x, y, 4);
    if (!w.isSolidAt(safe.x, safe.y) && !w.blocksIn(safe.x, safe.y)) return safe;
    return { x: p.x, y: p.y };
  }
  function damage(game, p, amount, dx, dy) {
    if (!playing(game) || !isBarrel(p) || p.broken || !(amount > 0) || !Number.isFinite(amount)) return false;
    ensure(game);
    var index = (game.world.props || []).indexOf(p);
    if (p.broken || index < 0) return false;
    if (!Number.isFinite(p.barrelHp)) { p.breakId = index; p.barrelHp = config.hp; }
    p.barrelHp = Math.max(0, p.barrelHp - amount); p.breakFlash = .12;
    if (p.barrelHp > 0) { G.Audio.play('wood-hit'); return true; }
    // 先锁定状态再做音效/掉落，即使同一帧有第二次命中也只能结算一次。
    p.broken = true; p.solidNow = false; record.add(p.breakId);
    if (G.Map) G.Map.refreshBlocks(game.world);
    game.world.lightingRevision = (game.world.lightingRevision || 0) + 1;
    releaseShards(p, dx, dy);
    G.Audio.play('wood-break'); G.Camera.kick(2.5);
    var pos = lootPosition(game.world, p, dx, dy);
    var roll = G.hash2(Math.round(p.x), Math.round(p.y), (game.world.seed || 0) + p.breakId * 97 + 631);
    game.pickups.push({ type: 'coin', x: pos.x, y: pos.y, value: 1 + Math.min(2, Math.floor(roll * 3)),
      bob: roll * 6.28, life: 20 });
    if (G.hash2(Math.round(p.y), Math.round(p.x), (game.world.seed || 0) + p.breakId * 137 + 977) < config.heartChance) {
      var heart = lootPosition(game.world, p, -dy, dx);
      game.pickups.push({ type: 'heart', x: heart.x, y: heart.y, bob: roll * 3, life: 20 });
    }
    return true;
  }

  G.Breakables = {
    config: config,
    enter: enter,
    capture: capture,
    reset: function () { history.clear(); activeWorld = activeGrid = record = null; shards.length = 0; serial = 0; },
    damage: damage,
    attack: function (game, attack) {
      if (!playing(game)) return 0;
      ensure(game);
      var player = game.player, list = game.world.props || [], hits = 0;
      for (var i = 0; i < list.length; i++) {
        var p = list[i];
        if (!isBarrel(p) || p.broken || (player.z || 0) > (p.h || 22) + 8) continue;
        var box = bounds(p), x = G.clamp(player.x, box.x0, box.x1), y = G.clamp(player.y, box.y0, box.y1);
        if (Math.hypot(x - player.x, y - player.y) > attack.range) continue;
        var dx = p.x - player.x, dy = p.y - player.y;
        if (Math.abs(G.angleDiff(player.facing, Math.atan2(dy, dx))) > attack.arc) continue;
        if (!clearPath(game.world, player.x, player.y, x, y, p)) continue;
        if (damage(game, p, attack.damage, dx, dy)) hits++;
      }
      return hits;
    },
    collide: function (game, player, dx, dy, speed) {
      if (!playing(game) || player !== game.player || player.grounded === false || !(speed >= config.collisionSpeed) ||
          !Number.isFinite(speed + dx + dy) || Math.hypot(dx, dy) < .000001) return false;
      ensure(game);
      var list = game.world.props || [], direction = G.norm(dx, dy), hit = false;
      for (var i = 0; i < list.length; i++) {
        var p = list[i];
        if (!isBarrel(p) || p.broken || p.solidNow === false) continue;
        var box = bounds(p), x = G.clamp(player.x, box.x0, box.x1), y = G.clamp(player.y, box.y0, box.y1);
        var nx = x - player.x, ny = y - player.y, dist = Math.hypot(nx, ny);
        // Collision resolution pins the player close to the inset prop edge. Only
        // ignore the degenerate center case; requiring a full radius gap would
        // reject genuine contacts because the prop collider is intentionally inset.
        if (dist < 1) continue;
        if ((nx * direction.x + ny * direction.y) / dist * speed < config.collisionSpeed) continue;
        var nextX = player.x + dx, nextY = player.y + dy;
        if (Math.hypot(nextX - G.clamp(nextX, box.x0, box.x1), nextY - G.clamp(nextY, box.y0, box.y1)) > player.r + .01) continue;
        if (!clearPath(game.world, player.x, player.y, x, y, p)) continue;
        // 被怪物挡住时不能隔着单位撞碎木桶。
        var obstructed = (game.enemies || []).some(function (e) {
          return e.alive && Math.hypot(nextX - e.x, nextY - e.y) < player.r + e.r;
        });
        if (!obstructed && damage(game, p, config.hp, dx, dy)) hit = true;
      }
      return hit;
    },
    update: function (game, dt) {
      if (!game || !game.world) return;
      ensure(game);
      if (!playing(game) || !(dt > 0) || !Number.isFinite(dt)) return;
      dt = Math.min(.05, dt);
      (game.world.props || []).forEach(function (p) { if (p.breakFlash > 0) p.breakFlash = Math.max(0, p.breakFlash - dt); });
      for (var i = shards.length - 1; i >= 0; i--) {
        var p = shards[i]; p.life -= dt;
        if (p.life <= 0) { shards.splice(i, 1); continue; }
        var nx = p.x + p.vx * dt, ny = p.y + p.vy * dt;
        if (!game.world.isSolidAt(nx, ny) && !game.world.blocksIn(nx, ny)) { p.x = nx; p.y = ny; }
        else { p.vx *= -.2; p.vy *= -.2; }
        p.z += p.vz * dt - 90 * dt * dt; p.vz -= 180 * dt;
        if (p.z < 1) { p.z = 1; p.vz = Math.abs(p.vz) > 18 ? -p.vz * .24 : 0; p.vx *= .6; p.vy *= .6; }
        p.vx *= Math.exp(-dt * 2); p.vy *= Math.exp(-dt * 2);
        if (p.z > 1.1) p.yaw += p.spin * dt;
      }
    },
    draw: function (game, port) {
      if (activeWorld !== game.world || activeGrid !== game.world.grid) return;
      var camera = port.camera();
      for (var i = 0; i < shards.length; i++) {
        var p = shards[i];
        if (Math.abs(p.x - camera.x) > 480 || Math.abs(p.y - camera.y) > 480) continue;
        port.beginCover(Math.min(1, p.life));
        port.box(p.x, p.y, p.z, p.length, p.width, 1.2, p.yaw,
          p.metal ? 97 : 155, p.metal ? 101 : 112, p.metal ? 89 : 67, 1.08);
        port.endCover();
      }
    },
    stats: function () { return { shards: shards.length, shardCapacity: MAX_SHARDS, rememberedScenes: history.size }; }
  };
})(window);
