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
      const cfg=r.G.PlayerAttack.config;if(!r.p.attacking||t<cfg.windup||t>cfg.activeEnd)continue;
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

// ---- 挥剑轨迹与判定一致性 ----
// 站立不动挥一剑，逐帧记录网格剑刃（武器骨矩阵上的 4.8..25）相对角色的位置。
function trace() {
  const r=runtime(),cfg=r.G.PlayerAttack.config,frames=[];r.tap(1/480);
  for(let i=0;i<400&&r.p.attacking>0;i++) {
    const m=r.step(1/480).matrices,k=20*12,t=r.G.PlayerAttack.elapsed(r.p),points=[];
    for(let j=0;j<=4;j++){const x=4.8+20.2*j/4;points.push([m[k]*x+m[k+3]-r.p.x,m[k+4]*x+m[k+7]-r.p.y,m[k+8]*x+m[k+11]]);}
    frames.push({t,points,phase:t<cfg.windup?'windup':t<=cfg.activeEnd?'strike':'recover'});
  }
  return {frames,cfg,sweep:r.G.PlayerAttack.sweep};
}
function segmentDistance(p,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],u=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy)));
  return Math.hypot(p[0]-a[0]-dx*u,p[1]-a[1]-dy*u);}
// 在给定相对位置放一个半径 1 的目标，完整挥一剑后是否受伤。
function struck(r,x,y,type){
  const e=r.G.createEnemy(type||'crawler',1);e.x=r.p.x+x;e.y=r.p.y+y;e.r=1;e.hp=e.maxHp=1000;e.speed=0;
  r.game.enemies=[e];r.tap();r.advance(.45);return e.hp<1000;
}
test('the swing has an explicit windup, strike and recovery on the original 330 ms rhythm',()=>{
  const {frames,cfg}=trace();
  assert.deepEqual([cfg.windup,cfg.activeEnd,cfg.duration,cfg.cd],[.08,.17,.33,.33]);
  assert.deepEqual([cfg.damage,cfg.critChance,cfg.critMul,cfg.knockback,cfg.buffer,cfg.hitPause],[19,.18,1.9,130,.11,.024]);
  for(const phase of ['windup','strike','recover'])assert.ok(frames.some(f=>f.phase===phase),phase);
  const r=runtime(),pose={};let previous=null,peak=0;
  for(let t=cfg.windup;t<=cfg.settle+1e-9;t+=.001) {
    const q=r.G.PlayerAttack.pose(r.p,pose,t);
    if(previous!==null){assert.ok(q.swing>=previous-1e-9,'blade never reverses between cock and follow-through');peak=Math.max(peak,(q.swing-previous)/.001);}
    previous=q.swing;
  }
  // 挥砍末速度与后摇初速度衔接，不在命中窗口边界急停。
  const swing=t=>r.G.PlayerAttack.pose(r.p,pose,t).swing,h=1e-4;
  const before=(swing(cfg.activeEnd)-swing(cfg.activeEnd-h))/h,after=(swing(cfg.activeEnd+h)-swing(cfg.activeEnd))/h;
  assert.ok(Math.abs(before-after)<before*.03,before+' vs '+after);assert.ok(before>peak*.3&&before<peak*.6);
  // 前摇向后拉、终点速度归零；收剑经过身前时剑已提起，不会再横扫一次。
  assert.ok(swing(cfg.windup)<swing(0)-.5);assert.ok(Math.abs(swing(cfg.windup)-swing(cfg.windup-h))/h<.2);
  for(let t=cfg.settle;t<cfg.duration;t+=.002){const q=r.G.PlayerAttack.pose(r.p,pose,t);if(Math.abs(q.swing)<1)assert.ok(q.pitch<-.75,'raised at '+t);}
});
test('every sampled point of the visible blade during the strike hits, for every enemy height',()=>{
  const {frames,cfg,sweep}=trace(),r=runtime(),strike=frames.filter(f=>f.phase==='strike');
  assert.ok(strike.length>30);let checked=0;
  for(let i=0;i<strike.length;i+=4)for(const point of strike[i].points) {
    for(const type of ['crawler','slime','shooter'])assert.equal(struck(r,point[0],point[1],type),true,type+' at '+point+' t='+strike[i].t);
    assert.ok(point[2]>=0&&point[2]<=18,'blade stays inside the lowest target height band: '+point[2]);checked++;
  }
  assert.ok(checked>40);
  assert.ok(sweep.low>=0&&sweep.high<=18);assert.equal(sweep.from,-cfg.arc);assert.equal(sweep.to,cfg.arc);
  assert.ok(Math.abs(sweep.blade-20.2)<1e-9);
});
test('the hit region does not extend past the area the blade sweeps during the strike',()=>{
  const {frames,cfg,sweep}=trace(),r=runtime(),strike=frames.filter(f=>f.phase==='strike');
  const margin=cfg.padding+1; // 目标半径 1
  const outside=p=>strike.every(f=>segmentDistance(p,f.points[0],f.points[4])>margin+.75);
  const inside=p=>strike.some(f=>segmentDistance(p,f.points[0],f.points[4])<margin-.75);
  // 粗筛距离由轨迹推出：剑尖最远点 + 容差。
  let tip=0;for(const f of strike)tip=Math.max(tip,Math.hypot(f.points[4][0],f.points[4][1]));
  assert.ok(Math.abs(tip-sweep.reach)<.05,tip+' vs '+sweep.reach);
  assert.ok(cfg.range>=sweep.reach+cfg.padding&&cfg.range<sweep.reach+cfg.padding+1);
  let hits=0,misses=0;
  for(let d=4;d<=cfg.range+8;d+=4)for(let a=-180;a<180;a+=10) {
    const p=[d*Math.cos(a*Math.PI/180),d*Math.sin(a*Math.PI/180)];
    if(Math.hypot(p[0],p[1])<13)continue; // 与角色自身重叠的位置不是合法站位
    if(outside(p)){assert.equal(struck(r,p[0],p[1]),false,'outside '+d+'@'+a);misses++;}
    else if(inside(p)){assert.equal(struck(r,p[0],p[1]),true,'inside '+d+'@'+a);hits++;}
  }
  assert.ok(hits>25&&misses>120,hits+'/'+misses);
  // 前摇与后摇里可见的剑身，只要不在挥砍扫过的区域内，就不会造成命中。
  let quiet=0;
  for(const f of frames)if(f.phase!=='strike')for(const p of [f.points[2],f.points[4]])
    if(outside(p)&&Math.hypot(p[0],p[1])>=13){assert.equal(struck(r,p[0],p[1]),false,f.phase+' '+f.t);quiet++;}
  assert.ok(quiet>20,'windup/recovery samples '+quiet);
});
test('damage lands only inside the strike window at any frame rate',()=>{
  for(const fps of [30,60,144]) {
    const r=runtime(),cfg=r.G.PlayerAttack.config,e=r.target(26,-14,6);let hitAt=-1;
    r.controls.attack=true;
    for(let i=0;i<60&&hitAt<0;i++){r.step(1/fps);if(e.hp<1000)hitAt=r.G.PlayerAttack.peek(r.p).time;}
    assert.ok(hitAt>=cfg.windup&&hitAt<=cfg.activeEnd,fps+' fps hit at '+hitAt);
  }
});
