'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'../js',name+'.js'),'utf8');

function runtime(combat=false){
  const c=vm.createContext({console,performance});vm.runInContext('var window=globalThis;',c);
  for(const name of combat?['core','blood','world','physics','entities']:['core','blood'])vm.runInContext(read(name),c);
  const world={W:8,H:8,grid:new Uint8Array(64),isWall:()=>false,isSolidAt:()=>false,
    resolveCircle:(x,y)=>({x,y}),blocksIn:()=>false};
  const game={state:'playing',world,player:{x:96,y:96,hp:100,invuln:0,r:11},
    stats:{taken:0,dealt:0,kills:0},enemies:[],pickups:[],onPlayerDeath:()=>{game.state='over';}};
  const B=c.G.Blood,calls=[];
  return {c,G:c.G,B,game,world,calls,
    hit(damage=12){B.impact(game,game.player,1,.2,damage);},
    advance(seconds){for(let i=0;i<seconds*60;i++)B.update(game,1/60);},
    draw(){calls.length=0;B.draw(game,{bloodDecal:(...args)=>calls.push(args)});return calls;}
  };
}

test('eight asymmetric blood masks have bounded mips, transparent margins and separated droplets',()=>{
  const r=runtime();vm.runInContext('Math.random=()=>{throw Error("combat RNG consumed");}',r.c);
  const signatures=new Set();
  for(let i=0;i<8;i++){
    const levels=r.B.texture(i);assert.equal(r.B.texture(i),levels);
    assert.deepEqual(Array.from(levels,l=>l.size),[64,32,16]);
    const base=levels[0];signatures.add(Array.from(base.alpha.slice(800,1100)).join(','));
    const coverage=base.alpha.filter(a=>a>20).length;
    assert.ok(coverage>500&&coverage<2200,'irregular patch occupies part of the mask: '+coverage);
    assert.ok(new Set(base.alpha).size>40);assert.ok(new Set(base.tone).size>20);
    for(let p=0;p<64;p++)assert.equal(base.alpha[p]+base.alpha[63*64+p]+base.alpha[p*64]+base.alpha[p*64+63],0);
    assert.ok(base.sheen.some(v=>v>0),'fresh patches have a restrained wet sheen');
  }
  assert.equal(signatures.size,8);assert.equal(r.B.stats().textureBytes,129024);
});

test('impacts are bounded and deterministic, dry gradually, fade after 48 seconds and retire',()=>{
  const r=runtime(),before=JSON.stringify(r.game);
  vm.runInContext('Math.random=()=>{throw Error("combat RNG consumed");}',r.c);
  r.hit();assert.equal(JSON.stringify(r.game),before,'marks cannot change gameplay or collision');
  let mark=r.draw()[0];assert.equal(mark[7],1);assert.equal(mark[8],1);
  r.advance(7);mark=r.draw()[0];assert.ok(mark[8]>.49&&mark[8]<.51);assert.equal(mark[7],1);
  r.advance(8);mark=r.draw()[0];assert.equal(mark[8],0);assert.equal(mark[7],1);
  r.advance(39);mark=r.draw()[0];assert.ok(mark[7]>.49&&mark[7]<.51);
  r.advance(7);assert.equal(r.B.stats().active,0);
  for(let i=0;i<200;i++)r.hit();assert.equal(r.B.stats().active,48);assert.equal(r.draw().length,48);
  assert.ok(r.B.stats().textureBytes<=129024);
});

test('pause, death and inventory freeze aging; invalid impacts and wall or void cells never create stains',()=>{
  const r=runtime();r.hit();const wet=r.draw()[0][8];
  for(const state of ['paused','story','inventory','over','menu']){
    r.game.state=state;r.advance(2);r.hit();assert.equal(r.B.stats().active,1);assert.equal(r.draw()[0][8],wet);
  }
  r.game.state='playing';
  for(const dt of [NaN,Infinity,-1,0])r.B.update(r.game,dt);
  assert.equal(r.draw()[0][8],wet);
  for(const damage of [0,-1,NaN,Infinity])r.hit(damage);
  r.world.grid[3*8+3]=1;r.hit();r.world.grid[3*8+3]=2;r.hit();
  r.game.player.x=NaN;r.hit();assert.equal(r.B.stats().active,1);
});

test('changing maps or regenerating the shared procedural world cannot leave old marks',()=>{
  const r=runtime();r.hit();assert.equal(r.draw().length,1);
  r.world.grid=new Uint8Array(64);assert.equal(r.draw().length,0,'new grid in the same World invalidates the old stains');
  r.B.update(r.game,0);assert.equal(r.B.stats().active,0);
  r.hit();r.game.world={...r.world};assert.equal(r.draw().length,0);
  r.B.update(r.game,0);assert.equal(r.B.stats().active,0);
});

test('actual accepted player/enemy hits create marks while invulnerability prevents duplicates',()=>{
  const r=runtime(true);
  r.G.Ent.hurtPlayer(r.game,10,1,0);assert.equal(r.game.player.hp,90);assert.equal(r.B.stats().active,1);
  r.G.Ent.hurtPlayer(r.game,10,1,0);assert.equal(r.B.stats().active,1);
  const enemy=r.G.createEnemy('crawler',1);enemy.x=120;enemy.y=100;enemy.hp=100;
  r.G.Ent.damageEnemy(r.game,enemy,8,false,1,0,40);assert.equal(enemy.hp,92);assert.equal(r.B.stats().active,2);
});

function raster(){
  const r=runtime();let port,pixels;
  r.c.document={createElement:()=>({getContext:()=>({createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
    putImageData(data){pixels=new Uint32Array(data.data.buffer);}})})};
  r.G.Views={effects:{init:p=>{port=p;},ready:()=>false}};vm.runInContext(read('render3d'),r.c);
  const noop=()=>{},game={canvas:{width:960},ctx:{setTransform:noop,save:noop,restore:noop,drawImage:noop},dpr:1,world:null,player:null,time:0};
  const R=r.G.Render3D;
  return {...r,R,get port(){return port;},get pixels(){return pixels;},
    reset(mode='fine'){R.setQuality(mode);R.render(game,1/60);R.setCamera(80,90,0,210,.78);port.flatQuad(0,0,256,256,.5,155,160,150);},
    paint(rotation=0,wet=1){port.bloodDecal(r.world,80,90,25,20,rotation,r.B.texture(3),1,wet);},
    at(x,y,z=.5){const p=R.project(x,y,z);return Math.floor(p.y)*R.SW+Math.floor(p.x);}
  };
}

test('blood is visible above the floor, respects raised-object depth and does not write depth',()=>{
  const r=raster();r.reset();const before=new Uint32Array(r.pixels);r.paint();
  let changed=0;r.pixels.forEach((p,i)=>{if(p!==before[i])changed++;});assert.ok(changed>100);
  r.port.flatQuad(70,80,90,100,.75,230,45,30);const top=r.pixels[r.at(80,90,.75)];
  assert.ok((top&255)>((top>>>8)&255)*2,'a later surface closer than the floor stays visible');
  r.reset();r.port.flatQuad(70,80,90,100,12,200,170,90);const table=r.at(80,90,12),color=r.pixels[table];
  r.paint();assert.equal(r.pixels[table],color,'floor blood cannot stain a raised tabletop');
});

test('world clipping excludes walls and void and gives the same result at every quality',()=>{
  const r=raster();
  for(const mode of ['fine','balanced','performance']){
    r.reset(mode);const before=new Uint32Array(r.pixels);
    r.world.grid.fill(1);r.paint();assert.deepEqual(r.pixels,before);
    r.world.grid.fill(2);r.paint();assert.deepEqual(r.pixels,before);
    r.world.grid.fill(0);r.paint();assert.ok(r.pixels.some((p,i)=>p!==before[i]));
  }
});

test('rotation changes the outline, drying darkens it and saturation obeys the pixel budget',()=>{
  const r=raster();r.reset();const background=new Uint32Array(r.pixels);r.paint(0,1);const fresh=new Uint32Array(r.pixels);
  r.reset();r.paint(Math.PI/2,1);assert.ok(r.pixels.some((p,i)=>p!==fresh[i]));
  r.reset();r.paint(0,0);let freshR=0,dryR=0;
  r.pixels.forEach((p,i)=>{if(fresh[i]!==background[i]){freshR+=fresh[i]&255;dryR+=p&255;}});assert.ok(dryR<freshR);
  r.reset();for(let i=0;i<100;i++)r.paint();assert.ok(r.R.stats().bloodSamples<=48000);
});
