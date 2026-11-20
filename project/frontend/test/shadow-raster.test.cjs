'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
function raster(){
  let pixels,port;
  const off={createImageData(w,h){const data=new Uint8ClampedArray(w*h*4);pixels=new Uint32Array(data.buffer);return {data};},putImageData(){}};
  const document={createElement:()=>({getContext:()=>off})};
  const c=vm.createContext({console,performance,document});
  vm.runInContext('var window=globalThis;',c);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/core.js'),'utf8'),c);
  c.G.Views={effects:{init:p=>{port=p;},ready:()=>false}};
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/render3d.js'),'utf8'),c);
  const noop=()=>{},ctx={setTransform:noop,save:noop,restore:noop,drawImage:noop};
  const game={canvas:{width:960},ctx,dpr:1,world:null,player:null,time:0};
  function reset(){c.G.Render3D.render(game,1/60);c.G.Render3D.setCamera(0,40,0,330,.78);}
  reset();
  return {G:c.G,port,reset,get pixels(){return pixels;},floor(){port.flatQuad(-120,-80,120,160,.5,180,180,180);},
    point(x,y,z=1){const p=c.G.Render3D.project(x,y,z);return Math.floor(p.y)*c.G.Render3D.SW+Math.floor(p.x);}};
}
test('contact shadows land on raised floor tiles with many smooth opacity levels',()=>{
  const r=raster();r.floor();const before=new Uint32Array(r.pixels);
  r.port.shadowDisc(0,40,23,.38);
  const depths=new Set();let count=0;
  r.pixels.forEach((color,i)=>{const change=(before[i]&255)-(color&255);if(change>0){depths.add(change);count++;}});
  assert.ok(count>100);assert.ok(depths.size>12,'shadow is a continuous falloff, not a flat disk');
  const center=r.point(0,40),edge=r.point(21,40);
  assert.ok((before[center]&255)-(r.pixels[center]&255)>(before[edge]&255)-(r.pixels[edge]&255));
});
test('receiver depth rejects elevated objects and shadows do not write depth',()=>{
  const r=raster();r.floor();r.port.flatQuad(-12,28,12,52,15,210,160,90);
  const raised=r.point(0,40,15),before=r.pixels[raised];
  r.port.shadowDisc(0,40,26,.5);
  assert.equal(r.pixels[raised],before,'a floor shadow cannot paint the tabletop');
  r.reset();r.floor();r.port.shadowDisc(0,40,23,.5);
  r.port.flatQuad(-12,28,12,52,.75,230,50,40);
  const color=r.pixels[r.point(0,40,.75)];
  assert.ok((color&255)>((color>>>8)&255)*2,'a later surface closer than the floor is still visible');
});
test('subpixel translation changes contact shadows gradually without random flicker',()=>{
  const r=raster();let previous=null,maxDelta=0;
  for(let i=0;i<20;i++){
    r.reset();r.floor();r.port.shadowDisc(i*.08,40,22,.38);
    if(previous){let sum=0;r.pixels.forEach((color,j)=>{sum+=Math.abs((color&255)-(previous[j]&255));});maxDelta=Math.max(maxDelta,sum);}
    previous=new Uint32Array(r.pixels);
  }
  const pixelArea=r.G.Render3D.SW*r.G.Render3D.SH/(320*180);
  assert.ok(maxDelta>0&&maxDelta/pixelArea<200,'small motion produces small shading changes per reference pixel: '+maxDelta/pixelArea);
});
