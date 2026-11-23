/* 瓶装萤火虫：固定五只、有限微光，模拟与光照读取同一份寿命和位置。
   只累计可游玩时间；切图与续玩保留剩余寿命，死亡或新局清除。 */
(function (window) {
  'use strict';
  var G = window.G;
  var COUNT = 5, DURATION = 60, FADE = 3;
  var RADIUS = 32, LIGHT_RADIUS = 64, INTENSITY = .018;
  // response=14/s：持续移动滞后约 143ms，静止目标的 95% 位移响应约 339ms。
  var FOLLOW = Object.freeze({ response: 14, maxDistance: 64, teleportDistance: 96, padding: 0 });
  var swarm = [], pool = [], session = null, world = null, grid = null, player = null, age = 0;
  for (var i = 0; i < COUNT; i++) pool.push({});

  function reset() {
    swarm.length = 0;
    session = world = grid = player = null;
    age = 0;
  }

  function valid(game) {
    return !!game && !!game.world && !!game.player && game.player.hp > 0 &&
      isFinite(game.player.x) && isFinite(game.player.y) &&
      ['playing', 'inventory', 'paused', 'story', 'item-choice'].indexOf(game.state) !== -1;
  }

  function items(game) {
    if (swarm.length && (game !== session || !valid(game))) reset();
    if (swarm.length && (game.world !== world || game.world.grid !== grid || game.player !== player)) {
      // 场景更换只重新绑定空间与跟随目标，保留同一局的年龄、数量和消散阶段。
      world = game.world; grid = world.grid; player = game.player;
      position(0, true);
    }
    if (swarm.length && G.LightFollow.needsSnap(swarm[0], player, FOLLOW, game.state !== 'playing')) position(0, true);
    return swarm;
  }

  function canUse(game) {
    return valid(game) && !game.mode && (game.state === 'playing' || game.state === 'inventory') && !items(game).length;
  }

  function position(dt, snap) {
    var fade = Math.min(1, (DURATION - age) / FADE);
    fade = fade * fade * (3 - 2 * fade);
    for (var i = 0; i < swarm.length; i++) {
      var f = swarm[i], phase = i * Math.PI * 2 / COUNT;
      // 独立相位的慢速盘旋与起伏，不读取战斗/掉落随机流。
      var angle = phase + age * (.65 + i * .045) + Math.sin(age * .8 + phase) * .23;
      var radius = 18 + i * 1.8 + Math.sin(age * 1.1 + phase) * 4;
      var dx = Math.cos(angle) * radius, dy = Math.sin(angle) * radius;
      var z = 19 + Math.sin(age * 1.7 + phase * 1.3) * 7 + (player.z || 0);
      // 每只虫体独立保存位置/速度；轨道是吸引目标，不直接叠加到玩家坐标上。
      G.LightFollow.step(f, world, player, dx, dy, z, dt, FOLLOW, snap);
      var pulse = .82 + Math.sin(age * 2.1 + phase) * .18;
      f.alpha = fade * pulse;
      f.k = INTENSITY * f.alpha;
      f.R = LIGHT_RADIUS;
    }
  }

  function start(game) {
    if (!canUse(game)) return false;
    session = game; world = game.world; grid = world.grid; player = game.player; age = 0;
    for (var i = 0; i < COUNT; i++) swarm.push(pool[i]);
    position(0, true);
    return true;
  }

  function update(game, dt) {
    if (!items(game).length || game.state !== 'playing' || !(dt >= 0) || !isFinite(dt)) return;
    age += dt;
    // 防止 60/120 FPS 累计误差使最后一帧多留一群无光的粒子。
    if (age >= DURATION - 1e-8) { reset(); return; }
    position(dt, false);
  }

  G.Fireflies = {
    start: start, canUse: canUse, update: update, reset: reset, items: items, follow: FOLLOW,
    restore: function (game, remaining) {
      reset();
      if (!valid(game) || !Number.isFinite(remaining) || remaining <= 0 || remaining > DURATION) return;
      session = game; world = game.world; grid = world.grid; player = game.player; age = DURATION - remaining;
      for (var i = 0; i < COUNT; i++) swarm.push(pool[i]);
      position(0, true);
    },
    remaining: function (game) { return items(game).length ? Math.max(0, DURATION - age) : 0; },
    stats: function (game) {
      return { active: items(game).length, remaining: this.remaining(game), duration: DURATION,
        radius: RADIUS, lightRadius: LIGHT_RADIUS, maxIntensity: INTENSITY, fade: FADE, follow: FOLLOW };
    }
  };
})(window);
