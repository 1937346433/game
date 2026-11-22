'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '../js', name), 'utf8');

function runtime(options = {}) {
  const calls = [];
  const context = vm.createContext({ console, matchMedia:()=>({matches:!!options.reducedMotion}) });
  vm.runInContext('var window = globalThis; var G = { Views: {} };', context);
  vm.runInContext(read('views/effects.js'), context);
  const effects = context.G.Views.effects;
  const game = { time: 0, world: {}, markers: [] };
  effects.init({ storyMarkers: g => g.markers, softPixelAdd: (...args) => calls.push(args),
    pixelAdd: () => assert.fail('interaction markers must use soft sampling') });
  effects.drawStoryMarkers(game);
  return { context, game, effects, calls,
    step(dt = 1 / 60) {
      game.time += dt; calls.length = 0; effects.drawStoryMarkers(game); return calls.map(c => c.slice());
    },
    settle() { for (let i = 0; i < 120; i++) this.step(); return calls.map(c => c.slice()); }
  };
}
const marker = (id = 'desk', x = 100, near = false) => ({ id, x, y: 100, kind: 'interact', near });

function hintRuntime(options) {
  const r=runtime(options),nodes=[];
  const root={clientWidth:960,clientHeight:540,classList:{toggle(){}},appendChild:n=>nodes.push(n),textContent:''};
  r.context.document={getElementById:()=>root,createElement:()=>{
    const node={className:'',style:{},attributes:{},firstChild:{firstChild:{textContent:''}},
      setAttribute(k,v){this.attributes[k]=v;},remove(){const i=nodes.indexOf(this);if(i>=0)nodes.splice(i,1);}};
    return node;
  }};
  r.context.G.Render3D={SW:960,SH:540,project:(x,y)=>({x,y:y+100,depth:100})};
  r.game.state='playing';r.nodes=nodes;
  r.paint=function(dt=1/60){this.step(dt);this.effects.drawInteractionHints(this.game);};
  r.brightness=()=>Number(/brightness\(([^)]+)\)/.exec(nodes[0].style.filter)[1]);
  return r;
}
function close(a, b, tolerance = 1e-8) {
  assert.equal(a.length, b.length);
  a.forEach((row, i) => row.forEach((value, j) => assert.ok(Math.abs(value - b[i][j]) < tolerance,
    `${i}:${j} ${value} vs ${b[i][j]}`)));
}

test('marker trajectories and emphasis agree at 30, 60 and 120 FPS', () => {
  const results = [30, 60, 120].map(fps => {
    const r = runtime(); r.game.markers = [marker()];
    for (let i = 1; i <= fps * 3; i++) { r.game.markers[0].near = i > fps; r.step(1 / fps); }
    return r.calls;
  });
  close(results[0], results[1]); close(results[1], results[2]);
});

test('list reordering or removing a preceding marker does not reset surviving phases', () => {
  const r = runtime(), a = marker('a', 100), b = marker('b', 1000);
  r.game.markers = [a, b]; r.settle();
  const before = r.calls.filter(c => c[0] > 900).map(c => c.slice());
  r.game.markers = [b, a];
  close(before, r.step(0).filter(c => c[0] > 900));
  r.game.markers = [b];
  close(before, r.step(0).filter(c => c[0] > 900));
});

test('entering interaction range eases brightness, size and orbit instead of switching instantly', () => {
  const r = runtime(); r.game.markers = [marker()]; const before = r.settle();
  r.game.markers[0].near = true;
  close(before, r.step(0));
  const after = r.step();
  assert.equal(after.length, before.length);
  after.forEach((c, i) => {
    assert.ok(Math.hypot(c[0] - before[i][0], c[1] - before[i][1], c[2] - before[i][2]) < .8);
    assert.ok(Math.abs(c[6] - before[i][6]) < .12);
    assert.ok(Math.abs(c[7] - before[i][7]) < .04);
  });
});

test('visibility fades out and releases records; changing maps cannot leave ghosts', () => {
  const r = runtime(); r.game.markers = [marker()]; r.settle();
  r.game.markers = [];
  assert.ok(r.step().length > 0);
  for (let i = 0; i < 60; i++) r.step();
  assert.equal(r.effects.markerStats().active, 0);
  assert.equal(r.calls.length, 0);
  r.game.markers = [marker()]; r.settle();
  r.game.world = {}; r.game.markers = [marker('new', 2000)];
  assert.equal(r.step().length, 0);
  assert.ok(r.step().every(c => c[0] > 1900));
});

test('long frames advance only one bounded visual step, without catch-up bursts', () => {
  const a = runtime(), b = runtime();
  for (const r of [a, b]) { r.game.markers = [marker()]; r.settle(); }
  close(a.step(100), b.step(.05));
  assert.ok(a.effects.markerStats().points <= 5);
  a.game.time = NaN;
  assert.doesNotThrow(() => a.effects.drawStoryMarkers(a.game));
  a.game.time = 0;
  assert.doesNotThrow(() => a.effects.drawStoryMarkers(a.game));
});

test('lifecycle alpha, radii and neutral-white colors remain finite and bounded', () => {
  const r = runtime(); r.game.markers = [marker('desk', 100, true)];
  let previousCore = null;
  for (let i = 0; i < 1200; i++) {
    const calls = r.step(1 / 120);
    for (const c of calls) {
      assert.ok(c.every(Number.isFinite));
      assert.ok(c[6] > 0 && c[6] <= 1);
      assert.ok(c[7] >= .7 && c[7] <= 1.25);
      assert.ok(c.slice(3, 6).every(v => v >= 216 && v <= 246));
    }
    if (calls.length && previousCore) assert.ok(Math.hypot(...calls[0].slice(0, 3).map((v, j) => v - previousCore[j])) < .2);
    if (calls.length) previousCore = calls[0].slice(0, 3);
  }
});

test('fixed marker budget gives nearby interactions priority under saturation', () => {
  const r = runtime(); r.game.markers = Array.from({ length: 70 }, (_, i) => marker('far-' + i, i * 100));
  r.settle();
  assert.equal(r.effects.markerStats().active, 32);
  r.game.markers.push(marker('nearby', 99999, true));
  assert.ok(r.step().some(c => c[0] > 99000));
  assert.ok(r.effects.markerStats().points <= 160);
  for (let i = 0; i < 300; i++) {
    r.game.markers = [marker('changing-' + i, i * 10, true)]; r.step();
    assert.ok(r.effects.markerStats().active <= 32);
    assert.ok(r.effects.markerStats().points <= 160);
  }
});

test('touch markers stay smaller in count and do not consume gameplay randomness', () => {
  const r = runtime();
  vm.runInContext('Math.random = function () { throw new Error("gameplay RNG consumed"); };', r.context);
  r.game.markers = [{ ...marker(), kind: 'touch' }]; r.settle();
  assert.ok(r.calls.length > 0 && r.calls.length <= 3);
});

test('discovery excludes distant and obstructed targets, but keeps the selected action visible', () => {
  const r = runtime();
  r.game.player = { x: 100, y: 100 };
  r.game.world.hasLineOfSight = (x0, y0, x1) => x1 < 180;
  r.game.markers = [marker('visible', 140), marker('behind-wall', 220), marker('far', 500),
    {...marker('selected', 230, true), focused:true}];
  r.settle();
  assert.equal(r.effects.markerStats().active, 2);
  assert.ok(r.calls.some(c => Math.abs(c[0] - 140) < 10));
  assert.ok(r.calls.some(c => Math.abs(c[0] - 230) < 10));
  r.game.world.hasLineOfSight = () => false;
  r.game.markers[1].focused = true; r.game.markers[3].focused = false;
  r.settle();
  assert.equal(r.effects.markerStats().active, 1);
  assert.ok(r.calls.every(c => Math.abs(c[0] - 220) < 10));
});

test('unfocused interaction hints fade into room darkness while the selected key stays readable',()=>{
  const r=hintRuntime();r.game.player={x:100,y:100};
  r.game.markers=[marker('near',140),marker('edge',200),marker('dark',300),
    {...marker('selected',220,true),y:180,focused:true}];
  r.context.G.Lights={enabled:true,visibilityAt:x=>x<180?1:x<250?.15:.003};
  r.settle();r.effects.drawInteractionHints(r.game);
  const node=id=>r.nodes.find(n=>n.attributes['data-marker-id']===id);
  assert.ok(Number(node('near').style.opacity)>.85);
  assert.ok(Number(node('edge').style.opacity)<.15);
  assert.equal(node('dark'),undefined,'dark rooms do not expose a remote interaction pin');
  assert.ok(Number(node('selected').style.opacity)>.95,'the available E action remains readable');
  r.context.G.Lights.visibilityAt=()=>.003;r.effects.drawInteractionHints(r.game);
  assert.equal(r.nodes.length,1,'walking away removes all unfocused pins immediately');
  r.context.G.Lights.visibilityAt=()=>1;r.effects.drawInteractionHints(r.game);
  assert.ok(node('dark'),'a lit target reappears even when outside the player micro-light');
});

test('the focused interaction can replace nearby decorations when the marker pool is full', () => {
  const r = runtime(); r.game.markers = Array.from({length:32}, (_,i) => marker('near-'+i, i*100, true));
  r.settle();
  r.game.markers.push({...marker('focused',99999,true), focused:true});
  assert.ok(r.step().some(c => c[0] > 99000));
  assert.equal(r.effects.markerStats().active, 32);
});

test('accepted interactions smoothly dim both focused icons and particles; untouched hint text stays bright',()=>{
  const r=hintRuntime(),control=hintRuntime();
  for(const current of [r,control]){
    current.game.markers=[{...marker('desk',100,true),focused:true,hintStatus:'已开启'}];
    for(let i=0;i<60;i++)current.paint();
    assert.equal(current.brightness(),1);
    assert.equal(current.nodes[0].attributes['data-interacted'],'false');
  }
  r.game.markers[0].interacted=true;
  r.paint(0);assert.equal(r.brightness(),1,'no instant brightness jump');
  let previous=1;
  for(let i=0;i<30;i++){
    r.paint();control.paint();const brightness=r.brightness();
    assert.ok(brightness<previous&&previous-brightness<.06,'monotonic eased dimming');previous=brightness;
  }
  assert.ok(r.brightness()>.55&&r.brightness()<.57,'settled near 55% brightness within half a second');
  assert.equal(r.nodes[0].firstChild.firstChild.textContent,'E','repeat interactions stay usable');
  assert.ok(r.calls[0][6]<control.calls[0][6]*.5,'ambient particles dim too');
  assert.equal(control.brightness(),1,'unvisited neighbours never dim');
});

test('dimming duration is frame-rate independent and saved locations start dark without flashing',()=>{
  const values=[30,60,120].map(fps=>{
    const r=hintRuntime();r.game.markers=[marker()];r.paint(0);
    r.game.markers[0].interacted=true;
    for(let i=0;i<fps*.4;i++)r.paint(1/fps);
    return r.brightness();
  });
  assert.deepEqual(values,[values[0],values[0],values[0]]);
  const saved=hintRuntime();saved.game.markers=[{...marker(),interacted:true}];saved.paint();
  assert.equal(saved.brightness(),.55);
  saved.game.world={};saved.paint();saved.paint();assert.equal(saved.brightness(),.55,'re-entered map starts dark');
});

test('event-variant changes reuse one dimming state and reduced motion applies the saved state directly',()=>{
  const r=hintRuntime();r.game.markers=[{...marker('closed'),stateKey:'room:door'}];r.paint();
  const node=r.nodes[0];
  r.game.markers=[{...marker('open'),stateKey:'room:door',interacted:true}];r.paint(0);
  assert.equal(r.nodes[0],node);assert.equal(r.brightness(),1);
  r.paint();assert.ok(r.brightness()<1&&r.brightness()>.9);
  assert.equal(node.attributes['data-marker-id'],'open');
  const reduced=hintRuntime({reducedMotion:true});reduced.game.markers=[marker()];reduced.paint();
  reduced.game.markers[0].interacted=true;reduced.paint();assert.equal(reduced.brightness(),.55);
});

function raster() {
  let pixels, port;
  const document = { createElement: () => ({ getContext: () => ({
    createImageData(w, h) {
      const data = new Uint8ClampedArray(w * h * 4); pixels = new Uint32Array(data.buffer); return { data };
    }
  }) }) };
  const context = vm.createContext({ console, performance, document });
  vm.runInContext('var window = globalThis;', context);
  vm.runInContext(read('core.js'), context);
  context.G.Views = { effects: { init: p => { port = p; }, ready: () => false } };
  vm.runInContext(read('render3d.js'), context);
  context.G.Render3D.selfTest();
  assert.ok(pixels);
  context.G.Render3D.setCamera(0, 0, 0, 300, 0);
  const width=context.G.Render3D.SW, height=context.G.Render3D.SH, pixelScale=width/320;
  const scale = height / 2 / Math.tan(.74 / 2);
  return { port, pixels,
    paint(sx, sy = 90.3, alpha = .9, radius = .95) {
      pixels.fill(0xff000000);
      port.softPixelAdd((sx - 160) * pixelScale * 300 / scale, 0, (90 - sy) * pixelScale * 300 / scale, 220, 220, 220, alpha, radius);
      let total = 0, weighted = 0, count = 0;
      pixels.forEach((p, i) => { const v = p & 255; if (v) { count++; total += v; weighted += (i % width + .5) * v; } });
      return { total:total/(pixelScale*pixelScale), centroid: total ? weighted / total / pixelScale : 0, count };
    }
  };
}

test('soft raster sampling spreads a point within a bounded footprint and conserves light', () => {
  const r = raster();
  for (const radius of [.7, .95, 1.25, 1000]) {
    const sample = r.paint(160.23, 90.31, .9, radius);
    assert.ok(sample.count > 1 && sample.count <= 36);
    assert.ok(sample.total >= 188 && sample.total <= 198);
  }
});

test('subpixel motion shifts the light centroid continuously instead of snapping one pixel', () => {
  const r = raster(); let previous = null;
  for (let i = 0; i <= 40; i++) {
    const current = r.paint(160 + i / 40);
    if (previous) {
      assert.ok(current.centroid >= previous.centroid - .015);
      assert.ok(current.centroid - previous.centroid < .085);
      assert.ok(Math.abs(current.total - previous.total) <= 6);
    }
    previous = current;
  }
});

test('soft sampling clips safely and ignores invalid or behind-camera particles', () => {
  const r = raster();
  assert.ok(r.paint(-.1).total < r.paint(160).total);
  r.pixels.fill(0xff000000);
  r.port.softPixelAdd(NaN, 0, 0, 255, 255, 255, 1, 1);
  r.port.softPixelAdd(0, 400, 0, 255, 255, 255, 1, 1);
  r.port.softPixelAdd(0, 0, 0, 255, 255, 255, 0, 1);
  assert.ok(r.pixels.every(p => p === 0xff000000));
  r.port.pixelAdd(0, 0, 0, 200, 200, 200);
  assert.equal(r.pixels.filter(p => (p & 255) > 0).length, 4, 'combat sparks preserve their screen size at double resolution');
});
