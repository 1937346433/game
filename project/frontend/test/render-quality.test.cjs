'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime() {
  let clock = 0, call = 0, cost = 8, allocations = 0, port, pixels;
  const drawTexts = [];
  const document = { createElement() { return { getContext() { return {
    createImageData(w,h) { allocations++;return {data:new Uint8ClampedArray(w*h*4)}; },
    putImageData(data) { pixels = new Uint32Array(data.data.buffer); }
  }; } }; } };
  const context = vm.createContext({console,document,performance:{now(){if(call++%2)clock+=cost;return clock;}}});
  vm.runInContext('var window=globalThis;',context);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/core.js'),'utf8'),context);
  context.G.Views = { effects:{init(p){port=p;},ready:()=>false},scene:{init(){},ready:()=>false} };
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/render3d.js'),'utf8'),context);
  const noop=()=>{},ctx={setTransform:noop,save:noop,restore:noop,drawImage:noop,translate:noop,scale:noop,fillRect:noop,
    createRadialGradient:()=>({addColorStop:noop}),strokeText:noop,fillText:(...args)=>drawTexts.push(args)};
  const game={canvas:{width:960},ctx,dpr:1,state:'playing',world:{showPortal:false,props:[],isWall:()=>false},
    player:null,enemies:[],pickups:[],bullets:[],time:0};
  const renderer=context.G.Render3D;
  return {G:context.G,renderer,game,ctx,drawTexts,get port(){return port;},get pixels(){return pixels;},
    get allocations(){return allocations;},set cost(ms){cost=ms;},
    frame(n=1){while(n--)renderer.render(game,1/60);}
  };
}
function near(a,b,epsilon=1e-6){assert.ok(Math.abs(a-b)<epsilon,`${a} != ${b}`);}

test('all quality levels preserve camera framing and reuse a bounded buffer pool',()=>{
  const r=runtime();r.frame();let previous;
  for(let pass=0;pass<3;pass++)for(const mode of ['fine','balanced','performance']){
    assert.equal(r.renderer.setQuality(mode),true);r.frame();r.renderer.setCamera(30,40,0);
    const p=r.renderer.project(70,55,20),norm=[p.x/r.renderer.SW,p.y/r.renderer.SH,p.depth];
    if(previous)norm.forEach((v,i)=>near(v,previous[i]));previous=norm;
    assert.equal(r.renderer.SW/r.renderer.SH,16/9);
    assert.ok(r.renderer.SW>=384&&r.renderer.SW<=640);
    assert.equal(r.ctx.imageSmoothingEnabled,false);
  }
  assert.equal(r.allocations,3);assert.ok(r.renderer.quality().bufferBytes<13*1024*1024);
  assert.equal(r.renderer.setQuality('unknown'),false);
});

test('sustained expensive frames lower precision at frame boundaries; one stall cannot cause a switch',()=>{
  const r=runtime();r.frame(40);assert.equal(r.renderer.SW,640);
  r.cost=70;r.frame();r.cost=8;r.frame(25);assert.equal(r.renderer.SW,640);
  r.cost=22;r.frame(80);assert.equal(r.renderer.SW,480);
  const changes=r.renderer.quality().changes;r.frame(60);assert.equal(r.renderer.quality().changes,changes);
  r.frame(240);assert.equal(r.renderer.SW,384);assert.equal(r.allocations,3);
});

test('recovery requires sustained headroom, and manual modes stay fixed regardless of frame cost',()=>{
  const r=runtime();r.cost=22;r.frame(90);assert.equal(r.renderer.SW,480);
  r.cost=3;r.frame(400);assert.equal(r.renderer.SW,480);
  r.frame(250);assert.equal(r.renderer.SW,640);
  r.renderer.setQuality('balanced');r.cost=40;r.frame(400);assert.equal(r.renderer.SW,480);
  assert.equal(r.allocations,3);
});

test('menu, paused UI and scene loading do not advance the performance controller',()=>{
  const r=runtime();r.cost=30;r.game.state='paused';r.frame(100);assert.equal(r.renderer.SW,640);
  r.game.state='playing';r.frame(5);assert.equal(r.renderer.SW,640);
  for(let i=0;i<20;i++){r.game.world={...r.game.world};r.frame();}
  assert.equal(r.renderer.SW,640);assert.equal(r.allocations,3);
});

test('world floating text projects to identical output positions at every resolution',()=>{
  const r=runtime();r.G.FX.num(50,30,'+22','#fff');let previous;
  for(const mode of ['fine','balanced','performance']){
    r.renderer.setQuality(mode);r.frame();const text=r.drawTexts.at(-1);
    assert.equal(text[0],'+22');if(previous){near(text[1],previous[1]);near(text[2],previous[2]);}previous=text;
  }
});

test('opaque span optimization matches reference coverage and depth in clipped triangles',()=>{
  const r=runtime();r.renderer.setQuality('balanced');r.frame();r.renderer.setCamera(0,0,0,300,0);
  const shapes=[[[-70,0,-30],[60,0,-30],[0,0,60]],[[-600,0,0],[80,0,-70],[0,0,90]],
    [[-20,0,-20],[20,0,-20],[.01,0,60]],[[0,0,-40],[.01,0,50],[1,0,20]]];
  for(const vertices of shapes){
    r.frame();r.renderer.setCamera(0,0,0,300,0);
    r.port.tri(0,1,0,160,120,80,...vertices.flat());const opaque=new Uint32Array(r.pixels);
    r.frame();r.renderer.setCamera(0,0,0,300,0);
    r.port.tri(0,1,0,160,120,80,...vertices.flat(),1,1);
    let mismatch=0;opaque.forEach((pixel,i)=>{if(pixel!==r.pixels[i])mismatch++;});
    assert.ok(mismatch<=3,'only floating-point boundary rounding may differ: '+mismatch);
  }
});
