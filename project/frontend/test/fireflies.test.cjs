'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

function runtime(){
  const context=vm.createContext({console,performance,document:{getElementById:()=>null}});
  context.window=context;context.addEventListener=()=>{};
  for(const file of ['core','story','inventory','fireflies','render3d','lights']){
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',file+'.js'),'utf8'),context,{filename:file});
  }
  const G=context.G;G.Render3D.emitters=()=>[];G.Story.markers=()=>[];
  const world={W:32,H:32,grid:new Uint8Array(1024),seed:1,floor:1,light:.65,showPortal:false,
    isWall(x,y){return x<0||y<0||x>=32||y>=32||this.grid[y*32+x]===1;},
    isSolidAt(x,y){return this.isWall(Math.floor(x/32),Math.floor(y/32));},blocksIn:()=>false};
  const game={state:'playing',world,player:{x:400,y:400,z:0,r:10,hp:100},enemies:[],bullets:[],pickups:[],time:0};
  return {G,game,frame(){G.Lights.frame(game,400,400);},sample(x=420,y=400){G.Lights.accum(x,y,.6,0,0,1);return G.Lights.g;}};
}

test('a bottle creates exactly five nearby dim lights with deterministic bounded flight',()=>{
  const r=runtime(),f=r.G.Fireflies;assert.equal(f.start(r.game),true);r.frame();
  assert.equal(f.stats(r.game).active,5);assert.equal(r.G.Lights.activeCount(),5);
  const before=JSON.stringify(f.items(r.game));let maxLight=0;
  for(let i=0;i<300;i++){
    r.game.player.x+=.13;r.game.player.y+=.07;f.update(r.game,1/30);r.frame();
    for(const bug of f.items(r.game)){
      assert.ok(Math.hypot(bug.x-r.game.player.x,bug.y-r.game.player.y)<=32);
      assert.ok(bug.z>=12&&bug.z<=26&&bug.k>0&&bug.k<=.018&&bug.R===64);
      assert.ok(bug.alpha>=0&&bug.alpha<=1);
    }
    maxLight=Math.max(maxLight,r.sample(r.game.player.x+16,r.game.player.y));
  }
  assert.notEqual(JSON.stringify(f.items(r.game)),before,'wings orbit rather than staying at fixed positions');
  assert.ok(maxLight>0&&maxLight<=5*.018,'combined light stays below a tenth of a normal point light');
  assert.equal(r.sample(r.game.player.x+100,r.game.player.y),0,'the swarm does not light the whole room');
  assert.equal(f.start(r.game),false,'an active swarm cannot stack');
});

test('visual and lighting contributions fade together then disappear exactly at sixty gameplay seconds',()=>{
  for(const fps of [30,60,120]){
    const r=runtime(),f=r.G.Fireflies;f.start(r.game);
    for(let i=0;i<fps*57;i++)f.update(r.game,1/fps);
    assert.equal(f.items(r.game).length,5);assert.ok(Math.abs(f.remaining(r.game)-3)<1e-8);
    f.update(r.game,1.5);r.frame();
    assert.equal(f.items(r.game).length,5);
    for(const bug of f.items(r.game)){
      assert.ok(bug.k<=.00900001&&bug.alpha<=.500001,'last three seconds fade both representations');
      assert.ok(Math.abs(bug.k-bug.alpha*.018)<1e-12,'one envelope controls glow and actual light');
    }
    assert.equal(r.G.Lights.activeCount(),5);
    f.update(r.game,1.5);r.frame();
    assert.equal(f.items(r.game).length,0);assert.equal(f.remaining(r.game),0);
    assert.equal(r.G.Lights.activeCount(),0);assert.equal(r.sample(),0);
  }
});

test('inventory, dialogue and pause freeze the lifetime; invalid deltas cannot corrupt it',()=>{
  const r=runtime(),f=r.G.Fireflies;f.start(r.game);f.update(r.game,12);
  const before=JSON.stringify(f.items(r.game));
  for(const state of ['inventory','paused','story','item-choice']){
    r.game.state=state;f.update(r.game,100);r.frame();
    assert.equal(f.remaining(r.game),48);assert.equal(JSON.stringify(f.items(r.game)),before);
    assert.equal(r.G.Lights.activeCount(),5);
  }
  r.game.state='playing';
  for(const dt of [-1,NaN,Infinity])f.update(r.game,dt);
  assert.equal(f.remaining(r.game),48);
  f.update(r.game,48);r.frame();assert.equal(r.G.Lights.activeCount(),0);
});

test('map/player changes, death, menu and story reload clear swarm and lights even before simulation',()=>{
  for(const invalidate of [r=>{r.game.world={...r.game.world};},r=>{r.game.player={...r.game.player};},
    r=>{r.game.player.hp=0;},r=>{r.game.state='menu';},r=>{r.game.state='over';},
    r=>r.G.Story.load({story:{flags:{},seen:{}}}),r=>r.G.Story.reset(),r=>r.G.FX.reset()]){
    const r=runtime();r.G.Fireflies.start(r.game);r.frame();assert.equal(r.G.Lights.activeCount(),5);
    invalidate(r);r.frame();assert.equal(r.G.Fireflies.items(r.game).length,0);assert.equal(r.G.Lights.activeCount(),0);
  }
});

test('flight contracts against walls and furniture so emitters never cross into a sealed room',()=>{
  const r=runtime(),f=r.G.Fireflies;r.game.player.x=414;
  for(let y=0;y<32;y++)r.game.world.grid[y*32+13]=1;
  r.game.world.blocksIn=(x,y)=>y<390&&x>400;
  f.start(r.game);
  for(let i=0;i<900;i++){
    f.update(r.game,1/60);
    for(const bug of f.items(r.game)){
      assert.ok(bug.x<416);assert.equal(r.game.world.isSolidAt(bug.x,bug.y),false);
      assert.equal(r.game.world.blocksIn(bug.x,bug.y),false);
    }
  }
  r.frame();assert.equal(r.sample(460,400),0,'the other side of the wall stays unlit');
});

test('nearby thin door panels cannot be skipped by coarse combat line-of-sight sampling',()=>{
  const r=runtime(),f=r.G.Fireflies;
  // Use the real collision/LOS functions: the old 14.4-unit sampling skipped this panel.
  const context=vm.createContext({window:{G:r.G}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/world.js'),'utf8'),context);
  r.game.world.blocks=[{x0:417.1,y0:350,x1:426.9,y1:450}];
  r.game.world.blocksIn=r.G.World.blocksIn;
  r.game.world.hasLineOfSight=r.G.World.hasLineOfSight;
  assert.equal(r.game.world.hasLineOfSight(400,400,426.9248,400.7012),true,'the combat approximation misses this thin panel');
  f.start(r.game);
  for(let i=0;i<3600;i++){
    f.update(r.game,1/60);
    for(const bug of f.items(r.game))assert.ok(bug.x<417.1,'all emitters remain on the player side of the panel');
  }
});

test('story writes and restored quantities enforce one nine-bottle stack without changing other flags',()=>{
  const {G}=runtime();
  G.Story.load({story:{flags:{ch1_瓶装萤火虫:80,ch1_火柴:22},seen:{}}});
  assert.equal(G.Story.flag('ch1_瓶装萤火虫'),9);assert.equal(G.Story.flag('ch1_火柴'),22);
  G.Story.setFlag('ch1_瓶装萤火虫',-5);assert.equal(G.Story.flag('ch1_瓶装萤火虫'),0);
  G.Story.addFlag('ch1_瓶装萤火虫',12);assert.equal(G.Story.flag('ch1_瓶装萤火虫'),9);
  G.Story.setFlag('ch1_瓶装萤火虫',3.8);assert.equal(G.Story.flag('ch1_瓶装萤火虫'),3);
  const held=G.Inventory.owned().filter(item=>item.id==='bottled-fireflies');
  assert.equal(held.length,1);assert.equal(held[0].quantity,3);
});
