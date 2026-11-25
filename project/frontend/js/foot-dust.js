/* ============================================================
   foot-dust.js —— 脚步扬尘（世界空间模拟，不负责外观）
   当前地图是平地：脚底在 z=0，砖面最高 0.7。墙/虚空/道具不发尘。
   距离驱动发射：速度越快频率越高；停下不攒配额，空中只保留余尘。
   固定对象池 + 每帧步数上限，既不抢战斗粒子预算，也不在掉帧后补发。
   ============================================================ */
(function (window) {
  'use strict';
  var G = window.G;
  var CAPACITY = 80, MAX_STEPS = 4;
  var items = [], free = [];
  var owner = null, world = null, travel = 0;
  var emitted = 0, dropped = 0, peak = 0;
  // 独立随机流，不改变怪物/掉落/地图的 Math.random 序列。
  var random = G.mulberry32(0xD057);
  var profiles = {
    walk: { spacing: 23, count: 2, life: 0.38, size: 2.2, growth: 3.8, spread: 12, lift: 6, alpha: 0.55 },
    run:  { spacing: 19, count: 3, life: 0.48, size: 2.8, growth: 4.4, spread: 20, lift: 8, alpha: 0.60 },
    land: { count: 14, life: 0.64, size: 3.2, growth: 5.5, spread: 40, lift: 10, alpha: 0.65 }
  };
  for (var i = 0; i < CAPACITY; i++) free.push({});

  function blocked(w, x, y) {
    return !w || w.isSolidAt(x, y) || !!(w.blocksIn && w.blocksIn(x, y));
  }

  function reset() {
    while (items.length) free.push(items.pop());
    owner = null; world = null; travel = 0;
    emitted = 0; dropped = 0; peak = 0;
    random = G.mulberry32(0xD057);
  }

  function emit(player, w, x, y, dx, dy, profile, landing, phase) {
    if (w && w.outdoors && w.weather === 'after-rain') return; // 湿石路、草地与积水不扬起室内干尘。
    var yaw = Math.atan2(player.dirY, player.dirX);
    yaw = Math.round(yaw / (Math.PI / 4)) * (Math.PI / 4);
    var fx = Math.cos(yaw), fy = Math.sin(yaw);
    // 角色骨架在场时选实际较低的脚，转身、跑步腾空与过渡不会把尘留在旧脚位。
    var rig = G.PlayerRig && G.PlayerRig.sample(player), footZ = 0;
    var stride = Math.sin(phase || 0), foot = stride >= 0 ? -1 : 1;
    var footX = 1 + stride * foot * 3, footY = foot * 5;
    if (rig && !landing) {
      var m = rig.matrices, bone = m[16 * 12 + 11] <= m[19 * 12 + 11] ? 16 : 19, k = bone * 12;
      footX = m[k + 3] - player.x; footY = m[k + 7] - player.y;
      footZ = m[k + 11] - (player.z || 0) - 3;
      if (footZ > .25) return;
    }
    var strength = landing ? G.clamp((player.landImpact || 180) / 180, 0.6, 1.35) : 1;
    var count = Math.round(profile.count * strength);
    for (var j = 0; j < count; j++) {
      var angle = random() * Math.PI * 2;
      var radius = landing ? 6 + random() * 5 : random() * 1.8;
      var px = x + Math.cos(angle) * radius;
      var py = y + Math.sin(angle) * radius;
      if (!landing) {
        px += rig ? footX : fx * footX - fy * footY;
        py += rig ? footY : fy * footX + fx * footY;
      }
      if (blocked(w, px, py)) continue;
      if (!free.length) { dropped++; continue; }
      var p = free.pop();
      var spread = profile.spread * (0.45 + random() * 0.8) * strength;
      p.x = px; p.y = py; p.z = 1.2 + random() * 0.8;
      p.vx = Math.cos(angle) * spread - dx * (landing ? 3 : 12);
      p.vy = Math.sin(angle) * spread - dy * (landing ? 3 : 12);
      p.vz = profile.lift * (0.7 + random() * 0.6);
      p.life = p.max = profile.life * (0.8 + random() * 0.4);
      p.size = profile.size * (0.75 + random() * 0.5);
      p.growth = profile.growth;
      p.opacity = profile.alpha;
      p.phase = random() * Math.PI * 2;
      // 灰尘不是火花；最终色温/环境亮度仍由场景着色器决定。
      var shade = random() * 14;
      p.r = 178 + shade; p.g = 172 + shade; p.b = 162 + shade;
      items.push(p);
      emitted++;
    }
    if (items.length > peak) peak = items.length;
  }

  function simulate(dt, w) {
    var step = Math.min(dt, 0.05);
    var drag = Math.exp(-2.8 * step), liftDrag = Math.exp(-3 * step);
    for (var j = items.length - 1; j >= 0; j--) {
      var p = items[j];
      p.life -= dt;
      if (p.life <= 0 || blocked(w, p.x, p.y)) {
        free.push(p);
        items[j] = items[items.length - 1]; items.pop();
        continue;
      }
      var age = p.max - p.life;
      // 每粒不同相位的小涡流：不是只把发射速度设成随机后直线滑走。
      p.vx = p.vx * drag + Math.sin(p.phase + age * 9) * 9 * step;
      p.vy = p.vy * drag + Math.cos(p.phase + age * 7) * 9 * step;
      var nx = p.x + p.vx * step, ny = p.y + p.vy * step;
      if (!blocked(w, nx, p.y)) p.x = nx; else p.vx *= -0.15;
      if (!blocked(w, p.x, ny)) p.y = ny; else p.vy *= -0.15;
      p.vz *= liftDrag;
      p.z = Math.min(9, p.z + p.vz * step);
    }
  }

  G.FootDust = {
    enabled: true,
    profiles: profiles,
    reset: reset,
    items: function () { return items; },
    stats: function () {
      return { active: items.length, capacity: CAPACITY, pooled: free.length,
        emitted: emitted, dropped: dropped, peak: peak };
    },
    update: function (game, dt) {
      if (!(dt > 0) || !isFinite(dt)) return;
      var player = game.player, w = game.world;
      if (owner !== player || world !== w) { reset(); owner = player; world = w; }
      // 老粒子按实际时间衰减，但运动积分限步，长帧不炸出一整屏尘。
      simulate(dt, w);
      if (!this.enabled || game.state !== 'playing' || !player || player.hp <= 0) { travel = 0; return; }
      if (player.grounded === false || player.z > 0) { travel = 0; return; }
      var vx = player.vx || 0, vy = player.vy || 0;
      var speed = Math.sqrt(vx * vx + vy * vy);
      var dx = speed > 0 ? vx / speed : 0, dy = speed > 0 ? vy / speed : 0;
      if (player.justLanded) {
        emit(player, w, player.x, player.y, dx, dy, profiles.land, true);
        travel = 0;
        return;
      }
      if (speed < 3 || dt > 0.1) { travel = 0; return; }
      var distance = speed * dt;
      if (distance > 64) { travel = 0; return; } // 传送不拉出长尾
      var profile = profiles[player.movementState] || profiles.walk;
      if (!profile.spacing) profile = profiles.walk;
      var before = travel;
      travel += distance;
      // 位移在不同帧率下会累积微小浮点误差，跨步边界留百万分之一像素余量。
      var crossings = Math.floor((travel + 0.000001) / profile.spacing);
      var steps = Math.min(MAX_STEPS, crossings);
      for (var k = 0; k < steps; k++) {
        var along = G.clamp((profile.spacing - before + k * profile.spacing) / distance, 0, 1);
        var phase = player.walkPhase - distance * (1 - along) * G.Movement.phasePerDistance(player, speed);
        emit(player, w, player.x - vx * dt * (1 - along), player.y - vy * dt * (1 - along),
          dx, dy, profile, false, phase);
      }
      travel = Math.max(0, travel - crossings * profile.spacing);
    }
  };
})(window);
