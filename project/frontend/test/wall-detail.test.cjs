'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '../js', name + '.js'), 'utf8');

function runtime(textured = false) {
  const context = vm.createContext({ console });
  vm.runInContext('var window=globalThis;', context);
  vm.runInContext(read('core'), context);
  context.G.Views = {};
  vm.runInContext(read('views/scene'), context);

  const calls = [];
  const camera = { x: 320, y: 320 };
  const port = {
    torch: { reset() {}, count: () => 0, add() {} },
    planeYSpan: () => ({ lo: 0, hi: 640 }),
    rowXSpan: () => true,
    rowSpan: () => ({ lo: 0, hi: 640 }),
    camera: () => camera,
    WALL_H: 46,
    face(...args) {
      calls.push({
        kind: 'face', normal: args.slice(0, 3), color: args.slice(3, 6),
        vertices: args.slice(6, 18), alpha: args[18], mode: args[19]
      });
    },
    flatQuad(...args) { calls.push({ kind: 'flatQuad', args }); },
    wallFade: () => 1,
    beginCover(alpha) { calls.push({ kind: 'beginCover', alpha }); },
    endCover() { calls.push({ kind: 'endCover' }); },
    torchSpot: () => null
  };
  if (textured) port.wallSurface = (...args) => calls.push({ kind: 'wallSurface', args: args.slice(0, 10), texture: args[10] });
  context.G.Views.scene.init(port);

  const wall = [6, 6];
  const world = {
    floor: 3, W: 20, H: 20, decor: [],
    isWall(tx, ty) { return tx === wall[0] && ty === wall[1]; }
  };
  return {
    context, scene: context.G.Views.scene, port, camera, world, calls,
    draw(includeFade = false) {
      calls.length = 0;
      this.scene.drawWorld(world);
      if (includeFade) this.scene.drawFadedWalls(world);
      return calls.slice();
    },
    setWall(tx, ty) { wall[0] = tx; wall[1] = ty; },
    setFade(value) { port.wallFade = () => value; }
  };
}

function sideFaces(calls, nx, ny) {
  return calls.filter(call => call.kind === 'face' && call.normal[0] === nx && call.normal[1] === ny && call.normal[2] === 0);
}

function verticalSpan(face) {
  const z = [face.vertices[2], face.vertices[5], face.vertices[8], face.vertices[11]];
  return Math.max(...z) - Math.min(...z);
}

function horizontalSpan(face) {
  const points = [
    [face.vertices[0], face.vertices[1]], [face.vertices[3], face.vertices[4]],
    [face.vertices[6], face.vertices[7]], [face.vertices[9], face.vertices[10]]
  ];
  let longest = 0;
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
    longest = Math.max(longest, Math.hypot(points[i][0] - points[j][0], points[i][1] - points[j][1]));
  }
  return longest;
}

function stableFaceSnapshot(calls) {
  return calls.filter(call => call.kind === 'face').map(call => ({
    normal: call.normal, color: call.color, vertices: call.vertices,
    alpha: call.alpha, mode: call.mode
  }));
}

test('isolated walls expose deterministic detail on all four view-facing sides within a bounded face budget', () => {
  const r = runtime();
  const directions = [[0, 1], [0, -1], [1, 0], [-1, 0]];
  for (const [nx, ny] of directions) {
    r.setWall(6, 6);
    const faces = sideFaces(r.draw(), nx, ny);
    assert.ok(faces.length >= 5, `${nx},${ny} needs courses, seams and wear detail: ${faces.length}`);
    const detail = faces.filter(face => verticalSpan(face) <= 14 && horizontalSpan(face) < 31.5);
    assert.ok(detail.length >= 3, `${nx},${ny} needs several bounded surface details: ${detail.length}`);
    assert.ok(faces.length <= 80, `${nx},${ny} wall face budget exceeded: ${faces.length}`);
    for (const face of faces) {
      assert.ok(face.normal.every(Number.isFinite));
      assert.ok(face.color.every(Number.isFinite));
      assert.ok(face.vertices.length === 12 && face.vertices.every(Number.isFinite));
    }
  }
});

test('wall courses and wear remain world-anchored when the camera moves', () => {
  const r = runtime();
  const first = stableFaceSnapshot(r.draw());
  r.camera.x += 137.25;
  r.camera.y -= 91.5;
  const moved = stableFaceSnapshot(r.draw());
  assert.deepEqual(moved, first, 'wall detail must not shimmer or re-seed with the camera');
});

test('faded wall redraw keeps the same detail geometry and does not collect extra torches', () => {
  const r = runtime();
  const opaque = stableFaceSnapshot(r.draw());
  r.setFade(.42);
  const faded = r.draw(true);
  const redraw = stableFaceSnapshot(faded);
  assert.deepEqual(redraw, opaque, 'cover redraw must include courses, chips and wear exactly once');
  assert.deepEqual(faded.filter(call => call.kind === 'beginCover').map(call => call.alpha), [.42]);
  assert.equal(faded.filter(call => call.kind === 'endCover').length, 1);
});

test('wall materials reuse a bounded mip pool and remain attached across movement, map changes and cover redraws', () => {
  const r = runtime(true), textures = new Set();
  vm.runInContext('Math.random=()=>{throw Error("wall used gameplay randomness");};', r.context);
  for (let floor = 1; floor <= 8; floor++) for (let x = 4; x < 8; x++) {
    r.world.floor = floor; r.setWall(x, 6);
    for (const call of r.draw()) if (call.texture) textures.add(call.texture);
  }
  assert.equal(textures.size, 16);
  assert.equal(r.scene.wallMaterialStats().bytes, 393120);
  for (const levels of textures) {
    assert.deepEqual(Array.from(levels, l => [l.width, l.height]), [[64,96],[32,48],[16,24],[8,12],[4,6],[2,3]]);
    assert.ok(new Set(levels[0].albedo).size > 45, 'stone variation and recessed mortar');
    assert.ok(levels[0].normalU.some(n => n > 20) && levels[0].normalU.some(n => n < -20));
    assert.ok(levels[0].normalV.some(n => n > 20) && levels[0].normalV.some(n => n < -20));
    const energy = l => [...l.normalU, ...l.normalV].reduce((s,v) => s + v*v, 0) / (l.width*l.height*2);
    assert.ok(energy(levels[5]) < energy(levels[0]) * .1, 'distant normals filter away instead of sparkling');
  }
  const first = r.draw().filter(c => c.texture);
  r.camera.x += 91.3; r.camera.y -= 42.8;
  assert.deepEqual(r.draw().filter(c => c.texture), first);
  r.setFade(.42);
  assert.deepEqual(r.draw(true).filter(c => c.texture), first, 'one textured surface per side in the cover pass');
  assert.equal(r.scene.wallMaterialStats().bytes, 393120);
});

test('running-bond stones and their normals meet across adjacent wall cells', () => {
  const r = runtime(true);
  const front = () => r.draw().find(c => c.texture && c.args[0] === 0 && c.args[1] === 1).texture[0];
  for (let x = 4; x < 9; x++) {
    r.setWall(x, 6); const a = front();
    r.setWall(x + 1, 6); const b = front();
    for (const y of [8,16,24,72,80,88]) {
      assert.ok(Math.abs(a.albedo[y*64+63] - b.albedo[y*64]) <= 4, 'no artificial seam through a spanning stone');
      assert.ok(Math.abs(a.normalU[y*64+63] - b.normalU[y*64]) <= 12, 'height derivatives share an apron');
    }
  }
});

function raster() {
  let port, pixels, allocations = 0;
  const off = { createImageData(w,h) { allocations++; return {data:new Uint8ClampedArray(w*h*4)}; },
    putImageData(data) { pixels = new Uint32Array(data.data.buffer); } };
  const context = vm.createContext({ console, performance, document: {createElement:()=>({getContext:()=>off})} });
  vm.runInContext('var window=globalThis;', context);
  vm.runInContext(read('core'), context); vm.runInContext(read('lights'), context);
  context.G.Views = {effects:{init:p=>{port=p;},ready:()=>false}};
  vm.runInContext(read('render3d'), context);
  const noop=()=>{}, game={canvas:{width:960},ctx:{setTransform:noop,save:noop,restore:noop,drawImage:noop},dpr:1,world:null,player:null,time:0};
  const R=context.G.Render3D;
  return { R, G:context.G, get port(){return port;}, get pixels(){return pixels;}, get allocations(){return allocations;},
    clear(mode='fine',camera=[0,0,0,160,.78]) { R.setQuality(mode); R.render(game,1/60); R.setCamera(...camera); },
    at(x,y,z) { const p=R.project(x,y,z); return Math.floor(p.y)*R.SW+Math.floor(p.x); } };
}

function constantMaterial(albedo=128,normalU=0,normalV=0) {
  return [64,32,16,8,4,2].map(w=>({width:w,height:w*1.5,
    albedo:new Uint8Array(w*w*1.5).fill(albedo),normalU:new Int8Array(w*w*1.5).fill(normalU),normalV:new Int8Array(w*w*1.5).fill(normalV)}));
}

test('textured walls match quad coverage at all resolutions, on four orientations, at distance and through near clipping', () => {
  const r=raster(), texture=constantMaterial();
  const cases=[
    {wall:[0,1,-16,0,16,0,46],camera:[0,0,0,160,.78]},
    {wall:[0,-1,16,0,-16,0,46],camera:[0,0,0,160,Math.PI-.78]},
    {wall:[1,0,-24,-16,-24,32,46],camera:[0,0,0,160,.78]},
    {wall:[-1,0,24,32,24,-16,46],camera:[0,0,0,160,.78]},
    {wall:[0,1,-16,0,16,0,46],camera:[0,0,0,750,.78]},
    {wall:[1,0,-10,-60,-10,100,46],camera:[0,0,0,40,.78]}
  ];
  for (const mode of ['fine','balanced','performance']) for (const {wall,camera} of cases) {
    const [nx,ny,ax,ay,bx,by,h]=wall;
    r.clear(mode,camera); const background=new Uint32Array(r.pixels);
    r.port.wallSurface(nx,ny,160,160,160,ax,ay,bx,by,h,texture);
    const painted=Uint8Array.from(r.pixels,(v,i)=>v!==background[i]);
    r.clear(mode,camera);r.port.face(nx,ny,0,160,160,160,ax,ay,0,bx,by,0,bx,by,h,ax,ay,h);
    let count=0,difference=0;
    r.pixels.forEach((v,i)=>{const filled=v!==background[i];if(filled)count++;if(filled!==!!painted[i])difference++;});
    assert.ok(count>20,'surface in view');
    assert.ok(difference<=6,`${mode} ${wall}: only edge rounding differs (${difference}/${count})`);
  }
  assert.equal(r.allocations,3,'quality changes reuse the existing buffers');
});

test('wall texture depth and a single cover blend preserve foreground objects and later transparent effects', () => {
  const r=raster(), texture=constantMaterial();
  const wall=()=>r.port.wallSurface(0,1,160,160,160,-16,0,16,0,46,texture);
  const plane=(y,red,green,blue)=>r.port.face(0,1,0,red,green,blue,-16,y,0,16,y,0,16,y,46,-16,y,46);
  r.clear(); plane(2,230,40,30); const foreground=r.pixels[r.at(0,2,20)];wall();
  assert.equal(r.pixels[r.at(0,2,20)],foreground);
  r.clear(); wall(); const opaque=r.pixels[r.at(0,0,20)];
  r.clear(); plane(-2,30,90,180);const background=r.pixels[r.at(0,0,20)];
  r.port.beginCover(.4);wall();r.port.endCover();
  const faded=r.pixels[r.at(0,0,20)];
  for(const shift of [0,8,16]) assert.ok(Math.abs(((faded>>>shift)&255)-(((background>>>shift)&255)*.6+((opaque>>>shift)&255)*.4))<=1);
  plane(-1,240,30,20);const later=r.pixels[r.at(0,-1,20)];
  assert.ok((later&255)>((later>>>8)&255)*3,'the cover material did not write opaque depth');
});

test('wall texels stay in world space and mip transitions change gradually as the camera recedes', () => {
  const r=raster(),texture=constantMaterial();
  for (const level of texture) for (let y=0;y<level.height;y++) for(let x=level.width/2;x<level.width;x++) level.albedo[y*level.width+x]=160;
  let first;
  for (const offset of [0,.2,.5,1,3]) {
    r.clear('fine',[offset,0,0,160,.78]);
    r.port.wallSurface(0,1,160,160,160,-16,0,16,0,46,texture);
    const color=r.pixels[r.at(8,0,23)];
    if(first!==undefined)assert.equal(color,first,'a fixed world texel must not drift with the camera');first=color;
  }
  const lodTexture=constantMaterial();
  lodTexture.forEach((level,i)=>level.albedo.fill(160-i*25));
  let previous,change=0;
  for(let distance=210;distance<=550;distance+=4) {
    r.clear('fine',[0,0,23,distance,.78]);
    r.port.wallSurface(0,1,160,160,160,-16,0,16,0,46,lodTexture);
    const color=r.pixels[r.at(0,0,23)]&255;
    if(previous!==undefined){assert.ok(Math.abs(color-previous)<=4,'mips blend across distance thresholds');change+=Math.abs(color-previous);}
    previous=color;
  }
  assert.ok(change>=20,'the sweep actually crosses different detail levels');
});

test('height normals respond to actual light direction and vanish in ambient-only lighting', () => {
  const r=raster(), world={W:32,H:32,light:.5,isWall:()=>false,props:[]};
  const materials=[constantMaterial(128,-65),constantMaterial(128,65)];
  function samples(lights) {
    return materials.map(material=>{
      r.clear('fine',[336,320,0,160,.78]);r.G.Lights.preview(world,lights);r.G.Lights.dirK=0;
      r.port.wallSurface(0,1,150,150,150,320,320,352,320,46,material);
      return r.pixels[r.at(336,320,23)]&255;
    });
  }
  const left=samples([{x:280,y:355,z:23,R:200,k:1.6}]),right=samples([{x:392,y:355,z:23,R:200,k:1.6}]);
  assert.ok(left[0]>left[1]+16,'left-facing microfacets receive the left lamp');
  assert.ok(right[1]>right[0]+16,'moving the lamp reverses the relief shading');
  assert.equal(...samples([]),'normals do not bake a permanent fake highlight into unlit stone');
});

