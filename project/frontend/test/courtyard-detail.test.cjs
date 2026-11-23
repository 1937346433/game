'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime() {
  const c = vm.createContext({ console }); c.window = c;
  for (const name of ['core', 'views/props']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', name + '.js'), 'utf8'), c);
  }
  const calls = [], camera = { x: 160, y: 160 }, props = c.G.Views.props;
  const init = props.init; let ghost = false;
  props.init = port => init({ ...port, camera: () => camera, coverDrawing: () => ghost,
    tri: (...args) => calls.push({ name: 'tri', args }),
    castShadow: (...args) => calls.push({ name: 'castShadow', args }),
    shadowDisc: (...args) => calls.push({ name: 'shadowDisc', args }) });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/render3d.js'), 'utf8'), c);
  vm.runInContext('Math.random=()=>{throw Error("model consumed gameplay randomness");};', c);
  return { props, camera, set ghost(value) { ghost = value; },
    draw(p) { calls.length = 0; props.drawProp(p, 7); return calls.slice(); } };
}
const kinds = ['tree', 'bush', 'well', 'bench'];
function prop(kind, extra = {}) {
  return Object.freeze({ kind, x: 160, y: 160, tw: 1.6, th: 1.3, rot: 0, solidNow: true, lit: false, ...extra });
}

test('courtyard models have finite stable geometry and retain their input dimensions and material colors', () => {
  const r = runtime(), budgets = { tree: 950, bush: 520, well: 2350, bench: 1100 };
  for (const kind of kinds) for (const rot of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
    const p = prop(kind, { rot }), before = JSON.stringify(p), calls = r.draw(p);
    assert.deepEqual(r.draw(p), calls, kind + ': stable geometry across repeated frames');
    assert.equal(JSON.stringify(p), before);
    const triangles = calls.filter(c => c.name === 'tri'), size = r.props.propSize(p);
    assert.ok(triangles.length > 100 && triangles.length <= budgets[kind], kind + ': bounded useful geometry');
    assert.ok(new Set(triangles.map(c => c.args.slice(3, 6).join(','))).size > 8, kind + ': distinct material and wear tones');
    for (const { args } of triangles) {
      assert.ok(args.every(Number.isFinite));
      assert.ok(Math.abs(Math.hypot(...args.slice(0, 3)) - 1) < 1e-6, 'unit lighting normals');
      for (let at = 6; at < 15; at += 3) {
        const dx = args[at] - p.x, dy = args[at + 1] - p.y;
        const lx = dx * Math.cos(rot) + dy * Math.sin(rot), ly = -dx * Math.sin(rot) + dy * Math.cos(rot);
        assert.ok(Math.abs(lx) <= size.sx * .58 + .001 && Math.abs(ly) <= size.sy * .58 + .001, kind + ': original visual footprint');
        assert.ok(args[at + 2] >= -size.h * .03 && args[at + 2] <= size.h * 1.14, kind + ': original height range');
      }
    }
  }
});

test('normals follow rotated and nonuniformly resized courtyard models', () => {
  const r = runtime();
  for (const kind of kinds) for (const [tw, th, h] of [[.9, 2.1, 48], [2.4, .65, 17]]) {
    const triangles = r.draw(prop(kind, { tw, th, h, rot: .73 })).filter(c => c.name === 'tri');
    for (const { args: a } of triangles) {
      const u = [a[9] - a[6], a[10] - a[7], a[11] - a[8]], v = [a[12] - a[6], a[13] - a[7], a[14] - a[8]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const length = Math.hypot(...n);
      assert.ok(length > 1e-8, kind + ': no degenerate transformed faces');
      assert.ok((a[0] * n[0] + a[1] * n[1] + a[2] * n[2]) / length > .99999,
        kind + ': lighting follows the actual transformed surface');
    }
  }
});

test('folded foliage exposes its lighter surface upward and keeps the darker reverse', () => {
  const r = runtime();
  for (const kind of ['tree', 'bush']) {
    const surfaces = new Map();
    for (const { args } of r.draw(prop(kind)).filter(c => c.name === 'tri')) {
      const key = [args.slice(6, 9), args.slice(9, 12), args.slice(12, 15)]
        .map(v => v.join(',')).sort().join('|');
      const faces = surfaces.get(key) || [];
      faces.push(args); surfaces.set(key, faces);
    }
    const leaves = [...surfaces.values()].filter(faces => faces.length === 2 && faces[0][2] * faces[1][2] < 0);
    assert.ok(leaves.length > 0, kind + ': actual double-sided foliage');
    for (const pair of leaves) {
      const top = pair.find(a => a[2] > 0), bottom = pair.find(a => a[2] < 0);
      for (let channel = 3; channel < 6; channel++) {
        assert.ok(top[channel] > bottom[channel], kind + ': bright leaf tops must not face the ground');
      }
    }
  }
});

test('cover redraw includes every courtyard model detail and submits no duplicate shadows', () => {
  const r = runtime();
  for (const kind of kinds) {
    const p = prop(kind); r.ghost = false;
    const opaque = r.draw(p);
    assert.equal(opaque.filter(c => c.name === 'castShadow').length, 1);
    assert.equal(opaque.filter(c => c.name === 'shadowDisc').length, 1);
    r.ghost = true;
    assert.deepEqual(r.draw(p), opaque.filter(c => c.name === 'tri'), kind + ': cover transparency preserves details');
  }
});

test('distant models retain their structural silhouette while fine detail and mesh memory stay bounded', () => {
  const r = runtime();
  for (const kind of kinds) {
    r.camera.x = 160;
    const near = r.draw(prop(kind)).filter(c => c.name === 'tri');
    r.camera.x = 510;
    const far = r.draw(prop(kind)).filter(c => c.name === 'tri');
    assert.ok(far.length > 80 && far.length < near.length, kind + ': only small surface detail is culled');
  }
  r.camera.x = 160;
  for (let i = 0; i < 80; i++) for (const kind of ['tree', 'bush']) r.draw(prop(kind, { x: 120 + i * 4 }));
  const stats = r.props.courtyardModelStats();
  assert.ok(stats.models <= stats.maxModels && stats.maxModels === 10);
  assert.ok(stats.bytes <= 320 * 1024, 'fixed model cache, independent of map count');
  const before = JSON.stringify(stats);
  for (const kind of kinds) for (let i = 0; i < 8; i++) r.draw(prop(kind));
  assert.equal(JSON.stringify(r.props.courtyardModelStats()), before, 'subsequent frames reuse model buffers');
});

test('well geometry leaves a real opening with its water surface below the rim', () => {
  const r = runtime(), p = prop('well'), size = r.props.propSize(p);
  const triangles = r.draw(p).filter(c => c.name === 'tri');
  function containsCenter(a) {
    const x0 = a[6] - p.x, y0 = a[7] - p.y, x1 = a[9] - p.x, y1 = a[10] - p.y, x2 = a[12] - p.x, y2 = a[13] - p.y;
    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (Math.abs(area) < 1e-7) return false;
    const b0 = (x1 * y2 - y1 * x2) / area, b1 = (x2 * y0 - y2 * x0) / area, b2 = (x0 * y1 - y0 * x1) / area;
    return Math.min(b0, b1, b2) >= -1e-6;
  }
  const covering = triangles.filter(c => containsCenter(c.args));
  assert.ok(covering.length > 0, 'the bottom and water remain modeled');
  assert.ok(covering.every(c => Math.max(c.args[8], c.args[11], c.args[14]) < size.h * .2),
    'no masonry or cap bridges the central opening');
});
