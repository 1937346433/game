'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const plain = value => JSON.parse(JSON.stringify(value));
const routes = [
  ['ch1.hall', '地窖门', 'ch1.cellar', '门厅门', '门厅来向', [0, 1]],
  ['ch1.cellar', '门厅门', 'ch1.hall', '地窖门', '地窖来向', [0, -1]],
  ['ch1.courtyard', '森林门', 'ch1.forest', '庭院门', '庭院来向', [0, -1]],
  ['ch1.forest', '庭院门', 'ch1.courtyard', '森林门', '森林来向', [0, 1]]
];

function runtime(reduce = false, route = routes[0]) {
  const listeners = {}, c = vm.createContext({ console, performance, setTimeout, clearTimeout,
    document: { hidden: false, getElementById: () => null } });
  c.window = c; c.matchMedia = () => ({ matches: reduce });
  c.addEventListener = (name, fn) => { (listeners[name] ||= []).push(fn); };
  for (const file of ['core', 'world', 'physics', 'entities', 'map', 'story', 'map-data',
    'views/props', 'render3d', 'session-save', 'game']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8'), c, { filename: file + '.js' });
  }
  const G = c.G, game = G.Game, saves = [], messages = [];
  game.save = { difficulty: 'normal' }; game.stats = { kills: 0, coins: 0, dealt: 0, taken: 0 };
  game.syncHudMode = game.updateHealthHud = game.updateStaminaHud = () => {};
  game.persist = () => { saves.push(game.world.mapId); return true; };
  game.toast = message => messages.push(message);
  assert.equal(game.loadMap(route[0]), true); game.state = 'playing';
  const at = game.world.markers[route[1]], door = game.world.props.find(p => p.kind === 'door' && p.x === at.x && p.y === at.y);
  const options = { from: 'marker:' + route[1], entryDoor: 'marker:' + route[3],
    at: 'marker:' + route[4], face: route[5] };
  G.Input.init();
  return { c, G, game, door, options, saves, messages,
    start: () => game.travelDoor(route[2], options),
    key(type, code, repeat = false) { for (const fn of listeners[type] || []) fn({ code, repeat, preventDefault() {} }); }
  };
}

function finish(game, dt = .05) {
  for (let frame = 0; game.doorTransition && frame < 200; frame++) game.update(dt);
  assert.equal(game.doorTransition, null);
}

test('wooden doors and iron gates finish opening before fading or entering at 30, 60 and 120 FPS', () => {
  for (const route of routes) for (const fps of [30, 60, 120]) {
    const r = runtime(false, route), { game } = r, source = game.world, player = game.player;
    const position = [player.x, player.y], before = JSON.stringify(r.door), phases = [];
    player.hp = 63; player.stamina = 41;
    const loadMap = game.loadMap;
    let loads = 0, openingTime = 0;
    game.loadMap = function (...args) {
      assert.ok(openingTime >= this.doorTransition.openingDuration);
      assert.equal(this.doorTransition.doorProgress, 1);
      assert.equal(this.doorTransition.alpha, 1);
      loads++; return loadMap.apply(this, args);
    };
    assert.equal(r.start(), true);
    for (let frame = 0; game.doorTransition && frame < fps * 2; frame++) {
      const transition = game.doorTransition, phase = transition.phase, progress = transition.doorProgress;
      if (phases.at(-1) !== phase) phases.push(phase);
      if (phase === 'opening') openingTime += 1 / fps;
      game.update(1 / fps);
      if (phase === 'opening') {
        assert.equal(transition.alpha, 0, 'the complete opening is visible without a blackout');
        assert.ok(transition.doorProgress >= progress);
        if (transition.phase === 'out') {
          assert.equal(transition.doorProgress, 1);
          assert.equal(transition.elapsed, 0, 'the full-open frame precedes the fade');
        }
      }
      if (phase === 'out') assert.equal(transition.doorProgress, 1, 'the source door stays fully open throughout the fade');
      if (game.world === source) {
        assert.equal(game.player, player);
        assert.deepEqual([player.x, player.y], position, 'the player cannot enter or move while opening');
        assert.equal(loads, 0);
      }
    }
    assert.equal(game.doorTransition, null);
    assert.deepEqual(phases, ['opening', 'out', 'load', 'in']);
    assert.equal(loads, 1); assert.deepEqual(r.saves, [route[2]]);
    assert.equal(game.world.mapId, route[2]); assert.equal(game.player.hp, 63); assert.equal(game.player.stamina, 41);
    assert.equal(game.elapsed, 0); assert.equal(game.time, 0);
    assert.equal(JSON.stringify(r.door), before, 'the animation does not modify cached door state');
  }
});

test('held movement, repeated interaction and pause cannot bypass the opening; hidden pages suspend it', () => {
  const r = runtime(), { game, G } = r, position = [game.player.x, game.player.y];
  r.key('keydown', 'KeyE'); r.key('keydown', 'KeyW');
  assert.equal(r.start(), true); const transition = game.doorTransition;
  assert.equal(G.Input.pressed('interact'), false);
  for (let frame = 0; frame < 3; frame++) {
    r.key('keydown', 'KeyE', true);
    assert.equal(r.start(), false); game.pause(); game.update(1 / 60);
    assert.equal(game.doorTransition, transition); assert.equal(game.state, 'playing');
    assert.deepEqual([game.player.x, game.player.y], position);
    assert.equal(G.Input.down('interact'), true); assert.equal(G.Input.pressed('interact'), false);
  }
  const frozen = plain(transition); r.c.document.hidden = true;
  game.update(10); assert.deepEqual(plain(transition), frozen);
  r.c.document.hidden = false; game.update(10);
  assert.equal(transition.phase, 'opening', 'a long frame is clamped and cannot skip the animation');
  finish(game);
  r.key('keydown', 'KeyE', true); assert.equal(G.Input.pressed('interact'), false);
  r.key('keyup', 'KeyE'); r.key('keydown', 'KeyE'); assert.equal(G.Input.pressed('interact'), true);
  assert.equal(r.saves.length, 1);
});

test('reduced motion and unlinked doors skip an absent opening and still load only under the full blackout', () => {
  for (const reduce of [false, true]) {
    const r = runtime(reduce), { game, G } = r, source = game.world;
    const closed = plain(G.Views.props.doorLeafBounds(r.door));
    if (!reduce) delete r.options.from;
    assert.equal(r.start(), true); assert.equal(game.doorTransition.phase, 'out');
    const phases = [];
    while (game.doorTransition) {
      const transition = game.doorTransition, phase = transition.phase;
      if (phases.at(-1) !== phase) phases.push(phase);
      if (phase === 'load') { assert.equal(transition.alpha, 1); assert.equal(game.world, source); }
      if (reduce) assert.deepEqual(plain(G.Views.props.doorLeafBounds(r.door)), closed);
      game.update(.05);
    }
    assert.deepEqual(phases, ['out', 'load', 'in']);
    assert.equal(game.world.mapId, 'ch1.cellar'); assert.equal(r.saves.length, 1);
  }
});

test('failed arrivals close the source door and release the interaction lock without moving the player', () => {
  const r = runtime(), { game, G } = r, player = game.player, world = game.world;
  const closed = plain(G.Views.props.doorLeafBounds(r.door)), loadMap = game.loadMap;
  game.loadMap = () => false;
  assert.equal(r.start(), true); finish(game);
  assert.equal(game.player, player); assert.equal(game.world, world); assert.equal(r.saves.length, 0);
  assert.equal(r.messages.length, 1); assert.deepEqual(plain(G.Views.props.doorLeafBounds(r.door)), closed);
  game.loadMap = loadMap; assert.equal(r.start(), true); finish(game);
  assert.equal(game.world.mapId, 'ch1.cellar'); assert.equal(r.saves.length, 1);
});

test('saving or cancelling in any phase keeps the actual scene and clears transient animation', () => {
  for (const phase of ['opening', 'out', 'load', 'in']) {
    const r = runtime(), { game, G } = r;
    assert.equal(r.start(), true);
    for (let frame = 0; game.doorTransition.phase !== phase && frame < 20; frame++) game.update(.05);
    assert.equal(game.doorTransition.phase, phase);
    const snapshot = G.SessionSave.capture(game), world = game.world, player = game.player, saves = r.saves.length;
    assert.ok(snapshot); assert.equal(snapshot.currentMap, world.mapId);
    assert.deepEqual([snapshot.player.x, snapshot.player.y], [player.x, player.y]);
    assert.equal(snapshot.doorTransition, undefined);
    game.clearSceneStates(); game.updateDoorTransition(.05);
    assert.equal(game.doorTransition, null); assert.equal(game.world, world); assert.equal(game.player, player);
    assert.equal(r.saves.length, saves);
    assert.deepEqual(plain(G.Views.props.doorLeafBounds(r.door)), plain(G.Views.props.doorLeafBounds(r.door, false)));
  }
});
