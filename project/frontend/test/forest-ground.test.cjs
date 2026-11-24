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
  c.G.Story = { define() {}, test: () => false }; c.G.Views = {};
  vm.runInContext(read('map-data'), c); vm.runInContext(read('views/scene'), c);
  const materials = [], triangles = [], camera = { x: 528, y: 400 }; let quality = 2;
  const scene = c.G.Views.scene;
  scene.init({ WALL_H: 46, torch: { reset() {}, count: () => 0 },
    planeYSpan: () => ({ lo: 0, hi: 4096 }), rowXSpan: () => true, rowSpan: () => ({ lo: 0, hi: 4096 }),
    camera: () => camera, qualityLevel: () => quality, face() {}, flatQuad() {}, torchSpot: () => null, wallFade: () => 1,
    tri: (...args) => triangles.push(args), stoneTile: (...args) => materials.push(args) });
  vm.runInContext('Math.random=()=>{throw Error("forest ground consumed gameplay randomness");};', c);
  return { c, scene, camera, materials, triangles, set quality(v) { quality = v; }, draw(w) {
    materials.length = triangles.length = 0; scene.drawWorld(w); return scene.grassStats();
  } };
}

function grassWorld(blocked) {
  const W = 32, H = 56, grid = new Uint8Array(W * H), terrainGrid = new Uint8Array(W * H).fill(1);
  if (blocked) for (let y = 0; y < H; y++) for (let x = 16; x < W; x++) grid[y * W + x] = 2;
  return { W, H, floor: 1, seed: 4093, outdoors: true, grid, terrainGrid, isWall: () => false,
    props: [], markers: {}, decor: [], blocks: [] };
}

function tile(r, x, y) { return r.materials.find(a => a[0] === x * 32 && a[1] === y * 32); }
function ratios(r, w, y) {
  r.draw(w); const blocked = [14, 15, 16, 17].map(x => tile(r, x, y)[3]);
  r.draw(grassWorld(false)); return blocked.map((value, i) => value / tile(r, 14 + i, y)[3]);
}

test('blocked forest grass darkens gradually across its edge in both detailed and fallback terrain', () => {
  const r = runtime(), world = grassWorld(true);
  for (const y of [5, 45]) {
    const shade = ratios(r, world, y);
    assert.equal(shade[0], 1, 'ordinary grass away from root thickets stays unchanged');
    assert.ok(shade[1] >= .95 && shade[1] <= .96, 'walkable shoulder has only a light blended transition');
    assert.ok(shade[2] >= .85 && shade[2] <= .88, 'first blocked tile is softer than deep thicket');
    assert.ok(shade[3] >= .80 && shade[3] <= .84, 'deep thicket is 16–20 percent darker');
    assert.ok(shade[0] > shade[1] && shade[1] > shade[2] && shade[2] > shade[3]);
  }
});

test('non-grass solid terrain and ordinary courtyard ground retain their colors and tuft geometry', () => {
  const r = runtime(), court = r.c.G.Map.build('ch1.courtyard');
  r.draw(court);
  const original = r.materials.map(a => a.slice(0, 6)), geometry = JSON.stringify(r.scene.grassDistribution());
  const grid = new Uint8Array(court.grid);
  for (let i = 0; i < grid.length; i++) if (court.terrainGrid[i] !== 1 && grid[i] === 0) grid[i] = 2;
  r.draw(Object.assign(Object.create(Object.getPrototypeOf(court)), court, { grid }));
  assert.deepEqual(r.materials.map(a => a.slice(0, 6)), original);
  assert.equal(JSON.stringify(r.scene.grassDistribution()), geometry);
  const outdoor = grassWorld(true); outdoor.outdoors = false;
  r.draw(outdoor); const colors = r.materials.map(a => a.slice(0, 6));
  const indoor = grassWorld(false); indoor.outdoors = false; r.draw(indoor);
  assert.deepEqual(r.materials.map(a => a.slice(0, 6)), colors, 'indoor materials do not opt in');
});

test('denser forest grass stays within the original geometry and memory budgets without changing map data', () => {
  const r = runtime(), forest = r.c.G.Map.build('ch1.forest'), original = JSON.stringify(forest);
  r.draw(forest); const distribution = JSON.stringify(r.scene.grassDistribution()), initial = r.scene.grassStats();
  for (const quality of [2, 1, 0]) {
    r.quality = quality;
    for (const y of [400, 850, 1700]) {
      r.camera.y = y;
      const stats = r.draw(forest);
      assert.ok(stats.triangles <= [360, 720, 1200][quality]);
      assert.ok(stats.tufts <= 2048 && stats.bytes <= 262144);
      assert.equal(stats.builds, initial.builds);
      assert.equal(JSON.stringify(r.scene.grassDistribution()), distribution);
      assert.ok(r.triangles.every(a => a.every(Number.isFinite)));
    }
  }
  assert.equal(JSON.stringify(forest), original, 'terrain, collision and save inputs are not mutated');
});
