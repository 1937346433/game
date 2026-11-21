/* ============================================================
   player-rig.js —— 自研角色骨架 / 双权重线性蒙皮（仅影响外观）。
   root -> pelvis -> spine -> chest -> neck/head、双臂；骨盆连接双腿。
   四肢有独立肘/膝/腕/踝；剑与披风挂点继承手部/胸部世界变换。
   不使用第三方动画库，不改动命中判定或物理碰撞体。
   ============================================================ */
(function (window) {
  'use strict';
  var G = window.G;
  if (!G) return;
  var bones = [
    ['root', -1, 0, 0, 0], ['pelvis', 0, 0, 0, 12],
    ['spine', 1, 0, 0, 4], ['chest', 2, 0, 0, 4],
    ['neck', 3, 0, 0, 4.5], ['head', 4, 0, 0, 1],
    ['shoulder.L', 3, 0, 6.5, 2.5], ['upperArm.L', 6, 0, 3, 0],
    ['forearm.L', 7, 0, 0, -5.5], ['hand.L', 8, 0, 0, -4.5],
    ['shoulder.R', 3, 0, -6.5, 2.5], ['upperArm.R', 10, 0, -3, 0],
    ['forearm.R', 11, 0, 0, -5.5], ['hand.R', 12, 0, 0, -4.5],
    ['thigh.L', 1, 0, 5, 1], ['shin.L', 14, 0, 0, -6], ['foot.L', 15, 0, 0, -5.5],
    ['thigh.R', 1, 0, -5, 1], ['shin.R', 17, 0, 0, -6], ['foot.R', 18, 0, 0, -5.5],
    ['weapon', 13, 2, 0, -.1], ['cape', 3, 0, 0, 4]
  ];
  var COUNT = bones.length, basis = new Float64Array(9), bind = new Float64Array(COUNT * 12);
  var vertices = [], triangles = [], materials = [], lookup = Object.create(null);
  var aLocal, bLocal, aBone, bBone, weights, indices, materialIds;
  var weaponTriangleStart, weaponTriangleEnd;
  for (var n = 0; n < COUNT; n++) lookup[bones[n][0]] = n;

  // 行优先 3×4 刚体变换。父节点总在前，正向运动学只需线性遍历一次。
  function compose(out, bone, parent, x, y, z, rx, ry, rz) {
    var sx = Math.sin(rx), cx = Math.cos(rx), sy = Math.sin(ry), cy = Math.cos(ry);
    var sz = Math.sin(rz), cz = Math.cos(rz), o = bone * 12, p = parent * 12;
    basis[0] = cz * cy; basis[1] = cz * sy * sx - sz * cx; basis[2] = cz * sy * cx + sz * sx;
    basis[3] = sz * cy; basis[4] = sz * sy * sx + cz * cx; basis[5] = sz * sy * cx - cz * sx;
    basis[6] = -sy; basis[7] = cy * sx; basis[8] = cy * cx;
    for (var row = 0; row < 3; row++) {
      for (var col = 0; col < 3; col++) out[o + row * 4 + col] = parent < 0 ? basis[row * 3 + col] :
        out[p + row * 4] * basis[col] + out[p + row * 4 + 1] * basis[3 + col] + out[p + row * 4 + 2] * basis[6 + col];
      out[o + row * 4 + 3] = parent < 0 ? (row === 0 ? x : row === 1 ? y : z) :
        out[p + row * 4] * x + out[p + row * 4 + 1] * y + out[p + row * 4 + 2] * z + out[p + row * 4 + 3];
    }
  }
  for (n = 0; n < COUNT; n++) compose(bind, n, bones[n][1], bones[n][2], bones[n][3], bones[n][4], 0, 0, 0);
  function vertex(x, y, z, a, b, weight) {
    vertices.push([x, y, z, a, b === undefined ? a : b, weight === undefined ? 1 : weight]);
    return vertices.length - 1;
  }
  function triangle(a, b, c, mat) { triangles.push(a, b, c); materials.push(mat); }
  function quad(a, b, c, d, mat) { triangle(a, b, c, mat); triangle(a, c, d, mat); }
  function box(bone, x, y, z, sx, sy, sz, mat) {
    var start = vertices.length, m = bone * 12;
    for (var i = 0; i < 8; i++) {
      var px = x + (i & 1 ? .5 : -.5) * sx, py = y + (i & 2 ? .5 : -.5) * sy;
      var pz = z + (i & 4 ? .5 : -.5) * sz;
      vertex(bind[m] * px + bind[m + 1] * py + bind[m + 2] * pz + bind[m + 3],
        bind[m + 4] * px + bind[m + 5] * py + bind[m + 6] * pz + bind[m + 7],
        bind[m + 8] * px + bind[m + 9] * py + bind[m + 10] * pz + bind[m + 11], bone);
    }
    quad(start, start + 4, start + 6, start + 2, mat);
    quad(start + 1, start + 3, start + 7, start + 5, mat);
    quad(start, start + 1, start + 5, start + 4, mat);
    quad(start + 2, start + 6, start + 7, start + 3, mat);
    quad(start, start + 2, start + 3, start + 1, mat);
    quad(start + 4, start + 5, start + 7, start + 6, mat);
  }
  // 贴附在既有表面的细节仅需两个三角形，继承原骨骼，不改变外轮廓和碰撞。
  function frontDetail(bone, x, y, z, width, height, mat) {
    var start = vertices.length, m = bone * 12;
    for (var i = 0; i < 4; i++) vertex(x + bind[m + 3], y + (i & 1 ? .5 : -.5) * width + bind[m + 7],
      z + (i & 2 ? .5 : -.5) * height + bind[m + 11], bone);
    quad(start, start + 1, start + 3, start + 2, mat);
  }
  // 环截面共同构成连续蒙皮；关节环混合相邻骨骼，护甲仍为刚性单骨绑定。
  function tube(y, rings, mat) {
    var start = vertices.length;
    for (var i = 0; i < rings.length; i++) {
      var r = rings[i];
      vertex(-r[1], y - r[2], r[0], r[3], r[4], r[5]);
      vertex(r[1], y - r[2], r[0], r[3], r[4], r[5]);
      vertex(r[1], y + r[2], r[0], r[3], r[4], r[5]);
      vertex(-r[1], y + r[2], r[0], r[3], r[4], r[5]);
      if (i) for (var side = 0; side < 4; side++) {
        var a = start + (i - 1) * 4 + side, b = start + (i - 1) * 4 + (side + 1) % 4;
        quad(a, a + 4, b + 4, b, mat);
      }
    }
    quad(start, start + 1, start + 2, start + 3, mat);
    var end = start + (rings.length - 1) * 4;
    quad(end + 3, end + 2, end + 1, end, mat);
  }
  // 材质编号：0 铠甲、1 深色护片、2 内衬、3 皮肤、4 皮革、5 钢、6 黄铜、7 眼睛。
  box(1, 0, 0, .5, 11.5, 13.5, 4.5, 2);
  tube(0, [[23, 6.7, 8.7, 3, 3, 1], [17, 6.3, 8, 2, 3, .65], [13, 5.8, 7.1, 1, 2, .8]], 2);
  box(3, 5.9, 0, -.7, 2.1, 10.5, 6.7, 0);
  box(1, .1, 0, 3, 12.3, 14, 1.7, 1);
  box(4, 0, 0, .2, 4.5, 5, 2.4, 3);
  box(5, 0, 0, -2.5, 11.8, 11.6, 8.2, 3);
  box(5, -.8, 0, 6.5, 13.2, 13, 1.8, 1);
  box(5, -1.4, 0, 8.3, 9.8, 10, 2.5, 1);
  // 眼睛是贴面的两块小平面，不为 4 个内部像素再创建封闭立方体。
  for (var side = -1; side <= 1; side += 2) {
    var m = 5 * 12, start = vertices.length;
    for (var j = 0; j < 4; j++) vertex(6.02, side * 3 + (j & 1 ? 1.2 : -1.2),
      bind[m + 11] + .9 + (j & 2 ? .55 : -.55), 5);
    quad(start, start + 1, start + 3, start + 2, 7);
  }
  for (side = 0; side < 2; side++) {
    var sign = side === 0 ? 1 : -1, upper = side === 0 ? 7 : 11;
    var fore = upper + 1, hand = upper + 2, thigh = side === 0 ? 14 : 17, shin = thigh + 1;
    box(upper - 1, 0, sign * 2.1, -.1, 8.5, 5.8, 4.3, 0);
    tube(sign * 9.5, [[22.1, 1.9, 2, upper, upper, 1], [18, 1.7, 1.7, upper, fore, .8],
      [17, 1.9, 1.8, upper, fore, .5], [16, 1.6, 1.6, upper, fore, .2],
      [12.8, 1.4, 1.4, fore, hand, .5]], 1);
    box(hand, .2, 0, -.4, 3.7, 3.8, 3, 4);
    tube(sign * 5, [[12.4, 2.6, 2.7, thigh, thigh, 1], [8, 2.3, 2.4, thigh, shin, .8],
      [7, 2.5, 2.5, thigh, shin, .5], [6, 2.2, 2.2, thigh, shin, .2],
      [1.7, 1.9, 2, shin, shin, 1]], 1);
    box(thigh + 2, 1.3, 0, .5, 8.2, 5.3, 3, 4);
  }
  // 高精度像素下可辨识的黄铜扣、护甲接缝、帽带和靴头，沿用原有材质。
  frontDetail(3, 7.02, 0, 1.1, 2.6, 2.2, 6);
  frontDetail(3, 7.02, -4.4, -.7, .55, 5.2, 1);
  frontDetail(3, 7.02, 4.4, -.7, .55, 5.2, 1);
  frontDetail(1, 6.3, 0, 3, 2.7, 1.4, 6);
  frontDetail(5, 5.84, 0, 6.5, 10.8, .65, 4);
  frontDetail(5, 5.9, 0, 6.5, 1.3, 1.1, 6);
  frontDetail(16, 5.45, 0, .55, 4.2, 1.1, 1);
  frontDetail(19, 5.45, 0, .55, 4.2, 1.1, 1);
  // 剑的几何保持在手骨子级网格末尾，渲染层可按攻击状态整段显隐。
  weaponTriangleStart = materials.length;
  box(20, 0, 0, 0, 5.8, 2.6, 2.6, 4);
  box(20, 3.8, 0, 0, 2, 8.2, 2.4, 6);
  box(20, 13.8, 0, 0, 18, 2.7, 2.1, 5);
  var tip = vertex(bind[20 * 12 + 3] + 25, bind[20 * 12 + 7], bind[20 * 12 + 11], 20);
  var ring = vertices.length;
  vertex(bind[20 * 12 + 3] + 22.8, -1.35 + bind[20 * 12 + 7], bind[20 * 12 + 11], 20);
  vertex(bind[20 * 12 + 3] + 22.8, bind[20 * 12 + 7], bind[20 * 12 + 11] + 1.05, 20);
  vertex(bind[20 * 12 + 3] + 22.8, 1.35 + bind[20 * 12 + 7], bind[20 * 12 + 11], 20);
  vertex(bind[20 * 12 + 3] + 22.8, bind[20 * 12 + 7], bind[20 * 12 + 11] - 1.05, 20);
  for (j = 0; j < 4; j++) triangle(ring + j, tip, ring + (j + 1) % 4, 5);
  weaponTriangleEnd = materials.length;

  // 两份局部坐标就是 inverseBind * bindVertex；运行期只做两次刚体变换加权。
  aLocal = new Float64Array(vertices.length * 3); bLocal = new Float64Array(vertices.length * 3);
  aBone = new Uint8Array(vertices.length); bBone = new Uint8Array(vertices.length); weights = new Float64Array(vertices.length);
  for (n = 0; n < vertices.length; n++) {
    var v = vertices[n]; aBone[n] = v[3]; bBone[n] = v[4]; weights[n] = v[5];
    for (var influence = 0; influence < 2; influence++) {
      var bone = influence ? v[4] : v[3], o = bone * 12, out = influence ? bLocal : aLocal;
      var dx = v[0] - bind[o + 3], dy = v[1] - bind[o + 7], dz = v[2] - bind[o + 11];
      for (var axis = 0; axis < 3; axis++) out[n * 3 + axis] = bind[o + axis] * dx + bind[o + 4 + axis] * dy + bind[o + 8 + axis] * dz;
    }
  }
  indices = new Uint16Array(triangles); materialIds = new Uint8Array(materials);
  var VERTICES = vertices.length, TRIANGLES = materials.length, BLENDED = 0;
  for (n = 0; n < VERTICES; n++) if (aBone[n] !== bBone[n] && weights[n] > 0 && weights[n] < 1) BLENDED++;
  vertices = triangles = materials = null;
  function makePose() {
    return { player: null, world: null, matrices: new Float64Array(COUNT * 12), positions: new Float64Array(VERTICES * 3),
      rotations: new Float64Array(COUNT * 3), capePose: new Float64Array(7), indices: indices, materials: materialIds,
      weaponTriangleStart: weaponTriangleStart, weaponTriangleEnd: weaponTriangleEnd, weaponVisible: false,
      move: 0, run: 0, air: 0, turn: 0, land: 0, attack: 0, hit: 0, time: 0, yaw: 0, x: 0, y: 0, z: 0 };
  }
  var active = makePose(), preview = makePose();
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function yawOf(p) { return Math.round(Math.atan2(p.dirY || 0, p.dirX === undefined ? 1 : p.dirX) / (Math.PI / 4)) * Math.PI / 4; }
  function angleDelta(a, b) { return Math.atan2(Math.sin(b - a), Math.cos(b - a)); }
  function set(r, bone, x, y, z) { var k = bone * 3; r[k] = x; r[k + 1] = y; r[k + 2] = z; }
  function leg(r, thigh, stride, move, air, rootBob) {
    var x = stride * 3.8 * move + air * 1.4, lift = Math.max(0, stride) * 2.3 * move + air * 3.2;
    var down = 11.5 + rootBob - lift, distance = clamp(Math.hypot(x, down), 2, 11.5 * .997);
    var hip = Math.atan2(-x, down) - Math.acos(clamp((36 + distance * distance - 30.25) / (12 * distance), -1, 1));
    var knee = Math.PI - Math.acos(clamp((36 + 30.25 - distance * distance) / 66, -1, 1));
    set(r, thigh, 0, hip, 0); set(r, thigh + 1, 0, knee, 0); set(r, thigh + 2, 0, -hip - knee, 0);
  }
  function evaluate(s, p, time) {
    var r = s.rotations, yaw = yawOf(p), phase = p.walkPhase || 0;
    s.weaponVisible = p.attacking > 0;
    var stride = Math.sin(phase), breath = Math.sin(time * 1.8) * .07;
    var bob = Math.abs(stride) * .8 * s.move * (1 - s.air) - s.land * .8;
    var attackPhase = p.attacking > 0 ? clamp(1 - p.attacking / .19, 0, 1) : 1;
    var recoil = Math.sin(attackPhase * Math.PI) * s.attack;
    r.fill(0);
    set(r, 0, 0, 0, yaw);
    set(r, 2, 0, .045 * s.move + .045 * s.run - .07 * s.hit, -.06 * stride * s.move);
    set(r, 3, .025 * stride * s.move, .035 * s.run, -.13 * s.turn + recoil * .16);
    set(r, 4, 0, -.025 * s.move, .06 * s.turn - recoil * .08);
    set(r, 5, 0, -.025 * s.run, .035 * s.turn);
    leg(r, 14, stride, s.move, s.air, bob); leg(r, 17, -stride, s.move, s.air, bob);
    set(r, 6, 0, 0, .035 * s.turn); set(r, 10, 0, 0, -.035 * s.turn);
    set(r, 7, .10 + s.run * .06, stride * (.32 + .13 * s.run) * s.move, .035);
    set(r, 8, 0, -.16 - .25 * s.run - Math.max(0, -stride) * .16 * s.move, 0);
    set(r, 9, 0, .06, 0);
    set(r, 11, -.10 - s.run * .06, -stride * .27 * s.move - recoil * .65, -.035 - recoil * .18);
    set(r, 12, 0, -.2 - s.run * .15 - recoil * .3, 0);
    set(r, 13, 0, .08, 0);
    set(r, 20, 0, 0, -.55 + s.attack * (-.7 + attackPhase * 2.4));
    for (var bone = 0; bone < COUNT; bone++) {
      var b = bones[bone], k = bone * 3;
      compose(s.matrices, bone, b[1], bone ? b[2] : p.x, bone ? b[3] : p.y,
        bone ? b[4] : (p.z || 0) + bob + breath, r[k], r[k + 1], r[k + 2]);
    }
    for (var i = 0; i < VERTICES; i++) {
      var k = i * 3, a = aBone[i] * 12, b = bBone[i] * 12, w = weights[i], m = s.matrices;
      for (var axis = 0; axis < 3; axis++) {
        var row = axis * 4;
        var va = m[a + row] * aLocal[k] + m[a + row + 1] * aLocal[k + 1] + m[a + row + 2] * aLocal[k + 2] + m[a + row + 3];
        if (w === 1) s.positions[k + axis] = va;
        else {
          var vb = m[b + row] * bLocal[k] + m[b + row + 1] * bLocal[k + 1] + m[b + row + 2] * bLocal[k + 2] + m[b + row + 3];
          s.positions[k + axis] = va * w + vb * (1 - w);
        }
      }
    }
    // 披风网格以 chest 子级 cape 骨骼为挂点，继承脊柱/胸腔的完整空间变换。
    var m = s.matrices, o = 21 * 12, cape = s.capePose;
    cape[0] = m[o + 3]; cape[1] = m[o + 7]; cape[2] = m[o + 11];
    cape[3] = Math.atan2(m[o + 4], m[o]); cape[4] = Math.asin(clamp(-m[o + 8], -1, 1));
    cape[5] = Math.atan2(m[o + 9], m[o + 10]); cape[6] = p.z || 0;
    s.x = p.x; s.y = p.y; s.z = p.z || 0; s.yaw = yaw;
  }
  function sample(p) {
    if (!p || !isFinite(p.x + p.y + (p.z || 0))) return null;
    if (active.player === p && active.x === p.x && active.y === p.y && active.z === (p.z || 0) && active.yaw === yawOf(p)) return active;
    preview.move = Math.hypot(p.vx || 0, p.vy || 0) > 1 ? 1 : 0;
    preview.run = 0; preview.air = p.grounded === false ? 1 : 0; preview.turn = preview.land = preview.hit = 0;
    preview.attack = p.attacking > 0 ? 1 : 0;
    evaluate(preview, p, 0); return preview;
  }
  G.PlayerRig = {
    update: function (game, dt) {
      if (!game || game.state !== 'playing' || !game.player || !(dt > 0) || !isFinite(dt)) return;
      var p = game.player, s = active, frame = Math.min(.05, dt), yaw = yawOf(p);
      if (!isFinite(p.x + p.y + (p.z || 0))) return;
      if (s.player !== p || s.world !== game.world || game.time < s.time || Math.hypot(p.x - s.x, p.y - s.y) > 64) {
        s.player = p; s.world = game.world; s.move = s.run = s.turn = s.land = s.attack = s.hit = 0;
        s.air = p.grounded === false ? 1 : 0; s.yaw = yaw;
      }
      var speed = Math.hypot(p.vx || 0, p.vy || 0), response = 1 - Math.exp(-14 * frame);
      s.move += ((speed > 1 ? 1 : 0) - s.move) * response;
      s.run += (clamp((speed / (p.speed || 140) - 1) / (G.Movement ? G.Movement.runMultiplier - 1 : 200 / 140 - 1), 0, 1) - s.run) * response;
      s.air += ((p.grounded === false ? 1 : 0) - s.air) * response;
      s.turn += (clamp(angleDelta(s.yaw, yaw) / frame / 12, -1, 1) - s.turn) * (1 - Math.exp(-10 * frame));
      s.attack += ((p.attacking > 0 ? 1 : 0) - s.attack) * (1 - Math.exp(-28 * frame));
      s.hit += ((p.hurtFlash > 0 ? 1 : 0) - s.hit) * response;
      s.land = Math.max(s.land * Math.exp(-14 * frame), p.justLanded ? Math.min(.65, (p.landImpact || 0) / 400) : 0);
      s.time = isFinite(game.time) ? game.time : s.time + frame;
      evaluate(s, p, s.time);
    },
    sample: sample,
    capePose: function (p) { var s = sample(p); return s && s.capePose; },
    joint: function (p, name) {
      var s = sample(p), bone = lookup[name];
      if (!s || bone === undefined) return null;
      var k = bone * 12;
      return { x: s.matrices[k + 3], y: s.matrices[k + 7], z: s.matrices[k + 11] };
    },
    hierarchy: function () { return bones.map(function (b) { return { name: b[0], parent: b[1] < 0 ? null : bones[b[1]][0], offset: b.slice(2) }; }); },
    stats: function () { return { bones: COUNT, vertices: VERTICES, triangles: TRIANGLES, maxInfluences: 2,
      blendedVertices: BLENDED, weaponTriangles: weaponTriangleEnd - weaponTriangleStart }; },
    reset: function () { active.player = null; }
  };
})(window);
