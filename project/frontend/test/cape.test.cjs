'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '../js', file), 'utf8');

function runtime() {
  const context = vm.createContext({ console });
  vm.runInContext('var window = globalThis; var G = { Views: {} };', context);
  vm.runInContext(read('cape.js'), context);
  const player = { x: 0, y: 0, z: 0, dirX: 1, dirY: 0, vx: 0, vy: 0,
    walkPhase: 0, grounded: true, r: 11, hurtFlash: 0, invuln: 0, attacking: 0 };
  const game = { state: 'playing', player, world: {}, time: 0 };
  const cape = context.G.Cape;
  cape.update(game, 1 / 120);
  return { context, game, player, cape,
    mesh: () => Array.from(cape.mesh(player)),
    step(dt = 1 / 60, vx = 0, vy = 0) {
      player.vx = vx; player.vy = vy;
      player.x += vx * dt; player.y += vy * dt; game.time += dt;
      cape.update(game, dt); return Array.from(cape.mesh(player));
    },
    advance(seconds, vx = 0, vy = 0, fps = 60) {
      for (let i = 0; i < Math.round(seconds * fps); i++) this.step(1 / fps, vx, vy);
      return this.mesh();
    }
  };
}
function local(r, mesh) {
  const yaw = Math.round(Math.atan2(r.player.dirY, r.player.dirX) / (Math.PI / 4)) * Math.PI / 4;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return mesh.map((_, k) => {
    const i = k - k % 3, x = mesh[i] - r.player.x, y = mesh[i + 1] - r.player.y;
    return k % 3 === 0 ? x * c + y * s : k % 3 === 1 ? -x * s + y * c : mesh[k] - r.player.z - 29.8;
  });
}
function hemX(r) {
  const mesh = local(r, r.mesh());
  return [16, 17, 18, 19].reduce((sum, i) => sum + mesh[i * 3], 0) / 4;
}
function close(a, b, tolerance = 1e-7) {
  assert.equal(a.length, b.length);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < tolerance, `${i}: ${v} vs ${b[i]}`));
}
function bounds(r, mesh) {
  const m = local(r, mesh);
  for (let i = 4; i < 20; i++) {
    const k = i * 3, root = i % 4 * 3;
    const dx = m[k] - m[root], dy = m[k + 1] - m[root + 1], down = m[root + 2] - m[k + 2];
    assert.ok(Number.isFinite(dx + dy + down));
    assert.ok(Math.atan2(Math.hypot(dx, dy), down) <= 55 * Math.PI / 180 + 1e-9);
    const t = Math.floor(i / 4) / 4, col = i % 4;
    const restLength = Math.hypot((-2.4 + (col % 2 ? .45 : -.45)) * t,
      (col / 3 * 2 - 1) * 3.6 * t, 19 * t);
    assert.ok(Math.hypot(dx, dy, down) <= restLength * 1.025 + 1e-8);
    if (m[k + 2] > -19.5 && Math.abs(m[k + 1]) < 6.4) assert.ok(m[k] <= -3.6 + 1e-8);
  }
}

test('cloth uses 20 nodes, pinned shoulders and bounded simulation/render budgets', () => {
  const r = runtime(), stats = r.cape.stats();
  assert.equal(stats.nodes, 20); assert.equal(stats.pinned, 4);
  assert.equal(stats.constraints, 77); assert.equal(stats.stepHz, 120);
  assert.equal(stats.iterations, 4); assert.equal(stats.maxSubsteps, 6);
  assert.equal(stats.triangles, 24); assert.equal(stats.maxTriangleSubmissions, 48);
  // 披风按立绘垂到小腿（长 19，原 17.5），55° 摆幅上限对应的下摆偏移随之变大。
  assert.ok(stats.maxHemOffset < 16.5);
  const m = r.mesh();
  assert.equal(m.length, 60);
  for (let col = 0; col < 4; col++) {
    assert.equal(m[col * 3], -3.7); assert.equal(m[col * 3 + 2], 29.8);
  }
});

test('fixed-step cloth agrees at 30, 60, 120 and 144 FPS', () => {
  const results = [30, 60, 120, 144].map(fps => {
    const r = runtime(); r.advance(2, 140, 0, fps);
    return local(r, r.mesh());
  });
  close(results[0], results[1]); close(results[1], results[2]); close(results[2], results[3]);
});

test('running produces more trailing than walking without changing player movement', () => {
  const walk = runtime(), run = runtime();
  walk.advance(3, 140); run.advance(3, 200);
  assert.ok(hemX(run) < hemX(walk) - .5, `${hemX(run)} vs ${hemX(walk)}`);
  assert.ok(Math.abs(walk.player.x - 420) < 1e-8);
  assert.ok(Math.abs(run.player.x - 600) < 1e-8);
  bounds(walk, walk.mesh()); bounds(run, run.mesh());
});

test('abrupt stops preserve momentum before gravity and damping settle the cloth', () => {
  const idle = runtime(), r = runtime(); idle.advance(5);
  r.advance(3, 200);
  const moving = hemX(r);
  r.step();
  // 急停首帧允许沿原速度继续运动，而不是强行把有惯性的下摆锁住。
  assert.ok(Math.abs(hemX(r) - moving) < 200 / 60 + .25);
  assert.ok(Math.abs(hemX(r) - hemX(idle)) > 1);
  r.advance(5);
  assert.ok(Math.abs(hemX(r) - hemX(idle)) < .6, `${hemX(r)} vs ${hemX(idle)}`);
  const before = r.mesh(); r.advance(.5);
  assert.ok(Math.max(...r.mesh().map((v, i) => Math.abs(v - before[i]))) < .15);
});

test('turns keep shoulders attached while the hem lags rather than rigidly rotating', () => {
  const r = runtime(); r.advance(2, 140);
  const before = local(r, r.mesh());
  r.player.dirX = 0; r.player.dirY = 1;
  const m = local(r, r.step(1 / 60, 0, 140));
  for (let col = 0; col < 4; col++) {
    assert.ok(Math.abs(m[col * 3] + 3.7) < 1e-8);
    assert.ok(Math.abs(m[col * 3 + 1] - (col / 3 * 2 - 1) * 5.6) < 1e-8);
    assert.equal(m[col * 3 + 2], 0);
  }
  assert.ok(m.slice(48).some((v, i) => Math.abs(v - before[i + 48]) > .5));
  bounds(r, r.mesh());
});

test('running, reversals, jumps and landings remain finite, behind the torso and inside the tilt limit', () => {
  const r = runtime();
  for (let frame = 0; frame < 480; frame++) {
    const yaw = Math.floor(frame / 35) * Math.PI / 4;
    r.player.dirX = Math.cos(yaw); r.player.dirY = Math.sin(yaw);
    r.player.grounded = frame % 70 < 35;
    r.player.z = r.player.grounded ? 0 : Math.sin((frame % 70 - 35) / 35 * Math.PI) * 22;
    bounds(r, r.step(1 / 60, Math.cos(yaw) * 200, Math.sin(yaw) * 200));
  }
});

test('rendering and independent model previews never advance simulation or disturb the active cape', () => {
  const r = runtime(); r.advance(2, 140);
  const before = r.mesh(), stats = { ...r.cape.stats() };
  for (let i = 0; i < 10; i++) close(r.mesh(), before);
  const preview = { ...r.player, x: 1000, dirX: -1, dirY: 0 };
  assert.ok(Array.from(r.cape.mesh(preview)).every(Number.isFinite));
  close(r.mesh(), before); assert.deepEqual({ ...r.cape.stats() }, stats);
});

test('invalid time steps and paused/story/inventory states do not advance cloth', () => {
  const r = runtime(); r.advance(2, 140); const before = r.mesh();
  for (const dt of [0, -1, NaN, Infinity]) { r.cape.update(r.game, dt); close(r.mesh(), before); }
  for (const state of ['paused', 'story', 'inventory', 'menu']) {
    r.game.state = state; r.cape.update(r.game, .05); close(r.mesh(), before);
  }
  assert.equal(r.cape.stats().substeps, 0);
});

test('long frames have at most six substeps and never accumulate catch-up work', () => {
  const r = runtime();
  r.cape.update(r.game, 50); assert.equal(r.cape.stats().substeps, 6);
  r.cape.update(r.game, 1 / 120); assert.equal(r.cape.stats().substeps, 1);
  bounds(r, r.mesh());
});

test('map changes, player changes, teleports and time rewinds reset stale cloth energy', () => {
  const r = runtime(); r.advance(2, 200);
  r.player.x += 1000; r.player.z = 12; r.cape.update(r.game, 1 / 60);
  assert.equal(r.cape.stats().substeps, 0); bounds(r, r.mesh());
  r.game.world = {}; r.cape.update(r.game, 1 / 60);
  assert.equal(r.cape.stats().substeps, 0);
  r.game.player = { ...r.player }; r.cape.update(r.game, 1 / 60);
  assert.equal(r.cape.stats().substeps, 0);
  r.game.time = -1; r.cape.update(r.game, 1 / 60);
  assert.equal(r.cape.stats().substeps, 0);
  r.cape.reset(); assert.equal(r.cape.stats().substeps, 0);
  assert.ok(Array.from(r.cape.mesh(r.player)).every(Number.isFinite));
});

test('visual simulation does not mutate gameplay state or consume gameplay randomness', () => {
  const r = runtime();
  vm.runInContext('Math.random = function () { throw new Error("gameplay RNG consumed"); };', r.context);
  const before = JSON.stringify(r.player), world = JSON.stringify(r.game.world);
  for (let i = 0; i < 200; i++) { r.cape.update(r.game, 1 / 60); r.cape.mesh(r.player); }
  assert.equal(JSON.stringify(r.player), before); assert.equal(JSON.stringify(r.game.world), world);
});

test('cape rendering submits 24 opaque double-sided matte triangles with finite unit normals', () => {
  const r = runtime(), calls = [];
  vm.runInContext(read('views/entities.js'), r.context);
  const noop = () => {};
  const port = { tri: (...args) => calls.push(args), localBox: noop, box: noop, shadowDisc: noop,
    octahedron: noop, localToWorld: (x, y) => ({ x, y }) };
  r.context.G.Views.entities.init(port);
  r.context.G.Views.entities.drawPlayer(r.player, 0);
  assert.equal(calls.length, 48);
  calls.forEach(args => {
    assert.equal(args.length, 15); assert.ok(args.every(Number.isFinite));
    assert.ok(Math.abs(Math.hypot(...args.slice(0, 3)) - 1) < 1e-10);
    // 立绘的披风是绯红色（暗部略偏紫），不再是旧的赭红：只要求红通道明显压过绿、蓝。
    assert.ok(args[3] > args[4] * 2 && args[3] > args[5] * 2);
  });
  for (let i = 0; i < calls.length; i += 2) {
    close(calls[i].slice(0, 3), calls[i + 1].slice(0, 3).map(v => -v));
    assert.ok(calls[i][3] > calls[i + 1][3]);
  }
});

test('legacy primitive ports and missing cloth module retain a safe model fallback', () => {
  const r = runtime(); vm.runInContext(read('views/entities.js'), r.context);
  let boxes = 0; const noop = () => {};
  r.context.G.Views.entities.init({ localBox: () => boxes++, box: noop, shadowDisc: noop,
    octahedron: noop, localToWorld: (x, y) => ({ x, y }) });
  assert.doesNotThrow(() => r.context.G.Views.entities.drawPlayer(r.player, 0));
  delete r.context.G.Cape;
  assert.doesNotThrow(() => r.context.G.Views.entities.drawPlayer(r.player, 0));
  assert.ok(boxes > 0);
});
