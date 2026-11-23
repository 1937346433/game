'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime(saved) {
  const context = vm.createContext({console,performance,setTimeout,clearTimeout,document:{getElementById(){return null;}}});
  context.window=context;context.addEventListener=()=>{};
  for(const file of ['core','story','inventory'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',file+'.js'),'utf8'),context);
  const G=context.G;G.Story.load(saved);
  return {G, I:G.Inventory, S:G.Story, slots:()=>Array.from(G.Inventory.captureLayout()),
    ids:()=>Array.from(G.Inventory.owned(),item=>item.id), save(){const s={};G.Story.flush(s);return JSON.parse(JSON.stringify(s));}};
}

test('first acquisitions follow actual command order even when the inventory has never been opened',()=>{
  const r=runtime(),game={state:'playing',world:{mapId:'test'},player:{hp:100}};
  r.S.start({id:'test.order',once:false,cmds:[
    {t:'add',flag:'ch1_瓶装火焰',value:2},{t:'set',flag:'ch1_引火符',value:1},
    {t:'set',flag:'ch1_钥匙',value:1},{t:'add',flag:'ch1_瓶装萤火虫',value:3}]},game);
  assert.deepEqual(r.ids(),['bottled-flame','fire-charm','rust-key','bottled-fireflies']);
  assert.deepEqual(r.slots(),r.ids());
  assert.deepEqual(r.save().story.inventoryLayout,r.ids());
});

test('stack increments keep their place while depletion and reacquisition append after existing items',()=>{
  const r=runtime();r.S.setFlag('ch1_火柴',1);r.S.setFlag('ch1_瓶装萤火虫',2);r.S.setFlag('ch1_打火石',1);
  r.S.addFlag('ch1_火柴',2);assert.deepEqual(r.ids(),['match','bottled-fireflies','flint']);
  r.S.setFlag('ch1_瓶装萤火虫',0);assert.deepEqual(r.slots(),['match',null,'flint']);
  r.S.addFlag('ch1_瓶装萤火虫',1);assert.deepEqual(r.slots(),['match',null,'flint','bottled-fireflies']);
  r.S.addFlag('ch1_瓶装萤火虫',99);assert.deepEqual(r.ids(),['match','flint','bottled-fireflies']);
});

test('manual gaps and order survive save/load, replenishment, and snapshots without aliasing',()=>{
  const r=runtime();r.S.setFlag('ch1_火柴',3);r.S.setFlag('ch1_钥匙',1);
  r.I.restoreLayout(['rust-key',null,null,'match']);
  const snapshot=r.save();r.S.addFlag('ch1_火柴',2);r.S.setFlag('ch1_撬棍',1);
  assert.deepEqual(r.slots(),['rust-key',null,null,'match','prybar']);
  assert.deepEqual(snapshot.story.inventoryLayout,['rust-key',null,null,'match']);
  r.S.load(snapshot);assert.deepEqual(r.slots(),['rust-key',null,null,'match']);
  assert.equal(r.S.flag('ch1_火柴'),3);
  r.S.reset();assert.deepEqual(r.slots(),[]);
});

test('legacy flag insertion order migrates and malformed layouts cannot duplicate or create items',()=>{
  const r=runtime({story:{flags:{ch1_瓶装火焰:1,ch1_打火石:1,ch1_钥匙:1},seen:{}}});
  assert.deepEqual(r.ids(),['bottled-flame','flint','rust-key']);
  r.I.restoreLayout(['flint','flint','unknown',42,'__proto__',null,'rust-key']);
  assert.deepEqual(r.slots(),['flint',null,null,null,null,null,'rust-key','bottled-flame']);
  r.I.restoreLayout({bad:true});assert.deepEqual(r.ids(),['bottled-flame','flint','rust-key']);
});

test('items moved to the final grid cell leave bounded space for later acquisitions',()=>{
  const r=runtime();r.S.setFlag('ch1_钥匙',1);
  const slots=Array(50).fill(null);slots[49]='rust-key';r.I.restoreLayout(slots);
  r.S.setFlag('ch1_火柴',2);
  assert.equal(r.slots().length,50);assert.equal(r.slots()[49],'rust-key');assert.equal(r.slots()[0],'match');
  assert.equal(r.ids().length,2);
});

test('custom inventories retain their own layout without changing story slots or granting items',()=>{
  const r=runtime();r.S.setFlag('ch1_钥匙',1);r.S.setFlag('ch1_火柴',3);
  let items=[{id:'z',name:'first'},{id:'a',name:'second'}];r.I.setSource(()=>items);
  assert.deepEqual(r.ids(),['z','a']);r.I.restoreLayout(['a',null,'z']);
  assert.deepEqual(r.slots(),['a',null,'z']);assert.deepEqual(r.save().story.inventoryLayout,['rust-key','match']);
  items.push({id:'b'});assert.deepEqual(r.slots(),['a',null,'z','b']);
  r.I.setSource(null);assert.deepEqual(r.slots(),['rust-key','match']);
});
