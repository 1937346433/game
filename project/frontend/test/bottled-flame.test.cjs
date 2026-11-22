'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

function runtime(){
  const c=vm.createContext({console,performance,setTimeout,clearTimeout,document:{getElementById:()=>null}});
  c.window=c;c.addEventListener=()=>{};
  for(const file of ['core','world','map','story','inventory','fireflies','bottled-flame','render3d','lights','map-data']){
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',file+'.js'),'utf8'),c,{filename:file});
  }
  const G=c.G;G.Render3D.emitters=()=>[];G.Story.markers=()=>[];G.Audio.play=G.Audio.blip=()=>{};
  const world=Object.assign({},G.World,{W:32,H:32,grid:new Uint8Array(1024),blocks:[],props:[],seed:1,floor:1,light:.65,showPortal:false});
  const game={state:'playing',world,player:{x:400,y:400,z:0,r:10,hp:100},enemies:[],bullets:[],pickups:[],time:0};
  return {G,c,game,frame(){G.Lights.frame(game,game.player.x,game.player.y);},
    light(x=440,y=400){G.Lights.accum(x,y,.6,0,0,1);return G.Lights.r;}};
}

test('one flame follows its resting offset with inertia and remains within its lighting budget',()=>{
  const r=runtime(),F=r.G.BottledFlame;assert.equal(F.start(r.game),true);
  const orb=F.items(r.game)[0];assert.equal(F.items(r.game).length,1);
  assert.deepEqual([orb.x,orb.y,orb.z,orb.R],[424,388,32,144]);
  assert.equal(F.start(r.game),false);assert.equal(F.remaining(r.game),120);
  for(let i=0;i<600;i++){
    r.game.player.x+=.3;r.game.player.y+=.1;r.game.player.z=10+10*Math.sin(i/30);r.game.player.face=i;
    F.update(r.game,1/60);
    assert.equal(F.items(r.game)[0],orb,'the bounded pool reuses its one orb');
    assert.ok(orb.x<r.game.player.x+24&&orb.x>r.game.player.x+21,'the orb lags without losing its player');
    assert.ok(orb.y<r.game.player.y-12&&orb.y>r.game.player.y-13);
    assert.ok(orb.z>=30&&orb.z<=54,'jump height is smoothed along with the hovering motion');
    assert.ok(orb.k>0&&orb.k<=.34&&orb.alpha<=1);
    assert.ok(Math.abs(orb.k-orb.alpha*.34)<1e-12);
  }
  r.frame();assert.equal(r.G.Lights.activeCount(),1);
  assert.ok(r.light(orb.x,orb.y)>.15,'the flame clearly lights its nearby floor');
  assert.equal(r.light(orb.x+145,orb.y),0,'light is bounded in world space');
  assert.equal(r.game.bullets.length,0,'the orb is illumination, never a damaging projectile');
});

test('particles, halo submissions and lighting expire together at 120 seconds at 30/60/120 FPS',()=>{
  for(const fps of [30,60,120]){
    const r=runtime(),F=r.G.BottledFlame;F.start(r.game);
    for(let i=0;i<fps*118;i++)F.update(r.game,1/fps);
    assert.ok(Math.abs(F.remaining(r.game)-2)<1e-7);
    F.update(r.game,1);r.frame();
    const orb=F.items(r.game)[0];assert.ok(orb.alpha<=.500001&&orb.k<=.170001);
    assert.equal(r.G.Lights.activeCount(),1);
    let bodies=0,halos=0;
    r.G.Views={};vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/views/effects.js'),'utf8'),r.c);
    r.G.Views.effects.init({billboardQuad(){bodies++;},lightHalo(){halos++;}});
    r.G.Views.effects.drawBottledFlame(F.items(r.game));assert.ok(bodies>0);assert.equal(halos,1);
    F.update(r.game,1);r.frame();bodies=halos=0;
    r.G.Views.effects.drawBottledFlame(F.items(r.game));
    assert.equal(F.remaining(r.game),0);assert.equal(F.items(r.game).length,0);
    assert.equal(bodies+halos,0);assert.equal(r.G.Lights.activeCount(),0);assert.equal(r.light(),0);
    assert.equal(orb.k,0,'a retained reference is also extinguished');
    assert.equal(F.start(r.game),true);assert.equal(F.remaining(r.game),120,'a new bottle starts cleanly after expiry');
  }
});

test('pause, inventory and dialogue freeze flame animation, lifetime and invalid time steps',()=>{
  const r=runtime(),F=r.G.BottledFlame;F.start(r.game);F.update(r.game,17);
  const frozen=JSON.stringify(F.items(r.game));
  for(const state of ['paused','inventory','story','item-choice']){
    r.game.state=state;F.update(r.game,200);r.frame();
    assert.equal(F.remaining(r.game),103);assert.equal(JSON.stringify(F.items(r.game)),frozen);
    assert.equal(r.G.Lights.activeCount(),1);
  }
  r.game.state='playing';for(const dt of [-1,NaN,Infinity])F.update(r.game,dt);
  assert.equal(F.remaining(r.game),103);
  r.game.state='story';r.game.player.x+=200;r.game.player.z=20;r.frame();
  assert.equal(F.items(r.game)[0].x,r.game.player.x+24,'same-map story teleport moves the attached flame without a stale light');
  assert.equal(F.remaining(r.game),103);
});

test('map replacement, in-place dungeon generation, player replacement, death and reload discard the whole effect',()=>{
  for(const invalidate of [r=>{r.game.world={...r.game.world};},r=>{r.game.world.grid=new Uint8Array(1024);},
    r=>{r.game.player={...r.game.player};},r=>{r.game.player.hp=0;},r=>{r.game.state='over';},
    r=>{r.game.state='menu';},r=>r.G.FX.reset(),r=>r.G.Story.reset(),r=>r.G.Story.load({story:{flags:{},seen:{}}})]){
    const r=runtime();r.G.BottledFlame.start(r.game);r.frame();assert.equal(r.G.Lights.activeCount(),1);
    invalidate(r);r.frame();assert.equal(r.G.BottledFlame.items(r.game).length,0);assert.equal(r.G.Lights.activeCount(),0);
  }
});

test('flame contracts before a thin door or wall and never emits light from the other side',()=>{
  const r=runtime(),F=r.G.BottledFlame;
  r.game.world.blocks=[{x0:417.1,y0:350,x1:426.9,y1:450}];
  F.start(r.game);assert.ok(F.items(r.game)[0].x+5<417.1,'the orb radius stays away from the thin door');
  r.game.world.blocks=[];F.update(r.game,0);
  const contracted=F.items(r.game)[0].x;
  assert.ok(contracted<424,'opening the door does not teleport the orb to its resting offset');
  F.update(r.game,1/60);assert.ok(F.items(r.game)[0].x>contracted&&F.items(r.game)[0].x<424);
  for(let i=0;i<60;i++)F.update(r.game,1/60);
  assert.ok(Math.abs(F.items(r.game)[0].x-424)<.001,'the orb eases back after the door opens');
  for(let y=0;y<32;y++)r.game.world.grid[y*32+13]=1;
  F.update(r.game,0);assert.ok(F.items(r.game)[0].x+5<416);
  r.frame();assert.equal(r.light(460,400),0,'the sealed room behind the wall receives no flame illumination');
});

test('fireflies and the single flame coexist with independent clocks and cannot refresh each other',()=>{
  const r=runtime(),F=r.G.BottledFlame,B=r.G.Fireflies;B.start(r.game);F.start(r.game);r.frame();
  assert.equal(r.G.Lights.activeCount(),6);
  B.update(r.game,60);F.update(r.game,60);r.frame();
  assert.equal(B.items(r.game).length,0);assert.equal(F.remaining(r.game),60);assert.equal(r.G.Lights.activeCount(),1);
  assert.equal(F.start(r.game),false);assert.equal(B.start(r.game),true);
  F.update(r.game,60);B.update(r.game,60);r.frame();assert.equal(r.G.Lights.activeCount(),0);
});

test('the real cellar chest supplies two bottles once and leaves a nearly full stack untouched',()=>{
  for(const quantity of [0,3,4,5]){
    const r=runtime(),G=r.G,saved=[];
    G.Story.load({story:{flags:{ch1_瓶装火焰:quantity,ch1_引火用品已取:1},seen:{'cellar.enter':1}}});
    r.game.world=G.Map.build('ch1.cellar');const at=r.game.world.markers['封火匣'];
    const pos=r.game.world.resolveCircle(at.x,at.y+38,10);Object.assign(r.game.player,pos);
    G.Story.onChange(()=>{const s={};G.Story.flush(s);saved.push(JSON.parse(JSON.stringify(s)));});
    G.Input.pressed=action=>action==='interact';G.Story.update(r.game,1/60);
    assert.equal(G.Story.isRunning(),true);assert.equal(r.game.world.blocksIn(pos.x,pos.y),false);
    assert.equal(G.Story.flag('ch1_瓶装火焰'),quantity>3?quantity:quantity+2);
    if(quantity>3){
      assert.match(G.Story.ui().text,/留出两瓶/);assert.equal(G.Story.flag('ch1_瓶装火焰已取'),undefined);
      G.Story.stop(r.game);G.Story.setFlag('ch1_瓶装火焰',3);G.Story.start('cellar.bottled-flame',r.game);
      assert.equal(G.Story.flag('ch1_瓶装火焰'),5);
    }
    assert.ok(saved.some(s=>s.story.flags.ch1_瓶装火焰已取===1&&s.story.flags.ch1_瓶装火焰>=2));
    G.Story.stop(r.game);G.Story.setFlag('ch1_瓶装火焰',1);
    const save={};G.Story.flush(save);G.Story.load(save);G.Story.start('cellar.bottled-flame',r.game);
    assert.equal(G.Story.flag('ch1_瓶装火焰'),1,'reloading cannot restock the chest');
    assert.equal(G.Story.flag('ch1_引火用品已取'),1);
  }
});

test('restored quantities obey five bottles in one slot alongside the seven existing item kinds',()=>{
  const {G}=runtime();
  G.Story.load({story:{flags:{ch1_瓶装火焰:80,ch1_瓶装萤火虫:8,ch1_钥匙:1,ch1_开锁器:2,ch1_撬棍:1,ch1_火柴:2,ch1_打火石:1,ch1_引火符:1},seen:{}}});
  assert.equal(G.Story.flag('ch1_瓶装火焰'),5);assert.equal(G.Story.flag('ch1_瓶装萤火虫'),8);
  const all=G.Inventory.owned();assert.equal(all.length,8);
  assert.equal(all.filter(i=>i.id==='bottled-flame').length,1);assert.equal(all.find(i=>i.id==='bottled-flame').quantity,5);
  G.Story.setFlag('ch1_瓶装火焰',-1);assert.equal(G.Story.flag('ch1_瓶装火焰'),0);
  G.Story.addFlag('ch1_瓶装火焰',7);assert.equal(G.Story.flag('ch1_瓶装火焰'),5);
});
