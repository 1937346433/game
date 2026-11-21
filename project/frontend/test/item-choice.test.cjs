'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime(flags = {}) {
  let pending, changes = 0;
  const context = vm.createContext({ console: { log() {}, warn() {} }, setTimeout, clearTimeout, performance,
    document: { getElementById() { return null; } } });
  vm.runInContext('var window=globalThis;window.addEventListener=function(){};', context);
  for (const file of ['core.js', 'story.js', 'inventory.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file), 'utf8'), context, { filename: file });
  }
  const G = context.G;
  G.Story.load({ story: { flags: { ...flags }, seen: {} } });
  G.Story.onChange(() => { changes++; });
  G.ItemChoice = { open(game, spec) { pending = spec; return true; }, dismiss() {} };
  const game = { state: 'playing', world: { mapId: 'test' }, player: { x: 32, y: 32 }, toast() {} };
  return { G, game, get pending() { return pending; }, get changes() { return changes; } };
}
const event = (extra = {}) => ({ id: 'test.lock', once: true, label: '门锁', cond: '!opened',
  itemChoices: [{ item: 'lockpick', consume: 1 }], cmds: [{ t: 'set', flag: 'opened', value: 1 }], ...extra });

test('requesting an item event neither runs commands nor marks the event seen', () => {
  const r = runtime({ ch1_开锁器: 2 });
  assert.equal(r.G.Story.start(event(), r.game), true);
  assert.equal(r.G.Story.flag('opened'), undefined);
  assert.equal(r.G.Story.flag('ch1_开锁器'), 2);
  assert.equal(r.G.Story.hasSeen('test.lock'), false);
  assert.equal(r.G.Story.isRunning(), false);
  assert.equal(r.changes, 0);
  assert.equal(r.pending.label, '门锁');
});

test('confirmed item events consume once, run the chosen action and persist one completed event', () => {
  const r = runtime({ ch1_开锁器: 2 });
  r.G.Story.start(event(), r.game);
  const item = r.G.Inventory.owned().find(item => item.id === 'lockpick');
  assert.equal(r.pending.onConfirm(r.pending.items[0], item), true);
  assert.equal(r.G.Story.flag('ch1_开锁器'), 1);
  assert.equal(r.G.Story.flag('opened'), 1);
  assert.equal(r.G.Story.hasSeen('test.lock'), true);
  assert.equal(r.changes, 1);
  assert.equal(r.pending.onConfirm(r.pending.items[0], item), false);
  assert.equal(r.G.Story.flag('ch1_开锁器'), 1);
});

test('a changed world, condition or insufficient item count rejects the pending commit', () => {
  for (const invalidate of [
    r => { r.game.world = { mapId: 'other' }; },
    r => { r.G.Story.setFlag('opened', 1); },
    r => { r.G.Story.setFlag('ch1_开锁器', 0); }
  ]) {
    const r = runtime({ ch1_开锁器: 2 }); r.G.Story.start(event(), r.game);
    const item = r.G.Inventory.owned()[0]; invalidate(r);
    const before = JSON.stringify(r.G.Story.vars());
    assert.equal(r.pending.onConfirm(r.pending.items[0], item), false);
    assert.equal(JSON.stringify(r.G.Story.vars()), before);
    assert.equal(r.G.Story.hasSeen('test.lock'), false);
  }
});

test('an option can supply its own action without spending reusable tools', () => {
  const r = runtime({ ch1_撬棍: 1 });
  r.G.Story.start(event({ itemChoices: [{ item: 'prybar', cmds: [{ t: 'set', flag: 'pried', value: 1 }] }] }), r.game);
  r.pending.onConfirm(r.pending.items[0], r.G.Inventory.owned()[0]);
  assert.equal(r.G.Story.flag('pried'), 1);
  assert.equal(r.G.Story.flag('opened'), undefined);
  assert.equal(r.G.Story.flag('ch1_撬棍'), 1);
});

test('missing picker fails closed and call/goto cannot bypass item confirmation', () => {
  const r = runtime({ ch1_开锁器: 2 });
  delete r.G.ItemChoice;
  assert.equal(r.G.Story.start(event(), r.game), false);
  assert.equal(r.G.Story.hasSeen('test.lock'), false);
  r.G.Story.define([event()]);
  for (const kind of ['call', 'goto']) {
    r.G.Story.start({ id: 'test.' + kind, once: false, cmds: [{ t: kind, id: 'test.lock' }] }, r.game);
    assert.equal(r.G.Story.flag('opened'), undefined);
    assert.equal(r.G.Story.flag('ch1_开锁器'), 2);
    assert.equal(r.G.Story.hasSeen('test.lock'), false);
  }
});

test('inventory quantities and saves use existing story flags, excluding depleted or invalid counts', () => {
  const r = runtime({ ch1_钥匙: 1, ch1_开锁器: 2, ch1_撬棍: 0, ch1_火柴: -1, ch1_打火石: 'bad', ch1_引火符: 1 });
  const held = JSON.parse(JSON.stringify(r.G.Inventory.owned()));
  assert.deepEqual(held.map(item => [item.id, item.quantity]), [['rust-key', 1], ['lockpick', 2], ['fire-charm', 1]]);
  const saved = {}; r.G.Story.flush(saved); r.G.Story.load(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(JSON.parse(JSON.stringify(r.G.Inventory.owned())).map(item => [item.id, item.quantity]), held.map(item => [item.id, item.quantity]));
});
