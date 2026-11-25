'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const copy = value => JSON.parse(JSON.stringify(value));
function runtime() {
  const context = vm.createContext({ console: { log(){}, warn(){} }, performance, setTimeout, clearTimeout,
    document: { getElementById: () => null }, localStorage: { getItem: () => null, setItem(){} } });
  vm.runInContext('var window=globalThis; window.addEventListener=function(){};', context);
  for (const file of ['core', 'portrait-rules', 'story']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/' + file + '.js'), 'utf8'), context);
  const G = context.G, keys = new Set(), calls = [], saves = [];
  const states = Object.create(null);
  G.Input.pressed = key => keys.has(key); G.Input.consume = key => keys.delete(key);
  G.Quests = {
    validateCondition(condition) { return condition === undefined || condition === null || typeof condition === 'boolean' || typeof condition === 'string' ||
      typeof condition === 'object' && ['all','any','not','quest','reputation','item','flag'].some(key=>Object.prototype.hasOwnProperty.call(condition,key)); },
    test(condition) {
      if (condition && typeof condition === 'object') {
        if (condition.all) return condition.all.every(c => this.test(c));
        if (condition.any) return condition.any.some(c => this.test(c));
        if (condition.not) return !this.test(condition.not);
        if (condition.quest) return states[condition.quest] === condition.status;
        if (condition.reputation !== undefined) return (Number(G.Story.flag('npc_reputation')) || 0) >= condition.reputation;
        if (condition.item) return (Number(G.Story.flag('item_' + condition.item)) || 0) >= condition.count;
        return false;
      }
      return G.Story.test(condition);
    },
    accept(id) { calls.push(['accept',id]); if (states[id]) return false; states[id]='active'; G.Story.changed(); return true; },
    abandon(id) { if (states[id]!=='active') return false; states[id]='abandoned'; G.Story.changed(); return true; },
    complete(id) { calls.push(['complete',id]); if (states[id]!=='ready') return false; states[id]='completed'; G.Story.changed(); return true; },
    notify(...args) { calls.push(args.slice(0,3)); },
    lastError: () => '目标尚未完成', exportState: () => ({...states}),
    loadState(saved) { Object.keys(states).forEach(k=>delete states[k]); Object.assign(states,saved || {}); },
    reset() { Object.keys(states).forEach(k=>delete states[k]); }
  };
  G.Inventory = { byId: id => id==='match' ? {id,flag:'item_match',maxStack:3} : null };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/dialogue.js'), 'utf8'), context);
  const game = { state:'playing', stats:{coins:0}, world:{mapId:'test'}, player:{x:0,y:0}, toasts:[], toast(text){this.toasts.push(text);} };
  G.Game = game;
  G.Story.onChange(() => { const save={};G.Story.flush(save);saves.push({save:copy(save),runtime:copy(G.Story.captureRuntime())}); });
  function press(key) { keys.add(key); G.Story.update(game, 1/60); keys.clear(); }
  function select(index) {
    let n=0;
    while(G.Story.ui().choiceIndex!==index && n++ < 80) press('down');
    assert.equal(G.Story.ui().choiceIndex,index); press('confirm');
  }
  return {G,game,calls,states,saves,press,select,context};
}
const tree = (extra={}) => ({id:'keeper',npc:'old-keeper',name:'守灯人',start:'hello',nodes:{hello:{text:'愿意帮忙吗？',choices:[
  {label:'接受委托',next:'accepted',actions:[{type:'accept',quest:'light'}]},
  {label:'问问往事',next:'history'}, {label:'告辞'}]},
  accepted:{text:'请带回火柴。',choices:[{label:'返回',next:'hello'},{label:'告辞'}]},
  history:{text:'灯火从不熄灭。',choices:[{label:'返回',next:'hello'},{label:'告辞'}]}},...extra});

test('branches, return edges, callbacks and quest acceptance use the existing Story UI',()=>{
  const r=runtime(), events=[];
  assert.equal(r.G.Dialogue.define([tree()]),true);
  r.G.Dialogue.on('start',p=>events.push(['start',p.npc]));
  r.G.Dialogue.on('choice',p=>events.push(['choice',p.label]));
  r.G.Dialogue.on('end',p=>events.push(['end',p.npc]));
  assert.equal(r.G.Dialogue.start('keeper',r.game),true);
  assert.equal(r.game.state,'story');assert.equal(r.G.Story.ui().who,'守灯人');
  r.select(1);assert.equal(r.G.Story.ui().text,'灯火从不熄灭。');
  r.select(0);r.select(0);assert.equal(r.states.light,'active');
  assert.equal(r.G.Story.ui().text,'请带回火柴。');r.select(1);
  assert.equal(r.game.state,'playing');
  assert.equal(r.calls.filter(c=>c[0]==='talk').length,1,'one conversation, not one talk event per node');
  assert.deepEqual(events,[['start','old-keeper'],['choice','问问往事'],['choice','返回'],['choice','接受委托'],['choice','告辞'],['end','old-keeper']]);
});

test('item, reputation and quest prerequisites lock choices; conditions are checked again at confirmation',()=>{
  const r=runtime();
  const definition=tree({nodes:{hello:{text:'需要证明。',choices:[
    {label:'交付',next:'done',condition:{all:[{item:'match',count:1},{reputation:2},{quest:'first',status:'completed'}]},disabledText:'需要火柴、声望 2 与前置任务',actions:[{type:'complete',quest:'second'}]}
  ]},done:{text:'谢谢。'}}});
  assert.equal(r.G.Dialogue.define([definition]),true);r.G.Dialogue.start('keeper',r.game);
  assert.deepEqual(copy(r.G.Story.ui().labels),['交付','结束对话']);
  assert.deepEqual(copy(r.G.Story.ui().disabled),[true,false]);assert.equal(r.G.Story.ui().choiceIndex,1);
  r.G.Story.setFlag('item_match',1);r.G.Story.setFlag('npc_reputation',2);r.states.first='completed';r.states.second='ready';
  r.press('up');assert.equal(r.G.Story.ui().choiceIndex,0);
  r.G.Story.setFlag('item_match',0);r.press('confirm');
  assert.equal(r.states.second,'ready');assert.equal(r.G.Story.ui().kind,'choice');
  assert.match(r.game.toasts.at(-1),/需要火柴/);
  r.G.Story.setFlag('item_match',1);r.press('confirm');assert.equal(r.states.second,'completed');
});

test('conditional entries refresh at conversation start and failed turn-in remains on the same node',()=>{
  const r=runtime();
  assert.equal(r.G.Dialogue.define([tree({entries:[{condition:{quest:'light',status:'active'},node:'accepted'}]})]),true);
  r.states.light='active';r.G.Dialogue.start('keeper',r.game);assert.equal(r.G.Story.ui().text,'请带回火柴。');
  r.G.Story.stop(r.game);
  const failing=tree({id:'turnin',nodes:{hello:{text:'交付？',choices:[{label:'提交',next:'done',actions:[{type:'complete',quest:'light'}]}]},done:{text:'已领取'}}});
  r.G.Dialogue.define([failing]);r.G.Dialogue.start('turnin',r.game);r.select(0);
  assert.equal(r.G.Story.ui().text,'交付？');assert.equal(r.states.light,'active');assert.equal(r.game.toasts.at(-1),'目标尚未完成');
});

test('saved choices resume without replaying talk, acceptance or custom callbacks',()=>{
  const r=runtime();let callback=0;
  const definition=tree();definition.nodes.hello.choices[0].actions.push({type:'emit',event:'accepted',payload:{name:'light'}});
  r.G.Dialogue.define([definition]);r.G.Dialogue.on('accepted',()=>callback++);r.G.Dialogue.start('keeper',r.game);r.select(0);
  assert.equal(callback,1);
  const saved=r.saves.at(-1);assert.equal(saved.runtime.blocked,'choice');assert.equal(saved.runtime.text,'请带回火柴。');
  assert.equal(r.G.Story.validRuntime(saved.runtime),true);
  r.G.Story.suspendRuntime();r.G.Story.load(saved.save);r.G.Story.restoreRuntime(saved.runtime,r.game);
  assert.equal(r.G.Story.ui().text,'请带回火柴。');assert.equal(r.states.light,'active');
  assert.equal(callback,1);assert.equal(r.calls.filter(c=>c[0]==='accept').length,1);assert.equal(r.calls.filter(c=>c[0]==='talk').length,1);
});

test('callbacks are isolated, unsubscribe works and JSON configs are owned and validated atomically',()=>{
  const r=runtime(),definition=tree();let called=0;
  const unsubscribe=r.G.Dialogue.on('start',()=>called++);
  r.G.Dialogue.on('start',()=>{throw Error('observer');});
  assert.equal(r.G.Dialogue.define([definition]),true);definition.nodes.hello.text='external mutation';
  const read=r.G.Dialogue.get('keeper');read.nodes.hello.text='read mutation';
  assert.doesNotThrow(()=>r.G.Dialogue.start('keeper',r.game));assert.equal(r.G.Story.ui().text,'愿意帮忙吗？');
  r.G.Story.stop(r.game);unsubscribe();r.G.Dialogue.start('keeper',r.game);assert.equal(called,1);r.G.Story.stop(r.game);
  assert.equal(r.G.Dialogue.define([tree({id:'valid'}),tree({id:'bad',start:'missing'})]),false);
  assert.equal(r.G.Dialogue.get('valid'),null);
  assert.equal(r.G.Dialogue.define([tree()]),false);
  assert.equal(r.G.Dialogue.define([tree({id:'fn',condition:()=>true})]),false);
  assert.equal(r.G.Dialogue.define([tree({id:'badcondition',condition:{typo:2}})]),false);
  assert.equal(r.G.Dialogue.define([tree({id:'badentry',entries:[{node:'hello',condition:{typo:2}}]})]),false);
  assert.equal(r.G.Dialogue.define([tree({id:'badchoice',nodes:{hello:{text:'?',choices:[{label:'条件错误',condition:{typo:2}}]}}})]),false);
  assert.equal(r.G.Dialogue.define([tree({id:'dangling',nodes:{hello:{text:'?',choices:[{label:'坏边',next:'missing'}]}}})]),false);
});

test('repeated dialogue cycles have bounded interpreter stack and item actions cannot lose inventory',()=>{
  const r=runtime();r.G.Dialogue.define([tree()]);r.G.Dialogue.start('keeper',r.game);
  for(let i=0;i<150;i++){r.select(1);r.select(0);}
  assert.ok(r.G.Story.captureRuntime().stack.length<=2);r.G.Story.stop(r.game);
  r.G.Dialogue.define([tree({id:'item',nodes:{hello:{text:'交换',choices:[{label:'获得火柴',actions:[{type:'item',item:'match',amount:2}]}]}}})]);
  r.G.Story.setFlag('item_match',2);r.G.Dialogue.start('item',r.game);r.select(0);
  assert.equal(r.G.Story.flag('item_match'),2);assert.equal(r.G.Story.ui().text,'交换');
  r.G.Story.setFlag('item_match',1);r.select(0);assert.equal(r.G.Story.flag('item_match'),3);assert.equal(r.game.state,'playing');
  r.G.Story.setFlag('item_match',0);r.G.Inventory.all=()=>[{flag:'full'}];r.G.Inventory.capacity=()=>1;r.G.Story.setFlag('full',1);
  r.G.Dialogue.start('item',r.game);r.select(0);assert.equal(r.G.Story.flag('item_match'),0);assert.equal(r.game.toasts.at(-1),'背包空间不足。');
});

test('story transactions publish only final flag and quest snapshots; load/reset retain no phantom quests',()=>{
  const r=runtime();r.saves.length=0;
  r.G.Story.transaction(()=>{r.G.Story.setFlag('a',1);r.G.Story.transaction(()=>r.G.Story.setFlag('b',2));r.states.light='completed';r.G.Story.changed();});
  assert.equal(r.saves.length,1);assert.equal(r.saves[0].save.story.flags.a,1);assert.equal(r.saves[0].save.story.flags.b,2);assert.equal(r.saves[0].save.story.quests.light,'completed');
  r.G.Story.load({story:{flags:{}}});assert.deepEqual({...r.states},{});
  r.states.light='active';r.G.Story.reset();assert.deepEqual({...r.states},{});
});

test('shipped NPC definitions validate; collection turn-in unlocks the gardener message and grants rewards once',()=>{
  const r=runtime();
  // Use actual inventory and quest code for this contract test, keeping only NPC
  // rendering out of the headless environment.
  for(const file of ['inventory','quests']) vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/'+file+'.js'),'utf8'),r.context);
  let npcs=[];r.G.NPCs={define(list){npcs=list;return true;}};
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/quest-data.js'),'utf8'),r.context);
  assert.equal(r.G.Quests.list().length,3,r.G.Quests.lastError());
  assert.equal(r.G.Dialogue.list().length,2,r.G.Dialogue.lastError());assert.equal(npcs.length,2);
  r.G.Story.onChange(()=>r.G.Quests.sync(r.game));
  assert.equal(r.G.Quests.accept('keeper.embers',r.game),true);
  r.G.Story.setFlag('ch1_火柴',1);assert.equal(r.G.Quests.status('keeper.embers'),'ready');
  r.G.Dialogue.start('keeper',r.game);r.select(1);
  assert.equal(r.G.Quests.status('keeper.embers'),'completed');assert.equal(r.G.Quests.reputation(),1);assert.equal(r.game.stats.coins,12);
  assert.equal(r.G.Story.flag('ch1_火柴'),0);assert.equal(r.G.Story.flag('ch1_瓶装萤火虫'),1);
  r.G.Story.stop(r.game);assert.equal(r.G.Quests.accept('keeper.message',r.game),true);
  r.G.Dialogue.start('gardener',r.game);
  assert.match(r.G.Story.ui().text,/阿衡的灯还亮着/);assert.equal(r.G.Quests.status('keeper.message'),'ready');
  r.select(0);r.G.Dialogue.start('keeper',r.game);r.select(3);
  assert.equal(r.G.Quests.status('keeper.message'),'completed');assert.equal(r.game.stats.coins,32);
  assert.equal(r.G.Quests.complete('keeper.message',r.game),false);assert.equal(r.game.stats.coins,32);
});
