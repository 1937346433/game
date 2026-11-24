'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const plain = value => JSON.parse(JSON.stringify(value));

function runtime() {
  const c = vm.createContext({ console, performance, setTimeout, clearTimeout,
    document: { getElementById() { return null; } } });
  c.window = c; c.addEventListener = () => {};
  for (const file of ['core', 'story', 'inventory', 'quests', 'dialogue', 'npcs', 'quest-data']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8'), c, { filename: file + '.js' });
  }
  const G = c.G;
  G.Audio.play = G.Audio.blip = () => {};
  const game = G.Game = { state: 'playing', world: { mapId: 'ch1.hall' }, player: { x: 112, y: 532, hp: 100 },
    stats: { coins: 0 }, persist() {}, toast() {}, showItemGet() {} };
  G.Story.load({ story: { flags: {}, seen: {}, interactions: {} } });
  G.Story.onChange(() => G.Quests.sync(game));
  return { G, game, marker: id => plain(G.NPCs.marker(id)) };
}

test('NPC events have explicit identity and head-height markers without changing interaction type or radius', () => {
  const { G, marker } = runtime();
  for (const id of ['keeper', 'gardener']) {
    const event = G.Story.find('npc.' + id);
    assert.equal(event.npcId, id); assert.equal(event.hintZ, 52);
    assert.equal(event.trigger, 'interact'); assert.equal(event.radius, 58); assert.equal(event.once, false);
    assert.deepEqual(marker(id), marker('npc.' + id));
  }
  assert.deepEqual(marker('keeper'), { state: 'available', label: '可接取', questId: 'keeper.embers', count: 2 });
  assert.deepEqual(marker('gardener'), { state: 'talk', label: '交谈', questId: null, count: 0 });
  for (const id of ['hall.desk', 'courtyard.to-forest', 'npc.missing', 'keeper.embers', null, undefined]) {
    assert.equal(G.NPCs.marker(id), null, String(id) + ': ordinary or unknown targets are not NPC markers');
  }
});

test('real shipped commissions select one priority state through acceptance, readiness, unlocks and completion', () => {
  const { G, game, marker } = runtime();
  assert.equal(G.Quests.accept('keeper.embers', game), true);
  assert.equal(marker('keeper').state, 'available', 'another available commission outranks work in progress');
  assert.equal(marker('keeper').questId, 'keeper.patrol');
  assert.equal(G.Quests.accept('keeper.patrol', game), true);
  assert.deepEqual(marker('keeper'), { state: 'active', label: '进行中', questId: 'keeper.embers', count: 2 });
  G.Story.setFlag('ch1_火柴', 1);
  assert.deepEqual(marker('keeper'), { state: 'ready', label: '可交付', questId: 'keeper.embers', count: 1 });
  G.Quests.notify('kill', 'slime', 1, game);
  assert.equal(marker('keeper').count, 2);
  assert.equal(G.Quests.complete('keeper.embers', game), true);
  assert.equal(G.Quests.get('keeper.message').canAccept, true);
  assert.deepEqual(marker('keeper'), { state: 'ready', label: '可交付', questId: 'keeper.patrol', count: 1 },
    'a ready turn-in outranks the newly unlocked commission');
  assert.equal(G.Quests.complete('keeper.patrol', game), true);
  assert.deepEqual(marker('keeper'), { state: 'available', label: '可接取', questId: 'keeper.message', count: 1 });
  assert.equal(G.Quests.accept('keeper.message', game), true);
  assert.equal(marker('keeper').state, 'active');
  assert.deepEqual(marker('gardener'), { state: 'objective', label: '任务交谈', questId: 'keeper.message', count: 1 });
  game.world.mapId = 'ch1.courtyard';
  assert.equal(G.Dialogue.start('gardener', game), true);
  assert.equal(G.Quests.status('keeper.message'), 'ready');
  assert.equal(marker('gardener').state, 'talk', 'the conversation partner never inherits turn-in ownership');
  assert.equal(marker('keeper').state, 'ready');
  G.Story.stop(game);
  assert.equal(G.Quests.complete('keeper.message', game), true);
  assert.deepEqual(marker('keeper'), { state: 'completed', label: '已完成', questId: 'keeper.embers', count: 3 });
  assert.equal(marker('gardener').state, 'talk');
});

test('ordinary conversation history does not imply quest completion and marker reads have no gameplay side effects', () => {
  const { G, game, marker } = runtime();
  assert.equal(G.Story.start('npc.keeper', game), true);
  assert.equal(G.Story.hasInteracted(G.Story.find('npc.keeper'), game), true);
  G.Story.stop(game);
  assert.equal(marker('keeper').state, 'available');
  const saved = {}; G.Story.flush(saved);
  const before = JSON.stringify(saved), revision = G.Quests.revision(), coins = game.stats.coins;
  for (let frame = 0; frame < 100; frame++) { marker('keeper'); marker('gardener'); }
  const after = {}; G.Story.flush(after);
  assert.equal(JSON.stringify(after), before); assert.equal(G.Quests.revision(), revision); assert.equal(game.stats.coins, coins);
});

test('abandoned quests advertise reacceptance only when their real conditions permit it', () => {
  const { G, game, marker } = runtime();
  G.Quests.accept('keeper.embers', game); G.Quests.accept('keeper.patrol', game);
  assert.equal(G.Quests.abandon('keeper.embers', game), true);
  assert.deepEqual(marker('keeper'), { state: 'available', label: '可接取', questId: 'keeper.embers', count: 1 });
  assert.equal(G.Quests.accept('keeper.embers', game), true); assert.equal(marker('keeper').state, 'active');
  assert.equal(G.Quests.define([{ id: 'test.lock', title: '有条件的委托', condition: { flag: 'canAccept', value: 1 },
    objectives: [{ id: 'visit', type: 'talk', target: 'gardener', count: 1 }] }]), true);
  G.NPCs.define([{ id: 'conditional', name: '测试委托人', dialogue: 'keeper', map: 'ch1.hall', at: { x: 200, y: 200 }, quests: ['test.lock'] }]);
  assert.equal(marker('conditional').state, 'locked');
  G.Story.setFlag('canAccept', 1); assert.equal(marker('conditional').state, 'available');
  G.Quests.accept('test.lock', game); G.Quests.abandon('test.lock', game); G.Story.setFlag('canAccept', 0);
  assert.equal(marker('conditional').state, 'locked');
});

test('objective completion with an unmet turn-in condition remains active rather than falsely ready', () => {
  const { G, game, marker } = runtime();
  assert.equal(G.Quests.define([{ id: 'test.delivery', title: '需许可的报告', completionCondition: { flag: 'permission', value: 1 },
    objectives: [{ id: 'visit', type: 'talk', target: 'gardener', count: 1 }] }]), true);
  G.NPCs.define([{ id: 'restricted', name: '测试委托人', dialogue: 'keeper', map: 'ch1.hall', at: { x: 200, y: 200 }, quests: ['test.delivery'] }]);
  G.Quests.accept('test.delivery', game); G.Quests.notify('talk', 'gardener', 1, game);
  assert.equal(G.Quests.status('test.delivery'), 'ready'); assert.equal(G.Quests.get('test.delivery').canComplete, false);
  assert.deepEqual(marker('restricted'), { state: 'active', label: '进行中', questId: 'test.delivery', count: 1 });
  G.Story.setFlag('permission', 1); assert.equal(marker('restricted').state, 'ready');
  assert.equal(G.Quests.complete('test.delivery', game), true); assert.equal(marker('restricted').state, 'completed');
});

test('talk-objective priority outranks available commissions while a ready owned quest outranks the objective', () => {
  const { G, game, marker } = runtime();
  assert.equal(G.Quests.define([
    { id: 'test.talk', title: '与守灯人交谈', objectives: [{ id: 'talk', type: 'talk', target: 'keeper', count: 1 }] }
  ]), true);
  G.Quests.accept('test.talk', game);
  assert.deepEqual(marker('keeper'), { state: 'objective', label: '任务交谈', questId: 'test.talk', count: 1 });
  G.Quests.accept('keeper.embers', game); G.Story.setFlag('ch1_火柴', 1);
  assert.deepEqual(marker('keeper'), { state: 'ready', label: '可交付', questId: 'keeper.embers', count: 1 });
  G.Story.setFlag('ch1_火柴', 0); assert.equal(marker('keeper').state, 'objective');
  G.Quests.notify('talk', 'keeper', 1, game); assert.equal(marker('keeper').state, 'available');
});

test('missing quest services or unrecognized associations keep an NPC talkable without inventing a commission', () => {
  const { G, marker } = runtime();
  G.NPCs.define([{ id: 'unassigned', name: '无任务的访客', dialogue: 'keeper', map: 'ch1.hall', at: { x: 200, y: 200 }, quests: ['not-defined'] }]);
  assert.equal(marker('unassigned').state, 'talk');
  assert.throws(() => G.NPCs.define([{ id: 'bad', dialogue: 'keeper', map: 'ch1.hall', at: [1, 1], quests: ['x', 'x'] }]), /任务关联/);
  assert.equal(G.NPCs.marker('bad'), null);
  G.Quests = null; assert.deepEqual(marker('keeper'), { state: 'talk', label: '交谈', questId: null, count: 0 });
});
