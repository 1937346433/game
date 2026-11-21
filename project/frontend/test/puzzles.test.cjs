'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime() {
  const context = vm.createContext({ console });
  vm.runInContext('var window = globalThis; var G = {};', context);
  for (const name of ['puzzles.js', 'puzzle-save.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', name), 'utf8'), context);
  }
  return context.G;
}

const definition = {
  clues: { note: {} }, items: { key: {}, coin: {} },
  switches: { power: { initial: false }, safety: { initial: true } },
  locks: { door: { requires: ['power', 'safety'], item: 'key', code: '481' } }
};
const copy = value => JSON.parse(JSON.stringify(value));

test('a lock requires its switches, an owned key, and the correct code; failures allow retry', () => {
  const puzzles = runtime().Puzzles.create(definition);
  assert.equal(puzzles.attempt('door', { item: 'key', code: '481' }), 'condition');
  assert.equal(puzzles.isSolved('door'), false);
  puzzles.toggleSwitch('power');
  assert.equal(puzzles.attempt('door', { item: 'key', code: '481' }), 'item');
  puzzles.collect('key');
  assert.equal(puzzles.attempt('door'), 'item');
  assert.equal(puzzles.attempt('door', { item: 'key', code: '111' }), 'code');
  assert.equal(puzzles.isSolved('door'), false);
  assert.equal(puzzles.attempt('door', { item: 'key', code: '481' }), 'opened');
  assert.equal(puzzles.toggleSwitch('power'), false);
  assert.equal(puzzles.attempt('door'), 'open', 'a mechanically unlocked gate stays open after power is lost');
  assert.equal(puzzles.isSolved('door'), true);
});

test('multiple switch prerequisites can be reset without granting unlocks or duplicating pickups', () => {
  const puzzles = runtime().Puzzles.create(definition);
  assert.equal(puzzles.discover('note'), true);
  assert.equal(puzzles.discover('note'), false);
  assert.equal(puzzles.collect('key'), true);
  assert.equal(puzzles.collect('key'), false);
  puzzles.toggleSwitch('power');
  puzzles.toggleSwitch('safety');
  assert.deepEqual(copy(puzzles.missingSwitches('door')), ['safety']);
  assert.equal(puzzles.attempt('door', { item: 'key', code: '481' }), 'condition');
  assert.equal(puzzles.toggleSwitch('missing'), 'unknown');
  assert.equal(puzzles.attempt('missing', {}), 'unknown');
  assert.equal(puzzles.collect('toString'), false);
  assert.equal(puzzles.discover('__proto__'), false);
});

test('snapshots can roll back the entire puzzle independently of the running state', () => {
  const G = runtime();
  const puzzles = G.Puzzles.create(definition);
  puzzles.discover('note');
  const checkpoint = puzzles.snapshot();
  puzzles.collect('key');
  puzzles.toggleSwitch('power');
  puzzles.attempt('door', { item: 'key', code: '481' });
  const restored = G.Puzzles.create(definition, checkpoint);
  assert.deepEqual(copy(restored.snapshot().items), []);
  assert.equal(restored.isSolved('door'), false);
  assert.equal(restored.isOn('power'), false);
  checkpoint.clues.push('missing');
  checkpoint.switches.power = true;
  assert.deepEqual(copy(restored.snapshot().clues), ['note']);
  assert.equal(restored.isOn('power'), false);
});

test('v1 saves retain solved gates; unknown identifiers and invalid switch values are filtered', () => {
  const G = runtime();
  const legacy = G.Puzzles.create(definition, { version: 1, clues: ['note', 'missing'], items: ['key'], solved: ['door'] });
  assert.equal(legacy.isOn('power'), false);
  assert.equal(legacy.isSolved('door'), true);
  assert.equal(legacy.snapshot().version, 2);
  assert.deepEqual(copy(legacy.snapshot().clues), ['note']);
  const newer = G.Puzzles.create(definition, { version: 2, switches: { power: 'true', safety: false, missing: true }, solved: ['missing'] });
  assert.deepEqual(copy(newer.snapshot().switches), { power: false, safety: false });
  assert.deepEqual(copy(newer.snapshot().solved), []);
});

test('interaction selects a nearby visible target and rejects targets behind a wall', () => {
  const G = runtime();
  const behindWall = { id: 'blocked', x: 1, y: 0, radius: 10 };
  const visible = { id: 'visible', x: 6, y: 0, radius: 10 };
  assert.equal(G.Puzzles.nearby([behindWall, visible], { x: 0, y: 0 }, target => target !== behindWall), visible);
  assert.equal(G.Puzzles.nearby([visible], { x: 50, y: 0 }, () => true), null);
});

function storageFixture() {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const saves = runtime().PuzzleSaves.create(() => storage, { auto: 'auto', manual: 'manual' });
  return { values, storage, saves };
}

test('manual checkpoints persist a copy and remain independent of automatic progress', () => {
  const { saves } = storageFixture();
  const checkpoint = { version: 2, clues: ['note'], items: [], solved: [], switches: { power: false },
    room: 'puzzle.store', player: { x: 100, y: 170, dirX: 0, dirY: -1 }, lowLight: true, completed: false };
  assert.equal(saves.write('manual', checkpoint).status, 'ok');
  checkpoint.items.push('key');
  checkpoint.switches.power = true;
  assert.equal(saves.write('auto', checkpoint).status, 'ok');
  const restored = saves.read('manual');
  assert.equal(restored.status, 'ok');
  assert.ok(Number.isFinite(restored.savedAt));
  assert.deepEqual(copy(restored.snapshot.items), []);
  assert.deepEqual(copy(restored.snapshot.player), { x: 100, y: 170, dirX: 0, dirY: -1 });
  assert.equal(restored.snapshot.switches.power, false);
  assert.deepEqual(copy(saves.read('auto').snapshot.items), ['key']);
});

test('legacy automatic snapshots can be read and upgraded without losing inventory', () => {
  const { values, saves } = storageFixture();
  values.set('auto', JSON.stringify({ version: 1, clues: [], items: ['key'], solved: ['door'], room: 'puzzle.lab' }));
  const old = saves.read('auto');
  assert.equal(old.status, 'ok');
  const upgraded = runtime().Puzzles.create(definition, old.snapshot).snapshot();
  saves.write('auto', upgraded);
  assert.deepEqual(copy(saves.read('auto').snapshot.items), ['key']);
  assert.deepEqual(copy(saves.read('auto').snapshot.solved), ['door']);
});

test('bad or unsupported saves are rejected; a failed write preserves the existing checkpoint', () => {
  const { values, storage, saves } = storageFixture();
  const snapshot = { version: 2, clues: [], items: [], solved: [], switches: {} };
  assert.equal(saves.write('manual', snapshot).status, 'ok');
  const original = values.get('manual');
  assert.equal(saves.write('manual', { ...snapshot, player: { x: NaN, y: 1, dirX: 0, dirY: 1 } }).status, 'invalid');
  assert.equal(values.get('manual'), original);
  storage.setItem = () => { throw new Error('quota exceeded'); };
  assert.equal(saves.write('manual', snapshot).status, 'unavailable');
  assert.equal(values.get('manual'), original);
  for (const raw of ['{', 'null', '{"version":99}', JSON.stringify({ format: 'abyss.puzzle-save', version: 1, savedAt: 0, snapshot: { ...snapshot, switches: { power: 'true' } } })]) {
    values.set('auto', raw);
    assert.equal(saves.read('auto').status, 'invalid');
  }
});

test('blocked storage is reported and resetting removes only this game’s saves', () => {
  const blocked = runtime().PuzzleSaves.create(() => { throw new Error('disabled'); }, { auto: 'auto' });
  assert.equal(blocked.read('auto').status, 'unavailable');
  assert.equal(blocked.clear().status, 'unavailable');
  const { values, saves } = storageFixture();
  values.set('auto', 'old'); values.set('manual', 'old'); values.set('another-game', 'kept');
  assert.equal(saves.clear().status, 'ok');
  assert.equal(saves.read('manual').status, 'empty');
  assert.equal(values.get('another-game'), 'kept');
});

test('optional stamina checkpoints round-trip and invalid resource fields preserve the prior save', () => {
  const {values,saves}=storageFixture();
  const snapshot={version:2,clues:[],items:[],solved:[],switches:{},
    movement:{stamina:13,recoveryDelay:.8,exhausted:true}};
  assert.equal(saves.write('manual',snapshot).status,'ok');
  assert.deepEqual(copy(saves.read('manual').snapshot.movement),snapshot.movement);
  const original=values.get('manual');
  for(const movement of [null,{...snapshot.movement,stamina:NaN},{...snapshot.movement,stamina:-1},
    {...snapshot.movement,recoveryDelay:Infinity},{...snapshot.movement,exhausted:'yes'}]) {
    assert.equal(saves.write('manual',{...snapshot,movement}).status,'invalid');
    assert.equal(values.get('manual'),original);
  }
});

test('interaction history persists and rolls back with manual puzzle checkpoints',()=>{
  const {saves,values}=storageFixture();
  const snapshot={version:2,clues:[],items:[],solved:[],switches:{},interacted:['puzzle.lab:note']};
  assert.equal(saves.write('manual',snapshot).status,'ok');
  snapshot.interacted.push('puzzle.store:power');saves.write('auto',snapshot);
  assert.deepEqual(copy(saves.read('manual').snapshot.interacted),['puzzle.lab:note']);
  assert.deepEqual(copy(saves.read('auto').snapshot.interacted),snapshot.interacted);
  const before=values.get('manual');
  for(const interacted of [null,{},[3]])assert.equal(saves.write('manual',{...snapshot,interacted}).status,'invalid');
  assert.equal(values.get('manual'),before);
});
