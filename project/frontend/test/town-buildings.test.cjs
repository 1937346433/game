'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const plain = value => JSON.parse(JSON.stringify(value));
function runtime() {
  const c = vm.createContext({ console, setTimeout, clearTimeout, performance,
    document: { getElementById: () => null }, localStorage: { getItem: () => null, setItem() {} } });
  vm.runInContext('var window=globalThis;window.addEventListener=function(){};', c);
  for (const name of ['core', 'world', 'map', 'story', 'story-data', 'map-data', 'chapter1-data', 'editor-model', 'views/buildings', 'views/props']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', name + '.js'), 'utf8'), c);
  }
  let calls = [], visible = true, ghost = false, quality = 2;
  const init = c.G.Views.props.init;
  c.G.Views.props.init = port => {
    const recorder = { ...port, boundsVisible: () => visible, coverDrawing: () => ghost, qualityLevel: () => quality };
    for (const name of ['box', 'localBox', 'face', 'tri', 'texturedQuad', 'castShadow', 'shadowDisc']) {
      recorder[name] = (...args) => calls.push({ name, args });
    }
    init(recorder);
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/render3d.js'), 'utf8'), c);
  return { c, G: c.G, draw(p) { calls = []; c.G.Views.props.drawProp(p, 0); return calls; },
    set visible(v) { visible = v; }, set ghost(v) { ghost = v; }, set quality(v) { quality = v; } };
}
function house(extra) {
  return Object.freeze({ kind: 'house', x: 240, y: 240, tw: 4, th: 3, h: 94, rot: 0, solidNow: true, ...extra });
}

test('houses have complete bounded geometry, outward normalized normals and stable materials in every direction', () => {
  const r = runtime();
  for (const rot of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
    const p = house({ rot }), before = JSON.stringify(p), calls = r.draw(p);
    assert.ok(calls.length > 100 && calls.length < 300, 'bounded complete building');
    assert.deepEqual(r.draw(p), calls, 'deterministic geometry and textures');
    assert.equal(JSON.stringify(p), before, 'rendering cannot mutate scene data');
    for (const call of calls) {
      assert.ok(call.args.filter(v => typeof v === 'number').every(Number.isFinite));
      if (['face', 'tri', 'texturedQuad'].includes(call.name)) assert.ok(Math.abs(Math.hypot(...call.args.slice(0, 3)) - 1) < 1e-6);
    }
    const roofs = calls.filter(c => c.name === 'texturedQuad');
    assert.equal(roofs.length, 6, 'three sections on each roof slope');
    assert.ok(roofs.every(c => c.args.at(-1)[0].rgb.some(v => v !== 128)), 'roof tiles have real material detail');
  }
  const colors = r.draw(house({ color: '#a0a58c' })).filter(c => c.name === 'localBox');
  assert.ok(colors.some(c => c.args[9] === 160 && c.args[10] === 165 && c.args[11] === 140), 'editor color is parsed');
});

test('store shells keep the original animated doorway clear instead of drawing a second door', () => {
  const r = runtime(), p = house({ tw: 8, th: 4, h: 112, houseEntrance: true, houseStyle: 'office' });
  const calls = r.draw(p), front = p.th * 16;
  const atDoor = call => {
    if (call.name !== 'localBox') return false;
    const [, , , x, y, z, w, d, h] = call.args;
    return Math.abs(x) < w / 2 && Math.abs(y - front) < d / 2 && z < 24 && z + h > 24;
  };
  assert.ok(!calls.some(atDoor), 'existing doorway has no facade or duplicate door across it');
  assert.ok(calls.some(c => c.name === 'localBox' && c.args[3] === 0 && c.args[5] === 46), 'lintel closes the space above the doorway');
  assert.ok(r.draw(house()).length > calls.length, 'ordinary homes include their own wood door');
});

test('building culling, performance quality and cover redraw preserve the shell without duplicate shadows', () => {
  const r = runtime(), p = house(), normal = r.draw(p);
  r.ghost = true;
  assert.deepEqual(r.draw(p), normal.filter(c => !['castShadow', 'shadowDisc'].includes(c.name)));
  r.quality = 0;
  const cheap = r.draw(p);
  assert.equal(cheap.filter(c => c.name === 'texturedQuad').length, 0);
  assert.ok(cheap.filter(c => c.name === 'face').length >= 18, 'roof and gable trim remain on low quality');
  r.visible = false; assert.deepEqual(r.draw(p), []);
  const a = r.G.Views.buildings.bounds(house({ tw: 8 }));
  const b = r.G.Views.buildings.bounds(house({ tw: 8, rot: Math.PI / 2 }));
  assert.ok(Math.abs(a.x1 - a.x0 - (b.y1 - b.y0)) < 1e-6, 'culling bounds follow rotation');
});

test('six town buildings align with original doors, respect the streets, and survive an editor round trip', () => {
  const r = runtime(), G = r.G, world = G.Map.build('ch1.town');
  const houses = world.props.filter(p => p.kind === 'house');
  assert.equal(houses.length, 6);
  for (const [style, marker] of [['office', '都署门'], ['antique', '拾遗斋门']]) {
    const p = houses.find(p => p.houseStyle === style), door = world.props.find(p => p.kind === 'door' && p.x === world.markers[marker].x && p.y === world.markers[marker].y);
    assert.ok(door && p.houseEntrance); assert.equal(p.solidNow, false);
    assert.equal(p.x, door.x); assert.equal(p.y + p.th * 16, door.y + 16);
    const approach = { x: door.x, y: door.y + 34 }, result = world.resolveCircle(approach.x, approach.y, 9);
    assert.deepEqual(plain(result), approach, style + ' entrance stays open');
  }
  for (const p of houses.filter(p => !p.houseEntrance)) {
    const pushed = world.resolveCircle(p.x, p.y, 9);
    assert.ok(Math.hypot(pushed.x - p.x, pushed.y - p.y) > p.th * 16, 'solid footprint pushes the player out');
    assert.ok(p.x - p.tw * 16 >= 32 && p.x + p.tw * 16 <= world.pixelW - 32, 'footprint inside perimeter wall');
    assert.ok(G.Render3D.propOccluder(p).top >= 85, 'building participates in lighting');
  }
  const M = r.c.AbyssEditorModel;
  const project = M.fromCatalog({ entry: G.Map.entry(), scenes: G.Map.ids().map(id => ({ id, source: G.Map.source(id), parsed: G.Map.get(id) })), ui: [] });
  M.validate(project);
  const compiled = M.compileScene(project.scenes.find(s => s.id === 'ch1.town'));
  G.Map.replace('ch1.town', compiled);
  const restored = G.Map.build('ch1.town').props.filter(p => p.kind === 'house');
  const properties = p => [p.x, p.y, p.tw, p.th, p.h, p.houseStyle, p.houseEntrance, p.solid];
  assert.deepEqual(plain(restored.map(properties)), plain(houses.map(properties)));
  const created = M.node('prop', 200, 200, 'house');
  assert.equal(created.width, 128); assert.equal(created.height, 96);
  assert.equal(created.components.Appearance.height, undefined);
});
