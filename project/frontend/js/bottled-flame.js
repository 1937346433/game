/* 瓶装火焰：单一随身火球。位置、寿命、可见火焰和动态照明共用状态。 */
(function (window) {
  'use strict';
  var G = window.G;
  var DURATION = 120, FADE = 2, OFFSET_X = 24, OFFSET_Y = -12, HEIGHT = 32;
  var LIGHT_RADIUS = 144, INTENSITY = .34;
  // 比虫群略紧：持续移动滞后约 111ms，静止目标的 95% 位移响应约 264ms。
  var FOLLOW = Object.freeze({ response: 18, maxDistance: 64, teleportDistance: 96, padding: 5 });
  var list = [], orb = {}, session = null, world = null, grid = null, player = null, age = 0;

  function reset() {
    list.length = 0; session = world = grid = player = null; age = 0;
    orb.alpha = orb.k = 0;
  }
  function valid(game) {
    return !!game && !game.mode && !!game.world && !!game.player && game.player.hp > 0 &&
      isFinite(game.player.x) && isFinite(game.player.y) &&
      ['playing', 'inventory', 'paused', 'story', 'item-choice'].indexOf(game.state) !== -1;
  }
  function items(game) {
    if (list.length && (game !== session || !valid(game))) reset();
    if (list.length && (game.world !== world || game.world.grid !== grid || game.player !== player)) {
      // 新场景沿用燃烧年龄；首帧就在新玩家的可达空间内，从零速度重新跟随。
      world = game.world; grid = world.grid; player = game.player;
      position(0, true);
    }
    // 只有传送或冻结状态下的剧情挪位才重置；普通渲染读取不能抹掉惯性。
    if (list.length && G.LightFollow.needsSnap(orb, player, FOLLOW, game.state !== 'playing')) position(0, true);
    return list;
  }
  function canUse(game) {
    return valid(game) && (game.state === 'playing' || game.state === 'inventory') && !items(game).length;
  }
  function position(dt, snap) {
    G.LightFollow.step(orb, world, player, OFFSET_X, OFFSET_Y,
      (player.z || 0) + HEIGHT + Math.sin(age * 2) * 2, dt, FOLLOW, snap);
    var fade = Math.max(0, Math.min(1, (DURATION - age) / FADE));
    fade = fade * fade * (3 - 2 * fade);
    orb.pulse = .94 + .06 * Math.sin(age * 9) * Math.sin(age * 5.7);
    orb.alpha = fade * orb.pulse; orb.k = INTENSITY * orb.alpha;
    orb.R = LIGHT_RADIUS; orb.age = age;
  }
  function start(game) {
    if (!canUse(game)) return false;
    session = game; world = game.world; grid = world.grid; player = game.player; age = 0;
    list.push(orb); position(0, true); return true;
  }
  function update(game, dt) {
    if (!items(game).length || game.state !== 'playing' || !(dt >= 0) || !isFinite(dt)) return;
    age += dt;
    if (age >= DURATION - 1e-8) { reset(); return; }
    position(dt, false);
  }
  function remaining(game) { return items(game).length ? Math.max(0, DURATION - age) : 0; }
  G.BottledFlame = {
    start: start, canUse: canUse, update: update, reset: reset, items: items, remaining: remaining, follow: FOLLOW,
    restore: function (game, remaining) {
      reset();
      if (!valid(game) || !Number.isFinite(remaining) || remaining <= 0 || remaining > DURATION) return;
      session = game; world = game.world; grid = world.grid; player = game.player; age = DURATION - remaining;
      list.push(orb); position(0, true);
    },
    stats: function (game) {
      return { active: items(game).length, remaining: remaining(game), duration: DURATION, fade: FADE,
        offsetX: OFFSET_X, offsetY: OFFSET_Y, height: HEIGHT, lightRadius: LIGHT_RADIUS, maxIntensity: INTENSITY, follow: FOLLOW };
    }
  };
})(window);
