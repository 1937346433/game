'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name=>fs.readFileSync(path.join(__dirname,'../js',name+'.js'),'utf8');

function materials() {
  const context = vm.createContext({console});vm.runInContext('var window=globalThis;',context);
  vm.runInContext(read('core'),context);context.G.Views={};vm.runInContext(read('views/scene'),context);
  vm.runInContext('Math.random=()=>{throw Error("gameplay randomness used by floor");};',context);
  const records=[],camera={x:320,y:320};
  const port={torch:{reset(){},count:()=>0},planeYSpan:()=>({lo:0,hi:640}),rowXSpan:()=>true,rowSpan:()=>({lo:0,hi:640}),
    camera:()=>camera,WALL_H:46,face(){},flatQuad(){},wallFade:()=>1,torchSpot:()=>null,
    stoneTile:(x,y,size,r,g,b,texture)=>records.push({x,y,size,r,g,b,texture})};
  context.G.Views.scene.init(port);
  const world={floor:1,W:20,H:20,decor:[],isWall:()=>false};
  return {context,world,camera,records,draw(){records.length=0;context.G.Views.scene.drawWorld(world);return records;}};
}

function raster() {
  let port,pixels,allocations=0;
  const off={createImageData(w,h){allocations++;return {data:new Uint8ClampedArray(w*h*4)};},
    putImageData(data){pixels=new Uint32Array(data.data.buffer);}};
  const context=vm.createContext({console,performance,document:{createElement:()=>({getContext:()=>off})}});
  vm.runInContext('var window=globalThis;',context);vm.runInContext(read('core'),context);
  context.G.Views={effects:{init:p=>{port=p;},ready:()=>false}};
  vm.runInContext(read('render3d'),context);
  const noop=()=>{},game={canvas:{width:960},ctx:{setTransform:noop,save:noop,restore:noop,drawImage:noop},dpr:1,world:null,player:null,time:0};
  const R=context.G.Render3D;
  return {R,get pixels(){return pixels;},get port(){return port;},get allocations(){return allocations;},
    clear(mode='fine',x=16,y=16){R.setQuality(mode);R.render(game,1/60);R.setCamera(x,y,0,160,.78);},
    at(x,y,z=.5){const p=R.project(x,y,z);return Math.floor(p.y)*R.SW+Math.floor(p.x);},
    tile(texture){port.stoneTile(0,0,32,160,160,160,texture);}
  };
}

test('stone materials have 32x32 detail, deterministic variants and a bounded reusable mip cache',()=>{
  const r=materials(),first=r.draw().slice(),unique=new Set(first.map(record=>record.texture));
  assert.equal(unique.size,16);
  assert.equal(Array.from(unique).reduce((bytes,levels)=>bytes+levels.reduce((n,l)=>n+l.byteLength,0),0),21504);
  for(const levels of unique){
    assert.deepEqual(Array.from(levels,level=>level.length),[1024,256,64]);
    assert.ok(new Set(levels[0]).size>=12,'substantial internal stone detail');
    assert.ok(levels.every(level=>level.every(v=>v>=0&&v<=31)));
    const inner=[];for(let y=3;y<29;y++)for(let x=3;x<29;x++)inner.push(levels[0][y*32+x]);
    assert.ok(new Set(inner).size>8,'detail is inside the slab, not only along the border');
  }
  const snapshot=JSON.stringify(first.map(({x,y,r,g,b,texture})=>({x,y,r,g,b,texture:Array.from(texture[0])})));
  r.camera.x+=12;r.camera.y-=6;const next=r.draw();
  assert.equal(JSON.stringify(next.map(({x,y,r,g,b,texture})=>({x,y,r,g,b,texture:Array.from(texture[0])}))),snapshot);
  next.forEach((record,i)=>assert.equal(record.texture,first[i].texture));
  r.world.floor=2;r.draw();assert.ok(r.records.every(record=>unique.has(record.texture)),'new maps reuse the same small material pool');
});

test('terrain detail does not mutate maps, consume input randomness or texture wall cells',()=>{
  const r=materials();r.world.isWall=(x,y)=>x===7&&y===7;
  const before=JSON.stringify(r.world);
  r.draw();assert.equal(JSON.stringify(r.world),before);
  assert.ok(!r.records.some(record=>record.x===224&&record.y===224));
  assert.ok(r.records.every(record=>record.size===32&&[record.r,record.g,record.b].every(Number.isFinite)));
});

test('textured floor preserves planar coverage at all rendering resolutions and does not draw outside the tile',()=>{
  const texture=materials().draw()[0].texture,r=raster();
  for(const mode of ['fine','balanced','performance']){
    r.clear(mode);const background=new Uint32Array(r.pixels);r.tile(texture);
    const textured=Uint8Array.from(r.pixels,(v,i)=>v!==background[i]);
    r.clear(mode);r.port.flatQuad(0,0,32,32,.5,160,160,160);
    let difference=0,count=0;r.pixels.forEach((pixel,i)=>{const filled=pixel!==background[i];if(filled!==!!textured[i])difference++;if(filled)count++;});
    assert.ok(count>100);assert.ok(difference<=4,'only shared-edge rounding may differ: '+difference);
  }
  assert.equal(r.allocations,3);
});

test('floor textures respect object depth and still receive soft contact shadows',()=>{
  const texture=materials().draw()[0].texture,r=raster();r.clear();
  r.port.flatQuad(8,8,24,24,12,220,40,30);const raised=r.at(16,16,12),color=r.pixels[raised];
  r.tile(texture);assert.equal(r.pixels[raised],color,'floor cannot paint over a table');
  r.clear();r.tile(texture);const before=new Uint32Array(r.pixels);
  r.port.shadowDisc(16,16,11,.4);let darkened=0;
  r.pixels.forEach((v,i)=>{if((v&255)<(before[i]&255))darkened++;});assert.ok(darkened>60);
  r.port.flatQuad(8,8,24,24,.75,230,50,40);const front=r.pixels[r.at(16,16,.75)];
  assert.ok((front&255)>((front>>>8)&255)*2,'overlays nearer than the ground stay visible');
});

test('the same world texel keeps its color as the camera moves and cached rows reset on quality changes',()=>{
  const r=raster(),texture=[new Uint8Array(1024).fill(16),new Uint8Array(256).fill(16),new Uint8Array(64).fill(16)];
  for(let y=0;y<32;y++)for(let x=16;x<32;x++)texture[0][y*32+x]=23;
  let sample;
  for(const offset of [0,.2,.4,.8,2]){
    r.clear('fine',16+offset,16);r.tile(texture);
    const color=r.pixels[r.at(23,16)];if(sample!==undefined)assert.equal(color,sample);sample=color;
  }
  for(const mode of ['performance','fine','balanced','fine']){
    r.clear(mode);r.tile(texture);assert.equal(r.pixels[r.at(23,16)],sample);
  }
});
