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
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/lights.js'), 'utf8'), context);
  const world = { W:24, H:20, grid:new Uint8Array(480), seed:1, floor:1, light:.65,
    sources, showPortal:false, isWall(x,y) { return x<0 || y<0 || x>=this.W || y>=this.H || this.grid[y*this.W+x]===1; } };
  const game = { world, player:{x:80,y:500,z:0,r:10}, time:0, enemies:[], bullets:[], pickups:[], markers:[] };
  const lights = context.G.Lights;
  return { game, lights, frame() { lights.frame(game, 240, 240); }, sample(x=160,y=144) {
    lights.accum(x,y,0,0,0,1); return [lights.r,lights.g,lights.b,lights.gloomAt(x,y)];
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
