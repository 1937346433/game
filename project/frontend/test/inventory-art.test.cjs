'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const names=['key','pick','pry','match','flint','talisman','firefly-bottle','flame-bottle'];
function runtime(){
  let allocations=0;
  const document={createElement(type){
    assert.equal(type,'canvas');allocations++;
    const canvas={width:0,height:0,style:{setProperty(){}},setAttribute(){},pixels:null};
    const ctx={fillStyle:'#000000',fillRect(x,y,w,h){
      assert.ok([x,y,w,h].every(Number.isInteger));
      assert.ok(x>=0&&y>=0&&x+w<=canvas.width&&y+h<=canvas.height,'no clipped raster spans');
      canvas.pixels=canvas.pixels||new Uint32Array(canvas.width*canvas.height);
      const color=(0xff000000|parseInt(this.fillStyle.slice(1),16))>>>0;
      for(let py=y;py<y+h;py++)for(let px=x;px<x+w;px++)canvas.pixels[py*canvas.width+px]=color;
    },drawImage(source){canvas.pixels=new Uint32Array(source.pixels);}};
    canvas.getContext=()=>ctx;return canvas;
  }};
  const context=vm.createContext({console,document});
  vm.runInContext('var window=globalThis;var G={};Math.random=()=>{throw Error("art consumed gameplay randomness");};',context);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/inventory.js'),'utf8'),context);
  return {G:context.G,get allocations(){return allocations;}};
}

test('all item portraits are distinct, transparent and readable as silhouettes at small sizes',()=>{
  const r=runtime(),hashes=new Set(),masks=[];
  for(const name of names){
    const icon=r.G.Inventory.icon(name);
    assert.deepEqual([icon.width,icon.height],[48,64]);
    const filled=icon.pixels.filter(Boolean);
    assert.ok(filled.length>220&&filled.length<48*64*.65,name+': adequate silhouette without a background plate');
    assert.ok(new Set(filled).size>=8,name+': material shading and wear are present');
    for(let y=0;y<64;y++)for(let x=0;x<48;x++)if(x<2||x>=46||y<2||y>=62)
      assert.equal(icon.pixels[y*48+x],0,name+': a transparent margin prevents edge clipping');
    hashes.add(Buffer.from(icon.pixels.buffer).toString('base64'));
    const mask=[];for(let y=0;y<22;y++)for(let x=0;x<16;x++)mask.push(!!icon.pixels[Math.floor((y+.5)*64/22)*48+Math.floor((x+.5)*3)]);
    assert.ok(mask.filter(Boolean).length>22,name+': visible at the narrow picker size');masks.push(mask);
  }
  assert.equal(hashes.size,names.length);
  for(let a=0;a<names.length;a++)for(let b=a+1;b<names.length;b++){
    const differences=masks[a].filter((v,i)=>v!==masks[b][i]).length;
    assert.ok(differences>20,names[a]+' vs '+names[b]+': distinct small silhouette ('+differences+')');
  }
});

test('portraits are cached once, deterministic, and unknown icons cannot grow the cache',()=>{
  const r=runtime(),fresh=runtime();
  const originals=names.map(name=>r.G.Inventory.icon(name));
  assert.equal(r.allocations,names.length*2,'one cached bitmap and one DOM canvas per item');
  for(let round=0;round<4;round++)for(let i=0;i<names.length;i++){
    const icon=r.G.Inventory.icon(names[i]);assert.deepEqual(icon.pixels,originals[i].pixels);
  }
  assert.equal(r.allocations,names.length*6,'subsequent uses allocate only the visible DOM canvas');
  names.forEach((name,i)=>assert.deepEqual(fresh.G.Inventory.icon(name).pixels,originals[i].pixels));
  const before=r.allocations;for(const name of ['missing','__proto__','constructor',null])assert.equal(r.G.Inventory.icon(name),null);
  assert.equal(r.allocations,before);
});

test('key bow and tool gaps remain transparent while each portrait carries its distinguishing material',()=>{
  const {G}=runtime();
  const key=G.Inventory.icon('key');assert.equal(key.pixels[16*48+20],0,'the key ring has an actual open centre');
  const match=G.Inventory.icon('match');assert.ok(match.pixels[11*48+15],'large unlit red match head');
  const paper=G.Inventory.icon('talisman');
  const red=paper.pixels.filter(v=>v&&((v>>>16)&255)>(v&255)*1.4&&((v>>>16)&255)>((v>>>8)&255)*1.4).length;
  assert.ok(red>100,'broad cinnabar markings survive reduction');
  const bottle=G.Inventory.icon('firefly-bottle');
  assert.ok(bottle.pixels[7*48+23],'a solid cork identifies the closed bottle');
  for(const [x,y] of [[20,31],[29,36],[20,43],[29,48],[25,25]])
    assert.equal(bottle.pixels[y*48+x]&0xffffff,0xf1edb4,'five restrained bright firefly cores inside the jar');
});
