'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = name => fs.readFileSync(path.join(__dirname, '../js', name + '.js'), 'utf8');

function runtime(flags = {}) {
  const context = vm.createContext({ console, setTimeout, clearTimeout, performance,
    document: { getElementById() { return null; } } });
  context.window = context; context.addEventListener = () => {};
  for (const file of ['core', 'world', 'map', 'story', 'inventory', 'map-data']) vm.runInContext(source(file), context);
  const G = context.G, notices = [];
  G.Audio.play = G.Audio.blip = () => {};
  G.Story.load({ story: { flags: { ...flags }, seen: {} } });
  const world = G.Map.build('ch1.hall');
  const game = G.Game = { state: 'playing', world, player: G.createPlayer(world.spawn.x, world.spawn.y),
    toast() {}, showItemGet(item) { notices.push(item.id); } };
  return { G, game, notices, run(cmds) {
    if (G.Story.isRunning()) G.Story.stop(game);
    assert.equal(G.Story.start({id:'test.acquire',once:false,cmds}, game), true);
  } };
}

test('the courtyard supplies show a second acquisition after collecting the same bottles in the hall', () => {
  const r = runtime();
  assert.equal(r.G.Story.start('hall.fireflies', r.game), true);
  assert.equal(r.G.Story.flag('ch1_瓶装萤火虫'), 3);
  r.G.Story.stop(r.game); r.game.world = r.G.Map.build('ch1.courtyard');
  assert.equal(r.G.Story.start('courtyard.supplies', r.game), true);
  assert.equal(r.G.Story.flag('ch1_瓶装萤火虫'), 4);
  assert.deepEqual(r.notices, ['bottled-fireflies', 'bottled-fireflies']);
  r.G.Story.stop(r.game); r.G.Story.start('courtyard.supplies', r.game);
  assert.equal(r.notices.length, 2, 'an already empty cache does not show another acquisition');
});

test('set and add report every positive inventory increment, including an item acquired again after depletion', () => {
  const r = runtime();
  for (const cmd of [{t:'set',value:2},{t:'add',value:1},{t:'set',value:5},{t:'set',value:5},
    {t:'add',value:-5},{t:'add',value:1}]) r.run([{...cmd,flag:'ch1_火柴'}]);
  assert.deepEqual(r.notices, ['match','match','match','match']);
  assert.equal(r.G.Story.flag('ch1_火柴'), 1);
});

test('normalized stack limits, no-op writes, decreases and ordinary story flags cannot produce false pickups', () => {
  const r = runtime({ ch1_瓶装萤火虫:8, ch1_瓶装火焰:4, ch1_钥匙:true });
  r.run([{t:'add',flag:'ch1_瓶装萤火虫',value:3},{t:'add',flag:'ch1_瓶装萤火虫',value:1},
    {t:'add',flag:'ch1_瓶装火焰',value:2},{t:'set',flag:'ch1_瓶装火焰',value:7},
    {t:'set',flag:'ch1_钥匙',value:1},{t:'add',flag:'ch1_钥匙',value:-1},
    {t:'set',flag:'ch1_庭院井痕',value:1}]);
  assert.deepEqual(r.notices, ['bottled-fireflies','bottled-flame']);
  assert.equal(r.G.Story.flag('ch1_瓶装萤火虫'),9);
  assert.equal(r.G.Story.flag('ch1_瓶装火焰'),5);
});

test('loading and externally synchronizing flags stay silent, then a genuine pickup still reports', () => {
  const r = runtime();
  r.G.Story.setFlag('ch1_火柴',2); r.G.Story.addFlag('ch1_火柴',1);
  r.G.Story.load({ story:{flags:{ch1_火柴:5},seen:{}} });
  assert.deepEqual(r.notices,[]);
  r.run([{t:'add',flag:'ch1_火柴',value:1}]);
  assert.deepEqual(r.notices,['match']);
});

function popupRuntime() {
  let now=0, sequence=0; const timers=new Map(), shown=[];
  const el={lootName:{textContent:''},lootDesc:{textContent:''},lootType:{textContent:''}};
  let visible=false;
  el.lootPopup={classList:{add(){visible=true;shown.push({at:now,name:el.lootName.textContent});},remove(){visible=false;}}};
  const context=vm.createContext({console,performance,testElements:el,document:{getElementById(){return null;}},
    setTimeout(fn,ms){const id=++sequence;timers.set(id,{at:now+ms,fn});return id;},clearTimeout(id){timers.delete(id);}});
  context.window=context;context.addEventListener=()=>{};context.G={TILE:32};
  vm.runInContext(source('game').replace('var el = {};','var el = window.testElements;'),context);
  return {game:context.G.Game,shown,get visible(){return visible;},advance(ms){
    const end=now+ms;
    while(true){const next=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
      if(!next)break;timers.delete(next[0]);now=next[1].at;next[1].fn();}
    now=end;
  }};
}

test('repeated identical items queue distinct nonblocking popup presentations', () => {
  const r=popupRuntime(),item={name:'瓶装萤火虫'};
  r.game.state='playing';r.game.showItemGet(item);r.game.showItemGet(item);r.game.showItemGet(item);
  r.advance(9000);
  assert.deepEqual(r.shown.map(x=>x.name),[item.name,item.name,item.name]);
  assert.deepEqual(r.shown.map(x=>x.at),[0,2880,5760]);
  assert.equal(r.visible,false);assert.equal(r.game.state,'playing');
});

test('a pickup arriving during fade-out waits its turn and retains a full display interval', () => {
  const r=popupRuntime();r.game.showItemGet({name:'first'});r.advance(2700);
  r.game.showItemGet({name:'second'});r.game.showItemGet({name:'third'});
  r.advance(9000);
  assert.deepEqual(r.shown,[{at:0,name:'first'},{at:2880,name:'second'},{at:5760,name:'third'}]);
  assert.equal(r.visible,false);
});

test('clearing popups cancels pending acquisitions and timers before another scene starts', () => {
  const r=popupRuntime();r.game.showItemGet({name:'first'});r.game.showItemGet({name:'queued'});
  r.advance(2700);r.game.hideItemGet();r.game.showItemGet({name:'new scene'});r.advance(9000);
  assert.deepEqual(r.shown.map(x=>x.name),['first','new scene']);assert.equal(r.visible,false);
});
