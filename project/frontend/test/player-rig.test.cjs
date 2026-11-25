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
  vm.runInContext(read('core.js'), context);
  vm.runInContext(read('player-rig.js'), context);
  if (withCape) vm.runInContext(read('cape.js'), context);
  const player = { kind: 'player', x: 20, y: 30, z: 0, vx: 0, vy: 0, speed: 140,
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
function triangleNormal(pose, offset) {
  const a = pose.indices[offset] * 3, b = pose.indices[offset + 1] * 3, c = pose.indices[offset + 2] * 3;
  const p = pose.positions, ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
  const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}
function nondegenerateMesh(pose) {
  for (let i = 0; i < pose.indices.length; i += 3) {
    assert.ok(Math.hypot(...triangleNormal(pose, i)) > 1e-8, 'Triangle ' + i / 3 + ' retains visible area');
  }
}
function weaponLocalVertices(pose, bone) {
  const ids = new Set(Array.from(pose.indices.slice(pose.weaponTriangleStart * 3, pose.weaponTriangleEnd * 3)));
  const m = pose.matrices, base = bone * 12;
  return Array.from(ids, id => {
    const k = id * 3, x = pose.positions[k] - m[base + 3], y = pose.positions[k + 1] - m[base + 7], z = pose.positions[k + 2] - m[base + 11];
    return [m[base] * x + m[base + 4] * y + m[base + 8] * z,
      m[base + 1] * x + m[base + 5] * y + m[base + 9] * z,
      m[base + 2] * x + m[base + 6] * y + m[base + 10] * z];
  });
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

test('detailed skinned model stays within the software-renderer mesh budget', () => {
  const r = runtime(), stats = r.rig.stats(), pose = r.mesh();
  assert.equal(stats.bones, 22);
  assert.equal(stats.maxInfluences, 2);
  assert.ok(stats.blendedVertices >= 64, 'Elbows, knees and torso retain blended joint rings');
  assert.equal(stats.triangles, 1800, 'Approved detailed body and weapon mesh');
  // 按立绘重建后部件更多、更零碎：面数预算不变，顶点多 30 个。
  assert.equal(stats.vertices, 1130, 'Approved skinned vertices');
  finitePose(pose);
  assert.equal(pose.indices.length, stats.triangles * 3);
  assert.equal(pose.materials.length, stats.triangles);
  assert.ok(Array.from(pose.indices).every(i => i < stats.vertices));
  nondegenerateMesh(pose);
});

test('closed mesh components have consistent outward winding without non-manifold edges', () => {
  const pose = runtime().mesh(), parent = Array.from({ length: pose.positions.length / 3 }, (_, i) => i);
  function find(i) { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; }
  for (let i = 0; i < pose.indices.length; i += 3) {
    const root = find(pose.indices[i]);
    parent[find(pose.indices[i + 1])] = root; parent[find(pose.indices[i + 2])] = root;
  }
  const components = new Map();
  for (let i = 0; i < pose.indices.length; i += 3) {
    const root = find(pose.indices[i]);
    if (!components.has(root)) components.set(root, []);
    components.get(root).push(i);
  }
  let closedComponents = 0;
  for (const [root, triangles] of components) {
    const edges = new Map();
    let volume = 0;
    for (const i of triangles) {
      for (let j = 0; j < 3; j++) {
        const a = pose.indices[i + j], b = pose.indices[i + (j + 1) % 3], key = Math.min(a, b) + ':' + Math.max(a, b);
        const edge = edges.get(key) || { count: 0, winding: 0 };
        edge.count++; edge.winding += a < b ? 1 : -1; edges.set(key, edge);
      }
      const normal = triangleNormal(pose, i), a = pose.indices[i] * 3, origin = root * 3;
      for (let axis = 0; axis < 3; axis++) volume += (pose.positions[a + axis] - pose.positions[origin + axis]) * normal[axis] / 6;
    }
    for (const edge of edges.values()) {
      assert.ok(edge.count <= 2, 'Mesh component ' + root + ' has no edge shared by more than two faces');
      if (edge.count === 2) assert.equal(edge.winding, 0, 'Adjacent faces agree on outward winding');
    }
    // Facial and clothing appliques intentionally remain open, front-facing surfaces.
    if (Array.from(edges.values()).every(edge => edge.count === 2)) {
      closedComponents++;
      assert.ok(volume > 1e-6, 'Closed component ' + root + ' has positive volume and outward normals');
    }
  }
  assert.ok(closedComponents >= 10, 'Body and equipment retain closed three-dimensional silhouettes');
});

test('eight-direction silhouette keeps player scale and all action poses avoid collapsed triangles', () => {
  const r = runtime();
  for (let direction = 0; direction < 8; direction++) {
    const yaw = direction * Math.PI / 4;
    r.player.dirX = Math.cos(yaw); r.player.dirY = Math.sin(yaw);
    for (const action of ['idle', 'walk', 'run', 'attack', 'jump']) {
      r.player.grounded = action !== 'jump'; r.player.z = action === 'jump' ? 15 : 0;
      r.player.attacking = action === 'attack' ? .21 : 0;
      r.player.walkPhase = Math.PI / 3;
      const speed = action === 'run' ? 200 : action === 'walk' ? 140 : 0;
      const pose = r.step(1 / 60, speed * Math.cos(yaw), speed * Math.sin(yaw));
      finitePose(pose); nondegenerateMesh(pose);
      const ids = new Set(Array.from(pose.indices.slice(0, pose.weaponTriangleStart * 3)));
      let minZ = Infinity, maxZ = -Infinity, maxRadius = 0;
      for (const id of ids) {
        const k = id * 3, z = pose.positions[k + 2] - r.player.z;
        minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
        maxRadius = Math.max(maxRadius, Math.hypot(pose.positions[k] - r.player.x, pose.positions[k + 1] - r.player.y));
      }
      assert.ok(minZ > -3 && maxZ >= 32 && maxZ < 40, action + ' preserves character height and foot clearance');
      assert.ok(maxRadius < 22, action + ' keeps the unarmed silhouette close to the original collision footprint');
    }
  }
});

test('animation reuses pose buffers and preview sampling does not overwrite the active player', () => {
  const r = runtime(), first = r.mesh();
  const keys = ['matrices', 'positions', 'rotations', 'capePose', 'indices', 'materials'];
  const buffers = Object.fromEntries(keys.map(key => [key, first[key]]));
  for (let i = 0; i < 180; i++) {
    r.player.walkPhase += .15;
    const pose = r.step(1 / 60, 140, 0);
    assert.equal(pose, first);
    for (const key of keys) assert.equal(pose[key], buffers[key], key + ' is reused');
  }
  const before = Array.from(first.positions);
  const preview = r.rig.sample({ ...r.player, x: 1000, z: 12, dirX: -1, dirY: 0 });
  finitePose(preview);
  assert.notEqual(preview.positions, first.positions);
  assert.deepEqual(Array.from(first.positions), before);
  assert.equal(r.mesh(), first);
});

test('all sword vertices remain rigidly attached to the weapon bone during every attack direction', () => {
  const r = runtime(), bone = r.rig.hierarchy().findIndex(b => b.name === 'weapon');
  const reference = weaponLocalVertices(r.mesh(), bone);
  assert.ok(reference.length > 0);
  for (let i = 0; i < 48; i++) {
    const yaw = Math.floor(i / 6) * Math.PI / 4;
    r.player.dirX = Math.cos(yaw); r.player.dirY = Math.sin(yaw);
    r.player.attacking = .33 - i % 6 * .05;
    r.player.z = i % 3 * 5; r.player.grounded = r.player.z === 0; r.player.walkPhase += .2;
    const pose = r.step(1 / 60, 140 * Math.cos(yaw), 140 * Math.sin(yaw));
    const current = weaponLocalVertices(pose, bone);
    assert.equal(current.length, reference.length);
    current.forEach((v, vertex) => v.forEach((value, axis) => {
      assert.ok(Math.abs(value - reference[vertex][axis]) < 1e-8, 'Sword vertex stays fixed in hand-relative space');
    }));
  }
});

test('parent transforms propagate naturally through gait, run, jump, turn, hit and attack', () => {
  const r = runtime(), initial = r.mesh().positions.slice();
  r.player.walkPhase = Math.PI / 2;
  let pose = r.step(1 / 60, 140, 0); finitePose(pose);
  assert.notDeepEqual(Array.from(pose.positions), Array.from(initial));
  const walkingFoot = localJoint(r, 'foot.L');
  r.player.walkPhase = Math.PI / 2; pose = r.step(1 / 60, 200, 0);
  assert.ok(Math.abs(localJoint(r, 'hand.L').y) > .1);
  r.player.dirX = 0; r.player.dirY = 1; r.player.attacking = .12; r.player.hurtFlash = .08;
  r.player.walkPhase = Math.PI; pose = r.step(1 / 60, 0, 200); finitePose(pose);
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
    r.player.vx = Math.cos(yaw) * (i % 2 ? 200 : -140); r.player.vy = Math.sin(yaw) * (i % 2 ? 200 : -140);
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
    r.player.walkPhase += .1; r.step(1 / 60, 140, 0);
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
    const k = col * 3, local = [-3.7, (col / 3 * 2 - 1) * 5.6, 0];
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
  const stats = r.rig.stats(), weaponTriangles = stats.weaponTriangles;
  assert.ok(weaponTriangles > 0 && weaponTriangles <= 200);
  function validDrawCalls() {
    calls.forEach(args => {
      assert.ok((args.length === 15 || args.length === 17) && args.every(Number.isFinite));
      assert.ok(Math.abs(Math.hypot(...args.slice(0, 3)) - 1) < 1e-8, 'Normals remain unit length after skinning');
      assert.ok(args.slice(3, 6).every(channel => channel >= 0 && channel <= 255), 'Each material has a valid RGB palette entry');
    });
  }

  r.context.G.Views.entities.drawPlayer(r.player, 0);
  assert.equal(r.rig.sample(r.player).weaponVisible, false);
  assert.equal(calls.length, stats.triangles - weaponTriangles + 48);
  validDrawCalls();
  assert.ok(calls.some(args => args[3] > args[4] && args[3] > args[5]));

  calls.length = 0;
  r.player.attacking = .12;
  r.step();
  r.context.G.Views.entities.drawPlayer(r.player, 0);
  assert.equal(r.rig.sample(r.player).weaponVisible, true);
  assert.equal(calls.length, stats.triangles + 48);
  validDrawCalls();
  for (const feedback of [{ hurtFlash: .1, invuln: 0 }, { hurtFlash: 0, invuln: .4 }]) {
    Object.assign(r.player, feedback); calls.length = 0; r.step();
    const before = JSON.stringify(r.player);
    r.context.G.Views.entities.drawPlayer(r.player, 0);
    validDrawCalls();
    assert.equal(JSON.stringify(r.player), before, 'Rendering palette feedback never changes gameplay state');
  }
  calls.length=0;r.player.attacking=.21;r.step();r.context.G.Views.entities.drawPlayer(r.player,0);
  assert.equal(calls.length,stats.triangles+48+2,'two transient ribbon faces only while the blade strikes');
  validDrawCalls();

  const preview = { ...r.player, x: 1000, dirX: -1, dirY: 0 };
  assert.ok(r.rig.sample(preview).positions.every(Number.isFinite));
});
