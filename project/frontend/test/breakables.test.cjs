'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'../js',name+'.js'),'utf8');

function runtime(extra={}){
  const c=vm.createContext({console,performance});vm.runInContext('var window=globalThis;',c);
  for(const file of ['core','world','map','physics','breakables','entities'])vm.runInContext(read(file),c);
  const G=c.G,sounds=[],controls={x:0,y:0,run:false,attack:false};
  G.Audio.play=name=>sounds.push(name);G.Audio.blip=()=>{};
  const tiles=Array.from({length:10},(_,y)=>y===0||y===9?'############':'#AAAAAAAAAA#');
  if(extra.wall)tiles[5]='#AAA#AAAAAA#';
  const props=[{kind:'barrel',at:[5,5],tw:.8,th:.8,h:18,...extra.barrel}];
  if(extra.props)props.push(...extra.props);
  G.Map.define('barrel.verify',{name:'木桶测试',seed:87,spawn:[3,5],tiles,props});
  const world=G.Map.build('barrel.verify');
  const game={world,state:'playing',player:G.createPlayer(world.spawn.x,world.spawn.y),enemies:[],pickups:[],bullets:[],time:0,
    stats:{kills:0,coins:0,dealt:0,taken:0},input:{axis:()=>controls,down:()=>controls.run,pressed:a=>a==='attack'&&controls.attack},
    onPlayerDeath:()=>{game.state='over';}};
  G.Breakables.enter(game);
  return {c,G,game,world,controls,sounds,get barrel(){return game.world.props[0];},
    step(dt=1/60){game.time+=dt;G.Breakables.update(game,dt);G.Ent.updatePlayer(game,dt);G.Ent.updateBullets(game,dt);},
    attack(){controls.attack=true;this.step();controls.attack=false;for(let i=0;i<20&&!this.barrel.broken;i++)this.step(1/120);},
    advance(seconds){for(let i=0;i<Math.round(seconds*60);i++)this.step();},
    reload(){game.world=G.Map.build('barrel.verify');G.Breakables.enter(game);}
  };
}

test('normal attacks break reachable barrels once, remove collision and leave bounded shards and loot',()=>{
  const r=runtime();r.game.player.x=r.barrel.x-32;
  assert.equal(r.barrel.barrelHp,18);assert.equal(r.world.blocksIn(r.barrel.x,r.barrel.y),true);
  r.attack();assert.equal(r.barrel.broken,true);assert.equal(r.barrel.barrelHp,0);
  assert.equal(r.world.blocksIn(r.barrel.x,r.barrel.y),false);assert.equal(r.barrel.solidNow,false);
  assert.equal(r.G.Breakables.stats().shards,10);assert.equal(r.sounds.filter(s=>s==='wood-break').length,1);
  const coins=r.game.pickups.filter(p=>p.type==='coin');assert.equal(coins.length,1);assert.ok(coins[0].value>=1&&coins[0].value<=3);
  assert.equal(r.game.stats.coins,0,'rewards require pickup');assert.equal(r.game.stats.kills,0);
  const loot=JSON.stringify(r.game.pickups);
  for(let i=0;i<10;i++)r.G.Breakables.damage(r.game,r.barrel,100,1,0);
  assert.equal(JSON.stringify(r.game.pickups),loot);assert.equal(r.G.Breakables.stats().shards,10);
  r.G.Map.refreshBlocks(r.world);assert.equal(r.world.blocksIn(r.barrel.x,r.barrel.y),false,'story refresh cannot resurrect collision');
});

test('attack range, facing, walls, solid furniture and optional indestructibility are respected',()=>{
  for(const condition of ['range','facing','wall','furniture','height','disabled']){
    const r=runtime(condition==='wall'?{wall:true}:condition==='furniture'?{props:[{kind:'crate',at:[4,5]}]}:
      condition==='disabled'?{barrel:{breakable:false}}:{});
    if(condition==='range')r.game.player.x=48;
    if(condition==='facing')r.game.player.facing=Math.PI;
    if(condition==='height'){r.game.player.z=40;r.game.player.grounded=false;r.game.player.vz=0;}
    r.attack();assert.notEqual(r.barrel.broken,true,condition);assert.equal(r.game.pickups.length,0);
  }
});

test('an actual running collision breaks the barrel while walking, grazing and airborne motion cannot',()=>{
  const walk=runtime();walk.controls.x=1;walk.advance(1);
  assert.equal(walk.barrel.broken,false);assert.ok(walk.game.player.x<walk.barrel.x-20);
  const run=runtime();run.game.player.x=70;run.controls.x=1;run.controls.run=true;run.advance(1);
  assert.equal(run.barrel.broken,true);assert.ok(run.game.player.x>run.barrel.x);
  const graze=runtime();graze.game.player.x=150;graze.game.player.y=150;
  graze.G.Breakables.collide(graze.game,graze.game.player,0,4,200);assert.equal(graze.barrel.broken,false);
  const air=runtime();air.game.player.x=151;air.game.player.grounded=false;air.game.player.z=8;
  air.G.Breakables.collide(air.game,air.game.player,5,0,200);assert.equal(air.barrel.broken,false);
  const pushed=runtime();pushed.G.Physics.moveUnit(pushed.game.player,100,0,pushed.game);
  assert.equal(pushed.barrel.broken,false,'knockback and untagged displacements do not count as deliberate running');
});

test('collision substeps cannot break barrels behind walls or other solid units',()=>{
  const wall=runtime({wall:true});wall.controls.x=1;wall.controls.run=true;wall.advance(2);assert.equal(wall.barrel.broken,false);
  const enemy=runtime();enemy.game.player.x=140;const guard=enemy.G.createEnemy('slime',1);guard.x=160;guard.y=176;
  enemy.game.enemies=[guard];enemy.controls.x=1;enemy.controls.run=true;enemy.advance(1);assert.equal(enemy.barrel.broken,false);
});

test('pause, dialogue, inventory and death reject destruction and freeze debris',()=>{
  for(const state of ['paused','story','inventory','menu','over']){
    const r=runtime();r.game.state=state;r.G.Breakables.damage(r.game,r.barrel,100,1,0);assert.equal(r.barrel.broken,false,state);
  }
  const r=runtime();r.game.player.x=r.barrel.x-32;r.attack();r.game.state='paused';r.advance(8);assert.equal(r.G.Breakables.stats().shards,10);
  r.game.state='playing';r.advance(6);assert.equal(r.G.Breakables.stats().shards,0);
});

test('re-entering or restarting a map remembers broken barrels; beginning a new run restores them',()=>{
  const r=runtime();r.game.player.x=r.barrel.x-32;r.attack();r.reload();assert.equal(r.barrel.broken,true);assert.equal(r.game.world.blocks.length,0);
  assert.equal(r.G.Breakables.stats().shards,0);r.G.Breakables.reset();r.reload();assert.equal(r.barrel.broken,false);
  assert.equal(r.barrel.barrelHp,18);
});

test('loot rules are deterministic, independent of gameplay RNG, collected normally and expire',()=>{
  const r=runtime();vm.runInContext('Math.random=()=>{throw Error("gameplay RNG consumed");}',r.c);
  r.G.Breakables.damage(r.game,r.barrel,18,1,0);const coin=r.game.pickups.find(p=>p.type==='coin');
  const value=coin.value;r.game.player.x=coin.x;r.game.player.y=coin.y;r.step();assert.equal(r.game.stats.coins,value);
  const second=runtime();second.G.Breakables.damage(second.game,second.barrel,18,1,0);
  assert.equal(second.game.pickups.find(p=>p.type==='coin').value,value);
  second.advance(21);assert.equal(second.game.pickups.length,0);
  let hearts=0;
  for(let seed=1;seed<=100;seed++){
    const n=runtime();n.game.world.seed=seed;n.G.Breakables.enter(n.game);n.G.Breakables.damage(n.game,n.barrel,18,1,0);
    hearts+=n.game.pickups.filter(p=>p.type==='heart').length;
  }
  assert.ok(hearts>=10&&hearts<=30,'20% deterministic roll across seeds: '+hearts);
});

test('a burst of destructions has bounded debris and leaves other props unchanged',()=>{
  const r=runtime({props:[{kind:'crate',at:[7,5]}]});const crate=r.world.props[1],before=JSON.stringify(crate);
  for(let i=0;i<30;i++){
    const barrel={...r.barrel,broken:false,barrelHp:18,breakId:i+2,x:80+i%5*24,y:64+Math.floor(i/5)*24};
    r.world.props.push(barrel);r.G.Breakables.damage(r.game,barrel,18,1,0);
  }
  assert.equal(r.G.Breakables.stats().shards,120);assert.equal(JSON.stringify(crate),before);
  assert.equal(r.world.blocksIn(crate.x,crate.y),true);
});
