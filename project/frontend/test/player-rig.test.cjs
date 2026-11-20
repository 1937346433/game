'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '../js', file), 'utf8');

function runtime(withCape = true) {
  const context = vm.createContext({ console });
  vm.runInContext('var window = globalThis; var G = { Views: {} };', context);
  vm.runInContext(read('player-rig.js'), context);
  if (withCape) vm.runInContext(read('cape.js'), context);
  const player = { kind: 'player', x: 20, y: 30, z: 0, vx: 0, vy: 0, speed: 190,
    dirX: 1, dirY: 0, grounded: true, walkPhase: 0, attacking: 0,
    hurtFlash: 0, invuln: 0, justLanded: false, landImpact: 0, r: 11 };
  const game = { state: 'playing', player, world: {}, time: 0 };
  const rig = context.G.PlayerRig;
  rig.update(game, 1 / 60);
  if (withCape) context.G.Cape.update(game, 1 / 60);
  return { context, game, player, rig, mesh: () => rig.sample(player),
    step(dt = 1 / 60, vx = 0, vy = 0) {
      player.vx = vx; player.vy = vy; player.x += vx * dt; player.y += vy * dt;
      game.time += dt; rig.update(game, dt); if (withCape) context.G.Cape.update(game, dt);
      return rig.sample(player);
    }
  };
}
function localJoint(r, name) {
  const p = r.rig.joint(r.player, name), yaw = Math.round(Math.atan2(r.player.dirY, r.player.dirX) / (Math.PI / 4)) * Math.PI / 4;
  const x = p.x - r.player.x, y = p.y - r.player.y;
  return { x: x * Math.cos(yaw) + y * Math.sin(yaw), y: -x * Math.sin(yaw) + y * Math.cos(yaw), z: p.z - r.player.z };
}
function finitePose(pose) {
  assert.ok(pose.positions.every(Number.isFinite));
  assert.ok(pose.matrices.every(Number.isFinite));
}

test('hierarchy has pelvis, spine, chest, head, mirrored limb joints, weapon and cape attachments', () => {
  const r = runtime(), bones = r.rig.hierarchy(), byName = Object.fromEntries(bones.map(b => [b.name, b]));
  assert.equal(bones.length, 22);
  assert.equal(byName.root.parent, null);
  assert.equal(byName.pelvis.parent, 'root');
  assert.equal(byName.spine.parent, 'pelvis');
  assert.equal(byName.chest.parent, 'spine');
  assert.equal(byName.neck.parent, 'chest');
  assert.equal(byName.head.parent, 'neck');
  assert.equal(byName['forearm.L'].parent, 'upperArm.L');
  assert.equal(byName['hand.L'].parent, 'forearm.L');
  assert.equal(byName['shin.R'].parent, 'thigh.R');
  assert.equal(byName['foot.R'].parent, 'shin.R');
  assert.equal(byName.weapon.parent, 'hand.R');
  assert.equal(byName.cape.parent, 'chest');
  const p = ['pelvis', 'spine', 'chest', 'head', 'shoulder.L', 'elbow' /* unknown must be null */]
    .slice(0, 5).map(name => r.rig.joint(r.player, name));
  assert.ok(p.every(j => j && Number.isFinite(j.x + j.y + j.z)));
  assert.equal(r.rig.joint(r.player, 'missing'), null);
  assert.ok(r.rig.joint(r.player, 'head').z > r.rig.joint(r.player, 'pelvis').z);
});

test('low-poly skinned model has bounded mesh, double influence joints and finite bind transforms', () => {
  const r = runtime(), stats = r.rig.stats(), pose = r.mesh();
  assert.equal(stats.bones, 22);
  assert.equal(stats.vertices, 233);
  assert.equal(stats.triangles, 364);
  assert.equal(stats.maxInfluences, 2);
  assert.equal(stats.blendedVertices, 64);
  assert.ok(stats.triangles <= 400 && stats.vertices <= 250);
  finitePose(pose);
  assert.equal(pose.indices.length, stats.triangles * 3);
  assert.equal(pose.materials.length, stats.triangles);
  assert.ok(Array.from(pose.indices).every(i => i < stats.vertices));
});

test('parent transforms propagate naturally through gait, run, jump, turn, hit and attack', () => {
  const r = runtime(), initial = r.mesh().positions.slice();
  r.player.walkPhase = Math.PI / 2;
  let pose = r.step(1 / 60, 190, 0); finitePose(pose);
  assert.notDeepEqual(Array.from(pose.positions), Array.from(initial));
  const walkingFoot = localJoint(r, 'foot.L');
  r.player.walkPhase = Math.PI / 2; pose = r.step(1 / 60, 190 * 1.45, 0);
  assert.ok(Math.abs(localJoint(r, 'hand.L').y) > .1);
  r.player.dirX = 0; r.player.dirY = 1; r.player.attacking = .12; r.player.hurtFlash = .08;
  r.player.walkPhase = Math.PI; pose = r.step(1 / 60, 0, 190 * 1.45); finitePose(pose);
  assert.ok(Math.abs(localJoint(r, 'foot.L').z - walkingFoot.z) > .25);
  assert.ok(Math.abs(localJoint(r, 'weapon').x) + Math.abs(localJoint(r, 'weapon').y) > 0);
  r.player.grounded = false; r.player.z = 10; r.player.justLanded = false;
  pose = r.step(1 / 60, 0, 0); finitePose(pose);
  assert.ok(r.rig.joint(r.player, 'head').z > r.rig.joint(r.player, 'pelvis').z);
});

test('action transitions are finite and simulation stays isolated from gameplay data and RNG', () => {
  const r = runtime();
  vm.runInContext('Math.random = function () { throw new Error("gameplay RNG consumed"); };', r.context);
  for (let i = 0; i < 360; i++) {
    const sector = Math.floor(i / 20) % 8, yaw = sector * Math.PI / 4;
    r.player.dirX = Math.cos(yaw); r.player.dirY = Math.sin(yaw);
    r.player.vx = Math.cos(yaw) * (i % 2 ? 275 : -190); r.player.vy = Math.sin(yaw) * (i % 2 ? 275 : -190);
    r.player.walkPhase = i * .17; r.player.attacking = i % 50 < 12 ? .19 - (i % 12) / 100 : 0;
    r.player.grounded = i % 90 < 70; r.player.z = r.player.grounded ? 0 : Math.sin(i * .08) * 18;
    r.player.hurtFlash = i % 43 < 4 ? .1 : 0; r.player.justLanded = i % 90 === 70;
    const snapshot = JSON.stringify(r.player); r.game.time += 1 / 60;
    r.rig.update(r.game, 1 / 60); r.context.G.Cape.update(r.game, 1 / 60);
    finitePose(r.mesh()); assert.equal(JSON.stringify(r.player), snapshot);
  }
});

test('cape top row is pinned to the actual animated cape-bone frame', () => {
  const r = runtime(), cape = r.context.G.Cape;
  for (let i = 0; i < 90; i++) {
    r.player.walkPhase += .1; r.step(1 / 60, 190, 0);
  }
  const pose = r.rig.capePose(r.player), mesh = cape.mesh(r.player);
  assert.ok(pose && pose.every(Number.isFinite));
  // Cape top row lies exactly on its four chest-child pin anchors after 3D rotation.
  const b = (() => {
    const yaw = pose[3], pitch = pose[4], roll = pose[5], cz = Math.cos(yaw), sz = Math.sin(yaw),
      cy = Math.cos(pitch), sy = Math.sin(pitch), cx = Math.cos(roll), sx = Math.sin(roll);
    return [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
      sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
      -sy, cy * sx, cy * cx];
  })();
  for (let col = 0; col < 4; col++) {
    const k = col * 3, local = [-7.8, (col / 3 * 2 - 1) * 8.5, 0];
    const expected = [pose[0] + b[0] * local[0] + b[1] * local[1],
      pose[1] + b[3] * local[0] + b[4] * local[1], pose[2] + b[6] * local[0] + b[7] * local[1]];
    for (let axis = 0; axis < 3; axis++) assert.ok(Math.abs(mesh[k + axis] - expected[axis]) < 1e-6);
  }
});

test('weapon mesh stays hidden at rest and renders only during attack', () => {
  const r = runtime(), calls = [];
  vm.runInContext(read('views/entities.js'), r.context);
  const noop = () => {};
  r.context.G.Views.entities.init({ tri: (...args) => calls.push(args), shadowDisc: noop, localBox: noop,
    box: noop, octahedron: noop, localToWorld: (x, y) => ({ x, y }) });
  const weaponTriangles = r.rig.stats().weaponTriangles;
  assert.equal(weaponTriangles, 40);

  r.context.G.Views.entities.drawPlayer(r.player, 0);
  assert.equal(r.rig.sample(r.player).weaponVisible, false);
  assert.equal(calls.length, 364 - weaponTriangles + 48);
  calls.forEach(args => assert.ok(args.length === 15 && args.every(Number.isFinite)));
  assert.ok(calls.some(args => args[3] > args[4] && args[3] > args[5]));

  calls.length = 0;
  r.player.attacking = .12;
  r.step();
  r.context.G.Views.entities.drawPlayer(r.player, 0);
  assert.equal(r.rig.sample(r.player).weaponVisible, true);
  assert.equal(calls.length, 364 + 48);
  calls.forEach(args => assert.ok(args.length === 15 && args.every(Number.isFinite)));

  const preview = { ...r.player, x: 1000, dirX: -1, dirY: 0 };
  assert.ok(r.rig.sample(preview).positions.every(Number.isFinite));
});
