'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime() {
  const c = vm.createContext({ console, performance });
  vm.runInContext('var window=globalThis; var listeners={}; window.addEventListener=(name,fn)=>{listeners[name]=fn;};', c);
  for (const name of ['core','world','physics','entities']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',name+'.js'),'utf8'),c,{filename:name+'.js'});
  }
  const G=c.G, controls={x:1,y:0,run:false,jump:false,attack:false};
  const game={state:'playing',player:G.createPlayer(100,100),enemies:[],bullets:[],pickups:[],
    stats:{coins:0,kills:0,dealt:0,taken:0},onPlayerDeath:()=>{},
    world:{resolveCircle:(x,y)=>({x,y}),isSolidAt:()=>false,blocksIn:()=>false},
    input:{axis:()=>({x:controls.x,y:controls.y}),down:a=>a==='run'&&controls.run,
      pressed:a=>a==='jump'?controls.jump:a==='attack'&&controls.attack}};
  return {G,c,game,controls,p:game.player,
    step(dt=1/60){G.Ent.updatePlayer(game,dt);},
    advance(seconds,fps=60){for(let i=0;i<Math.round(seconds*fps);i++)this.step(1/fps);}
  };
}
function near(actual, expected, tolerance=1e-7) { assert.ok(Math.abs(actual-expected)<tolerance,`${actual} != ${expected}`); }

test('default movement walks at 140 and diagonals have the same ground speed',()=>{
  for (const diagonal of [false,true]) {
    const r=runtime(); r.controls.y=diagonal?1:0; r.advance(1);
    near(Math.hypot(r.p.x-100,r.p.y-100),140);
    assert.equal(r.p.movementState,'walk'); assert.equal(r.p.stamina,100);
    assert.equal(Object.keys(r.p).some(k=>/^dash/.test(k)),false);
  }
});

test('Shift blends to 200 in one sixth of a second, drains 20/s, and releases smoothly',()=>{
  const r=runtime(); r.controls.run=true; let last=140;
  for(let i=0;i<12;i++) {
    r.step(); assert.ok(r.p.vx>=last-1e-7&&r.p.vx<=200+1e-7);
    assert.ok(r.p.vx-last<=6.01); last=r.p.vx;
  }
  near(r.p.vx,200); near(r.p.stamina,96);
  assert.equal(r.p.invuln,0); assert.equal(r.G.FX.count(),0,'no burst or trail is emitted');
  r.controls.run=false; r.step();
  assert.equal(r.p.running,false); assert.equal(r.p.movementState,'walk');
  assert.ok(r.p.vx<200&&r.p.vx>140); near(r.p.stamina,96);
  r.advance(.2); near(r.p.vx,140);
});

test('five seconds exhaust a full bar; held Shift cannot re-enter running after recovery',()=>{
  const r=runtime(); r.controls.run=true; r.advance(5);
  assert.equal(r.p.stamina,0); assert.equal(r.p.runExhausted,true); assert.equal(r.p.running,false);
  r.advance(1); near(r.p.stamina,0); near(r.p.vx,140);
  r.advance(4); near(r.p.stamina,100); assert.equal(r.p.running,false);
  assert.equal(r.p.runExhausted,true); near(r.p.vx,140);
  r.controls.run=false; r.step(); assert.equal(r.p.runExhausted,false);
  r.controls.run=true; r.advance(.2); assert.equal(r.p.running,true); near(r.p.vx,200);
});

test('recovery starts one second after the last running frame at 25/s while walking or idle',()=>{
  for(const idle of [false,true]) {
    const r=runtime(); r.controls.run=true; r.advance(2); near(r.p.stamina,60);
    r.controls.run=false; if(idle)r.controls.x=0;
    r.advance(1); near(r.p.stamina,60);
    r.advance(1); near(r.p.stamina,85);
    r.advance(1); near(r.p.stamina,100);
  }
});

test('exhaustion requires the 20-point threshold and an observed release before restarting',()=>{
  const r=runtime(); r.p.stamina=0; r.controls.run=true; r.step();
  r.controls.run=false; r.advance(.5); assert.equal(r.p.runExhausted,true);
  r.controls.run=true; r.advance(1); assert.equal(r.p.runExhausted,true); assert.equal(r.p.running,false);
  assert.ok(r.p.stamina>20);
  r.controls.run=false; r.step(); assert.equal(r.p.runExhausted,false);
  r.controls.run=true; r.step(); assert.equal(r.p.running,true);
});

test('holding Shift idle or blocked does not consume stamina or create forward movement',()=>{
  for(const blocked of [false,true]) {
    const r=runtime(); r.controls.run=true; r.p.stamina=60;
    if(blocked)r.game.world.resolveCircle=()=>({x:100,y:100}); else r.controls.x=0;
    r.advance(1); near(r.p.stamina,85); near(r.p.x,100); near(r.p.y,100);
    assert.equal(r.p.running,false); assert.equal(r.p.runBlend,0); assert.equal(r.p.movementState,'idle');
  }
});

test('release of all movement keys stops immediately without coasting',()=>{
  const r=runtime(); r.controls.run=true; r.advance(1); const x=r.p.x;
  r.controls.x=0; r.step(); near(r.p.x,x); near(r.p.vx,0); near(r.p.runBlend,0);
  r.controls.x=1; r.step(); assert.ok(r.p.vx<150,'a fresh movement starts with a smooth transition');
});

test('stamina, exhaustion timing and travel agree at 30, 60, 120 and 144 FPS',()=>{
  const results=[30,60,120,144].map(fps=>{
    const r=runtime(); r.controls.run=true; r.advance(5,fps); r.advance(2,fps);
    r.controls.run=false; r.advance(1,fps); r.controls.run=true; r.advance(1,fps);
    return [r.p.x,r.p.stamina,r.p.runBlend,r.p.staminaDelay];
  });
  results.forEach(result=>result.forEach((value,i)=>near(value,results[0][i],1e-6)));
});

test('partial-frame exhaustion never grants extra running time or negative stamina',()=>{
  const r=runtime(); r.p.stamina=.2; r.controls.run=true; r.step(.05);
  assert.equal(r.p.stamina,0); assert.equal(r.p.runExhausted,true); assert.equal(r.p.running,false);
  near(r.p.staminaDelay,.96); assert.ok(r.p.x<100+200*.05);
});

test('pause, dialogue, inventory and death freeze movement and stamina',()=>{
  for(const state of ['paused','story','inventory','over','menu']) {
    const r=runtime(); r.controls.run=true; r.advance(1); r.game.state=state;
    const before=JSON.stringify(r.p); r.advance(2); assert.equal(JSON.stringify(r.p),before,state);
  }
  const r=runtime(); r.p.hp=0; const before=JSON.stringify(r.p);r.advance(1);assert.equal(JSON.stringify(r.p),before);
});

test('running and jumping grant no invulnerability; attack and collision remain available',()=>{
  const r=runtime(); r.controls.run=true;r.controls.jump=true;r.step();r.controls.jump=false;
  assert.ok(r.p.z>0); assert.equal(r.p.invuln,0);
  r.controls.attack=true; r.step(); assert.ok(r.p.attacking>0);
  r.G.Ent.hurtPlayer(r.game,10,1,0);assert.equal(r.p.hp,90);assert.ok(r.p.invuln>0,'hit protection is retained');
  r.game.world.resolveCircle=(x,y)=>({x:Math.min(x,130),y});
  r.controls.attack=false;r.advance(2);assert.ok(r.p.x<=130);
});

test('invalid deltas are ignored and a background stall advances at most one short frame',()=>{
  const r=runtime(); r.controls.run=true;const before=JSON.stringify(r.p);
  for(const dt of [0,-1,NaN,Infinity])r.step(dt);
  assert.equal(JSON.stringify(r.p),before);
  r.step(30);assert.ok(r.p.x-100<15);near(r.p.stamina,99);
});

test('resource snapshots restore stamina and fatigue but never restore input or running velocity',()=>{
  const r=runtime();r.controls.run=true;r.advance(5);const saved=r.G.Movement.capture(r.p);
  const next=r.G.createPlayer(10,20);r.G.Movement.restore(next,saved);
  assert.equal(next.stamina,0);assert.equal(next.runExhausted,true);near(next.staminaDelay,1);
  assert.equal(next.running,false);assert.equal(next.runBlend,0);
  r.G.Movement.restore(next,{stamina:500,recoveryDelay:40,exhausted:false});
  assert.equal(next.stamina,100);assert.equal(next.staminaDelay,1);
  r.G.Movement.restore(next,null);assert.equal(next.stamina,100);assert.equal(next.runExhausted,false);
});

test('both Shift keys stay held independently and focus loss releases running input',()=>{
  const r=runtime();r.G.Input.init();const e=code=>({code,preventDefault(){}});
  r.c.listeners.keydown(e('ShiftLeft'));r.c.listeners.keydown(e('ShiftRight'));
  r.c.listeners.keyup(e('ShiftLeft'));assert.equal(r.G.Input.down('run'),true);
  r.c.listeners.keyup(e('ShiftRight'));assert.equal(r.G.Input.down('run'),false);
  r.c.listeners.keydown(e('ShiftRight'));r.c.listeners.blur();assert.equal(r.G.Input.down('run'),false);
  r.c.listeners.keydown(e('ShiftLeft'));r.G.Input.clear();assert.equal(r.G.Input.down('run'),false);
});
