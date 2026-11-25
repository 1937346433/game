/* ============================================================
   cape.js —— 仅服务外观的轻量布料，不反作用于玩家/世界碰撞。
   4 列 × 5 行 Verlet 质点；肩线固定，结构/剪切/弯曲距离约束。
   静止形状按立绘：肩线宽 11.2、垂到小腿中段（长 19），下摆展开到 18.4 宽。
   固定 120 Hz、4 次约束迭代；最多补 6 个子步，渲染只插值。
   ============================================================ */
(function (window) {
  'use strict';
  var G = window.G;
  if (!G) return;

  var COLS = 4, ROWS = 5, COUNT = COLS * ROWS;
  var STEP = 1 / 120, MAX_STEPS = 6, ITERATIONS = 4;
  var GRAVITY = 900, DAMPING = Math.exp(-1.35 * STEP);
  // 肩线到后背的距离、肩线半宽、垂长，以及下摆相对肩线的后移和加宽。
  var BACK = 3.7, HALF_WIDTH = 5.6, LENGTH = 19, SWEEP = 2.4, FLARE = 3.6;
  // 背部保护面：披风不会穿进躯干、下摆外衣和靴筒（它们最靠后的面在 x = -3.5）。
  // 肩线必须落在保护面之后（BACK > -GUARD_X），长度约束把质点拉回肩线时才不会越过它。
  var GUARD_X = -3.6, GUARD_HALF = 6.4, GUARD_DEPTH = -19.5;
  var TILT = 55 * Math.PI / 180, SIN_TILT = Math.sin(TILT), COS_TILT = Math.cos(TILT);
  var rest = new Float64Array(COUNT * 3), lengths = new Float64Array(COUNT);
  var links = [], fallback = new Float64Array(COUNT * 3), renderPose = new Float64Array(7);
  var rotation = new Float64Array(9), state = null;
  function basisOf(pose) {
    var cz = Math.cos(pose[3]), sz = Math.sin(pose[3]), cy = Math.cos(pose[4]), sy = Math.sin(pose[4]);
    var cx = Math.cos(pose[5]), sx = Math.sin(pose[5]), b = rotation;
    b[0] = cz * cy; b[1] = cz * sy * sx - sz * cx; b[2] = cz * sy * cx + sz * sx;
    b[3] = sz * cy; b[4] = sz * sy * sx + cz * cx; b[5] = sz * sy * cx - cz * sx;
    b[6] = -sy; b[7] = cy * sx; b[8] = cy * cx;
    return b;
  }

  function link(a, b, stiffness) {
    var dx = rest[a * 3] - rest[b * 3], dy = rest[a * 3 + 1] - rest[b * 3 + 1];
    var dz = rest[a * 3 + 2] - rest[b * 3 + 2];
    links.push({ a: a * 3, b: b * 3, length: Math.sqrt(dx * dx + dy * dy + dz * dz),
      wa: a < COLS ? 0 : 1, wb: b < COLS ? 0 : 1, stiffness: stiffness });
  }
  for (var row = 0; row < ROWS; row++) {
    for (var col = 0; col < COLS; col++) {
      var i = row * COLS + col, k = i * 3, t = row / (ROWS - 1);
      rest[k] = -BACK - SWEEP * t + (col % 2 ? .45 : -.45) * t;
      rest[k + 1] = (col / (COLS - 1) * 2 - 1) * (HALF_WIDTH + FLARE * t);
      // 网格顶边与 chest 子级 cape 骨骼原点对齐；capePose 使用该骨骼的完整世界变换。
      rest[k + 2] = -LENGTH * t;
      var root = col * 3, dx = rest[k] - rest[root], dy = rest[k + 1] - rest[root + 1];
      lengths[i] = Math.sqrt(dx * dx + dy * dy + LENGTH * LENGTH * t * t);
    }
  }
  for (row = 0; row < ROWS; row++) {
    for (col = 0; col < COLS; col++) {
      i = row * COLS + col;
      if (col + 1 < COLS) link(i, i + 1, 1);
      if (row + 1 < ROWS) link(i, i + COLS, 1);
      if (row + 1 < ROWS && col + 1 < COLS) {
        link(i, i + COLS + 1, .8); link(i + 1, i + COLS, .8);
      }
      if (row + 2 < ROWS) link(i, i + COLS * 2, .3);
      if (col + 2 < COLS) link(i, i + 2, .25);
    }
  }

  function angleDelta(a, b) {
    var d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  }
  function poseOf(p, out) {
    var rig = G.PlayerRig && G.PlayerRig.capePose(p);
    if (rig) { out.set(rig); return isFinite(out[0] + out[1] + out[2] + out[3] + out[4] + out[5] + out[6]); }
    var moving = p.grounded !== false && p.vx * p.vx + p.vy * p.vy > 1;
    var bob = moving ? Math.abs(Math.sin(p.walkPhase || 0)) * 1.2 : 0;
    out[0] = p.x; out[1] = p.y; out[2] = (p.z || 0) + 29.8 + bob;
    out[3] = Math.round(Math.atan2(p.dirY, p.dirX) / (Math.PI / 4)) * (Math.PI / 4);
    out[4] = out[5] = 0; out[6] = p.z || 0;
    return isFinite(out[0] + out[1] + out[2] + out[3] + out[4] + out[5] + out[6]);
  }
  function transform(out, pose) {
    var b = basisOf(pose);
    for (var k = 0; k < rest.length; k += 3) {
      var x = rest[k], y = rest[k + 1], z = rest[k + 2];
      out[k] = pose[0] + b[0] * x + b[1] * y + b[2] * z;
      out[k + 1] = pose[1] + b[3] * x + b[4] * y + b[5] * z;
      out[k + 2] = pose[2] + b[6] * x + b[7] * y + b[8] * z;
    }
  }
  function create(game, pose) {
    var s = { player: game.player, world: game.world, pose: new Float64Array(pose),
      simPose: new Float64Array(pose), points: new Float64Array(COUNT * 3),
      previous: new Float64Array(COUNT * 3), renderPrevious: new Float64Array(COUNT * 3),
      display: new Float64Array(COUNT * 3), accumulator: 0, clock: 0, steps: 0, time: game.time };
    transform(s.points, pose); s.previous.set(s.points); s.renderPrevious.set(s.points);
    return s;
  }
  function pin(points, pose) {
    var b = basisOf(pose);
    for (var k = 0; k < COLS * 3; k += 3) {
      var x = rest[k], y = rest[k + 1], z = rest[k + 2];
      points[k] = pose[0] + b[0] * x + b[1] * y + b[2] * z;
      points[k + 1] = pose[1] + b[3] * x + b[4] * y + b[5] * z;
      points[k + 2] = pose[2] + b[6] * x + b[7] * y + b[8] * z;
    }
  }
  function limits(points, pose) {
    var b = basisOf(pose);
    for (var i = COLS; i < COUNT; i++) {
      var k = i * 3, root = i % COLS * 3, length = lengths[i];
      // 转入胸背骨骼局部空间，披风锥体随身体俯仰/转身，而非只在世界竖直面摆动。
      var dx = points[k] - pose[0], dy = points[k + 1] - pose[1], dz = points[k + 2] - pose[2];
      var lx = b[0] * dx + b[3] * dy + b[6] * dz;
      var ly = b[1] * dx + b[4] * dy + b[7] * dz;
      var lz = b[2] * dx + b[5] * dy + b[8] * dz;
      // 背部保护面只约束披风，不推开角色；下摆可在腿后自由回摆。
      if (lz > GUARD_DEPTH && Math.abs(ly) < GUARD_HALF && lx > GUARD_X) lx = GUARD_X;
      var rx = lx - rest[root], ry = ly - rest[root + 1], rz = lz - rest[root + 2];
      var radial = Math.sqrt(rx * rx + ry * ry), maxRadial = length * SIN_TILT;
      if (radial > maxRadial) { rx *= maxRadial / radial; ry *= maxRadial / radial; }
      rz = Math.max(-length * 1.025, Math.min(-length * COS_TILT, rz));
      var distance = Math.sqrt(rx * rx + ry * ry + rz * rz);
      if (distance > length * 1.025) {
        var scale = length * 1.025 / distance; rx *= scale; ry *= scale; rz *= scale;
      }
      lx = rest[root] + rx; ly = rest[root + 1] + ry; lz = rest[root + 2] + rz;
      // 径向投影会轻微改变 ly；再检查一次，避免刚好进入躯干侧面。
      if (lz > GUARD_DEPTH && Math.abs(ly) < GUARD_HALF && lx > GUARD_X) {
        lx = GUARD_X; rx = lx - rest[root]; ry = ly - rest[root + 1]; rz = lz - rest[root + 2];
        distance = Math.sqrt(rx * rx + ry * ry + rz * rz);
        if (distance > length * 1.025) {
          scale = length * 1.025 / distance; rx *= scale; ry *= scale; rz *= scale;
        }
        lx = rest[root] + rx; ly = rest[root + 1] + ry; lz = rest[root + 2] + rz;
      }
      points[k] = pose[0] + b[0] * lx + b[1] * ly + b[2] * lz;
      points[k + 1] = pose[1] + b[3] * lx + b[4] * ly + b[5] * lz;
      points[k + 2] = pose[2] + b[6] * lx + b[7] * ly + b[8] * lz;
    }
  }
  function simulate(s, pose, vx, vy, vz) {
    var a = s.points, prev = s.previous, h2 = STEP * STEP, basis = basisOf(pose);
    var speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
    var airflow = Math.min(1, speed / (G.Movement ? G.Movement.runSpeed : 200));
    var dragX = -vx * speed * .0022, dragY = -vy * speed * .0022, dragZ = -vz * speed * .0022;
    s.renderPrevious.set(a); s.clock += STEP;
    for (var i = COLS; i < COUNT; i++) {
      var k = i * 3, row = (i / COLS) | 0, col = i % COLS;
      var x = a[k], y = a[k + 1], z = a[k + 2];
      var rx = rest[k], ry = rest[k + 1], rz = rest[k + 2];
      var targetX = pose[0] + basis[0] * rx + basis[1] * ry + basis[2] * rz;
      var targetY = pose[1] + basis[3] * rx + basis[4] * ry + basis[5] * rz;
      var targetZ = pose[2] + basis[6] * rx + basis[7] * ry + basis[8] * rz;
      // 主运动来自惯性/重力。微弱气流仅在移动时扰动布面，静止不永动。
      var flutter = Math.sin(s.clock * 7 - row * .85 + col * 1.1) * 22 * airflow * row / (ROWS - 1);
      a[k] += (x - prev[k]) * DAMPING + (dragX + (targetX - x) * 8 + basis[1] * flutter) * h2;
      a[k + 1] += (y - prev[k + 1]) * DAMPING + (dragY + (targetY - y) * 8 + basis[4] * flutter) * h2;
      a[k + 2] += (z - prev[k + 2]) * DAMPING + (dragZ + (targetZ - z) * 8 - GRAVITY) * h2;
      prev[k] = x; prev[k + 1] = y; prev[k + 2] = z;
    }
    pin(a, pose);
    for (var iteration = 0; iteration < ITERATIONS; iteration++) {
      for (var n = 0; n < links.length; n++) {
        var edge = links[n], ia = edge.a, ib = edge.b, weight = edge.wa + edge.wb;
        if (!weight) continue;
        var dx = a[ib] - a[ia], dy = a[ib + 1] - a[ia + 1], dz = a[ib + 2] - a[ia + 2];
        var distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (distance < .00001) continue;
        var correction = (distance - edge.length) / distance * edge.stiffness / weight;
        a[ia] += dx * correction * edge.wa; a[ia + 1] += dy * correction * edge.wa;
        a[ia + 2] += dz * correction * edge.wa;
        a[ib] -= dx * correction * edge.wb; a[ib + 1] -= dy * correction * edge.wb;
        a[ib + 2] -= dz * correction * edge.wb;
      }
      limits(a, pose);
    }
  }

  G.Cape = {
    update: function (game, dt) {
      if (state) state.steps = 0;
      if (!game || game.state !== 'playing' || !game.player || !(dt > 0) || !isFinite(dt)) return;
      if (!poseOf(game.player, renderPose)) return;
      if (!state || state.player !== game.player || state.world !== game.world || game.time < state.time ||
          Math.hypot(renderPose[0] - state.pose[0], renderPose[1] - state.pose[1], renderPose[2] - state.pose[2]) > 64) {
        state = create(game, renderPose);
        return;
      }
      var s = state, frame = Math.min(.05, dt), before = s.accumulator;
      var vx = (renderPose[0] - s.pose[0]) / frame, vy = (renderPose[1] - s.pose[1]) / frame;
      var vz = (renderPose[2] - s.pose[2]) / frame, speed = Math.hypot(vx, vy, vz);
      if (speed > 700) { vx *= 700 / speed; vy *= 700 / speed; vz *= 700 / speed; }
      var yawTurn = angleDelta(s.pose[3], renderPose[3]);
      var rollTurn = angleDelta(s.pose[5], renderPose[5]);
      s.accumulator += frame;
      while (s.accumulator + 1e-10 >= STEP && s.steps < MAX_STEPS) {
        var t = Math.min(1, (STEP - before + s.steps * STEP) / frame);
        for (var axis = 0; axis < 3; axis++) s.simPose[axis] = s.pose[axis] + (renderPose[axis] - s.pose[axis]) * t;
        s.simPose[3] = s.pose[3] + yawTurn * t;
        s.simPose[4] = s.pose[4] + (renderPose[4] - s.pose[4]) * t;
        s.simPose[5] = s.pose[5] + rollTurn * t; s.simPose[6] = s.pose[6] + (renderPose[6] - s.pose[6]) * t;
        simulate(s, s.simPose, vx, vy, vz);
        s.accumulator = Math.max(0, s.accumulator - STEP); s.steps++;
      }
      s.pose.set(renderPose); s.time = game.time;
    },
    mesh: function (player) {
      if (!player || !poseOf(player, renderPose)) return null;
      var s = state;
      if (!s || s.player !== player || Math.abs(s.pose[0] - renderPose[0]) > .00001 ||
          Math.abs(s.pose[1] - renderPose[1]) > .00001 || Math.abs(s.pose[2] - renderPose[2]) > .00001 ||
          Math.abs(angleDelta(s.pose[3], renderPose[3])) > .00001 || Math.abs(s.pose[4] - renderPose[4]) > .00001 ||
          Math.abs(angleDelta(s.pose[5], renderPose[5])) > .00001) {
        // 独立模型预览/老测试页面：返回静态垂坠网格，绘制绝不推进物理。
        transform(fallback, renderPose); return fallback;
      }
      var alpha = s.accumulator / STEP;
      for (var k = 0; k < s.points.length; k++) {
        s.display[k] = s.renderPrevious[k] + (s.points[k] - s.renderPrevious[k]) * alpha;
      }
      pin(s.display, renderPose);
      // 插值/转身后的肩线仍贴身，插值结果同样遵守保护面及摆幅锥。
      limits(s.display, renderPose);
      return s.display;
    },
    reset: function () { state = null; },
    stats: function () {
      return { back: BACK, halfWidth: HALF_WIDTH, length: LENGTH, sweep: SWEEP, flare: FLARE,
        guard: { x: GUARD_X, halfWidth: GUARD_HALF, depth: GUARD_DEPTH }, nodes: COUNT, pinned: COLS, constraints: links.length, stepHz: 120,
        iterations: ITERATIONS, maxSubsteps: MAX_STEPS, substeps: state ? state.steps : 0,
        maxTiltDegrees: 55, maxHemOffset: Math.max.apply(null, lengths) * SIN_TILT,
        triangles: (COLS - 1) * (ROWS - 1) * 2, maxTriangleSubmissions: 48 };
    }
  };
})(window);
