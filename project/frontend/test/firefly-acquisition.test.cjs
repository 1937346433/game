'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime(flags = {}) {
  const saved = [];
  const context = vm.createContext({ console: { log() {}, warn() {} }, setTimeout, clearTimeout, performance,
    document: { getElementById() { return null; } } });
  vm.runInContext('var window=globalThis;window.addEventListener=function(){};', context);
  for (const file of ['core.js', 'world.js', 'map.js', 'story.js', 'inventory.js', 'map-data.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file), 'utf8'), context, { filename: file });
  }
  const G = context.G;
  G.Audio.play = () => {};
  G.Audio.blip = () => {};
  G.Story.load({ story: { flags: { ...flags }, seen: {} } });
  const world = G.Map.build('ch1.hall');
  const spawn = world.markers['萤火虫匣'];
  const game = { state: 'playing', world, player: G.createPlayer(spawn.x, spawn.y), toast() {} };
  G.Story.onChange(() => {
    const snapshot = {}; G.Story.flush(snapshot); saved.push(JSON.parse(JSON.stringify(snapshot)));
  });
  return { G, game, saved,
    collect() {
      if (G.Story.isRunning()) G.Story.stop(game);
      assert.equal(G.Story.start('hall.fireflies', game), true);
      return G.Story.ui().text;
    }
  };
}

test('the firefly box reuses the storage crate and gives three bottles once through the actual story commands', () => {
  const r = runtime(), { G, game } = r;
  const point = game.world.markers['萤火虫匣'];
  assert.deepEqual([point.x, point.y], [5.5 * 32, 13.5 * 32]);
  const box = game.world.props.find(p => p.label === '萤火虫匣');
  assert.ok(box && box.kind === 'crate');
  assert.deepEqual([box.x, box.y, box.tw, box.th], [point.x, point.y, 1.4, 1.4]);
  assert.deepEqual(Array.from(G.Map.errors()), []);
  const text = r.collect();
  assert.equal(G.Story.flag('ch1_瓶装萤火虫'), 3);
  assert.equal(G.Story.flag('ch1_萤火虫已取'), 1);
  assert.match(text, /右键.*使用/);
  assert.match(text, /五只.*六十秒/);
  assert.match(text, /九瓶.*一格/);
  assert.ok(r.saved.some(s => s.story.flags.ch1_瓶装萤火虫 === 3 && s.story.flags.ch1_萤火虫已取 === 1),
    'bottles and the one-time collection flag persist together before dialogue closes');
  assert.match(r.collect(), /已经被你取走/);
  assert.equal(G.Story.flag('ch1_瓶装萤火虫'), 3, 'repeated investigation cannot duplicate bottles');
});

test('pressing E in front of each storage box selects its own acquisition event', () => {
  const cases = [
    ['工具箱', 38, 'hall.tools', { ch1_开锁器: 2, ch1_撬棍: 1 }],
    ['引火用品箱', 38, 'hall.fire-supplies', { ch1_火柴: 2, ch1_打火石: 1, ch1_引火符: 1 }],
    ['萤火虫匣', 40, 'hall.fireflies', { ch1_瓶装萤火虫: 3 }]
  ];
  for (const [marker, approach, event, expected] of cases) {
    const { G, game } = runtime();
    const at = game.world.markers[marker];
    const position = game.world.resolveCircle(at.x, at.y + approach, game.player.r);
    Object.assign(game.player, position);
    let interact = false;
    G.Input.pressed = action => action === 'interact' && interact;
    G.Story.update(game, 1 / 60);
    assert.equal(G.Story.markers(game).find(item => item.focused)?.id, event, marker + ' must own its interaction prompt');
    interact = true;
    G.Story.update(game, 1 / 60);
    for (const [flag, quantity] of Object.entries(expected)) assert.equal(G.Story.flag(flag), quantity, marker);
    for (const flag of ['ch1_工具箱已取', 'ch1_引火用品已取', 'ch1_萤火虫已取']) {
      const ownFlag = { 'hall.tools': 'ch1_工具箱已取', 'hall.fire-supplies': 'ch1_引火用品已取', 'hall.fireflies': 'ch1_萤火虫已取' }[event];
      assert.equal(G.Story.flag(flag), flag === ownFlag ? 1 : undefined, marker + ' must not collect a neighboring cache');
    }
  }
});

test('a legacy save that already collected fire supplies can still obtain the independent firefly cache', () => {
  const r = runtime({ ch1_引火用品已取: 1, ch1_火柴: 1, ch1_打火石: 1, ch1_引火符: 0 });
  r.collect();
  assert.equal(r.G.Story.flag('ch1_瓶装萤火虫'), 3);
  assert.equal(r.G.Story.flag('ch1_萤火虫已取'), 1);
  assert.equal(r.G.Story.flag('ch1_火柴'), 1);
  assert.equal(r.G.Story.flag('ch1_引火用品已取'), 1);
});

test('full or nearly full stacks leave the cache available until all three bottles fit', () => {
  for (const quantity of [7, 8, 9]) {
    const r = runtime({ ch1_瓶装萤火虫: quantity });
    assert.match(r.collect(), /留出三瓶的容量/);
    assert.equal(r.G.Story.flag('ch1_瓶装萤火虫'), quantity);
    assert.equal(r.G.Story.flag('ch1_萤火虫已取'), undefined, 'a full stack cannot spend the collection opportunity');
    r.G.Story.setFlag('ch1_瓶装萤火虫', 6);
    r.collect();
    assert.equal(r.G.Story.flag('ch1_瓶装萤火虫'), 9);
    assert.equal(r.G.Story.flag('ch1_萤火虫已取'), 1);
  }
});

test('saved collection history prevents refilling used bottles after reload', () => {
  const r = runtime(); r.collect();
  r.G.Story.setFlag('ch1_瓶装萤火虫', 1);
  const snapshot = {}; r.G.Story.flush(snapshot);
  r.G.Story.stop(r.game);
  r.G.Story.load(JSON.parse(JSON.stringify(snapshot)));
  r.collect();
  assert.equal(r.G.Story.flag('ch1_瓶装萤火虫'), 1);
  assert.equal(r.G.Story.flag('ch1_萤火虫已取'), 1);
  const held = r.G.Inventory.owned().find(item => item.id === 'bottled-fireflies');
  assert.ok(held, 'the obtained flag is the inventory item ownership source');
  assert.equal(held.quantity, 1);
});
