'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'../js',name+'.js'),'utf8');
const copy=value=>JSON.parse(JSON.stringify(value));
const event=(id,extra={})=>({id,trigger:'interact',map:'room.a',at:'marker:desk',once:false,cmds:[],...extra});
function runtime(storage=new Map(),definitions=[]) {
  const context=vm.createContext({console,setTimeout,clearTimeout,performance,document:{getElementById:()=>null},
    localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)}});
  vm.runInContext('var window=globalThis;window.addEventListener=function(){};',context);
  for(const file of ['core','story'])vm.runInContext(read(file),context);
  const G=context.G,game={state:'playing',floor:1,time:0,world:{mapId:'room.a',markers:{desk:{x:64,y:64},box:{x:144,y:64}}},player:{x:64,y:64},toast(){}};
  let writes=0,pending;
  G.Story.define(definitions);G.Story.load(G.Save.read());
  G.Story.onChange(()=>{const save=G.Save.read();G.Story.flush(save);G.Save.write(save);writes++;});
  G.ItemChoice={open(game,spec){pending=spec;return true;},dismiss(){}};
  return {G,game,storage,context,get writes(){return writes;},get pending(){return pending;}};
}

test('repeatable inspections persist immediately during dialogue and survive reload and re-entry',()=>{
  const definitions=[event('desk',{cmds:[{t:'say',text:'Old letter.'}]}),event('box',{at:'marker:box'})];
  const r=runtime(new Map(),definitions);
  assert.equal(r.G.Story.hasInteracted('desk',r.game),false);
  r.G.Story.start('desk',r.game);
  assert.equal(r.G.Story.isRunning(),true);
  assert.equal(r.writes,1,'write while dialogue is still open');
  assert.equal(r.G.Story.hasSeen('desk'),false,'repeatable actions remain repeatable');
  const restored=runtime(r.storage,definitions);
  assert.equal(restored.G.Story.hasInteracted('desk',restored.game),true);
  assert.equal(restored.G.Story.hasInteracted('box',restored.game),false);
  restored.game.world=copy(restored.game.world);
  const markers=restored.G.Story.markers(restored.game);
  assert.equal(markers.find(m=>m.id==='desk').interacted,true);
  assert.equal(markers.find(m=>m.id==='box').interacted,false);
  restored.G.Story.start('desk',restored.game);assert.equal(restored.G.Story.isRunning(),true);
});

test('one location shares history across event variants but maps and generated floors stay independent',()=>{
  const r=runtime(new Map(),[event('closed',{cond:'!open',cmds:[{t:'set',flag:'open',value:1}]}),
    event('opened',{cond:'open',at:{marker:'desk'}}),event('elsewhere',{map:'room.b'})]);
  r.G.Story.start('closed',r.game);
  assert.equal(r.writes,1,'synchronous event does not double-save');
  const markers=r.G.Story.markers(r.game);
  assert.equal(markers.length,1);assert.equal(markers[0].id,'opened');assert.equal(markers[0].interacted,true);
  assert.equal(r.G.Story.hasInteracted(event('shifted',{at:{marker:'desk',dx:32}}),r.game),false,'distinct offset anchors do not inherit the visit');
  r.game.world.mapId='room.b';assert.equal(r.G.Story.hasInteracted('elsewhere',r.game),false);
  const procedural=event('generated',{map:'__procedural'});
  r.game.world={...r.game.world,mapId:'__procedural',seed:12,floor:1};
  r.G.Story.start(procedural,r.game);assert.equal(r.G.Story.hasInteracted(procedural,r.game),true);
  r.game.world.floor=2;assert.equal(r.G.Story.hasInteracted(procedural,r.game),false);
  r.game.world.floor=1;r.game.world.seed=13;assert.equal(r.G.Story.hasInteracted(procedural,r.game),false);
});

test('opening or cancelling an item picker never dims a point; only a valid confirmation commits',()=>{
  const r=runtime(new Map(),[event('lock',{cond:'!open',itemChoices:[{item:'key'}],cmds:[{t:'set',flag:'open',value:1},{t:'say',text:'Opened.'}]})]);
  r.G.Story.start('lock',r.game);
  assert.equal(r.G.Story.hasInteracted('lock',r.game),false);assert.equal(r.writes,0);
  r.G.ItemChoice.dismiss();assert.equal(r.G.Story.hasInteracted('lock',r.game),false);
  const old=r.pending;r.game.world={...r.game.world,mapId:'room.b'};
  assert.equal(old.onConfirm({item:'key'},{}),false);assert.equal(r.writes,0);
  r.game.world.mapId='room.a';r.G.Story.start('lock',r.game);
  assert.equal(r.pending.onConfirm({item:'key'},{}),true);
  assert.equal(r.writes,1);assert.equal(r.G.Story.hasInteracted('lock',r.game),true);
  assert.equal(r.pending.onConfirm({item:'key'},{}),false);assert.equal(r.writes,1);
});

test('consumed one-shot places retain only a dim display marker without becoming actionable again',()=>{
  const r=runtime(new Map(),[event('one',{once:true,cmds:[{t:'add',flag:'count',value:1}]}),event('two',{at:'marker:box'})]);
  r.G.Story.start('one',r.game);r.G.Story.update(r.game,0);
  const marker=r.G.Story.markers(r.game).find(m=>m.id==='one');
  assert.equal(marker.interacted,true);assert.equal(marker.actionable,false);assert.equal(marker.focused,false);
  vm.runInContext('G.Input.pressed=function(key){return key==="interact";};',r.context);
  r.G.Story.update(r.game,0);assert.equal(r.G.Story.flag('count'),1);
});

test('legacy saves migrate only explicit interaction evidence, never arbitrary hint text',()=>{
  const defs=[event('read',{once:true}),event('repeat',{at:'marker:box',interactedIf:'visits > 0'}),event('hint',{at:{x:222,y:64},hintStatus:'已开启'})];
  const r=runtime(new Map(),defs);
  r.G.Story.load({story:{flags:{visits:2},seen:{read:1}}});
  assert.equal(r.G.Story.hasInteracted('read',r.game),true);assert.equal(r.G.Story.hasInteracted('repeat',r.game),true);
  assert.equal(r.G.Story.hasInteracted('hint',r.game),false);
  r.G.Story.load({story:{flags:{visits:2},seen:{read:1},interactions:{}}});
  assert.equal(r.G.Story.hasInteracted('read',r.game),false,'explicit empty modern snapshot wins over migration');
});

test('history is copied on load, tolerates malformed input, rolls back and resets with progress',()=>{
  const r=runtime(new Map(),[event('desk')]);
  const before={};r.G.Story.flush(before);
  const checkpoint=copy(before);
  r.G.Story.start('desk',r.game);const saved={};r.G.Story.flush(saved);const restored=copy(saved);
  r.G.Story.load(restored);Object.keys(restored.story.interactions).forEach(k=>delete restored.story.interactions[k]);
  assert.equal(r.G.Story.hasInteracted('desk',r.game),true,'loaded state is owned by Story');
  r.G.Story.load(checkpoint);assert.equal(r.G.Story.hasInteracted('desk',r.game),false);
  for(const interactions of [null,[],42,'bad',{'not-a-location':false}]) {
    r.G.Story.load({story:{interactions}});assert.equal(r.G.Story.hasInteracted('desk',r.game),false);
  }
  r.G.Story.start('desk',r.game);r.G.Story.reset();
  assert.equal(r.G.Story.hasInteracted('desk',r.game),false);
  assert.deepEqual(copy(r.G.Save.read().story.interactions),{});
});

test('auto and library events do not mark nearby places and blocked storage leaves gameplay usable',()=>{
  const r=runtime(new Map(),[event('desk')]);
  for(const trigger of ['auto','touch',undefined])r.G.Story.start(event('helper',{trigger}),r.game);
  assert.equal(r.G.Story.hasInteracted('desk',r.game),false);
  r.context.localStorage.setItem=()=>{throw Error('blocked');};
  assert.doesNotThrow(()=>r.G.Story.start('desk',r.game));
  assert.equal(r.G.Story.hasInteracted('desk',r.game),true);
  assert.equal(r.G.Save.write({}),false);
});
