'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'../js',name+'.js'),'utf8');

function runtime(){
  let port,draw=()=>{},allocations=0,halo=null,base=null,camera=[0,0,24,300,0];
  const document={createElement(){
    allocations++;const canvas={};
    canvas.getContext=()=>({createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData(data){canvas.pixels=new Uint32Array(data.data.buffer);}});
    return canvas;
  }};
  const c=vm.createContext({console,performance,document});vm.runInContext('var window=globalThis;',c);
  vm.runInContext(read('core'),c);
  c.G.Views={effects:{init(p){port=p;},ready:()=>true,drawMenuScene(){c.G.Render3D.setCamera(...camera);draw(port);}}};
  vm.runInContext(read('render3d'),c);
  const states=[],calls=[],noop=()=>{};
  const ctx={globalCompositeOperation:'source-over',globalAlpha:1,imageSmoothingEnabled:false,setTransform:noop,
    save(){states.push([this.globalCompositeOperation,this.globalAlpha,this.imageSmoothingEnabled]);},
    restore(){[this.globalCompositeOperation,this.globalAlpha,this.imageSmoothingEnabled]=states.pop();},
    drawImage(canvas){calls.push({mode:this.globalCompositeOperation,smooth:this.imageSmoothingEnabled});
      if(this.globalCompositeOperation==='screen')halo=new Uint32Array(canvas.pixels);else base=new Uint32Array(canvas.pixels);}};
  const game={canvas:{width:960},ctx,world:null,player:null,time:0,dpr:1};
  const R=c.G.Render3D;
  return {R,G:c.G,context:c,ctx,calls,get port(){return port;},get halo(){return halo;},get base(){return base;},get allocations(){return allocations;},
    frame(callback,mode='fine',pose){draw=callback;halo=null;calls.length=0;if(pose)camera=pose;R.setQuality(mode);R.render(game,1/60);},
    pixel(x,y){return halo?(halo[Math.floor(y)*640+Math.floor(x)]&255):0;}};
}
const light=p=>p.lightHalo(0,0,24,40,240,170,90,.65,0);
const energy=image=>image?image.reduce((sum,c)=>sum+(c&255),0):0;

test('halo has a smooth monotonic radial falloff with transparent-looking black support and no square corners',()=>{
  const r=runtime();r.frame(light);
  assert.ok(r.halo);assert.equal(r.R.stats().haloDrawn,1);
  const radius=40*(180/Math.tan(.74/2))/300;
  let previous=256;const levels=new Set();
  for(let x=320;x<=Math.ceil(320+radius);x++){
    const value=r.pixel(x,180);assert.ok(value<=previous,'brightness decreases away from the source');
    levels.add(value);previous=value;
  }
  assert.ok(levels.size>35,'continuous falloff rather than four brightness bands');
  assert.ok(r.pixel(320,180)>140);
  assert.ok(r.pixel(320+radius*.5,180)<r.pixel(320,180)*.2);
  assert.equal(r.pixel(320+radius*.85,180+radius*.85),0,'bounding-box corners emit nothing');
  assert.equal(r.pixel(320+radius,180),0,'outer edge fades to zero');
  for(const offset of [6,12,22,34])assert.equal(r.pixel(320+offset,180),r.pixel(320,180+offset),'radially symmetric');
});

test('only the light layer uses smooth scaling and all quality modes share the same glow profile',()=>{
  const r=runtime();let reference;
  for(const mode of ['fine','balanced','performance','fine']){
    r.frame(light,mode);
    if(reference)assert.deepEqual(r.halo,reference);else reference=r.halo;
    assert.deepEqual(r.calls,[{mode:'source-over',smooth:false},{mode:'screen',smooth:true}]);
    assert.equal(r.ctx.imageSmoothingEnabled,false);assert.equal(r.ctx.globalCompositeOperation,'source-over');
    assert.ok(r.R.stats().haloBufferBytes<940000);
  }
  assert.equal(r.allocations,4,'three scene buffers plus one reused halo canvas');
});

test('foreground occlusion masks halos even when blockers are drawn after the light, without writing geometry depth',()=>{
  const r=runtime();
  r.frame(p=>{light(p);p.billboardQuad(0,30,24,12,90,100,110,1,0);});
  assert.equal(r.halo,null,'a fully hidden emitter has no floating halo beyond the obstacle');
  r.frame(p=>{light(p);p.billboardQuad(24,30,24,8,90,100,110,1,0);});
  assert.ok(r.halo&&r.R.stats().haloDrawn===1);
  const projected=r.R.project(24,30,24);assert.equal(r.pixel(projected.x,projected.y),0,'foreground object is not painted over');
  const base=new Uint32Array(r.base);
  r.frame(p=>p.billboardQuad(24,30,24,8,90,100,110,1,0));
  assert.deepEqual(r.base,base,'halos never mutate scene colour or depth');
  assert.equal(r.halo,null,'disappeared/disabled light cannot leave a stale glow');
});

test('subpixel motion and partially occluded sources change continuously',()=>{
  const r=runtime();let previous=null,total=null;
  for(let step=0;step<12;step++){
    r.frame(p=>p.lightHalo(step*.08,0,24,40,240,170,90,.65,0));
    const next=energy(r.halo);
    if(total!==null)assert.ok(Math.abs(next-total)<150,'energy does not flicker between pixels');
    if(previous){let max=0;for(let i=0;i<r.halo.length;i++)max=Math.max(max,Math.abs((r.halo[i]&255)-(previous[i]&255)));assert.ok(max<=3);}
    previous=r.halo;total=next;
  }
  const values=[];
  for(let step=0;step<=12;step++){
    r.frame(p=>{p.lightHalo(0,0,24,40,240,170,90,.65,2);p.billboardQuad(-14+step*.4,30,24,12,90,90,90,1,0);},'balanced');
    values.push(energy(r.halo));
  }
  assert.ok(new Set(values).size>5,'partial source coverage produces intermediate visibility');
});

test('near/far projection, cover fade, overlap and bounded work remain finite',()=>{
  const r=runtime();r.frame(light);const normal=energy(r.halo);
  r.frame(p=>{p.beginCover(.3);light(p);p.endCover();});assert.ok(energy(r.halo)<normal*.32);
  r.frame(p=>{light(p);light(p);});assert.ok(energy(r.halo)>normal&&energy(r.halo)<normal*2,'overlap rolls off instead of clipping');
  r.frame(light,'fine',[0,0,24,600,0]);assert.ok(energy(r.halo)<normal*.3,'distant light shrinks and fades');
  r.frame(p=>{for(let i=0;i<120;i++)p.lightHalo(0,0,24,1000,255,190,90,.5,0);},'fine',[0,0,24,30,0]);
  assert.equal(r.R.stats().haloQueued,64);assert.ok(r.R.stats().haloSamples<=64*Math.PI*97*97);
  r.frame(p=>{p.lightHalo(NaN,0,24,40,240,170,90,.5);p.lightHalo(0,400,24,40,240,170,90,.5);
    p.lightHalo(0,0,24,40,240,170,90,0);p.lightHalo(0,0,24,-1,240,170,90,.5);},'fine',[0,0,24,300,0]);
  assert.equal(r.R.stats().haloQueued,0);assert.equal(r.halo,null);
  assert.equal(r.allocations,4);
});

test('actual lamp models emit visible soft halos at gameplay pitch and turn them off with the wick',()=>{
  const r=runtime();vm.runInContext(read('views/props'),r.context);r.G.Views.props.init(r.port);
  for(const size of [.5,1])for(const mode of ['fine','balanced','performance']){
    const lamp={kind:'lamp',x:0,y:0,tw:size,th:size,lit:true};
    r.frame(()=>r.G.Views.props.drawProp(lamp,3),mode,[0,0,24,300,.78]);
    assert.equal(r.R.stats().haloDrawn,1,'the lamp shell must not extinguish its own glow');
    assert.ok(energy(r.halo)>10000,'substantial visible light diffusion');
    const center=r.R.project(0,size*32*.26*.56,45);
    const core=r.pixel(center.x*640/r.R.SW,center.y*360/r.R.SH);
    assert.ok(core>60,'visible bright core '+size+' '+mode+' = '+core);
    lamp.lit=false;r.frame(()=>r.G.Views.props.drawProp(lamp,3),mode);
    assert.equal(r.R.stats().haloQueued,0);assert.equal(r.halo,null);
  }
});

test('torch flame and stone inscriptions use the same radial path without self-occluding the source',()=>{
  const r=runtime();
  vm.runInContext(read('views/scene'),r.context);r.G.Views.scene.init(r.port);
  vm.runInContext(read('views/props'),r.context);r.G.Views.props.init(r.port);
  r.frame(p=>{p.torch.reset();p.torch.add(0,0,.4);r.G.Views.scene.drawTorchGlow(3);r.G.Views.scene.drawTorchFlame(3);},'fine',[0,0,24,300,.78]);
  assert.equal(r.R.stats().haloQueued,1);assert.equal(r.R.stats().haloDrawn,1);assert.ok(energy(r.halo)>10000);
  r.frame(()=>r.G.Views.props.drawProp({kind:'stele',x:0,y:0,tw:1,th:1,rot:.785398},3));
  assert.equal(r.R.stats().haloQueued,1);assert.equal(r.R.stats().haloDrawn,1);assert.ok(energy(r.halo)>100);
});

test('actual light reveals distant surfaces and emission, while unlit fog stays dark',()=>{
  const r=runtime();vm.runInContext(read('lights'),r.context);
  const world={W:24,H:24,light:.65,isWall:()=>false};
  const sample=(distance,emissive=false,lamps=[],depth=300)=>{
    r.frame(p=>{
      r.G.Lights.preview(world,lamps);r.G.Lights.setGloom(256+distance,256);
      p.emissive(emissive);p.billboardQuad(256,256,24,18,160,170,180,1,0);p.emissive(false);
    },'fine',[256,256,24,depth,0]);
    const color=r.base[(r.R.SH>>1)*r.R.SW+(r.R.SW>>1)];
    return [color&255,(color>>>8)&255,(color>>>16)&255];
  };
  const local=sample(0);
  assert.ok(local.every(c=>c>0&&c<40),'only a faint local silhouette remains without lamps');
  assert.ok(sample(80).every((c,i)=>c<local[i]),'transition dims actual rendered pixels');
  const lamps=Array.from({length:32},()=>({x:256,y:280,z:24,R:300,k:10}));
  for(const depth of [300,900])for(const emissive of [false,true]){
    assert.deepEqual(sample(160,emissive,[],depth),[0,0,0],'neither fog nor emission restores distant geometry');
    assert.ok(sample(160,emissive,lamps,depth).every(c=>c>20),'actual light dispels darkness beyond the player radius');
    assert.deepEqual(sample(160,emissive,lamps.map(l=>({...l,x:700})),depth),[0,0,0],
      'moving the lights away restores the original darkness');
    assert.deepEqual(sample(160,emissive,[],depth),[0,0,0],'removing the lights leaves no revealed-area history');
  }
});

test('distant lamp halos and particles follow illumination at their actual height',()=>{
  const r=runtime();vm.runInContext(read('lights'),r.context);
  const world={W:24,H:24,light:.65,isWall:()=>false,props:[{kind:'shelf',x:300,y:256,tw:1,th:2,h:24}]};
  const lamp={x:350,y:256,z:70,R:180,k:.5,r:1,g:.8,b:.5};
  for(const mode of ['fine','balanced','performance']){
    const paint=(lamps,draw)=>r.frame(p=>{
      r.G.Lights.preview(world,lamps);r.G.Lights.setGloom(80,500);draw(p);
    },mode,[256,256,60,300,0]);
    const halo=p=>p.lightHalo(256,256,60,40,240,170,90,.65,0);
    paint([],halo);assert.equal(r.halo,null);
    paint([lamp],halo);assert.ok(energy(r.halo)>1000,'light above a low shelf reveals the elevated halo');
    paint([{...lamp,x:650}],halo);assert.equal(r.halo,null,'moving the source clears its former halo');
    paint([],()=>{});const background=new Uint32Array(r.base);
    const particles=p=>{p.pixelAdd(256,256,60,255,255,255);p.softPixelAdd(270,256,60,255,255,255,1,1);};
    paint([lamp],particles);assert.notDeepEqual(r.base,background,'illuminated particles become visible outside the player area');
    paint([],particles);assert.deepEqual(r.base,background,'particles darken when the lamp disappears');
  }
});

test('light diffusion and additive particles share local visibility at every quality level',()=>{
  const r=runtime();vm.runInContext(read('lights'),r.context);
  const world={W:24,H:24,light:.65,isWall:()=>false};
  for(const mode of ['fine','balanced','performance']){
    const paint=(distance,draw)=>r.frame(p=>{
      r.G.Lights.preview(world,[]);r.G.Lights.setGloom(256+distance,256);draw(p);
    },mode,[256,256,24,300,0]);
    const halo=p=>p.lightHalo(256,256,24,40,240,170,90,.65,0);
    paint(0,halo);const near=energy(r.halo);
    paint(80,halo);assert.ok(energy(r.halo)>0&&energy(r.halo)<near*.55,'halos fade continuously');
    paint(160,halo);assert.equal(r.halo,null);assert.equal(r.R.stats().haloDrawn,0);
    paint(0,()=>{});const background=new Uint32Array(r.base);
    const particles=p=>{p.pixelAdd(256,256,24,255,255,255);p.softPixelAdd(270,256,24,255,255,255,1,1);};
    paint(0,particles);assert.notDeepEqual(r.base,background,'nearby particles are visible');
    paint(160,particles);assert.deepEqual(r.base,background,'particles cannot reveal remote locations');
  }
});
