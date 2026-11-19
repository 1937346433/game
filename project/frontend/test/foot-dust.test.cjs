'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime() {
  const r = vm.createContext({ console, performance });
  vm.runInContext('var window = globalThis; var listeners = {}; window.addEventListener = function (name, fn) { listeners[name] = fn; };', r);
  for (const name of ['core', 'world', 'map', 'physics', 'entities', 'foot-dust']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', name + '.js'), 'utf8'), r, { filename: name + '.js' });
  }
  r.G.Views = {};
  for (const name of ['entities', 'effects']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/views', name + '.js'), 'utf8'), r);
  }
  return r;
}

function game(G, blocked = () => false) {
  return {
    state: 'playing', player: G.createPlayer(100, 100), enemies: [], pickups: [],
    world: { isSolidAt: blocked, blocksIn: () => false,
      resolveCircle(x, y) { return blocked(x, y) ? { x: 100, y: 100 } : { x, y }; } },
    input: { axis: () => ({ x: 0, y: 0 }), pressed: () => false, down: () => false }
  };
}
function advance(G, g, dt = 1 / 60) {
  G.Ent.updatePlayer(g, dt);
  G.FootDust.update(g, dt);
}
function drive(G, g, frames, state = 'walk', dt = 1 / 60) {
  g.input.axis = () => ({ x: 1, y: 0 });
  g.input.down = () => state === 'run';
  for (let i = 0; i < frames; i++) {
    if (state === 'dash') { g.player.dashTime = 1; g.player.dashX = 1; }
    advance(G, g, dt);
  }
  return G.FootDust.stats();
}

test('idle and blocked input produce no dust or walking animation', () => {
  const { G } = runtime(), g = game(G);
  for (let i = 0; i < 120; i++) advance(G, g);
  assert.equal(G.FootDust.stats().emitted, 0);
  g.world.resolveCircle = () => ({ x: 100, y: 100 });
  g.input.axis = () => ({ x: 1, y: 0 });
  for (let i = 0; i < 120; i++) advance(G, g);
  assert.equal(g.player.vx, 0);
  assert.equal(g.player.walkPhase, 0);
  assert.equal(g.player.movementState, 'idle');
  assert.equal(G.FootDust.stats().emitted, 0);
});

test('walking, running and dash have increasing rates and amounts', () => {
  const { G } = runtime();
  const walk = drive(G, game(G), 120);
  G.FootDust.reset();
  const run = drive(G, game(G), 120, 'run');
  G.FootDust.reset();
  const dash = drive(G, game(G), 120, 'dash');
  assert.ok(walk.emitted > 0 && run.emitted > walk.emitted && dash.emitted > run.emitted);
  assert.ok(dash.peak <= dash.capacity);
});

test('same distance emits the same count at 30, 60 and 120 FPS in every moving state', () => {
  const { G } = runtime();
  for (const state of ['walk', 'run', 'dash']) {
    const totals = [30, 60, 120].map(fps => {
      G.FootDust.reset();
      return drive(G, game(G), fps * 2, state, 1 / fps).emitted;
    });
    assert.equal(Math.max(...totals), Math.min(...totals), state + ': ' + totals.join(', '));
  }
});

test('emitter follows the planted foot, not the raised foot in the visual gait', () => {
  const { G } = runtime();
  for (const sign of [-1, 1]) {
    const g = game(G); g.player.walkPhase = sign * Math.PI / 2;
    g.player.vx = 23 * 60;
    G.FootDust.update(g, 1 / 60);
    const items = G.FootDust.items();
    assert.equal(items.length, 2);
    assert.ok(items.every(p => (p.y - g.player.y) * sign < -3));
    G.FootDust.reset();
  }
});

test('higher actual speed increases frequency even in the same profile', () => {
  const { G } = runtime();
  const slow = game(G); slow.player.speed = 95;
  const low = drive(G, slow, 120).emitted;
  const fast = game(G); fast.player.speed = 190;
  const high = drive(G, fast, 120).emitted;
  assert.ok(high >= low * 1.9);
});

test('release stops spawning immediately; existing dust expands, drifts and expires', () => {
  const { G } = runtime(), g = game(G);
  const before = drive(G, g, 30);
  const p = G.FootDust.items().find(p => p.life > 0.15);
  const start = { x: p.x, y: p.y, z: p.z, life: p.life };
  g.input.axis = () => ({ x: 0, y: 0 });
  advance(G, g);
  assert.equal(G.FootDust.stats().emitted, before.emitted);
  assert.ok(p.life < start.life && p.z >= start.z);
  assert.ok(p.x !== start.x || p.y !== start.y);
  assert.ok(p.growth > 0);
  for (let i = 0; i < 90; i++) advance(G, g);
  assert.equal(G.FootDust.stats().active, 0);
  assert.equal(G.FootDust.stats().emitted, before.emitted);
  assert.equal(G.FootDust.stats().pooled, G.FootDust.stats().capacity);
});

test('feet and backward drift follow all eight facing directions', () => {
  for (let i = 0; i < 8; i++) {
    const { G } = runtime(), g = game(G), angle = i * Math.PI / 4;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    g.input.axis = () => ({ x: dx, y: dy });
    for (let j = 0; j < 50; j++) advance(G, g);
    const list = G.FootDust.items();
    assert.ok(list.length > 0);
    const meanBack = list.reduce((sum, p) => sum + p.vx * dx + p.vy * dy, 0) / list.length;
    assert.ok(meanBack < 0, 'direction ' + i + ': drift must trail movement');
    assert.ok(list.every(p => p.z >= 1 && p.z <= 9));
    assert.ok(list.every(p => Math.abs((p.x - g.player.x) * -dy + (p.y - g.player.y) * dx) < 22));
  }
});

test('L starts one short jump, suppresses airborne footsteps, and lands once', () => {
  const { G } = runtime(), g = game(G);
  let jump = true;
  g.input.pressed = key => key === 'jump' && jump;
  g.input.axis = () => ({ x: 1, y: 0 });
  advance(G, g); jump = false;
  assert.equal(g.player.grounded, false);
  assert.ok(g.player.z > 0);
  assert.equal(G.FootDust.stats().emitted, 0);
  let lands = 0, maxHeight = g.player.z;
  for (let i = 0; i < 40; i++) {
    advance(G, g);
    maxHeight = Math.max(maxHeight, g.player.z);
    if (!g.player.grounded) assert.equal(G.FootDust.stats().emitted, 0);
    if (g.player.justLanded) {
      lands++;
      assert.equal(g.player.z, 0);
      assert.equal(g.player.vz, 0);
      assert.equal(g.player.movementState, 'land');
      assert.ok(G.FootDust.stats().active >= 14);
    }
  }
  assert.equal(lands, 1);
  assert.ok(maxHeight > 20 && maxHeight < 24);
  assert.equal(g.player.grounded, true);
});

test('stationary landing emits a radial puff, not a continuous idle emitter', () => {
  const { G } = runtime(), g = game(G);
  let jump = true;
  g.input.pressed = key => key === 'jump' && jump;
  advance(G, g); jump = false;
  for (let i = 0; i < 45; i++) advance(G, g);
  const first = G.FootDust.stats().emitted;
  assert.ok(first >= 14 && first <= 19);
  for (let i = 0; i < 60; i++) advance(G, g);
  assert.equal(G.FootDust.stats().emitted, first);
  assert.equal(G.FootDust.stats().active, 0);
});

test('jump keeps horizontal collision and does not add invulnerability', () => {
  const { G } = runtime(), g = game(G);
  g.world.resolveCircle = () => ({ x: 100, y: 100 });
  g.input.axis = () => ({ x: 1, y: 0 });
  g.input.pressed = key => key === 'jump';
  for (let i = 0; i < 20; i++) advance(G, g);
  assert.equal(g.player.x, 100);
  assert.equal(g.player.y, 100);
  assert.equal(g.player.invuln, 0);
  assert.equal(G.FootDust.stats().emitted, 0);
});

test('Shift still starts the original dash then holds a run; release returns to walk', () => {
  const { G } = runtime(), g = game(G);
  g.input.axis = () => ({ x: 1, y: 0 });
  g.input.down = () => true;
  g.input.pressed = key => key === 'dash';
  advance(G, g);
  assert.equal(g.player.dashTime, 0.15);
  assert.ok(g.player.invuln > 0);
  g.input.pressed = () => false;
  advance(G, g);
  assert.equal(g.player.movementState, 'dash');
  assert.ok(Math.abs(g.player.vx - 560) < 1e-6);
  for (let i = 0; i < 12; i++) advance(G, g);
  assert.equal(g.player.movementState, 'run');
  assert.ok(Math.abs(g.player.vx - 190 * 1.45) < 1e-6);
  g.input.down = () => false;
  advance(G, g);
  assert.equal(g.player.movementState, 'walk');
});

test('terrain rejects walls, void, and solid props on emission and drift', () => {
  const { G } = runtime(), g = game(G, (x, y) => x >= 150 || y < 96);
  g.world.blocksIn = (x, y) => x > 120 && y > 104;
  g.player.vx = 190; g.player.movementState = 'walk';
  for (let i = 0; i < 70; i++) {
    g.player.x = 110 + Math.sin(i / 10) * 12;
    G.FootDust.update(g, 1 / 60);
    assert.ok(G.FootDust.items().every(p => !g.world.isSolidAt(p.x, p.y) && !g.world.blocksIn(p.x, p.y)));
  }
  assert.ok(G.FootDust.stats().emitted > 0);
  g.world.isSolidAt = () => true;
  G.FootDust.update(g, 1 / 60);
  assert.equal(G.FootDust.stats().active, 0);
});

test('pause, dialogue, inventory, death and disabled effects never emit', () => {
  for (const state of ['paused', 'story', 'inventory', 'over', 'menu']) {
    const { G } = runtime(), g = game(G);
    drive(G, g, 30); const emitted = G.FootDust.stats().emitted;
    g.state = state;
    for (let i = 0; i < 60; i++) G.FootDust.update(g, 1 / 60);
    assert.equal(G.FootDust.stats().emitted, emitted, state);
    assert.equal(G.FootDust.stats().active, 0);
  }
  const { G } = runtime(), g = game(G);
  G.FootDust.enabled = false;
  drive(G, g, 30);
  assert.equal(G.FootDust.stats().emitted, 0);
  G.FootDust.enabled = true; g.player.hp = 0;
  drive(G, g, 30);
  assert.equal(G.FootDust.stats().emitted, 0);
});

test('large/invalid deltas and teleport velocity do not cause catch-up bursts', () => {
  const { G } = runtime(), g = game(G);
  G.FootDust.update(g, 1 / 60); // bind owner
  g.player.vx = 190;
  for (const dt of [0, -1, NaN, Infinity, 2]) G.FootDust.update(g, dt);
  assert.equal(G.FootDust.stats().emitted, 0);
  g.player.vx = 100000;
  G.FootDust.update(g, 1 / 60);
  assert.equal(G.FootDust.stats().emitted, 0);
  G.FootDust.profiles.walk.spacing = 1;
  g.player.vx = 3000;
  G.FootDust.update(g, 1 / 60);
  assert.ok(G.FootDust.stats().emitted <= 4 * G.FootDust.profiles.walk.count);
});

test('pool is bounded and reuses objects under prolonged and saturated emission', () => {
  const { G } = runtime(), g = game(G), identities = new Set();
  let sawFull = false;
  for (let i = 0; i < 6000; i++) {
    g.player.justLanded = true;
    G.FootDust.update(g, 1 / 120);
    const s = G.FootDust.stats();
    if (s.active === s.capacity) sawFull = true;
    assert.equal(s.active + s.pooled, s.capacity);
    for (const p of G.FootDust.items()) identities.add(p);
  }
  const s = G.FootDust.stats();
  assert.ok(sawFull && s.dropped > 0);
  assert.ok(identities.size <= s.capacity);
  assert.equal(s.peak, s.capacity);
});

test('world/player changes and the common FX reset discard old dust', () => {
  const { G } = runtime(), g = game(G);
  drive(G, g, 60);
  assert.ok(G.FootDust.stats().active > 0);
  const next = game(G);
  G.FootDust.update(next, 1 / 60);
  assert.equal(G.FootDust.stats().active, 0);
  drive(G, next, 60);
  next.world = game(G).world; next.player.vx = 0;
  G.FootDust.update(next, 1 / 60);
  assert.equal(G.FootDust.stats().active, 0);
  drive(G, next, 60);
  G.FX.burst(100, 100, 5, '#ffffff', 10, 2);
  G.FX.reset();
  assert.equal(G.FX.count(), 0);
  assert.equal(G.FootDust.stats().active, 0);
  assert.equal(G.FootDust.stats().pooled, G.FootDust.stats().capacity);
});

test('dust has an independent random stream and does not consume combat RNG', () => {
  const r = runtime(), { G } = r, g = game(G);
  g.player.vx = 190;
  vm.runInContext('Math.random = function () { throw new Error("combat RNG consumed"); };', r);
  for (let i = 0; i < 60; i++) G.FootDust.update(g, 1 / 60);
  assert.ok(G.FootDust.stats().emitted > 0);
});

test('view expands and fades ordinary alpha clouds without depth writes or emissive pixels', () => {
  const { G } = runtime(), calls = [];
  G.Views.effects.init({ billboardQuad: (...args) => calls.push(args), pixelAdd: () => assert.fail('dust cannot glow') });
  const p = { x: 10, y: 20, z: 2, life: 0.9, max: 1, size: 1.5, growth: 4, opacity: 0.5, r: 160, g: 150, b: 140 };
  G.Views.effects.drawDust([p]);
  assert.equal(calls.length, 2);
  const young = calls[0]; calls.length = 0; p.life = 0.2;
  G.Views.effects.drawDust([p]);
  const old = calls[0];
  assert.ok(old[3] > young[3]);
  assert.ok(old[7] < young[7]);
  assert.ok(calls.every(c => c[8] === 4));
  calls.length = 0; p.life = 0;
  G.Views.effects.drawDust([p]);
  assert.equal(calls.length, 0);
});

test('jump offsets the complete model and weapon while the shadow stays on the floor', () => {
  const { G } = runtime(), g = game(G), calls = [];
  const record = name => (...args) => calls.push({ name, args });
  G.Views.entities.init({
    shadowDisc: record('shadow'), localBox: record('localBox'), box: record('box'),
    octahedron: record('octahedron'), localToWorld: (x, y) => ({ x, y })
  });
  G.Views.entities.drawPlayer(g.player, 0);
  const floor = calls.splice(0);
  g.player.z = 12; g.player.grounded = false;
  G.Views.entities.drawPlayer(g.player, 0);
  assert.equal(calls.length, floor.length);
  calls.forEach((c, i) => {
    const zIndex = c.name === 'localBox' ? 5 : 2;
    if (c.name === 'shadow') {
      assert.equal(c.args[0], floor[i].args[0]);
      assert.equal(c.args[1], floor[i].args[1]);
    } else assert.ok(Math.abs(c.args[zIndex] - floor[i].args[zIndex] - 12) < 1e-6, c.name + ' follows jump');
  });
});

test('input binds L to jump without changing Space attack or Shift dash', () => {
  const r = runtime();
  vm.runInContext(`G.Input.init();
    function press(code) { listeners.keydown({ code: code, preventDefault: function () {} }); }
    press('KeyL');`, r);
  assert.equal(r.G.Input.pressed('jump'), true);
  vm.runInContext("press('Space'); press('ShiftLeft');", r);
  assert.equal(r.G.Input.pressed('attack'), true);
  assert.equal(r.G.Input.pressed('dash'), true);
  assert.equal(r.G.Input.down('dash'), true);
});
