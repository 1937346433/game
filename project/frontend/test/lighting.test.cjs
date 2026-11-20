'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime(sources = []) {
  const context = vm.createContext({ console });
  context.window = context;
  context.G = { TILE:32, Render3D:{ emitters:w=>w.sources }, Story:{ markers:g=>g.markers } };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/render3d.js'), 'utf8'), context);
  context.G.Render3D.emitters = w=>w.sources;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/lights.js'), 'utf8'), context);
  const world = { W:24, H:20, grid:new Uint8Array(480), seed:1, floor:1, light:.65,
    sources, showPortal:false, isWall(x,y) { return x<0 || y<0 || x>=this.W || y>=this.H || this.grid[y*this.W+x]===1; } };
  const game = { world, player:{x:80,y:500,z:0,r:10}, time:0, enemies:[], bullets:[], pickups:[], markers:[] };
  const lights = context.G.Lights;
  return { game, lights, frame() { lights.frame(game, 240, 240); }, sample(x=160,y=144,z=0) {
    lights.accum(x,y,z,0,0,1); return [lights.r,lights.g,lights.b,lights.gloomAt(x,y)];
  } };
}
const lamp = (x=80,y=144) => ({x,y,z:40,R:300,k:1,r:1,g:.8,b:.5});

test('a player alone never lights an unlit room, including jumping or changing state', () => {
  const r = runtime();
  for (const state of ['playing','story','inventory','paused','menu']) {
    r.game.state = state;
    for (const z of [0,12,24]) {
      r.game.player.z=z; r.game.player.x+=12; r.frame();
      assert.equal(r.lights.activeCount(),0);
      assert.equal(r.lights.playerLight(),null);
      assert.equal(r.lights.gloomOn(),false);
      assert.deepEqual(r.sample(),[0,0,0,1]);
    }
  }
});

test('wall corner tracing blocks a sealed diagonal seam but allows the edge of a single wall', () => {
  const r=runtime(), w=r.game.world;
  w.grid[1*w.W+2]=1; w.grid[2*w.W+1]=1;
  assert.equal(r.lights.rayClear(w,48,48,3,3),false);
  w.grid[2*w.W+1]=0;
  assert.equal(r.lights.rayClear(w,48,48,3,3),true);
});

test('static shadow cache is finer than tiles, bounded and reused during movement', () => {
  const r=runtime([lamp()]);r.frame();
  const before=r.lights.shadowStats();
  assert.equal(before.step,16);assert.ok(before.staticCacheBytes>0&&before.staticCacheBytes<=before.cacheBudget);
  for(let i=0;i<50;i++){r.game.player.x+=2;r.game.time+=1/60;r.frame();}
  assert.equal(r.lights.shadowStats().builds,before.builds);
  assert.equal(r.lights.shadowStats().staticCacheBytes,before.staticCacheBytes);
});

test('large maps respect the static shadow memory cap and retain coarse lighting for excess lamps', () => {
  const r=runtime(Array.from({length:40},(_,i)=>({...lamp(80+i*2,144),R:48})));
  r.game.world.W=r.game.world.H=256;r.game.world.grid=new Uint8Array(256*256);r.frame();
  const stats=r.lights.shadowStats(), lamps=r.lights.list();
  assert.ok(stats.staticCacheBytes<=stats.cacheBudget);
  assert.ok(lamps.some(l=>l.fine)&&lamps.some(l=>!l.fine));
  assert.equal(r.lights.activeCount(),40);
  assert.ok(r.sample(120,144)[0]>0);
});

test('closed doors block direct light and opening them invalidates the cache on the next frame', () => {
  const r=runtime([lamp()]);
  const door={kind:'door',x:144,y:144,tw:1,th:1,rot:Math.PI/2,solidNow:true};
  r.game.world.props=[door];r.frame();
  const closed=r.sample(208,144)[0], builds=r.lights.shadowStats().builds;
  door.solidNow=false;r.frame();
  const open=r.sample(208,144)[0];
  assert.ok(open>closed+.01,`${closed} -> ${open}`);
  assert.equal(r.lights.shadowStats().builds,builds+1);
});

test('furniture shadow accounts for height and local rotation without self-blackening the top', () => {
  const r=runtime([lamp()]);
  const shelf={kind:'shelf',x:144,y:144,tw:1.8,th:.5,rot:0,h:50};
  r.game.world.props=[shelf];r.frame();
  const blocked=r.sample(208,144)[0];
  shelf.h=3;r.frame();
  assert.ok(r.sample(208,144)[0]>blocked+.01);
  shelf.h=20;r.frame();
  assert.ok(r.sample(144,144,20)[0]>0,'top face is not its own blocker');
  shelf.h=50;shelf.rot=Math.PI/2;r.frame();
  const rotated=r.sample(208,176)[0];
  shelf.rot=0;r.frame();
  assert.ok(r.sample(208,176)[0]>rotated,'long axis blocks light after rotation');
});

test('moving occluders have intermediate penumbra values and a jump lifts the blocker', () => {
  const r=runtime([lamp()]);r.game.player.x=144;r.game.player.y=144;r.game.player.r=12;
  const values=[];
  for(let y=144;y<=180;y+=2){
    r.game.player.y=y;r.frame();const shadow=r.sample(208,144)[0];
    r.game.player.y=500;r.frame();const lit=r.sample(208,144)[0];
    values.push(shadow/lit);
  }
  assert.ok(values.some(v=>v>.05&&v<.95));
  assert.ok(values.filter(v=>v>.05&&v<.95).length>=2);
  r.game.player.y=144;r.game.player.z=0;r.frame();const grounded=r.sample(208,144)[0];
  r.game.player.z=36;r.frame();assert.ok(r.sample(208,144)[0]>grounded+.01);
});

test('multiple lights fill each other’s shadows and projected source selection ignores flicker', () => {
  const r=runtime([lamp(),lamp(240,144)]);const owner={};r.frame();
  const selected=r.lights.shadowLight(160,144,0,owner);
  for(let i=0;i<60;i++){r.game.time=i/10;r.frame();assert.equal(r.lights.shadowLight(160,144,0,owner),selected);}
  r.game.world.props=[{kind:'shelf',x:144,y:144,tw:1,th:1,h:50,rot:0}];r.frame();
  assert.ok(r.sample(208,144)[0]>.02,'second lamp still lights the surface');
  assert.ok(r.lights.shadowReach(100,144,1,0,180)>100);
  r.game.world.grid[4*r.game.world.W+5]=1;
  assert.ok(r.lights.shadowReach(100,144,1,0,180)<65,'projected shadow stops at the wall');
});

test('moving the player leaves a fixed surface light level and its shadow source unchanged', () => {
  const r=runtime([lamp()]); r.frame();
  const before=r.sample(), shadow=r.lights.shadowLight(160,144,0);
  assert.ok(before[0]>0);
  assert.equal(shadow.x,80);
  r.game.player.x=550; r.game.player.y=500; r.game.player.z=16; r.frame();
  assert.deepEqual(r.sample(),before);
  assert.equal(r.lights.shadowLight(160,144,0),shadow);
  assert.equal(r.lights.gloomAt(600,144),1);
});

test('switching a scene lamp off removes its light and projected shadows', () => {
  const r=runtime([lamp()]); r.frame();
  assert.ok(r.sample()[0]>0);
  assert.ok(r.lights.shadowLight(160,144,0));
  r.game.world.sources=[]; r.lights.reset(); r.frame();
  assert.deepEqual(r.sample(),[0,0,0,1]);
  assert.equal(r.lights.shadowLight(160,144,0),null);
  assert.equal(r.lights.playerLight(),null);
});

test('walls block both scene lighting and the selected source for projected shadows', () => {
  const r=runtime([lamp()]);
  for(let y=0;y<r.game.world.H;y++) r.game.world.grid[y*r.game.world.W+5]=1;
  r.frame();
  assert.ok(r.sample(112,144)[0]>0);
  assert.deepEqual(r.sample(240,144),[0,0,0,1]);
  assert.equal(r.lights.shadowLight(240,144,0),null);
});

test('normal frames, scene changes and previews discard legacy debug light state', () => {
  const r=runtime();
  for(const action of [()=>r.frame(),()=>{r.game.world={...r.game.world,seed:2};r.frame();},()=>r.lights.preview(r.game.world,[])]) {
    r.lights.setGloom(80,500); r.lights.setPlayerLight(80,500,30,240);
    action();
    assert.equal(r.lights.playerLight(),null);
    assert.equal(r.lights.gloomOn(),false);
    assert.equal(r.lights.shadowLight(160,144,0),null);
  }
});

test('environment light respects the map setting and genuine dynamic effects still emit light', () => {
  const r=runtime(); r.frame();
  const ambient=r.lights.ambG;
  r.game.world.light=.18; r.frame();
  assert.ok(r.lights.ambG<ambient);
  r.game.bullets=[{x:160,y:144}]; r.frame();
  assert.ok(r.sample()[0]>0);
  assert.equal(r.lights.activeCount(),1);
  assert.equal(r.lights.shadowLight(160,144,0),null,'projected shadows use fixed scene lamps');
  assert.equal(r.lights.playerLight(),null);
});
