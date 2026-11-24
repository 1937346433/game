'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const clone = value => JSON.parse(JSON.stringify(value));
const quest = (id = 'supply', extra = {}) => ({id, title: '灯下的委托', description: '带回物资。',
  objectives: [{id: 'supply', type: 'collect', target: 'match', count: 2, consume: true}],
  rewards: {coins: 8, reputation: 2, items: [{id: 'flame', count: 1}]}, ...extra});
function setup(definitions = [quest()]) {
  const flags = {}, items = [{id:'match', flag:'matches', name:'火柴'}, {id:'flame', flag:'flames', maxStack:5}, {id:'key',flag:'key'}];
  let depth = 0, pending = false, saves = [], notifications = 0;
  const G = {}, game = {stats:{coins:10}, _saveSuppressed:false, persist() {
    if (!game._saveSuppressed) saves.push({flags:clone(flags), coins:game.stats.coins, quests:clone(G.Quests.exportState())});
  }};
  G.Game = game;
  G.Inventory = {byId:id => items.find(item => item.id === id), all:() => items, capacity:() => 3};
  const changed = () => { notifications++; if(depth) {pending=true;return;} G.Quests.sync(game); game.persist(); };
  G.Story = {flag:k=>flags[k], setFlag(k,v) {flags[k]=v;changed();}, changed,
    transaction(fn) {depth++; try{return fn();} finally {depth--;if(!depth&&pending){pending=false;changed();}}},
    test:expression => expression === 'enabled' && !!flags.enabled};
  const context = vm.createContext({window:{G,console},console});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/quests.js'),'utf8'),context);
  assert.equal(G.Quests.define(definitions),true,G.Quests.lastError());
  return {G,game,flags,items,saves,get notifications(){return notifications;}};
}

test('collect uses current stock, regresses on use, and completion atomically consumes and pays once', () => {
  const {G,game,flags,saves} = setup();
  assert.equal(G.Quests.status('supply'),'available');
  assert.equal(G.Quests.accept('supply',game),true);
  assert.equal(G.Quests.complete('supply',game),false);
  G.Story.setFlag('matches',2);
  assert.equal(G.Quests.status('supply'),'ready');
  G.Story.setFlag('matches',1);
  assert.equal(G.Quests.status('supply'),'active');
  G.Story.setFlag('matches',2);
  const before = saves.length;
  assert.equal(G.Quests.complete('supply',game),true);
  assert.equal(saves.length,before+1,'no intermediate reward save');
  assert.deepEqual(flags,{matches:0,flames:1,npc_reputation:2});
  assert.equal(game.stats.coins,18);
  assert.equal(G.Quests.complete('supply',game),false);
  assert.equal(G.Quests.accept('supply',game),false);
  assert.equal(G.Quests.abandon('supply',game),false);
  assert.equal(game.stats.coins,18);
  assert.deepEqual(clone(G.Quests.tracked()),[]);
});

test('kill and talk advance only accepted matching objectives, capped and reset on reaccept', () => {
  const def=quest('patrol',{objectives:[{id:'kills',type:'kill',target:'slime',count:2},{id:'talk',type:'talk',target:'keeper',count:1}],rewards:{}});
  const {G,game}=setup([def]);
  G.Quests.notify('kill','slime',9,game);
  G.Quests.accept('patrol',game);
  G.Quests.notify('kill','crawler',1,game);
  G.Quests.notify('talk','gardener',1,game);
  assert.deepEqual(clone(G.Quests.get('patrol').progress),{kills:0,talk:0});
  G.Quests.notify('kill','slime',10,game);
  assert.deepEqual(clone(G.Quests.get('patrol').progress),{kills:2,talk:0});
  G.Quests.abandon('patrol',game);
  G.Quests.notify('talk','keeper',1,game);
  assert.equal(G.Quests.status('patrol'),'abandoned');
  assert.equal(G.Quests.accept('patrol',game),true);
  assert.deepEqual(clone(G.Quests.get('patrol').progress),{kills:0,talk:0});
  G.Quests.notify('kill','slime',2,game);G.Quests.notify('talk','keeper',1,game);
  assert.equal(G.Quests.status('patrol'),'ready');
  assert.equal(G.Quests.complete('patrol',game),true);
});

test('conditions combine items, reputation, flags and completed prerequisite quests; unknown conditions fail closed', () => {
  const {G,flags,game}=setup([quest(),quest('next',{prerequisites:['supply'],condition:{all:[{reputation:2},{item:'flame'},{flag:'pass',value:1}]}})]);
  assert.equal(G.Quests.status('next'),'locked');
  assert.equal(G.Quests.accept('next',game),false);
  flags.matches=2;G.Quests.accept('supply',game);G.Quests.complete('supply',game);
  assert.equal(G.Quests.status('next'),'locked');
  flags.pass=1;
  assert.equal(G.Quests.status('next'),'available');
  assert.equal(G.Quests.test({quest:'supply'}),true);
  assert.equal(G.Quests.test({any:[false,{not:{reputation:99}}]}),true);
  assert.equal(G.Quests.test({item:'missing',count:0}),false);
  assert.equal(G.Quests.test({quest:'missing',status:'locked'}),false);
  assert.equal(G.Quests.test({invented:true}),false);
  assert.equal(G.Quests.test({not:{invented:true}}),false);
  assert.equal(G.Quests.test({flag:'pass',op:'>=',value:1}),true);
  assert.equal(G.Quests.test({reputation:'2'}),false);
  assert.equal(G.Quests.test({all:[],item:'flame'}),false);
  assert.equal(G.Quests.test('enabled'),false);flags.enabled=1;
  assert.equal(G.Quests.test('enabled'),true);
});

test('blocked reward stacks and invalid reward items leave all progress, stock and money unchanged', () => {
  const {G,flags,game}=setup();flags.matches=2;flags.flames=5;G.Quests.accept('supply',game);
  const before=clone(G.Quests.exportState());
  assert.equal(G.Quests.complete('supply',game),false);
  assert.match(G.Quests.lastError(),/堆叠/);
  assert.deepEqual(flags,{matches:2,flames:5});assert.equal(game.stats.coins,10);
  assert.deepEqual(clone(G.Quests.exportState()),before);
  flags.flames=4;assert.equal(G.Quests.complete('supply',game),true);
  const other=setup([quest('invalid',{rewards:{coins:50,items:[{id:'unknown',count:1}]}})]);
  other.flags.matches=2;other.G.Quests.accept('invalid',other.game);
  assert.equal(other.G.Quests.complete('invalid',other.game),false);
  assert.equal(other.flags.matches,2);assert.equal(other.game.stats.coins,10);
});

test('reward capacity accounts for consumed slots, summed consumption and duplicate reward stacks', () => {
  const {G,flags,game}=setup([quest('combined',{objectives:[{id:'one',type:'collect',target:'match',count:2,consume:true},{id:'two',type:'collect',target:'match',count:2,consume:true}],
    rewards:{items:[{id:'flame',count:2},{id:'flame',count:2}]}})]);
  flags.matches=2;G.Quests.accept('combined',game);
  assert.equal(G.Quests.status('combined'),'active');
  flags.matches=4;flags.flames=2;
  assert.equal(G.Quests.complete('combined',game),false,'aggregated reward exceeds 5');
  flags.flames=0;flags.key=1;G.Inventory.capacity=()=>2;
  assert.equal(G.Quests.complete('combined',game),true,'consumption releases one item slot');
  assert.equal(flags.matches,0);assert.equal(flags.flames,4);
  const full=setup();full.flags.matches=3;full.flags.key=1;full.G.Inventory.capacity=()=>2;full.G.Quests.accept('supply',full.game);
  assert.equal(full.G.Quests.complete('supply',full.game),false);assert.match(full.G.Quests.lastError(),/背包/);
});

test('save/load preserves progress and receipts without replaying rewards; malformed and legacy states are safe', () => {
  const defs=[quest(),quest('talk',{objectives:[{id:'talk',type:'talk',target:'keeper',count:3}],rewards:{}})];
  const first=setup(defs);first.flags.matches=2;first.G.Quests.accept('supply',first.game);first.G.Quests.complete('supply',first.game);
  first.G.Quests.accept('talk',first.game);first.G.Quests.notify('talk','keeper',2,first.game);
  const saved=clone(first.G.Quests.exportState()),restored=setup(defs);Object.assign(restored.flags,first.flags);
  const before=restored.saves.length;restored.G.Quests.loadState(saved);
  assert.equal(restored.saves.length,before);assert.equal(restored.game.stats.coins,10,'loading does not grant coins');
  assert.equal(restored.G.Quests.status('supply'),'completed');assert.equal(restored.G.Quests.complete('supply',restored.game),false);
  assert.equal(restored.G.Quests.get('talk').progress.talk,2);
  saved.records.talk.progress.talk=99;assert.equal(restored.G.Quests.get('talk').progress.talk,2,'loaded copy isolated');
  for(const invalid of [undefined,null,[],{version:999,records:{}},{version:1,records:{talk:{status:'ready',progress:{talk:-10}}}}]) {
    assert.doesNotThrow(()=>restored.G.Quests.loadState(invalid));
  }
  assert.equal(restored.G.Quests.status('talk'),'active');
  assert.equal(restored.G.Quests.get('talk').progress.talk,0);
  restored.G.Quests.reset();assert.equal(restored.G.Quests.status('supply'),'available');
});

test('callbacks are isolated, removable and prevent repeated reentrant reward claims', () => {
  const {G,flags,game}=setup();flags.matches=2;
  let events=0,repeat;
  const off=G.Quests.on('change',()=>{events++;});
  G.Quests.on('completed',()=>{repeat=G.Quests.complete('supply',game);});
  G.Quests.accept('supply',game);assert.equal(events,1);
  off();G.Quests.complete('supply',game);assert.equal(events,1);
  assert.equal(repeat,false);assert.equal(game.stats.coins,18);
});

test('registration validates ids, goals and prerequisite cycles atomically', () => {
  const {G}=setup([]);
  assert.equal(G.Quests.define([quest('ok'),quest('bad',{prerequisites:['missing']})]),false);
  assert.equal(G.Quests.list().length,0);
  assert.equal(G.Quests.define([quest('a',{prerequisites:['b']}),quest('b',{prerequisites:['a']})]),false);
  assert.equal(G.Quests.define([quest('a'),quest('a')]),false);
  assert.equal(G.Quests.define([quest('a',{objectives:[{id:'x',type:'collect',target:'match',count:0}]})]),false);
  assert.equal(G.Quests.define([quest('a',{condition:{unexpected:true}})]),false);
  assert.equal(G.Quests.define([quest('a',{rewards:{coins:Infinity}})]),false);
  assert.equal(G.Quests.define([quest('a')]),true);
  const exposed=G.Quests.get('a');exposed.definition.objectives[0].count=999;
  assert.equal(G.Quests.get('a').definition.objectives[0].count,2);
});

test('tracking limits three tasks and survives save/load, abandonment removes tracking', () => {
  const defs=['a','b','c','d'].map(id=>quest(id,{rewards:{}}));
  const {G,game}=setup(defs);
  defs.forEach(def=>G.Quests.accept(def.id,game));
  assert.deepEqual(clone(G.Quests.tracked()),['a','b','c']);
  assert.equal(G.Quests.track('d',true,game),false);
  G.Quests.track('a',false,game);assert.equal(G.Quests.track('d',true,game),true);
  const save=G.Quests.exportState();G.Quests.loadState(save);
  assert.deepEqual(clone(G.Quests.tracked()),['b','c','d']);
  G.Quests.abandon('c',game);assert.deepEqual(clone(G.Quests.tracked()),['b','d']);
});

test('completion conditions are rechecked; invalid event payloads cannot corrupt counters', () => {
  const {G,flags,game}=setup([quest('supply',{completionCondition:{reputation:5}})]);
  flags.matches=2;G.Quests.accept('supply',game);
  assert.equal(G.Quests.complete('supply',game),false);
  flags.npc_reputation=5;assert.equal(G.Quests.complete('supply',game),true);
  for(const n of [-1,0,NaN,Infinity,1.5,'2']) assert.equal(G.Quests.notify('kill','slime',n,game),false);
});

test('retroactive objectives restore prior events and legacy totals without advancing ordinary quests', () => {
  const definitions=[quest('past',{objectives:[{id:'kills',type:'kill',target:'*',count:3,retroactive:true}],rewards:{}}),
    quest('future',{objectives:[{id:'kills',type:'kill',target:'slime',count:3}],rewards:{}})];
  const first=setup(definitions);
  first.G.Quests.notify('kill','slime',2,first.game);
  assert.equal(first.saves.length,1,'events are saved even before accepting any quest');
  const second=setup(definitions);second.G.Quests.loadState(first.G.Quests.exportState());
  second.G.Quests.seedHistory('kill','*',3);second.G.Quests.seedHistory('kill','*',1);
  second.G.Quests.accept('past',second.game);second.G.Quests.accept('future',second.game);
  assert.equal(second.G.Quests.status('past'),'ready');
  assert.equal(second.G.Quests.get('future').progress.kills,0);
  second.G.Quests.notify('kill','slime',1,second.game);
  assert.equal(second.G.Quests.get('future').progress.kills,1);
  second.G.Quests.abandon('past',second.game);second.G.Quests.accept('past',second.game);
  assert.equal(second.G.Quests.status('past'),'ready');
  assert.equal(second.G.Quests.seedHistory('kill','*',Infinity),false);
});

test('inventory sync emits a single progress change without recursively saving from Story.onChange', () => {
  const {G,game,saves}=setup();G.Quests.accept('supply',game);
  let progress=0;G.Quests.on('ready',()=>progress++);
  const before=saves.length;
  G.Story.setFlag('matches',2);
  assert.equal(saves.length,before+1);assert.equal(progress,1);
  assert.equal(G.Quests.sync(game),false);assert.equal(saves.length,before+1);
});

test('reward settlement notifies other quests whose collection progress regresses or becomes ready', () => {
  const {G,game,flags,saves}=setup([quest(),quest('matches',{objectives:[{id:'matches',type:'collect',target:'match',count:2}],rewards:{}}),
    quest('flames',{objectives:[{id:'flames',type:'collect',target:'flame',count:1}],rewards:{}})]);
  flags.matches=2;['supply','matches','flames'].forEach(id=>G.Quests.accept(id,game));
  const events=[];G.Quests.on('change',e=>events.push([e.type,e.id,e.quest.status]));
  const before=saves.length;G.Quests.complete('supply',game);
  assert.deepEqual(events,[['progress','matches','active'],['ready','flames','ready'],['completed','supply','completed']]);
  assert.equal(saves.length,before+1);
});

test('damaged completed counters preserve the reward receipt instead of allowing a second claim', () => {
  const {G,game,flags}=setup();flags.matches=2;
  for(const progress of [undefined,null,[],42,'bad']) {
    G.Quests.loadState({version:1,records:{supply:{status:'completed',progress}}});
    assert.equal(G.Quests.status('supply'),'completed');
    assert.equal(G.Quests.accept('supply',game),false);
    assert.equal(G.Quests.complete('supply',game),false);
    assert.equal(G.Quests.get('supply').progress.supply,2);
  }
  assert.equal(flags.matches,2);assert.equal(game.stats.coins,10);
});

test('cyclic availability conditions terminate without branching to the recursion depth limit', () => {
  const branches=Array.from({length:128},()=>({quest:'loop',status:'available'}));
  const {G}=setup([quest('loop',{condition:{any:branches}})]);
  assert.equal(G.Quests.status('loop'),'locked');
  assert.equal(G.Quests.accept('loop'),false);
});
