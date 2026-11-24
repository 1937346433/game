'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const copy = value => JSON.parse(JSON.stringify(value));
const OLD_COURTYARD = '3014:372417378';

function runtime(currentId = 'ch1.courtyard') {
  const context = vm.createContext({ console, performance, setTimeout, clearTimeout,
    document: { getElementById() { return null; } } });
  context.window = context; context.addEventListener = () => {};
  for (const file of ['core', 'world', 'map', 'story', 'map-data', 'session-save']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8'), context);
  }
  const G = context.G, modern = copy(G.Map.source('ch1.courtyard'));
  assert.equal(modern.props.at(-1).at, '森林门', 'the new gate is appended after all old props');
  const old = copy(modern);
  old.tiles[0] = '################################';
  delete old.markers.森林门; delete old.markers.森林来向; old.props.pop();
  G.Map.replace('ch1.courtyard', old);
  G.Story.load({ story: { flags: { ch1_庭院箱已取: 1, ch1_庭院灯已点亮: 1, ch1_庭院井痕: 1 }, seen: {}, interactions: {} } });
  const courtyard = G.Map.build('ch1.courtyard');
  courtyard._weatherTime = 14.25;
  courtyard.props.find(p => p.kind === 'chest').chestEmpty = true;
  courtyard.props.find(p => p.kind === 'barrel').broken = true;
  const state = world => ({ world, enemies: [], bullets: [], pickups: [] });
  const scenes = { 'ch1.courtyard': state(courtyard) };
  if (currentId !== 'ch1.courtyard') scenes[currentId] = state(G.Map.build(currentId));
  const world = scenes[currentId].world, player = G.createPlayer(world.spawn.x, world.spawn.y);
  const game = {
    world, player, state: 'playing', sceneStates: scenes, currentMap: currentId, seedBase: 73,
    elapsed: 43, time: 51, stats: { kills: 0, coins: 0, dealt: 0, taken: 0 },
    layerStartHp: player.hp, layerStartMovement: { stamina: player.stamina, recoveryDelay: 0, exhausted: false },
    rememberScene() {}, enemies: [], bullets: [], pickups: []
  };
  const snapshot = copy(G.SessionSave.capture(game));
  assert.ok(snapshot, 'the old snapshot is complete');
  assert.equal(snapshot.scenes.find(s => s.id === 'ch1.courtyard').definition, OLD_COURTYARD);
  snapshot.effects = { fireflies: 17.5, flame: 41 };
  G.Map.replace('ch1.courtyard', modern);
  return { G, modern, old, snapshot };
}

test('the known old courtyard snapshot gains only the new north gate and preserves all saved state', () => {
  const r = runtime(), original = JSON.stringify(r.snapshot);
  const result = r.G.SessionSave.prepare(r.snapshot), scene = result.scenes['ch1.courtyard'];
  const stored = result.snapshot.scenes.find(s => s.id === 'ch1.courtyard');
  assert.equal(scene.world.props.length, 27);
  assert.deepEqual(copy(stored.props.slice(0, 26)), r.snapshot.scenes[0].props);
  assert.notEqual(stored.definition, OLD_COURTYARD);
  const gate = scene.world.props.at(-1);
  assert.equal(gate.kind, 'door'); assert.equal(gate.x, 528); assert.equal(gate.y, 16);
  assert.equal(gate.doorway, true); assert.equal(gate.solid, true); assert.equal(gate.open, false);
  assert.equal(gate.doorStyle, 'iron-double'); assert.equal(gate.tw, 3);
  assert.equal(scene.world.props.find(p => p.kind === 'barrel').broken, true);
  assert.equal(scene.world.props.find(p => p.kind === 'chest').chestEmpty, true);
  assert.equal(scene.world._weatherTime, 14.25);
  assert.deepEqual(copy(result.snapshot.story), r.snapshot.story);
  assert.deepEqual(copy(result.snapshot.effects), { fireflies: 17.5, flame: 41 });
  assert.equal(result.player.x, r.snapshot.player.x); assert.equal(result.player.y, r.snapshot.player.y);
  assert.equal(JSON.stringify(r.snapshot), original, 'preparation never mutates the original stored save');
  assert.doesNotThrow(() => r.G.SessionSave.prepare(result.snapshot), 'upgraded snapshots use the normal exact-match path');
});

test('a cached old courtyard also migrates while the saved player is in another scene', () => {
  const r = runtime('ch1.hall'), result = r.G.SessionSave.prepare(r.snapshot);
  assert.equal(result.current.world.mapId, 'ch1.hall');
  assert.equal(result.scenes['ch1.courtyard'].world.props.length, 27);
  assert.equal(result.scenes['ch1.courtyard'].world.props.find(p => p.kind === 'barrel').broken, true);
  const stored = result.snapshot.scenes.find(s => s.id === 'ch1.hall');
  assert.deepEqual(copy(stored), r.snapshot.scenes.find(s => s.id === 'ch1.hall'), 'unmodified maps retain their full snapshot');
});

test('unknown old snapshots and mismatched object keys cannot take the north-gate migration path', () => {
  for (const mutate of [
    s => { s.scenes[0].definition = 'unknown'; },
    s => { s.scenes[0].props[3].key += ':changed'; },
    s => { s.scenes[0].props.pop(); },
    s => { s.scenes[0].width = 31; }
  ]) {
    const r = runtime(); mutate(r.snapshot); const before = JSON.stringify(r.snapshot);
    assert.throws(() => r.G.SessionSave.prepare(r.snapshot));
    assert.equal(JSON.stringify(r.snapshot), before);
  }
});

test('edited current maps still fail exact compatibility even when the old courtyard hash is recognized', () => {
  for (const mutate of [
    source => { source.tint[0] = .5; },
    source => { source.props[2].h = 50; },
    source => { source.markers.森林来向 = [15, 1.5]; },
    source => { source.props.at(-1).h = 99; },
    source => { source.props.at(-1).solid = false; },
    source => { source.tiles[1] = source.tiles[1].slice(0, 4) + '#' + source.tiles[1].slice(5); }
  ]) {
    const r = runtime(), edited = copy(r.modern); mutate(edited); r.G.Map.replace('ch1.courtyard', edited);
    assert.throws(() => r.G.SessionSave.prepare(r.snapshot), /存档场景已被修改|布局不匹配/);
  }
  const r = runtime('ch1.hall'), hall = copy(r.G.Map.source('ch1.hall')); hall.light = .4;
  r.G.Map.replace('ch1.hall', hall);
  assert.throws(() => r.G.SessionSave.prepare(r.snapshot), /存档场景已被修改/);
});

test('known wooden gates in both cached scenes upgrade to iron double gates without resetting progress', () => {
  for (const currentId of ['ch1.courtyard', 'ch1.forest']) {
    const { G } = runtime(), modern = {};
    for (const id of ['ch1.courtyard', 'ch1.forest']) {
      modern[id] = copy(G.Map.source(id));
      const wooden = copy(modern[id]), index = id === 'ch1.courtyard' ? 26 : 0;
      wooden.tiles[id === 'ch1.courtyard' ? 0 : 55] = '################.###############';
      for (const key of ['doorStyle', 'tw', 'h', 'doorSwing']) delete wooden.props[index][key];
      G.Map.replace(id, wooden);
    }
    const scenes = Object.fromEntries(Object.keys(modern).map(id => [id, {
      world: G.Map.build(id), enemies: [], bullets: [], pickups: []
    }]));
    scenes['ch1.courtyard'].world.props.find(p => p.kind === 'barrel').broken = true;
    scenes['ch1.forest'].world._weatherTime = 33;
    const world = scenes[currentId].world, player = G.createPlayer(world.spawn.x, world.spawn.y);
    const game = { world, player, state: 'playing', sceneStates: scenes, currentMap: currentId, seedBase: 73,
      elapsed: 43, time: 51, stats: { kills: 0, coins: 0, dealt: 0, taken: 0 },
      layerStartHp: player.hp, layerStartMovement: { stamina: player.stamina, recoveryDelay: 0, exhausted: false },
      rememberScene() {}, enemies: [], bullets: [], pickups: [] };
    const snapshot = copy(G.SessionSave.capture(game)), before = JSON.stringify(snapshot);
    assert.deepEqual(snapshot.scenes.map(s => s.definition), ['3131:3015190746', '8623:4116749194']);
    for (const id of Object.keys(modern)) G.Map.replace(id, modern[id]);
    const result = G.SessionSave.prepare(snapshot);
    assert.equal(result.current.world.mapId, currentId);
    for (const id of Object.keys(modern)) {
      const gate = result.scenes[id].world.props.find(p => p.doorStyle === 'iron-double');
      assert.ok(gate); assert.equal(gate.tw, 3);
    }
    assert.equal(result.scenes['ch1.courtyard'].world.props.find(p => p.kind === 'barrel').broken, true);
    assert.equal(result.scenes['ch1.forest'].world._weatherTime, 33);
    assert.equal(JSON.stringify(snapshot), before);
    assert.doesNotThrow(() => G.SessionSave.prepare(result.snapshot));
    const edited = copy(modern['ch1.forest']); edited.props[1].h = 99;
    G.Map.replace('ch1.forest', edited);
    assert.throws(() => G.SessionSave.prepare(snapshot), /存档场景已被修改/);
  }
});
