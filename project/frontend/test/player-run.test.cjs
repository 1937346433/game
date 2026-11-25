'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime() {
  const context = vm.createContext({ console, performance });
  vm.runInContext('var window=globalThis;', context);
  for (const name of ['core', 'world', 'physics', 'entities', 'player-rig', 'cape', 'foot-dust']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', name + '.js'), 'utf8'), context);
  }
  const G = context.G, controls = { x: 1, y: 0, run: false, jump: false, attack: false };
  const p = G.createPlayer(100, 100), game = {
    state: 'playing', player: p, time: 0, enemies: [], bullets: [], pickups: [],
    stats: { coins: 0, kills: 0, dealt: 0, taken: 0 }, onPlayerDeath() {},
    world: { resolveCircle: (x, y) => ({ x, y }), isSolidAt: () => false, blocksIn: () => false },
    input: { axis: () => controls, down: key => !!controls[key], pressed: key => !!controls[key] }
  };
  const rig = G.PlayerRig;
  return { G, p, game, controls, rig,
    step(dt = 1 / 60) {
      game.time += dt; G.Ent.updatePlayer(game, dt); rig.update(game, dt); G.Cape.update(game, dt);
      controls.jump = controls.attack = false;
      return rig.sample(p);
    },
    advance(seconds, fps = 60) { for (let i = 0; i < Math.round(seconds * fps); i++) this.step(1 / fps); }
  };
}
function near(a, b, tolerance = 1e-6) { assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`); }
function joint(pose, name, rig) {
  const k = rig.hierarchy().findIndex(bone => bone.name === name) * 12;
  return Array.from(pose.matrices.slice(k, k + 12)).filter((_, i) => i % 4 === 3);
}
function relativePose(pose, p) {
  return Array.from(pose.positions, (v, k) => v - [p.x, p.y, p.z][k % 3]);
}
function minBodyZ(pose, p) {
  let min = Infinity;
  for (let i = 0; i < pose.weaponTriangleStart * 3; i++) min = Math.min(min, pose.positions[pose.indices[i] * 3 + 2] - p.z);
  return min;
}
const subtract = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function segmentCrossesTriangle(a, b, triangle) {
  const direction = subtract(b, a), e1 = subtract(triangle[1], triangle[0]), e2 = subtract(triangle[2], triangle[0]);
  const h = cross(direction, e2), determinant = dot(e1, h);
  if (Math.abs(determinant) < 1e-8) return false;
  const inverse = 1 / determinant, s = subtract(a, triangle[0]), u = inverse * dot(s, h);
  if (u < 1e-6 || u > 1 - 1e-6) return false;
  const q = cross(s, e1), v = inverse * dot(direction, q);
  if (v < 1e-6 || u + v > 1 - 1e-6) return false;
  const t = inverse * dot(e2, q);
  return t > 1e-6 && t < 1 - 1e-6;
}
function gaitMetrics(r, speed) {
  const p = { ...r.p, x: 0, y: 0, vx: speed, vy: 0, dirX: 1, dirY: 0, walkPhase: 0 };
  const ranges = Object.fromEntries(['foot.L', 'foot.R', 'hand.L', 'hand.R'].map(name => [name, [Infinity, -Infinity]]));
  let lean = 0, maxLift = 0, flight = 0;
  for (let i = 0; i < 120; i++) {
    p.walkPhase = i * Math.PI * 2 / 120;
    const pose = r.rig.sample(p), m = pose.matrices, chest = 3 * 12;
    lean += Math.atan2(Math.hypot(m[chest + 2], m[chest + 6]), m[chest + 10]) / 120;
    const feet = [];
    for (const name of Object.keys(ranges)) {
      const [x, , z] = joint(pose, name, r.rig);
      ranges[name][0] = Math.min(ranges[name][0], x); ranges[name][1] = Math.max(ranges[name][1], x);
      if (name.startsWith('foot')) { maxLift = Math.max(maxLift, z - 3); feet.push(z); }
    }
    if (feet.every(z => z > 3.1)) flight++;
  }
  return { lean, maxLift, flight, range: name => ranges[name][1] - ranges[name][0] };
}

test('run has a distinct forward lean, larger bilateral arm swing, longer stride and a flight phase', () => {
  const r = runtime(), walk = gaitMetrics(r, 140), run = gaitMetrics(r, 200);
  assert.ok(walk.lean < .08 && run.lean > .35 && run.lean < .45);
  for (const side of ['L', 'R']) {
    assert.ok(run.range('hand.' + side) > walk.range('hand.' + side) * 1.6, side + ' hand excursion');
    near(run.range('foot.' + side) / walk.range('foot.' + side), 1.2, .001);
  }
  assert.ok(run.maxLift > walk.maxLift * 2);
  assert.equal(walk.flight, 0); assert.ok(run.flight > 0 && run.flight < 40);
});

test('actual travel drives a longer running stride and faster cadence at every supported frame rate', () => {
  const results = [];
  for (const fps of [30, 60, 120, 144]) {
    const r = runtime(); r.advance(.5, fps);
    let phase = r.p.walkPhase, x = r.p.x;
    r.advance(1, fps);
    const walk = { phase: r.p.walkPhase - phase, distance: r.p.x - x };
    r.controls.run = true; r.advance(.5, fps); phase = r.p.walkPhase; x = r.p.x;
    r.advance(1, fps);
    const run = { phase: r.p.walkPhase - phase, distance: r.p.x - x };
    near(walk.distance, 140); near(run.distance, 200);
    assert.ok(run.phase > walk.phase * 1.18 && run.phase < walk.phase * 1.2);
    near((run.distance / run.phase) / (walk.distance / walk.phase), 1.2);
    results.push(run.phase);
  }
  results.forEach(value => near(value, results[0]));
});

test('walk/run blends keep soles above ground, hands clear of equipment, and leg lengths unchanged', () => {
  const r = runtime();
  for (let weight = 0; weight <= 4; weight++) for (let direction = 0; direction < 8; direction++) {
    const yaw = direction * Math.PI / 4, speed = 140 + weight * 15;
    const p = { ...r.p, x: 0, y: 0, dirX: Math.cos(yaw), dirY: Math.sin(yaw), vx: speed * Math.cos(yaw), vy: speed * Math.sin(yaw) };
    for (let i = 0; i < 64; i++) {
      p.walkPhase = i * Math.PI * 2 / 64;
      const pose = r.rig.sample(p);
      assert.ok(pose.positions.every(Number.isFinite));
      assert.ok(minBodyZ(pose, p) >= .5, 'shoe/garment clears the rendered stone surface');
      for (const side of ['L', 'R']) {
        const hand = joint(pose, 'hand.' + side, r.rig), elbow = joint(pose, 'forearm.' + side, r.rig);
        // Waist accessories reach 5.45 sideways. Include the glove/bracer radius.
        assert.ok(Math.abs(-hand[0] * Math.sin(yaw) + hand[1] * Math.cos(yaw)) - 1.35 > 5.45);
        assert.ok(Math.abs(-elbow[0] * Math.sin(yaw) + elbow[1] * Math.cos(yaw)) > 6.3);
        const hip = joint(pose, 'thigh.' + side, r.rig), knee = joint(pose, 'shin.' + side, r.rig), foot = joint(pose, 'foot.' + side, r.rig);
        near(Math.hypot(...hip.map((v, k) => v - knee[k])), 7.6);
        near(Math.hypot(...knee.map((v, k) => v - foot[k])), 7.4);
        const index = r.rig.hierarchy().findIndex(b => b.name === 'shin.' + side);
        assert.ok(pose.rotations[index * 3 + 1] > 0 && pose.rotations[index * 3 + 1] < 2.45);
      }
    }
  }
});

test('press/release, rapid toggles, exhaustion, blocking and idle blend continuously without phase resets', () => {
  for (const fps of [30, 60, 120, 144]) {
    const r = runtime(); r.advance(.5, fps);
    let previous = relativePose(r.rig.sample(r.p), r.p), lastPhase = r.p.walkPhase;
    let maxDelta = 0;
    for (let i = 0; i < fps * 4; i++) {
      const t = i / fps;
      r.controls.run = t < 1 || t >= 1.5 && t < 2.5 && i % 6 < 3 || t >= 2.5;
      r.controls.x = t >= 3.2 && t < 3.6 ? 0 : 1;
      if (i === Math.round(fps * 2.5)) r.p.stamina = .2;
      if (i === Math.round(fps * 3.6)) {
        r.game.world.resolveCircle = () => ({ x: r.p.x, y: r.p.y });
      }
      const pose = r.step(1 / fps), current = relativePose(pose, r.p);
      assert.ok(r.p.walkPhase >= lastPhase && r.p.walkPhase - lastPhase < .45);
      assert.ok(minBodyZ(pose, r.p) >= .5);
      for (let k = 0; k < pose.weaponTriangleStart * 3; k++) {
        const v = pose.indices[k] * 3;
        maxDelta = Math.max(maxDelta, Math.hypot(...current.slice(v, v + 3).map((value, axis) => value - previous[v + axis])));
      }
      previous = current; lastPhase = r.p.walkPhase;
    }
    assert.ok(maxDelta < 190 / fps, fps + ' FPS max local vertex delta ' + maxDelta);
    assert.ok(r.rig.sample(r.p).run < .001 && r.rig.sample(r.p).move < .001);
    near(Math.hypot(r.p.vx, r.p.vy), 0);
  }
});

test('turns rotate along the shortest arc and cape anchors follow the smoothed chest', () => {
  const r = runtime(); r.controls.run = true; r.advance(.5);
  let yaw = r.rig.sample(r.p).rootYaw;
  for (const angle of [Math.PI, -Math.PI * .75, Math.PI * .75, 0]) {
    r.controls.x = Math.cos(angle); r.controls.y = Math.sin(angle);
    for (let i = 0; i < 42; i++) {
      const pose = r.step(), delta = Math.atan2(Math.sin(pose.rootYaw - yaw), Math.cos(pose.rootYaw - yaw));
      assert.ok(Math.abs(delta) <= 10 / 60 + 1e-8);
      const cape = pose.capePose, anchor = joint(pose, 'cape', r.rig);
      anchor.forEach((v, k) => near(v, cape[k]));
      assert.ok(r.G.Cape.mesh(r.p).every(Number.isFinite));
      yaw = pose.rootYaw;
    }
    assert.ok(Math.abs(Math.atan2(Math.sin(yaw - angle), Math.cos(yaw - angle))) < .001);
  }
});

test('run blends through jump, landing and attack while stationary sampling refreshes phase and speed', () => {
  const r = runtime(); r.controls.run = true; r.advance(.5);
  r.controls.jump = true;
  let sawAir = false, sawLanding = false;
  for (let i = 0; i < 90; i++) {
    if (i === 12) r.controls.attack = true;
    const pose = r.step();
    assert.ok(pose.positions.every(Number.isFinite));
    assert.ok(minBodyZ(pose, r.p) + r.p.z >= .5);
    sawAir ||= !r.p.grounded; sawLanding ||= r.p.justLanded;
  }
  assert.ok(sawAir && sawLanding);
  const active = r.rig.sample(r.p), before = active.positions.slice();
  r.p.walkPhase += .9;
  const preview = r.rig.sample(r.p);
  assert.notDeepEqual(Array.from(preview.positions), Array.from(before));
  assert.deepEqual(Array.from(active.positions), Array.from(before));
  r.p.vx = r.p.vy = 0;
  assert.equal(r.rig.sample(r.p).run, 0);
  assert.equal(r.rig.sample(r.p).move, 0);
});

test('dust follows the lower rig foot and skips the running flight phase', () => {
  const r = runtime(); r.controls.run = true; r.advance(.5);
  r.p.vx = 200; r.p.vy = 0; r.p.dirX = 1; r.p.dirY = 0;
  for (const phase of [.3, 1.8]) {
    r.p.walkPhase = phase; r.G.FootDust.reset();
    // Make a footstep cross the distance threshold while retaining this sampled pose.
    r.G.FootDust.update(r.game, .095);
    const pose = r.rig.sample(r.p), left = joint(pose, 'foot.L', r.rig), right = joint(pose, 'foot.R', r.rig);
    const foot = left[2] < right[2] ? left : right, items = r.G.FootDust.items();
    if (phase === .3) {
      assert.ok(left[2] > 3.25 && right[2] > 3.25);
      assert.equal(items.length, 0, 'no airborne footstep');
    } else {
      assert.ok(items.length > 0);
      items.forEach(p => assert.ok(Math.hypot(p.x - foot[0], p.y - foot[1]) <= 1.81));
    }
  }
});

test('raised knees and boot tops never pierce the tunic hem through a blended gait cycle', () => {
  const r = runtime(), p = { ...r.p, x: 0, y: 0, vx: 0, vy: 0 }, rest = r.rig.sample(p);
  // Select the existing tunic panels and shin/boot surfaces by material and bind height.
  const cloth = [], lowerLeg = [];
  for (let t = 0; t < rest.weaponTriangleStart; t++) {
    const ids = Array.from(rest.indices.slice(t * 3, t * 3 + 3)), material = rest.materials[t];
    const minZ = Math.min(...ids.map(id => rest.positions[id * 3 + 2]));
    const maxZ = Math.max(...ids.map(id => rest.positions[id * 3 + 2]));
    if ([1, 2, 22].includes(material) && maxZ < 22) cloth.push(ids);
    if ([10, 19, 20, 6].includes(material) && maxZ < 13 && minZ > 3) lowerLeg.push(ids);
  }
  assert.ok(cloth.length > 30 && lowerLeg.length > 100);
  for (const speed of [140, 170, 200]) for (let i = 0; i < 48; i++) {
    p.vx = speed; p.walkPhase = i * Math.PI / 24;
    const pose = r.rig.sample(p), points = ids => ids.map(id => Array.from(pose.positions.slice(id * 3, id * 3 + 3)));
    for (const a of cloth.map(points)) for (const b of lowerLeg.map(points)) {
      if ([0, 1, 2].some(axis => Math.max(...a.map(v => v[axis])) < Math.min(...b.map(v => v[axis])) ||
        Math.max(...b.map(v => v[axis])) < Math.min(...a.map(v => v[axis])))) continue;
      assert.ok(!a.some((v, k) => segmentCrossesTriangle(v, a[(k + 1) % 3], b)) &&
        !b.some((v, k) => segmentCrossesTriangle(v, b[(k + 1) % 3], a)), 'hem/boot intersection at speed ' + speed + ', phase ' + p.walkPhase);
    }
  }
});
