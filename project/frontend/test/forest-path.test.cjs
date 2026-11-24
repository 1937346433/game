'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');

function runtime() {
  const context = vm.createContext({ console, setTimeout, clearTimeout, performance,
    document: { getElementById() { return null; } }, localStorage: { getItem() { return null; }, setItem() {} } });
  context.window = context; context.addEventListener = () => {};
  for (const file of ['core', 'world', 'map', 'story', 'story-data', 'map-data', 'editor-model']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8'), context, { filename: file + '.js' });
  }
  return context;
}
const plain = value => JSON.parse(JSON.stringify(value));
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function clearCircle(world, p, radius) {
  if (world.isSolidAt(p.x, p.y) || world.blocksIn(p.x, p.y)) return false;
  const resolved = world.resolveCircle(p.x, p.y, radius);
  return Math.hypot(resolved.x - p.x, resolved.y - p.y) < .01;
}

// Sample player-centre movement, not just tile adjacency: trees/props and corner
// clearance use exactly the same circle resolver as the actual player.
function flood(world, start, radius) {
  const step = 8, width = world.pixelW / step, height = world.pixelH / step;
  const state = new Int8Array(width * height), points = [];
  const point = (x, y) => ({ x: x * step + step / 2, y: y * step + step / 2 });
  function open(x, y) {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    const index = y * width + x;
    if (!state[index]) state[index] = clearCircle(world, point(x, y), radius) ? 1 : -1;
    return state[index] > 0;
  }
  assert.ok(clearCircle(world, start, radius), 'arrival is collision-free at the true player radius');
  let initial;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const x = Math.floor(start.x / step) + dx, y = Math.floor(start.y / step) + dy;
    if (open(x, y)) initial = [x, y];
  }
  assert.ok(initial, 'arrival has a walkable surrounding sample');
  const queue = [initial]; state[initial[1] * width + initial[0]] = 2;
  for (let at = 0; at < queue.length; at++) {
    const [x, y] = queue[at], p = point(x, y); points.push(p);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, key = ny * width + nx;
      if (!open(nx, ny) || state[key] === 2) continue;
      const q = point(nx, ny);
      if (!clearCircle(world, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, radius)) continue;
      state[key] = 2; queue.push([nx, ny]);
    }
  }
  return points;
}

test('the forest is a valid tall outdoor scene with natural blocking edges and no automatic combat', () => {
  const { G } = runtime(), source = G.Map.source('ch1.forest'), world = G.Map.build('ch1.forest');
  assert.ok(source && world, 'the north forest scene is registered');
  assert.deepEqual(Array.from(G.Map.errors()), []);
  assert.equal(source.tiles.length, 56);
  assert.ok(source.tiles.every(row => row.length === 32), 'rectangular 32 by 56 map including the northern background');
  assert.deepEqual([world.W, world.H, world.pixelW, world.pixelH], [32, 56, 1024, 1792]);
  assert.equal(world.outdoors, true); assert.equal(world.weather, 'after-rain');
  assert.equal(world.gate, false); assert.equal(world.showPortal, false);
  assert.equal(world.spawnDefs.length, 0);
  assert.ok(world.rooms.length > 0, 'region anchors are usable by the common map pipeline');
  const dense = Object.entries(source.legend).find(([, entry]) => entry.solid && !entry.wall && entry.surface === 'grass');
  assert.ok(dense, 'forest edges block with undergrowth instead of a surrounding stone wall');
  assert.ok(source.tiles.some(row => row.includes(dense[0])), 'dense forest terrain is actually placed');
  for (const kind of ['tree', 'bush']) assert.ok(world.props.some(p => p.kind === kind), kind + ' models frame the path');
});

test('the courtyard changes only its north gate while all previous props, terrain and anchors remain intact', () => {
  const { G } = runtime(), source = G.Map.source('ch1.courtyard');
  assert.deepEqual(plain(source.markers.森林门), [16, 0]);
  assert.deepEqual(plain(source.markers.森林来向), [16, 1.5]);
  assert.equal(source.tiles[0], '###############...##############');
  assert.equal(hash(source.tiles.slice(1)), '74695a6b47a2761bcd03fc0b3d0a2baf386d1912c187e37de46985f991fd53ce',
    'every row below the north boundary retains the original layout');
  const added = source.props.filter(p => p.kind === 'door' && p.at === '森林门');
  assert.equal(added.length, 1); assert.equal(added[0].doorway, true); assert.equal(added[0].solid, true);
  assert.equal(hash(source.props.filter(p => !added.includes(p))), 'b2719b0fe453add0ee3c5dcd9a6bcdd4d71826d4f3fad73bee6dfe56d3a738a2',
    'all 26 existing courtyard props retain their original data and order');
  const previous = { 出生点: [16, 17.5], 出口: [16, 19], 门厅门: [16, 19], 门厅来向: [16, 17.5],
    老石井: [6, 9], 园丁长椅: [13.5, 11.5], 园具箱: [26, 6.5], 庭院灯: [23, 9.5] };
  for (const [name, position] of Object.entries(previous)) assert.deepEqual(plain(source.markers[name]), position, name);
});

test('north and south door events connect the intended arrivals and face into their destination scenes', () => {
  const { G } = runtime();
  const pairs = [
    ['courtyard.to-forest', 'ch1.courtyard', '森林门', 'ch1.forest', '庭院门', '庭院来向', [0, -1], [0, 1]],
    ['forest.to-courtyard', 'ch1.forest', '庭院门', 'ch1.courtyard', '森林门', '森林来向', [0, 1], [0, -1]]
  ];
  for (const [id, originId, exit, destinationId, entrance, arrival, face, side] of pairs) {
    const event = G.Story.find(id), destination = G.Map.build(destinationId), origin = G.Map.build(originId);
    assert.ok(event, id + ' is registered'); assert.equal(event.map, originId);
    assert.equal(event.trigger, 'interact'); assert.equal(event.once, false);
    assert.equal(event.at, 'marker:' + exit); assert.deepEqual(plain(event.interactSide), side);
    assert.ok(!event.cond && !event.itemChoices, 'travel is freely repeatable');
    const travel = event.cmds.find(c => c.t === 'door');
    assert.ok(travel); assert.equal(travel.map, destinationId);
    assert.equal(travel.from, 'marker:' + exit); assert.equal(travel.entryDoor, 'marker:' + entrance);
    assert.equal(travel.to, 'marker:' + arrival); assert.deepEqual(plain(travel.face), face);
    const at = destination.markers[arrival], radius = G.createPlayer(at.x, at.y).r;
    assert.ok(clearCircle(destination, at, radius), 'safe destination landing');
    const door = destination.props.find(p => p.kind === 'door' && p.doorway &&
      p.x === destination.markers[entrance].x && p.y === destination.markers[entrance].y);
    assert.ok(door && door.solidNow, 'a real closed doorway seals the map edge');
    assert.equal(Math.hypot(at.x - door.x, at.y - door.y), 48, 'independent 48-unit landing offset');
    assert.ok(origin.markers[exit]);
  }
});

test('the actual player can traverse the complete forest and reach every interaction from the permitted side', () => {
  const { G } = runtime();
  for (const id of ['ch1.forest', 'ch1.courtyard']) {
    const world = G.Map.build(id), radius = G.createPlayer(world.spawn.x, world.spawn.y).r;
    const points = flood(world, world.spawn, radius);
    const events = G.Story.all().filter(event => event.map === id && event.trigger === 'interact');
    for (const event of events) {
      const at = G.Story.anchor(event.at, world); assert.ok(at, event.id + ' anchor resolves');
      const reachable = points.some(p => {
        const dx = p.x - at.x, dy = p.y - at.y;
        if (Math.hypot(dx, dy) > (event.radius || 62)) return false;
        if (event.interactSide) {
          const length = Math.hypot(...event.interactSide), nx = event.interactSide[0] / length, ny = event.interactSide[1] / length;
          if (dx * nx + dy * ny <= 0 || event.interactWidth && Math.abs(dx * ny - dy * nx) > event.interactWidth / 2) return false;
        }
        return true;
      });
      assert.ok(reachable, event.id + ' can be used without overlapping an obstacle');
    }
    if (id === 'ch1.forest') {
      const firstRoadRow = Math.floor(world.markers.林路尽头.y / G.TILE);
      const lastRoadRow = Math.floor(world.spawn.y / G.TILE) - 1;
      for (let y = firstRoadRow; y <= lastRoadRow; y++) assert.ok(points.some(p => Math.floor(p.y / G.TILE) === y), 'northbound path reaches row ' + y);
      assert.ok(Math.min(...points.map(p => p.y)) < 13 * G.TILE, 'path reaches the northern canopy while background remains ahead');
      for (let y = firstRoadRow + 1; y <= lastRoadRow; y++) {
        let consecutive = 0, widest = 0;
        for (let x = 0; x < world.W; x++) {
          const surface = world.terrainGrid[y * world.W + x], at = world.centerOf(x, y);
          consecutive = surface !== 1 && clearCircle(world, at, radius) ? consecutive + 1 : 0;
          widest = Math.max(widest, consecutive);
        }
        assert.ok(widest >= 3, 'road retains at least three clear tile centres on row ' + y);
      }
    }
  }
});

test('all map boundary cells are sealed by terrain or a full closed doorway', () => {
  const { G } = runtime();
  for (const id of ['ch1.courtyard', 'ch1.forest']) {
    const world = G.Map.build(id);
    for (let y = 0; y < world.H; y++) for (let x = 0; x < world.W; x++) {
      if (x !== 0 && y !== 0 && x !== world.W - 1 && y !== world.H - 1) continue;
      if (world.isBlocked(x, y)) continue;
      const tile = { x0: x * G.TILE, y0: y * G.TILE, x1: (x + 1) * G.TILE, y1: (y + 1) * G.TILE };
      assert.ok(world.blocks.some(b => b.prop.kind === 'door' && b.prop.doorway &&
        b.x0 <= tile.x0 && b.y0 <= tile.y0 && b.x1 >= tile.x1 && b.y1 >= tile.y1), id + ' boundary tile ' + x + ',' + y + ' is sealed');
    }
  }
});

test('web editor import and compile preserve both maps terrain, anchors, collision props and links', () => {
  const context = runtime(), { G } = context, M = context.AbyssEditorModel;
  const project = M.fromCatalog({ entry: G.Map.entry(), scenes: G.Map.ids().map(id => ({
    id, source: G.Map.source(id), parsed: G.Map.get(id) })), ui: [] });
  M.validate(project);
  for (const id of ['ch1.courtyard', 'ch1.forest']) {
    const original = G.Map.build(id), scene = project.scenes.find(s => s.id === id), compiled = M.compileScene(scene);
    assert.ok(scene); assert.deepEqual(Array.from(G.Map.validate(id, compiled)), []);
    assert.deepEqual(plain(compiled.tiles), plain(G.Map.source(id).tiles));
    assert.deepEqual(plain(compiled.legend), plain(G.Map.source(id).legend));
    assert.equal(compiled.outdoors, true); assert.equal(compiled.weather, 'after-rain');
    G.Map.replace(id, compiled); const restored = G.Map.build(id);
    for (const field of ['grid', 'terrainGrid']) assert.deepEqual(Array.from(restored[field]), Array.from(original[field]), field);
    assert.deepEqual(plain(restored.markers), plain(original.markers));
    assert.deepEqual(plain(restored.spawn), plain(original.spawn));
    // The editor intentionally omits Collision on non-solid scenery; its pad
    // may normalize to the default, but it cannot affect the walkable result.
    const geometry = w => w.props.map(p => [p.kind, p.x, p.y, p.tw, p.th, p.h ?? null, p.solid, p.solid ? p.pad : null, p.doorway]);
    assert.deepEqual(geometry(restored), geometry(original));
    for (const event of G.Story.all().filter(e => e.map === id && e.trigger === 'interact')) {
      assert.ok(G.Story.anchor(event.at, restored), event.id + ' remains bound after import');
      for (const cmd of event.cmds.filter(c => c.t === 'door')) assert.ok(G.Story.anchor(cmd.to, G.Map.build(cmd.map)), 'destination anchor survives');
    }
  }
});
