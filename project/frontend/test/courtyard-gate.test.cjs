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
  for (const file of ['core', 'world', 'map', 'story', 'map-data', 'editor-model', 'views/props']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8'), c);
  }
  const calls = [], props = c.G.Views.props, init = props.init;
  let ghost = false;
  props.init = port => {
    const recording = { ...port, coverDrawing: () => ghost };
    for (const name of ['box', 'localBox', 'octagonal', 'face', 'tri', 'castShadow', 'shadowDisc']) {
      recording[name] = (...args) => calls.push({ name, args });
    }
    init(recording);
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/render3d.js'), 'utf8'), c);
  c.G.Game = { doorTransition: null };
  return { ...c, draw(p) { calls.length = 0; props.drawProp(p, 7); return calls.slice(); },
    set ghost(value) { ghost = value; } };
}

test('the north exit is a three-tile iron double gate on both sides, with a sealed boundary and clear arrival', () => {
  const { G } = runtime();
  for (const [id, marker, arrival, row, swing] of [
    ['ch1.courtyard', '森林门', '森林来向', 0, 1], ['ch1.forest', '庭院门', '庭院来向', 55, -1]
  ]) {
    const world = G.Map.build(id), at = world.markers[marker];
    const p = world.props.find(p => p.kind === 'door' && p.x === at.x && p.y === at.y);
    assert.equal(p.doorStyle, 'iron-double'); assert.equal(p.doorSwing, swing);
    assert.equal(p.tw, 3); assert.equal(p.h, 60); assert.equal(p.doorway, true);
    const block = world.blocks.find(b => b.prop === p);
    assert.deepEqual([block.x0, block.x1, block.y0, block.y1], [480, 576, row * 32, (row + 1) * 32]);
    for (const x of [15, 16, 17]) assert.equal(world.isBlocked(x, row), false, 'wall opening matches the full gate width');
    const landing = world.markers[arrival], radius = G.createPlayer(landing.x, landing.y).r;
    assert.deepEqual(plain(world.resolveCircle(landing.x, landing.y, radius)), plain(landing));
    assert.ok(Math.abs(landing.y - p.y) === 48);
  }
  for (const id of ['ch1.hall', 'ch1.cellar']) {
    assert.ok(G.Map.build(id).props.filter(p => p.kind === 'door').every(p => !p.doorStyle), 'indoor doors retain their existing style');
  }
});

test('both leaves counter-rotate about fixed outer hinges and leave the central arrival clear', () => {
  const { G } = runtime(), props = G.Views.props;
  for (const [rot, swing] of [[0, 1], [Math.PI, -1], [.73, 1]]) {
    const p = Object.freeze({ kind: 'door', doorStyle: 'iron-double', doorway: true, doorSwing: swing,
      x: 528, y: 160, tw: 3, th: 1, h: 60, rot, solidNow: true });
    const closed = props.doorLeafBounds(p), before = JSON.stringify(p);
    assert.equal(closed.length, 2);
    assert.ok(Math.abs(Math.hypot(closed[1].x - closed[0].x, closed[1].y - closed[0].y) - closed[0].hw * 2 - 1.2) < 1e-6,
      'two equal leaves meet at a narrow central seam');
    for (const phase of ['opening', 'out', 'in']) for (const progress of [.25, .6, 1]) {
      G.Game.doorTransition = { phase, alpha: .1, doorProgress: progress, animateDoor: true, sourceDoor: p, arrivalDoor: p };
      const leaves = props.doorLeafBounds(p);
      for (let i = 0; i < 2; i++) {
        const side = i ? 1 : -1, b = leaves[i], original = closed[i];
        assert.ok(Math.abs((b.x + side * b.hw * b.c) - (original.x + side * original.hw * original.c)) < 1e-6);
        assert.ok(Math.abs((b.y + side * b.hw * b.s) - (original.y + side * original.hw * original.s)) < 1e-6,
          'hinge stays attached to the frame through the complete swing');
        assert.ok(Math.abs(b.c - Math.cos(rot - side * progress * 1.4 * swing)) < 1e-6,
          'the leaf angle follows door progress independently of the blackout');
        const landingX = p.x - Math.sin(rot) * 48, landingY = p.y + Math.cos(rot) * 48;
        const lx = (landingX - b.x) * b.c + (landingY - b.y) * b.s;
        const ly = -(landingX - b.x) * b.s + (landingY - b.y) * b.c;
        assert.ok(Math.hypot(Math.max(0, Math.abs(lx) - b.hw), Math.max(0, Math.abs(ly) - b.hh)) > 10,
          'safe arrival is outside the moving leaves');
      }
      assert.deepEqual(plain(props.doorLeafBounds(p, false)), plain(closed), 'lighting can use the stable closed pose');
    }
    G.Game.doorTransition.animateDoor = false;
    assert.deepEqual(plain(props.doorLeafBounds(p)), plain(closed), 'reduced motion retains the closed gate');
    G.Game.doorTransition = null;
    assert.deepEqual(plain(props.doorLeafBounds(p)), plain(closed));
    assert.equal(JSON.stringify(p), before, 'animation never modifies saved prop state');
  }
});

test('frame hardware remains fixed while iron leaves animate, and cover redraw preserves the complete model', () => {
  const r = runtime(), { G } = r, p = G.Map.build('ch1.courtyard').props.at(-1), before = JSON.stringify(p);
  const closed = r.draw(p);
  G.Game.doorTransition = { phase: 'opening', alpha: 0, doorProgress: .8, animateDoor: true, sourceDoor: p };
  const open = r.draw(p);
  assert.equal(open.length, closed.length, 'no panel or fitting disappears when the gate opens');
  const fixed = call => call.name === 'localBox' && call.args[0] === p.x && call.args[1] === p.y;
  assert.deepEqual(open.filter(fixed), closed.filter(fixed), 'stone piers, iron frame and wall anchors stay installed');
  assert.ok(open.filter(fixed).length > 30, 'the frame has actual geometry and anchored hardware');
  assert.notDeepEqual(open, closed, 'leaf geometry is animated');
  assert.ok(open.length < 260, 'gate primitive budget remains bounded');
  for (const call of open) assert.ok(call.args.filter(v => typeof v === 'number').every(Number.isFinite));
  r.ghost = true;
  assert.deepEqual(r.draw(p), open.filter(c => !['castShadow', 'shadowDisc'].includes(c.name)));
  assert.equal(JSON.stringify(p), before);
  const shade = G.Render3D.propOccluder(p);
  assert.ok(shade.top < p.h * .5, 'upper iron bars let light through instead of casting a solid wall shadow');
});

test('editor import and compile retain iron construction, counter-swing and the widened opening', () => {
  const { G, AbyssEditorModel: M } = runtime();
  const project = M.fromCatalog({ entry: G.Map.entry(), scenes: G.Map.ids().map(id => ({ id,
    source: G.Map.source(id), parsed: G.Map.get(id) })), ui: [] });
  M.validate(project);
  for (const id of ['ch1.courtyard', 'ch1.forest']) {
    const scene = project.scenes.find(s => s.id === id), source = M.compileScene(scene);
    G.Map.replace(id, source);
    const p = G.Map.build(id).props.find(p => p.doorStyle === 'iron-double');
    assert.ok(p); assert.equal(p.tw, 3); assert.equal(p.h, 60);
    assert.equal(p.doorSwing, id === 'ch1.courtyard' ? 1 : -1);
    assert.equal(source.tiles[id === 'ch1.courtyard' ? 0 : 55], '###############...##############');
  }
});
