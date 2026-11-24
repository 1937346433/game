'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
function runtime() {
  const context = vm.createContext({ console, setTimeout, clearTimeout, performance, document: { getElementById: () => null }, localStorage: { getItem: () => null, setItem: () => {} } });
  vm.runInContext('var window = globalThis; window.addEventListener = function () {};', context);
  for (const name of ['core', 'world', 'map', 'story', 'story-data', 'map-data', 'editor-model']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/', name + '.js'), 'utf8'), context, { filename: name + '.js' });
  }
  vm.runInContext(`var catalog = { entry: G.Map.entry(), scenes: G.Map.ids().map(function(id) { var d=G.Map.get(id); return {id:id, source:G.Map.source(id), parsed:{markers:d.markers, props:d.props, spawns:d.spawns, spawn:d.spawn, portal:d.portal, enter:d.enter}}; }), ui:[] }; var project = AbyssEditorModel.fromCatalog(catalog);`, context);
  return context;
}
test('imports all existing scenes and round-trips into real map parser', () => {
  const r = runtime();
  assert.deepEqual(Array.from(r.project.scenes, scene => scene.id), Array.from(r.G.Map.ids()));
  for (const id of ['ch1.hall', 'ch1.cellar', 'ch1.courtyard', 'ch1.forest'])
    assert.ok(r.project.scenes.some(scene => scene.id === id), id + ': map is editable');
  for (const s of r.project.scenes) {
    const source = r.G.Map.get(s.id), compiled = r.AbyssEditorModel.compileScene(s);
    assert.equal(compiled.props.length, source.props.length);
    assert.equal(compiled.spawns.length, source.spawns.length);
    assert.equal(r.G.Map.validate(s.id, compiled).length, 0);
    r.G.Map.replace(s.id, compiled);
    const result = r.G.Map.get(s.id);
    source.props.forEach((p, i) => {
      assert.equal(result.props[i].x, p.x); assert.equal(result.props[i].y, p.y);
      assert.equal(result.props[i].kind, p.kind); assert.equal(result.props[i].h, p.h);
      assert.equal(result.props[i].solid, p.solid); assert.equal(result.props[i].solidIf, p.solidIf);
    });
  }
  assert.equal(r.G.Map.errors().length, 0);
});
test('marker bindings move props and story markers together', () => {
  const r = runtime(), M = r.AbyssEditorModel, s = r.project.scenes[0];
  const marker = s.nodes.find(n => n.type === 'marker' && n.data.key === '书桌');
  const prop = s.nodes.find(n => n.type === 'prop' && n.anchorId === marker.id);
  const before = M.point(s, prop); marker.x += 48; marker.y += 16;
  assert.equal(M.point(s, prop).x, before.x + 48);
  const map = M.compileScene(s);
  assert.equal(map.markers['书桌'].x, marker.x);
  assert.equal(map.props.find(p => p.label === prop.name).at.x, before.x + 48);
});
test('conditional lamp light survives editing, map rebuilds and restored story flags', () => {
  const r = runtime(), M = r.AbyssEditorModel;
  const hall = r.project.scenes.find(scene => scene.id === 'ch1.hall');
  const compiled = M.compileScene(hall);
  const source = compiled.props.find(prop => prop.label === '书房立灯');
  assert.equal(source.litIf, 'ch1_书房灯已点亮');
  r.G.Map.replace('ch1.hall', compiled);
  r.G.Story.setFlag('ch1_书房灯已点亮', 1);
  const world = r.G.Map.build('ch1.hall');
  assert.equal(world.props.find(prop => prop.label === '书房立灯').lit, true);
  r.G.Story.setFlag('ch1_书房灯已点亮', 0); r.G.Map.refreshBlocks(world);
  assert.equal(world.props.find(prop => prop.label === '书房立灯').lit, false);
});
test('history is transactional, immutable and monotonic', () => {
  const r = runtime(), M = r.AbyssEditorModel, store = new M.Store(r.project);
  const original = JSON.stringify(store.project);
  store.commit(p => { p.scenes[0].nodes[0].x += 8; });
  assert.notEqual(JSON.stringify(store.project), original); assert.equal(store.revision, 1);
  store.undo(); assert.equal(JSON.stringify(store.project), original); assert.equal(store.revision, 2);
  store.redo(); assert.equal(store.revision, 3);
  const before = JSON.stringify(store.project);
  assert.throws(() => store.commit(p => { p.scenes[0].nodes[0].x = NaN; }));
  assert.equal(JSON.stringify(store.project), before); assert.equal(store.revision, 3);
});
test('rejects cyclic parents, duplicate IDs, missing bindings and future versions', () => {
  const r = runtime(), M = r.AbyssEditorModel;
  for (const mutate of [
    p => { p.schemaVersion = 2; },
    p => { p.scenes[0].nodes[1].id = p.scenes[0].nodes[0].id; },
    p => { p.scenes[0].nodes[0].anchorId = 'missing'; },
    p => { const n = M.node('group', 0, 0); n.parentId = n.id; p.scenes[0].nodes.push(n); }
  ]) { const p = M.clone(r.project); mutate(p); assert.throws(() => M.validate(p)); }
  assert.throws(() => M.parse('{"__proto__":{},"schemaVersion":1}'));
});
test('native validation does not mutate valid registry or diagnostics', () => {
  const r = runtime(), before = JSON.stringify(r.G.Map.source('ch1.hall'));
  const errorsBefore = JSON.stringify(r.G.Map.errors());
  const invalid = r.AbyssEditorModel.compileScene(r.project.scenes[0]); invalid.spawn = { x: 0, y: 0 };
  assert.ok(r.G.Map.validate('ch1.hall', invalid).length > 0);
  assert.throws(() => r.G.Map.replace('ch1.hall', invalid));
  assert.equal(JSON.stringify(r.G.Map.source('ch1.hall')), before);
  assert.equal(JSON.stringify(r.G.Map.errors()), errorsBefore);
});
test('components configure real collision, lighting, appearance and spawn definitions', () => {
  const r = runtime(), M = r.AbyssEditorModel, s = r.project.scenes[0];
  const n = M.node('prop', 400, 300, 'crate'); n.components.Appearance.color = '#112233'; n.components.Appearance.height = 50;
  n.components.PointLight = { enabled: true }; s.nodes.push(n);
  let map = M.compileScene(s), p = map.props.find(p => p.label === n.name);
  assert.equal(p.solid, true); assert.equal(p.lit, true); assert.equal(p.color, '#112233'); assert.equal(p.h, 50);
  delete n.components.Collision; map = M.compileScene(s); p = map.props.find(p => p.label === n.name); assert.equal(p.solid, false);
  const spawn = M.node('spawn', 400, 400); spawn.components.Spawn.kind = 'shooter'; s.nodes.push(spawn);
  assert.equal(M.compileScene(s).spawns.at(-1).kind, 'shooter');
});
test('group translation, enable inheritance and UI data survive exported project', () => {
  const r = runtime(), M = r.AbyssEditorModel, s = r.project.scenes[0];
  const group = M.node('group', 10, 20), ui = M.node('ui', 100, 200, 'button');
  ui.parentId = group.id; s.nodes.push(group, ui); M.validate(r.project);
  assert.equal(M.point(s, ui).x, 110); group.enabled = false; assert.equal(M.active(s, ui), false);
  const bundle = M.bundle(r.project), roundtrip = M.parse(JSON.stringify(bundle.project));
  assert.equal(roundtrip.scenes[0].nodes.at(-1).components.Action.message, '已触发按钮');
});
test('optional menu nodes validate, round-trip and reject invalid targets', () => {
  const r = runtime(), M = r.AbyssEditorModel;
  assert.equal(M.validate(M.clone(r.project)).menu, undefined, 'legacy projects without menu remain valid');
  const project = M.fromCatalog({ ...{
    entry: r.G.Map.entry(), scenes: r.G.Map.ids().map(id => {
      const d = r.G.Map.get(id); return { id, source: r.G.Map.source(id), parsed: { markers: d.markers, props: d.props, spawns: d.spawns, spawn: d.spawn, portal: d.portal, enter: d.enter } };
    }), ui: []
  }, menu: [{ target: 'btn-story', name: '进入剧情', text: '进入剧情', x: 20, y: 30, width: 180, height: 48 }] });
  assert.equal(project.menu.nodes.length, 1);
  assert.equal(project.menu.nodes[0].components.Text.text, '进入剧情');
  assert.equal(M.parse(JSON.stringify(project)).menu.nodes[0].data.target, 'btn-story');
  const invalid = M.clone(project); invalid.menu.nodes[0].data.target = 'dangerous-action';
  assert.throws(() => M.validate(invalid));
  const missingText = M.clone(project); delete missingText.menu.nodes[0].components.Text;
  assert.throws(() => M.validate(missingText));
  const unsafe = M.clone(project); Object.defineProperty(unsafe.menu.nodes[0], '__proto__', { value: {}, enumerable: true });
  assert.throws(() => M.validate(unsafe));
});
test('existing native map self-test still passes and preserves source registry', () => {
  const r = runtime(), before = JSON.stringify(r.G.Map.source('ch1.hall'));
  const result = r.G.Map.selfTest();
  assert.equal(result.pass, result.total, JSON.stringify(result.cases.filter(item => !item.pass)));
  assert.equal(JSON.stringify(r.G.Map.source('ch1.hall')), before);
});
