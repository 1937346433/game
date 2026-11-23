'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function runtime() {
  const c=vm.createContext({console,performance});vm.runInContext('var window=globalThis;',c);
  for(const f of ['core','world','map','physics','breakables','entities','player-rig','cape'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',f+'.js'),'utf8'),c);
  vm.runInContext('Math.random=function(){return .5;};',c);
  const G=c.G,sounds=[],controls={x:0,y:0,attack:false,jump:false,run:false,epoch:0};
  G.Audio.play=x=>sounds.push(x);G.Audio.blip=()=>{};
  G.Map.define('attack.verify',{name:'挥剑验证',spawn:[7,7],showExit:false,seed:91,
    tiles:Array.from({length:16},(_,y)=>y===0||y===15?'################':'#AAAAAAAAAAAAAA#')});
  const game={state:'playing',world:G.Map.build('attack.verify'),player:G.createPlayer(240,240),enemies:[],pickups:[],bullets:[],
    time:0,stats:{kills:0,coins:0,dealt:0,taken:0},input:{axis:()=>controls,epoch:()=>controls.epoch,
      pressed:a=>!!controls[a],down:a=>!!controls[a]},onPlayerDeath(){this.state='over';}};
  G.Breakables.enter(game);
  const r={G,c,game,controls,sounds,p:game.player,
    step(dt=1/60){game.time+=dt;G.Ent.updatePlayer(game,dt);G.PlayerRig.update(game,dt);G.Cape.update(game,dt);
      controls.attack=controls.jump=false;return G.PlayerRig.sample(game.player);},
    advance(seconds,fps=120){for(let t=0;t<seconds-1e-9;){const dt=Math.min(1/fps,seconds-t);this.step(dt);t+=dt;}},
    tap(dt=1/120){controls.attack=true;return this.step(dt);},
    target(x=30,y=0,radius=10){const e=G.createEnemy('crawler',1);e.x=this.p.x+x;e.y=this.p.y+y;e.r=radius;e.hp=e.maxHp=1000;e.speed=0;game.enemies.push(e);return e;}
  };return r;
}
test('press starts anticipation immediately; damage and feedback occur once at blade contact',()=>{
  const r=runtime(),e=r.target();r.tap();assert.ok(r.p.attacking>0);assert.equal(e.hp,1000);
  r.advance(.045);assert.equal(e.hp,1000,'no windup damage');
  r.advance(.15);assert.equal(e.hp,981);assert.equal(r.sounds.filter(s=>s==='hit').length,1);
  r.advance(.4);assert.equal(e.hp,981,'recovery never hits again');
  assert.equal(r.p.attacking,0);assert.equal(r.G.PlayerRig.sample(r.p).weaponVisible,false);
});
test('visible weapon matrix and collision blade endpoints coincide during every active attack direction',()=>{
  let maxError=0;
  for(let direction=0;direction<8;direction++)for(const moving of [false,true]) {
    const r=runtime(),angle=direction*Math.PI/4;r.p.facing=angle;r.p.dirX=Math.cos(angle);r.p.dirY=Math.sin(angle);
    if(moving){r.controls.x=Math.cos(angle);r.controls.y=Math.sin(angle);r.controls.run=true;r.controls.jump=true;}
    r.tap();
    for(let i=0;i<45;i++) {
      const mesh=r.step(1/120),t=r.G.PlayerAttack.elapsed(r.p);
      if(!r.p.attacking||t<.07||t>.17)continue;
      const pose=r.G.PlayerAttack.pose(r.p,{}),m=mesh.matrices,k=20*12;
      for(const [x,name] of [[4.8,'base'],[25,'tip']]) {
        const actual=[m[k]*x+m[k+3],m[k+4]*x+m[k+7],m[k+8]*x+m[k+11]];
        const expected=[pose[name+'X'],pose[name+'Y'],pose[name+'Z']];
        maxError=Math.max(maxError,...actual.map((v,i)=>Math.abs(v-expected[i])));
      }
      const hand=13*12;
      assert.ok(Math.abs(Math.hypot(m[k+3]-m[hand+3],m[k+7]-m[hand+7],m[k+11]-m[hand+11])-Math.hypot(2,.1))<1e-7);
    }
  }
  assert.ok(maxError<.01,'blade endpoint error '+maxError);
});
test('windup and recovery return to the locomotion arm continuously',()=>{
  const r=runtime(),mesh=r.G.PlayerRig.sample(r.p),before=Array.from(mesh.matrices);
  const s=r.G.PlayerAttack.state(r.p,r.game.world);s.active=true;s.aim=0;r.p.attacking=.33;
  for(const t of [1e-6,.33-1e-6]) {
    s.time=t;r.p.attacking=.33-t;r.G.PlayerRig.reset();r.G.PlayerRig.update(r.game,1/120);
    const m=r.G.PlayerRig.sample(r.p).matrices;
    for(const bone of [11,12,13])for(let axis=0;axis<12;axis++)assert.ok(Math.abs(m[bone*12+axis]-before[bone*12+axis])<.08,'joint '+bone+'/'+axis);
  }
});
test('a late press queues exactly one next attack; early and cancelled presses expire',()=>{
  const r=runtime();r.tap();r.advance(.245);r.tap();r.advance(.16);
  assert.equal(r.G.PlayerAttack.peek(r.p).serial,2);r.advance(.6);assert.equal(r.G.PlayerAttack.peek(r.p).serial,2);
  const early=runtime();early.tap();early.advance(.02);early.tap();early.advance(.6);assert.equal(early.G.PlayerAttack.peek(early.p).serial,1);
  const blur=runtime();blur.tap();blur.advance(.25);blur.tap();blur.controls.epoch++;blur.advance(.6);assert.equal(blur.G.PlayerAttack.peek(blur.p).serial,1);
});
test('movement remains responsive but changing input cannot rotate an active hit sector',()=>{
  const r=runtime(),front=r.target(),back=r.target(-30,0);r.tap();r.controls.y=1;r.controls.run=true;
  const startY=r.p.y;r.advance(.12);
  assert.ok(r.p.y>startY);assert.equal(r.p.facing,0);assert.equal(back.hp,1000);
  assert.ok(r.p.vy>0&&r.p.vy<200);r.advance(.24);assert.ok(r.p.facing>1);
  assert.ok(r.p.stamina<100);assert.ok(front.hp<=1000);
});
test('misses, occlusion, height and per-target contacts constrain damage',()=>{
  for(const kind of ['behind','far','wall','furniture','jump']) {
    const r=runtime(),e=r.target(kind==='behind'?-30:kind==='far'?62:30,0,6);
    if(kind==='wall')r.game.world.isWall=(x,y)=>x===8;
    if(kind==='furniture')r.game.world.blocks=[{x0:253,x1:254,y0:200,y1:280,prop:{kind:'door'}}];
    if(kind==='jump'){r.p.z=45;r.p.vz=0;r.p.grounded=false;}
    r.tap();r.advance(.2);assert.equal(e.hp,1000,kind);
  }
  const r=runtime(),a=r.target(28,-5,8),b=r.target(25,12,8);r.tap();r.advance(.5);
  assert.equal(a.hp,981);assert.equal(b.hp,981);assert.equal(r.sounds.filter(x=>x==='hit').length,1);
});
test('30/60/120/144 FPS and uneven frames have matching hits and bounded movement differences',()=>{
  const values=[];
  for(const frames of [[1/30],[1/60],[1/120],[1/144],[.049,.007,.013,.025]]) {
    const r=runtime(),e=r.target();r.controls.x=.25;r.controls.y=0;r.controls.run=true;r.controls.attack=true;
    for(let t=0,i=0;t<.5-1e-9;i++){const dt=Math.min(frames[i%frames.length],.5-t);r.step(dt);t+=dt;}
    values.push({hp:e.hp,x:r.p.x,stamina:r.p.stamina,serial:r.G.PlayerAttack.peek(r.p).serial});
  }
  for(const v of values){assert.equal(v.hp,981);assert.equal(v.serial,1);assert.ok(Math.abs(v.x-values[0].x)<1);assert.ok(Math.abs(v.stamina-values[0].stamina)<.2);}
});
test('pause, death and restoring a player cannot replay a buffered or completed strike',()=>{
  const r=runtime(),e=r.target();r.tap();const before=JSON.stringify(r.p),state=r.G.PlayerAttack.peek(r.p).time;
  r.game.state='paused';r.advance(1);assert.equal(JSON.stringify(r.p),before);assert.equal(r.G.PlayerAttack.peek(r.p).time,state);assert.equal(e.hp,1000);
  r.game.state='playing';r.advance(.4);assert.equal(e.hp,981);
  r.p.hp=0;r.controls.attack=true;r.advance(.5);assert.equal(e.hp,981);
  const restored=r.G.createPlayer(240,240);restored.attacking=.12;restored.swing=.2;
  r.game.player=restored;r.game.enemies=[e];r.step();assert.equal(restored.attacking,0);assert.equal(e.hp,981);
});
