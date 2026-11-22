'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Use the production dimensions and transform functions while observing geometry submissions.
function runtime() {
  const context = vm.createContext({ console });
  vm.runInContext('var window = globalThis;', context);
  for (const name of ['core.js', 'views/props.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', name), 'utf8'), context);
  }
  const props = context.G.Views.props, calls = [];
  let emissive = false, ghost = false;
  const init = props.init;
  props.init = port => {
    const recorder = { ...port, coverDrawing: () => ghost,
      emissive(on) { emissive = on; } };
    for (const name of ['box', 'localBox', 'localBar', 'octagonal', 'face', 'tri',
      'billboardQuad', 'lightHalo', 'castShadow', 'shadowDisc']) {
      recorder[name] = (...args) => calls.push({ name, args, emissive });
    }
    init(recorder);
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/render3d.js'), 'utf8'), context);
  return {
    draw(prop, time = 3) { calls.length = 0; props.drawProp(prop, time); return calls.slice(); },
    get emissive() { return emissive; },
    set ghost(on) { ghost = on; }
  };
}

function prop(kind, extra = {}) {
  return Object.freeze({ kind, x: 160, y: 160, tw: 1.2, th: .8, rot: 0,
    solidNow: true, lit: true, ...extra });
}

test('detailed props submit finite, deterministic geometry without changing game data', () => {
  const r = runtime();
  for (const kind of ['desk', 'shelf', 'crate', 'barrel', 'lamp', 'pillar', 'altar', 'stele', 'door', 'urn', 'planter', 'sack', 'books', 'rug', 'banner']) {
    for (const yaw of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
      const p = prop(kind, { rot: yaw }), before = JSON.stringify(p);
      const first = r.draw(p);
      assert.ok(first.length > 0, kind);
      assert.deepEqual(r.draw(p), first, `${kind}: identical poses must produce identical geometry`);
      assert.equal(JSON.stringify(p), before);
      for (const call of first) {
        assert.ok(call.args.filter(v => typeof v === 'number').every(Number.isFinite), kind + ': ' + call.name);
      }
      assert.equal(r.emissive, false, kind + ': emissive state must be restored');
    }
  }
});

test('switching the lamp off removes all emissive geometry and glow', () => {
  const r = runtime();
  const lit = r.draw(prop('lamp', { lit: true }));
  assert.ok(lit.some(call => call.emissive));
  assert.ok(lit.some(call => call.name === 'lightHalo'));
  assert.ok(lit.every(call => call.name !== 'billboardQuad'), 'lamp bloom is no longer a flat square');
  const unlit = r.draw(prop('lamp', { lit: false }));
  assert.ok(unlit.length > 0, 'the lamp frame remains visible');
  assert.ok(unlit.every(call => !call.emissive), 'the added wick must turn off with the old lamp head');
  assert.ok(unlit.every(call => call.name !== 'billboardQuad' && call.name !== 'lightHalo'));
  assert.equal(r.emissive, false);
});

test('decorations share the existing barrel and stele default rotations', () => {
  const r = runtime();
  for (const [kind, defaultYaw] of [['barrel', 0.3927], ['stele', 0.785398]]) {
    const geometry = p => r.draw(p).filter(call => !['castShadow', 'shadowDisc'].includes(call.name));
    assert.deepEqual(geometry(prop(kind, { rot: 0 })), geometry(prop(kind, { rot: defaultYaw })), kind);
  }
});

test('an open door renders its two jambs and leaves no floating panels, hinges or handle', () => {
  const r = runtime();
  const closed = r.draw(prop('door'));
  assert.ok(closed.length > 10);
  for (const rot of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
    const open = r.draw(prop('door', { solidNow: false, rot }));
    assert.equal(open.length, 2);
    assert.ok(open.every(call => call.name === 'box'));
  }
});

test('cover redraw preserves all model details without casting the shadows a second time', () => {
  const r = runtime();
  for (const kind of ['desk', 'shelf', 'crate', 'barrel', 'pillar', 'altar', 'stele', 'door', 'urn', 'planter', 'sack', 'books']) {
    const p = prop(kind);
    r.ghost = false;
    const opaque = r.draw(p);
    assert.ok(opaque.some(call => call.name === 'castShadow'), kind);
    r.ghost = true;
    const faded = r.draw(p);
    const geometry = opaque.filter(call => !['castShadow', 'shadowDisc'].includes(call.name));
    assert.deepEqual(faded, geometry, kind + ': cover fade must include every detail');
  }
});

test('decorative models have bounded geometry, matte lighting and appropriate shadow behavior', () => {
  const r=runtime();
  for(const kind of ['urn','planter','sack','books','rug','banner']) {
    const calls=r.draw(prop(kind));
    const geometry=calls.filter(c=>!['castShadow','shadowDisc'].includes(c.name));
    assert.ok(geometry.length>3&&geometry.length<=30,kind+': bounded primitives');
    assert.ok(calls.every(c=>!c.emissive&&c.name!=='billboardQuad'),kind+': no additional glowing distractions');
    if(kind==='rug'||kind==='banner') assert.ok(calls.every(c=>!['castShadow','shadowDisc'].includes(c.name)));
    for(const c of calls)if(c.name==='tri'||c.name==='face') {
      assert.ok(Math.abs(Math.hypot(...c.args.slice(0,3))-1)<.00001,kind+': normalized material normals');
    }
  }
});
