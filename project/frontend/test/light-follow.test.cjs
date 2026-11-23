'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime() {
  const c = vm.createContext({ console, performance });
  c.window = c; c.addEventListener = () => {};
  for (const name of ['core', 'world', 'physics', 'entities', 'fireflies', 'bottled-flame', 'render3d', 'lights']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', name + '.js'), 'utf8'), c, { filename: name });
  }
  const G = c.G, controls = { x: 0, y: 0, run: false, jump: false };
  G.Render3D.emitters = () => [];
  const world = Object.assign({}, G.World, { W: 128, H: 128, grid: new Uint8Array(128 * 128),
    blocks: [], props: [], seed: 1, light: .65, showPortal: false });
  const game = { state: 'playing', world, player: G.createPlayer(1800, 1800), enemies: [], bullets: [], pickups: [],
    stats: { coins: 0, kills: 0, dealt: 0, taken: 0 }, onPlayerDeath() {},
    input: { axis: () => controls, down: key => key === 'run' && controls.run,
      pressed: key => key === 'jump' && controls.jump } };
  const effects = [G.Fireflies, G.BottledFlame];
  effects.forEach(effect => assert.equal(effect.start(game), true));
  return { G, game, p: game.player, controls, effects,
    items() { return effects.flatMap(effect => Array.from(effect.items(game))); },
    step(dt = 1 / 60) {
      G.Ent.updatePlayer(game, dt);
      effects.forEach(effect => effect.update(game, dt));
      controls.jump = false;
    },
    advance(seconds, fps = 60) { for (let i = 0; i < Math.round(seconds * fps); i++) this.step(1 / fps); }
  };
}
function near(actual, expected, tolerance, message = '') {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} != ${expected} (±${tolerance})`);
}
function snapshot(r) { return JSON.stringify(r.items()); }

test('walking and running accelerate each light gradually, keep pace, then coast to rest', () => {
  for (const run of [false, true]) {
    const r = runtime(), still = runtime();
    const start = r.items().map(f => ({ x: f.x, y: f.y }));
    r.controls.x = 1; r.controls.run = run;
    r.step(); still.step();
    r.items().forEach((f, i) => {
      const moved = f.x - start[i].x - (still.items()[i].x - start[i].x);
      assert.ok(moved > 0 && moved < (r.p.x - 1800) * .1, 'startup is acceleration, not a rigid translation');
    });
    for (let frame = 1; frame < 180; frame++) {
      r.step(); still.step();
      for (const f of r.items()) {
        assert.ok(Math.hypot(f.x - r.p.x, f.y - r.p.y) < 64, 'the light stays near the player throughout travel');
      }
    }
    const speed = run ? 200 : 140;
    r.items().forEach((f, i) => {
      const control = still.items()[i], lag = r.p.x - 1800 - (f.x - control.x);
      near(lag, i < 5 ? (run ? 28.57 : 20) : (run ? 22.22 : 15.56), .05, 'steady follow lag');
      near(f.vx - control.vx, speed, .01, 'the light keeps following at the player speed');
    });
    const beforeStop = r.items().map(f => ({ x: f.x, vx: f.vx })), stopX = r.p.x;
    r.controls.x = 0; r.step(); still.step();
    assert.equal(r.p.x, stopX);
    r.items().forEach((f, i) => {
      assert.ok(f.x > beforeStop[i].x, 'the light retains forward momentum after player stop');
      assert.ok(f.vx > 0 && f.vx < beforeStop[i].vx + 1, 'the light brakes without a velocity snap');
    });
    r.advance(1); still.advance(1);
    r.items().forEach((f, i) => {
      near(f.x - still.items()[i].x, stopX - 1800, .01, 'settles back into its orbit or side offset');
      near(f.vx - still.items()[i].vx, 0, .03, 'residual movement damps away');
    });
  }
});

test('reversal preserves momentum and smoothly turns all lights back toward the player', () => {
  for (const run of [false, true]) {
    const r = runtime(); r.controls.x = 1; r.controls.run = run; r.advance(1);
    const before = r.items().map(f => ({ x: f.x, vx: f.vx }));
    r.controls.x = -1; r.step();
    r.items().forEach((f, i) => {
      assert.ok(f.x > before[i].x && f.vx > 0, 'first reverse frame still carries the previous momentum');
      assert.ok(f.vx < before[i].vx, 'the spring starts braking immediately');
    });
    r.advance(.35);
    r.items().forEach(f => assert.ok(f.vx < -90, 'the effect turns and continues to catch the player'));
    r.advance(1);
    r.items().forEach(f => assert.ok(Math.hypot(f.x - r.p.x, f.y - r.p.y) < 64));
  }
});

test('walk/run changes, diagonal turns and exhaustion never reset light velocities', () => {
  const r = runtime(); r.controls.x = 1; r.advance(1);
  r.controls.run = true;
  let previous = r.items().map(f => f.vx);
  for (let frame = 0; frame < 60; frame++) {
    r.step();
    r.items().forEach((f, i) => {
      assert.ok(Math.abs(f.vx - previous[i]) < 10, 'Shift changes are gradual'); previous[i] = f.vx;
    });
  }
  r.p.stamina = .1; r.step(); assert.equal(r.p.runExhausted, true);
  assert.ok(r.items().every(f => f.vx > 150), 'exhaustion does not zero the follower momentum');
  r.controls.x = -1; r.controls.y = 1;
  for (let frame = 0; frame < 180; frame++) {
    r.step();
    for (const f of r.items()) assert.ok(Math.hypot(f.x - r.p.x, f.y - r.p.y) < 64);
  }
  r.items().forEach(f => assert.ok(f.vx < -65 && f.vy > 65, 'each effect keeps following the new diagonal'));
});

test('the same movement path agrees at 20, 30, 60, 120 and 144 FPS including irregular frames', () => {
  function travel(fps) {
    const r = runtime(), samples = []; let tick = 0;
    for (const [seconds, x, y, run] of [[1, 1, 0, false], [1, 1, 0, true], [.5, -1, 1, true], [.5, 0, 0, false]]) {
      Object.assign(r.controls, { x, y, run });
      let elapsed = 0;
      while (elapsed < seconds - 1e-10) {
        const dt = Math.min(seconds - elapsed, fps ? 1 / fps : [1 / 144, 1 / 30, 1 / 60, .05][tick++ % 4]);
        r.step(dt); elapsed += dt;
      }
      samples.push(...r.items().map(f => [f.x, f.y, f.z, f.vx, f.vy, f.vz]));
    }
    return samples;
  }
  const reference = travel(144);
  for (const fps of [20, 30, 60, 120, 0]) {
    travel(fps).forEach((f, i) => f.forEach((value, j) => near(value, reference[i][j], j < 3 ? .04 : .15, `FPS ${fps}, light ${i}, axis ${j}`)));
  }
});

test('jump ascent, landing and repeated rendering keep independent follower positions and velocity', () => {
  const r = runtime(); r.controls.jump = true; r.step();
  assert.ok(r.p.z > 2);
  const orb = r.G.BottledFlame.items(r.game)[0]; assert.ok(orb.z < 33, 'the orb eases into a jump');
  r.controls.x = 1; r.advance(.3);
  const before = snapshot(r);
  r.p.x += 2;
  for (let i = 0; i < 8; i++) {
    r.G.Lights.frame(r.game, r.p.x, r.p.y);
    r.effects.forEach(effect => { effect.items(r.game); effect.stats(r.game); effect.remaining(r.game); });
  }
  assert.equal(snapshot(r), before, 'render and HUD reads do not snap a moving light or run the spring');
  r.controls.x = 0; r.advance(1);
  assert.equal(r.p.z, 0); assert.ok(orb.z >= 30 && orb.z <= 34, 'landing settles back to hover height');
});

test('paused momentum freezes, teleports rebase and pooled effects restart with no old velocity', () => {
  const r = runtime(); r.controls.x = 1; r.controls.run = true; r.advance(1);
  const frozen = snapshot(r), remaining = r.effects.map(effect => effect.remaining(r.game));
  for (const state of ['inventory', 'paused', 'story', 'item-choice']) {
    r.game.state = state; r.step(20); r.G.Lights.frame(r.game, r.p.x, r.p.y);
    assert.equal(snapshot(r), frozen);
    r.effects.forEach((effect, i) => assert.equal(effect.remaining(r.game), remaining[i]));
  }
  r.game.state = 'playing';
  for (const dt of [0, -1, NaN, Infinity]) r.step(dt);
  assert.equal(snapshot(r), frozen);
  r.game.state = 'story'; r.p.x += 20; r.p.z = 10;
  r.items().forEach(f => {
    assert.equal(f.vx + f.vy + f.vz, 0); assert.ok(Math.hypot(f.x - r.p.x, f.y - r.p.y) < 32);
  });
  r.game.state = 'playing'; r.p.x += 250; r.p.z = 0;
  const teleported = r.items();
  teleported.forEach(f => assert.equal(f.vx + f.vy + f.vz, 0));
  near(teleported[5].x, r.p.x + 24, 1e-8);
  r.step(.05); r.controls.x = 0;
  r.effects.forEach(effect => { effect.reset(); effect.start(r.game); });
  r.items().forEach(f => assert.equal(f.vx + f.vy + f.vz, 0));
  const beforeMapChange = r.effects.map(effect => effect.remaining(r.game));
  r.game.world.grid = new Uint8Array(128 * 128);
  assert.equal(r.items().length, 6, 'in-place map replacement retains both attached effects');
  r.items().forEach(f => assert.equal(f.vx + f.vy + f.vz, 0));
  r.effects.forEach((effect, i) => assert.equal(effect.remaining(r.game), beforeMapChange[i]));
});

test('sustained running around a thin door keeps emitters visible from the player side', () => {
  const r = runtime();
  r.game.world.blocks = [{ x0: 1818, y0: 1700, x1: 1822, y1: 1850 }];
  r.controls.y = -1; r.controls.run = true;
  for (let i = 0; i < 120; i++) {
    r.step();
    r.items().forEach((f, index) => {
      const padding = index === 5 ? 5 : 0, out = {};
      assert.equal(r.game.world.blocksIn(f.x, f.y, padding), false);
      r.G.clampLightOffset(r.game.world, r.p, f.x - r.p.x, f.y - r.p.y, out, padding);
      near(f.x, out.x, 1e-8); near(f.y, out.y, 1e-8);
    });
  }
  r.controls.x = 1; r.controls.y = 0; r.advance(.5);
  r.controls.x = 0; r.controls.y = 1;
  for (let i = 0; i < 120; i++) {
    r.step();
    r.items().forEach(f => {
      assert.ok(Math.hypot(f.x - r.p.x, f.y - r.p.y) < 64);
      assert.equal(r.game.world.blocksIn(f.x, f.y), false);
      assert.ok(r.G.World.hasLineOfSight.call(r.game.world, r.p.x, r.p.y, f.x, f.y));
    });
  }
  r.controls.x = r.controls.y = 0;
  r.p.y += 90; // 小于传送阈值的异常位移仍由距离约束兜底。
  r.step();
  r.items().forEach(f => assert.ok(Math.hypot(f.x - r.p.x, f.y - r.p.y) <= 64 + 1e-8));
});
