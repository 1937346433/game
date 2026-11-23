'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime() {
  const c = vm.createContext({ console, performance, document: { getElementById: () => null } });
  c.window = c; c.addEventListener = () => {};
  for (const file of ['core', 'world', 'map', 'story', 'inventory', 'fireflies', 'bottled-flame', 'render3d', 'lights']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8'), c, { filename: file + '.js' });
  }
  const G = c.G;
  G.Render3D.emitters = () => []; G.Story.markers = () => [];
  const world = Object.assign({}, G.World, { W: 32, H: 32, grid: new Uint8Array(1024), blocks: [], props: [],
    pixelW: 1024, pixelH: 1024, seed: 1, floor: 1, light: .65, showPortal: false });
  const game = { state: 'playing', world, player: G.createPlayer(400, 400), enemies: [], bullets: [], pickups: [], time: 0 };
  const effects = [G.Fireflies, G.BottledFlame];
  effects.forEach(effect => assert.equal(effect.start(game), true));
  return { G, c, game, effects,
    advance(dt) { effects.forEach(effect => effect.update(game, dt)); },
    remaining() { return effects.map(effect => effect.remaining(game)); },
    items() { return effects.flatMap(effect => Array.from(effect.items(game))); },
    frame() { G.Lights.frame(game, game.player.x, game.player.y); },
    changeScene() {
      game.world = { ...game.world, grid: new Uint8Array(1024) };
      game.player = G.createPlayer(game.player.x + 3, game.player.y + 2);
    }
  };
}

function near(actual, expected, tolerance = 1e-7) {
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' != ' + expected);
}

test('world, grid and player replacements preserve the same six pooled lights and remaining lifetimes', () => {
  for (const change of [r => { r.game.world = { ...r.game.world }; },
    r => { r.game.world.grid = new Uint8Array(1024); },
    r => { r.game.player = r.G.createPlayer(403, 402); }, r => r.changeScene()]) {
    for (const firstRead of ['items', 'remaining', 'frame']) {
      const r = runtime(); r.advance(17); r.game.player.x += 6; r.advance(.05);
      const held = r.items(), remaining = r.remaining();
      assert.ok(held.some(light => light.vx !== 0 || light.vy !== 0 || light.vz !== 0));
      change(r); r[firstRead]();
      const rebound = r.items(); assert.equal(rebound.length, 6);
      rebound.forEach((light, i) => {
        assert.equal(light, held[i]); assert.equal(light.vx, 0); assert.equal(light.vy, 0); assert.equal(light.vz, 0);
        assert.equal(light.playerX, r.game.player.x); assert.equal(light.playerY, r.game.player.y);
      });
      assert.deepEqual(r.remaining(), remaining);
      r.effects.forEach(effect => assert.equal(effect.start(r.game), false, 'transition cannot refresh or duplicate an active effect'));
      const frozen = JSON.stringify(rebound);
      for (let i = 0; i < 4; i++) { r.frame(); r.items(); r.remaining(); }
      assert.equal(JSON.stringify(r.items()), frozen, 'repeated reads only rebind once');
      assert.equal(r.G.Lights.activeCount(), 6);
      r.advance(.5); r.remaining().forEach((time, i) => near(time, remaining[i] - .5));
    }
  }
});

test('scene changes during pause, dialogue, inventory and item selection rebase positions without advancing time', () => {
  for (const state of ['paused', 'story', 'inventory', 'item-choice']) {
    const r = runtime(); r.advance(12); r.game.state = state;
    const remaining = r.remaining(); r.changeScene(); r.advance(100); r.frame();
    assert.deepEqual(r.remaining(), remaining); assert.equal(r.items().length, 6);
    r.items().forEach(light => {
      assert.equal(light.vx, 0); assert.equal(light.vy, 0); assert.equal(light.vz, 0);
      assert.ok(Math.hypot(light.x - r.game.player.x, light.y - r.game.player.y) < 32);
    });
    r.game.state = 'playing'; r.advance(1);
    r.remaining().forEach((time, i) => near(time, remaining[i] - 1));
  }
});

test('a scene change during final fading preserves brightness and expires visual and light contributions together', () => {
  const r = runtime(); r.effects[0].update(r.game, 58.5); r.effects[1].update(r.game, 118.5);
  const held = r.items(), envelope = held.map(light => [light.alpha, light.k]);
  r.changeScene(); r.frame();
  assert.deepEqual(r.remaining(), [1.5, 1.5]);
  r.items().forEach((light, i) => { near(light.alpha, envelope[i][0]); near(light.k, envelope[i][1]); });
  assert.equal(r.G.Lights.activeCount(), 6);
  r.advance(1.5); r.frame(); assert.equal(r.items().length, 0);
  assert.deepEqual(r.remaining(), [0, 0]); assert.equal(r.G.Lights.activeCount(), 0);
  assert.equal(held[5].alpha, 0); assert.equal(held[5].k, 0);
});

test('repeated transitions at 30, 60, 120 and 144 FPS keep firefly and flame clocks independent', () => {
  for (const fps of [30, 60, 120, 144]) {
    const r = runtime();
    for (let frame = 1; frame <= fps * 120; frame++) {
      r.advance(1 / fps);
      if (frame % (15 * fps) === 0) r.changeScene();
      if (frame === fps * 60) {
        assert.equal(r.effects[0].items(r.game).length, 0); assert.equal(r.effects[1].items(r.game).length, 1);
        near(r.remaining()[1], 60);
      }
    }
    r.frame(); assert.deepEqual(r.remaining(), [0, 0]); assert.equal(r.G.Lights.activeCount(), 0);
  }
});

test('scene particle cleanup preserves active effects while the default full reset still ends both', () => {
  const r = runtime(); r.advance(10);
  const held = r.items(), remaining = r.remaining(); let footResets = 0;
  r.G.FootDust = { reset() { footResets++; } };
  r.G.FX.burst(400, 400, 3, '#ffffff', 100, 2); r.G.FX.num(400, 400, 5, '#ffffff');
  assert.equal(r.G.FX.count(), 4);
  r.G.FX.reset({ keepPlayerEffects: true });
  assert.equal(r.G.FX.count(), 0); assert.equal(footResets, 1); assert.deepEqual(r.remaining(), remaining);
  r.items().forEach((light, i) => assert.equal(light, held[i]));
  r.G.Lights.reset(); r.frame(); assert.equal(r.G.Lights.activeCount(), 6);
  r.G.FX.reset(); r.frame(); assert.deepEqual(r.remaining(), [0, 0]); assert.equal(r.G.Lights.activeCount(), 0);
});

test('new scene geometry constrains all rebound lights and old coordinates receive no stale contribution', () => {
  const r = runtime(); r.advance(20);
  r.game.world = { ...r.game.world, grid: new Uint8Array(1024), blocks: [{ x0: 617, y0: 550, x1: 618, y1: 650 }] };
  r.game.player = r.G.createPlayer(600, 600); r.game.player.z = 20; r.frame();
  assert.deepEqual(r.remaining(), [40, 100]); assert.equal(r.G.Lights.activeCount(), 6);
  r.items().forEach((light, i) => {
    const padding = i === 5 ? 5 : 0, out = {};
    assert.equal(r.game.world.isSolidAt(light.x, light.y), false);
    assert.equal(r.game.world.blocksIn(light.x, light.y, padding), false);
    r.G.clampLightOffset(r.game.world, r.game.player, light.x - 600, light.y - 600, out, padding);
    near(light.x, out.x); near(light.y, out.y);
    assert.ok(light.z >= 32 && light.z <= 54);
  });
  r.G.Lights.accum(400, 400, .6, 0, 0, 1);
  assert.equal(r.G.Lights.r + r.G.Lights.g + r.G.Lights.b, 0, 'old room positions are no longer emitters');
});

test('death, leaving play, a new game owner, save reload and explicit resets still terminate effects', () => {
  for (const end of [r => { r.game.player.hp = 0; }, r => { r.game.state = 'menu'; },
    r => { r.game.state = 'over'; }, r => { r.game.state = 'editor'; },
    r => r.effects.forEach(effect => effect.items({ ...r.game })),
    r => r.G.Story.load({ story: { flags: {}, seen: {} } }), r => r.G.Story.reset(), r => r.G.FX.reset()]) {
    const r = runtime(); r.advance(12); end(r);
    assert.equal(r.items().length, 0); assert.deepEqual(r.remaining(), [0, 0]);
    r.frame(); assert.equal(r.G.Lights.activeCount(), 0);
  }
});
