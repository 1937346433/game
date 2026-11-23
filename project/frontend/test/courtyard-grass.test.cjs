'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8');

function runtime() {
  const c = vm.createContext({ console }); c.window = c;
  for (const file of ['core', 'world', 'map']) vm.runInContext(read(file), c);
  c.G.Story = { define() {}, test: () => false };
  c.G.Views = {};
  vm.runInContext(read('map-data'), c); vm.runInContext(read('views/scene'), c);
  const triangles = [], materials = [], camera = { x: 528, y: 400 };
  let quality = 2;
  const port = { WALL_H: 46, torch: { reset() {}, count: () => 0 },
    planeYSpan: () => ({ lo: 0, hi: 4096 }), rowXSpan: () => true, rowSpan: () => ({ lo: 0, hi: 4096 }),
    camera: () => camera, qualityLevel: () => quality, face() {}, flatQuad() {}, torchSpot: () => null, wallFade: () => 1,
    tri: (...args) => triangles.push(args), stoneTile: (...args) => materials.push(args) };
  const scene = c.G.Views.scene; scene.init(port);
  const world = c.G.Map.build('ch1.courtyard');
  vm.runInContext('Math.random=()=>{throw Error("grass consumed gameplay randomness");};', c);
  return { c, world, scene, camera, triangles, materials, set quality(v) { quality = v; },
    draw(w = world) { triangles.length = materials.length = 0; scene.drawWorld(w); return scene.grassStats(); } };
}
function records(r) {
  const d = r.scene.grassDistribution(), out = [];
  for (let i = 0; i < d.tufts.length; i += d.stride) out.push(d.tufts.slice(i, i + d.stride));
  return out;
}

test('courtyard grass stays on its terrain and clear of paths, furniture and arrival markers', () => {
  const r = runtime(), before = JSON.stringify(r.world); r.draw();
  assert.equal(JSON.stringify(r.world), before);
  const data = records(r); assert.ok(data.length > 100);
  for (const [x, y, h, width] of data) {
    const tx = Math.floor(x / 32), ty = Math.floor(y / 32);
    assert.equal(r.world.terrainGrid[ty * r.world.W + tx], 1);
    assert.equal(r.world.isWall(tx, ty), false);
    assert.ok(h >= 2 && h <= 10 && width <= 2.9);
    for (const b of r.world.blocks) assert.ok(x <= b.x0 - 2 || x >= b.x1 + 2 || y <= b.y0 - 2 || y >= b.y1 + 2);
    for (const marker of Object.values(r.world.markers)) assert.ok(Math.hypot(x - marker.x, y - marker.y) >= 18);
    assert.ok(Math.hypot(x - r.world.spawn.x, y - r.world.spawn.y) >= 25);
  }
  const d = r.scene.grassDistribution();
  assert.deepEqual(new Set(Array.from(d.zones)), new Set([0, 1, 2, 3]));
  assert.ok(d.counts.every((n, i) => n <= [0, 1, 3, 5][d.zones[i]]));
  assert.ok(data.some(p => p[2] >= 7) && data.some(p => p[2] < 4) && data.some(p => p[2] >= 4 && p[2] < 7));
  assert.ok(data.filter(p => p[2] >= 7).length / data.length <= .07);
});

test('distribution is stable across camera movement, quality, reloads and scene revisits', () => {
  const r = runtime(); r.draw(); const first = JSON.stringify(r.scene.grassDistribution());
  const stats = r.scene.grassStats();
  for (const level of [0, 1, 2]) { r.quality = level; r.camera.x += 10; r.draw(); assert.equal(JSON.stringify(r.scene.grassDistribution()), first); }
  assert.equal(r.scene.grassStats().builds, stats.builds);
  for (let i = 0; i < 6; i++) {
    r.draw(r.c.G.Map.build('ch1.hall')); r.draw(r.c.G.Map.build('ch1.courtyard'));
    assert.equal(JSON.stringify(r.scene.grassDistribution()), first);
    assert.equal(r.scene.grassStats().cachedWorlds, 1);
    assert.ok(r.scene.grassStats().bytes <= 262144);
  }
});

test('low-frequency terrain colors taper toward soil at path edges and have reusable mip levels', () => {
  const r = runtime(); r.draw(); const first = r.materials.slice(); let examined = 0;
  for (const a of first) {
    const [x, y,,,,,, terrain] = a;
    if (!terrain) continue;
    assert.deepEqual(Array.from(terrain, p => p.length), [256, 64, 16]);
    assert.ok(terrain.every(p => p.every(index => index >= 0 && index < 256)));
    const tx = x / 32, ty = y / 32, w = r.world;
    if (w.terrainGrid[ty * w.W + tx] !== 1 || w.isWall(tx - 1, ty) || w.terrainGrid[ty * w.W + tx - 1] !== 0) continue;
    const edge = [], inner = [];
    for (let row = 4; row < 12; row++) { edge.push(terrain[0][row * 16] & 15); inner.push(terrain[0][row * 16 + 8] & 15); }
    if (inner.reduce((a, b) => a + b, 0) > edge.reduce((a, b) => a + b, 0)) examined++;
  }
  assert.ok(examined >= 4, 'several road edges transition from exposed soil to grass');
  r.draw(); first.forEach((a, i) => assert.equal(r.materials[i][7], a[7]));
});

test('all quality budgets include back faces, with correct normals and bounded geometry', () => {
  const r = runtime();
  for (const level of [2, 1, 0]) for (const [x, y] of [[528, 470], [230, 188], [816, 480], [528, 280]]) {
    r.quality = level; r.camera.x = x; r.camera.y = y; const stats = r.draw();
    assert.equal(stats.triangles, r.triangles.length);
    assert.ok(stats.triangles > 0 && stats.triangles <= [360, 720, 1200][level]);
    for (const a of r.triangles) {
      assert.ok(a.every(Number.isFinite)); assert.ok(Math.abs(Math.hypot(...a.slice(0, 3)) - 1) < 1e-6);
      const u = [a[9] - a[6], a[10] - a[7], a[11] - a[8]], v = [a[12] - a[6], a[13] - a[7], a[14] - a[8]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      assert.ok((a[0] * n[0] + a[1] * n[1] + a[2] * n[2]) / Math.hypot(...n) > .99999);
      for (const z of [a[8], a[11], a[14]]) assert.ok(z >= .5399 && z <= 10.54);
    }
  }
  r.camera.x = -1000; r.camera.y = -1000; assert.equal(r.draw().triangles, 0, 'far views retain terrain only');
});

test('large custom maps and repeated frames cannot grow the grass resource pool beyond its cap', () => {
  const r = runtime(), w = { W: 96, H: 96, floor: 1, seed: 301, outdoors: true,
    terrainGrid: new Uint8Array(96 * 96).fill(1), isWall: () => false, props: [], markers: {}, decor: [], blocks: [] };
  for (const level of [2, 1, 0]) { r.quality = level; r.draw(w); }
  const stats = r.scene.grassStats();
  assert.ok(stats.tufts <= 2048); assert.ok(stats.bytes <= 262144);
  for (let i = 0; i < 8; i++) r.draw(w);
  assert.equal(r.scene.grassStats().bytes, stats.bytes); assert.equal(r.scene.grassStats().builds, stats.builds);
});

test('terrain color masks obey actual lighting, object depth, camera pitch and all resolutions', () => {
  let port, pixels;
  const off = { createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData(image) { pixels = new Uint32Array(image.data.buffer); } };
  const c = vm.createContext({ console, performance, document: { createElement: () => ({ getContext: () => off }) } }); c.window = c;
  vm.runInContext(read('core'), c); c.G.Views = { effects: { init: p => { port = p; }, ready: () => false } };
  vm.runInContext(read('render3d'), c); vm.runInContext(read('lights'), c);
  const R = c.G.Render3D, no = () => {}, game = { canvas: { width: 960 },
    ctx: { setTransform: no, save: no, restore: no, drawImage: no }, dpr: 1, world: null, player: null, time: 0 };
  const texture = [new Uint8Array(1024).fill(16), new Uint8Array(256).fill(16), new Uint8Array(64).fill(16)];
  const terrain = [new Uint8Array(256), new Uint8Array(64), new Uint8Array(16)];
  terrain.palette = new Float32Array([.52, .78, .48]);
  const w = { W: 8, H: 8, outdoors: true, light: 1, seed: 1, grid: new Uint8Array(64), props: [], isWall: () => false };
  function clear(mode, pitch, lights = []) {
    R.setQuality(mode); R.render(game, 1 / 60); R.setCamera(112, 112, 0, 160, pitch); c.G.Lights.preview(w, lights);
  }
  function pixel(x, y, z) { const p = R.project(x, y, z); return Math.floor(p.y) * R.SW + Math.floor(p.x); }
  function draw() { port.stoneTile(96, 96, 32, 128, 128, 128, texture, terrain); }
  for (const mode of ['fine', 'balanced', 'performance']) for (const pitch of [.48, .78, 1.12]) {
    clear(mode, pitch); draw(); const dim = pixels[pixel(112, 112, .5)];
    assert.ok(((dim >>> 8) & 255) > (dim & 255), 'grass remains green in ambient light');
    clear(mode, pitch, [{ x: 112, y: 112, z: 24, R: 160, k: 1, r: 1, g: .65, b: .25 }]); draw();
    const lit = pixels[pixel(112, 112, .5)]; assert.ok((lit & 255) > (dim & 255), 'warm light reaches the actual material');
    clear(mode, pitch); port.flatQuad(104, 104, 120, 120, 12, 220, 30, 20);
    const front = pixel(112, 112, 12), raised = pixels[front]; draw(); assert.equal(pixels[front], raised);
    clear(mode, pitch); draw(); assert.equal(pixels[pixel(112, 112, .5)], dim, 'moving/removing light leaves no baked bright patch');
  }
});
