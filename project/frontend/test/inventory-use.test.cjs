'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

function runtime(count=3,id='bottled-fireflies'){
  const flag=id==='bottled-flame'?'ch1_瓶装火焰':'ch1_瓶装萤火虫';
  const nodes=new Map(),flags={[flag]:count},writes=[],toasts=[];
  let active=false,starts=0,accept=true;
  const document={activeElement:null,documentElement:{clientWidth:1280,clientHeight:720},
    addEventListener(){},getElementById:id=>nodes.get(id)||null,createElement:tag=>element(tag)};
  function element(tag='div'){
    const classes=new Set(),attributes={},listeners={},children=[];
    const node={tagName:tag.toUpperCase(),isConnected:true,children,style:{setProperty(){}},hidden:false,
      classList:{add:c=>classes.add(c),remove:c=>classes.delete(c),contains:c=>classes.has(c),
        toggle(c,value){if(value)classes.add(c);else classes.delete(c);}},
      setAttribute(k,v){attributes[k]=String(v);},getAttribute:k=>attributes[k]??null,
      appendChild(child){children.push(child);return child;},
      addEventListener(event,fn){listeners[event]=fn;},dispatch(event,data={}){listeners[event]?.({...data,target:data.target||node});},
      focus(){document.activeElement=node;},querySelector(){return null;},contains:target=>target===node||children.includes(target),
      getBoundingClientRect:()=>({left:40,right:80,top:70,bottom:110,width:220,height:90}),
      getContext:()=>({fillRect(){},drawImage(){},imageSmoothingEnabled:false}),
      closest(selector){return selector==='[data-slot]'&&attributes['data-slot']!==undefined?node:null;}};
    Object.defineProperty(node,'id',{get:()=>attributes.id,set:v=>{attributes.id=v;nodes.set(v,node);}});
    Object.defineProperty(node,'className',{get:()=>Array.from(classes).join(' '),set:v=>{classes.clear();v.split(/\s+/).filter(Boolean).forEach(c=>classes.add(c));}});
    Object.defineProperty(node,'textContent',{get:()=>node.text||'',set:v=>{node.text=String(v);children.length=0;}});
    return node;
  }
  document.body=element('body');
  for(const id of ['inventory','inventory-grid','inventory-place','inventory-art','inventory-type','inventory-name',
    'inventory-description','inventory-note','inventory-page','inventory-close','inventory-detail','inventory-space','inventory-use','inventory-sort']){
    const node=element();node.id=id;
  }
  nodes.get('inventory').classList.add('hidden');
  const context=vm.createContext({console,document,performance,innerWidth:1280,innerHeight:720,addEventListener(){}});
  context.window=context;
  context.G={Input:{clear(){}},Story:{flag:k=>flags[k],setFlag(k,v){flags[k]=v;writes.push([k,v]);}},
    Fireflies:{canUse:g=>!active&&g.player.hp>0&&['playing','inventory'].includes(g.state),remaining:()=>active?60:0,
      start(g){if(!accept||!this.canUse(g))return false;active=true;starts++;return true;}}};
  if(id==='bottled-flame'){context.G.BottledFlame=context.G.Fireflies;delete context.G.Fireflies;}
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/inventory.js'),'utf8'),context);
  const game={state:'playing',world:{mapName:'test'},player:{x:64,y:64,hp:100},toast:s=>toasts.push(s)};
  const I=context.G.Inventory;I.init(game);
  return {I,G:context.G,game,flags,nodes,writes,toasts,get starts(){return starts;},
    set active(v){active=v;},set accept(v){accept=v;},open(){return I.open(game);},
    rightClick(){const grid=nodes.get('inventory-grid'),tile=grid.children.find(n=>n.getAttribute('data-item-id')===id);
      let prevented=false;grid.dispatch('contextmenu',{target:tile,clientX:1270,clientY:710,preventDefault(){prevented=true;}});return prevented;}};
}

test('category sorting compacts gaps, preserves each category order and saves only an actual change',()=>{
  const r=runtime(2,'bottled-flame');
  Object.assign(r.flags,{ch1_钥匙:1,ch1_开锁器:2,ch1_打火石:1,ch1_撬棍:1,ch1_火柴:4,ch1_引火符:1,ch1_瓶装萤火虫:3});
  const original=['bottled-flame',null,'flint','match','prybar','bottled-fireflies','lockpick','fire-charm'];
  original[49]='rust-key';r.I.restoreLayout(original);r.open();
  const before=JSON.stringify(r.flags),saves=[];r.game.persist=()=>saves.push(Array.from(r.I.captureLayout()));
  r.nodes.get('inventory-sort').dispatch('click');
  const expected=['rust-key','lockpick','flint','prybar','bottled-flame','match','bottled-fireflies','fire-charm'];
  assert.deepEqual(Array.from(r.I.captureLayout()),expected);assert.equal(JSON.stringify(r.flags),before);
  assert.deepEqual(saves,[expected]);assert.equal(r.game.state,'inventory');
  r.nodes.get('inventory-sort').dispatch('click');assert.equal(saves.length,1);
  assert.equal(r.I.move(r.game,'match',23),true);assert.equal(r.I.captureLayout()[23],'match');
  assert.equal(r.I.sort(r.game),true);assert.equal(r.I.captureLayout()[7],'match','same-category order follows the current arrangement');
});

test('sort handles an empty bag and a single scattered item, while refusing a stale inventory session',()=>{
  const empty=runtime(0);empty.open();assert.equal(empty.nodes.get('inventory-sort').disabled,true);assert.equal(empty.I.sort(empty.game),false);
  const r=runtime(1);const sparse=Array(24).fill(null);sparse[23]='bottled-fireflies';r.I.restoreLayout(sparse);r.open();
  assert.equal(r.I.sort(r.game),true);assert.deepEqual(Array.from(r.I.captureLayout()),['bottled-fireflies']);
  r.I.move(r.game,'bottled-fireflies',23);r.game.world={};
  assert.equal(r.I.sort(r.game),false);assert.equal(r.I.captureLayout()[23],'bottled-fireflies');
});

test('custom inventory categories sort independently and keep stable order within new categories',()=>{
  const r=runtime();const story=Array.from(r.I.captureLayout('story'));
  r.I.setSource(()=>[{id:'a',type:'材料'},{id:'b',type:'任务物品'},{id:'c',type:'配方'},{id:'d',type:'材料'},{id:'e',type:'消耗品'}]);
  r.open();assert.equal(r.I.sort(r.game),true);
  assert.deepEqual(Array.from(r.I.captureLayout()),['b','e','a','d','c']);
  assert.deepEqual(Array.from(r.I.captureLayout('story')),story);
});

test('a successful inventory use starts one swarm, consumes one saved bottle and resumes play',()=>{
  const r=runtime();assert.equal(r.open(),true);
  assert.equal(r.I.use(r.game,'bottled-fireflies'),true);
  assert.equal(r.starts,1);assert.equal(r.flags.ch1_瓶装萤火虫,2);
  assert.deepEqual(r.writes,[['ch1_瓶装萤火虫',2]]);
  assert.equal(r.game.state,'playing');assert.equal(r.I.isOpen(),false);
  assert.equal(r.I.use(r.game,'bottled-fireflies'),false,'a queued duplicate click cannot consume again');
  assert.equal(r.starts,1);assert.equal(r.writes.length,1);
});

test('using the last bottle removes its stack, and ordinary tools cannot use the direct action',()=>{
  const r=runtime(1);r.flags.ch1_火柴=2;r.open();
  assert.equal(r.I.use(r.game,'match'),false);assert.equal(r.flags.ch1_火柴,2);
  assert.equal(r.I.use(r.game,'bottled-fireflies'),true);
  assert.equal(r.I.owned().some(item=>item.id==='bottled-fireflies'),false);
  r.open();assert.equal(r.I.use(r.game,'bottled-fireflies'),false);assert.equal(r.writes.length,1);
});

test('stale sessions, changed sources, dead players and depleted quantities cannot spend bottles',()=>{
  for(const invalidate of [
    r=>{r.game.world={};},r=>{r.game.player={x:64,y:64,hp:100};},r=>{r.game.state='story';},
    r=>{r.game.player.hp=0;},r=>{r.flags.ch1_瓶装萤火虫=0;},r=>{r.game.mode={};},
    r=>{r.I.setSource(()=>[]);},r=>{r.I.setSource(()=>[]);r.I.setSource(null);}
  ]){
    const r=runtime();r.open();invalidate(r);const before=r.flags.ch1_瓶装萤火虫;
    assert.equal(r.I.use(r.game,'bottled-fireflies'),false);
    assert.equal(r.flags.ch1_瓶装萤火虫,before);assert.equal(r.starts,0);assert.equal(r.writes.length,0);
  }
  const unopened=runtime();unopened.game.state='inventory';
  assert.equal(unopened.I.use(unopened.game,'bottled-fireflies'),false,'changing only the state cannot forge an open inventory session');
});

test('an existing swarm or failed activation never consumes or restarts a bottle',()=>{
  for(const reject of [r=>{r.active=true;},r=>{r.accept=false;}]){
    const r=runtime();r.open();reject(r);
    assert.equal(r.I.use(r.game,'bottled-fireflies'),false);
    assert.equal(r.flags.ch1_瓶装萤火虫,3);assert.equal(r.writes.length,0);assert.equal(r.starts,0);
    assert.equal(r.game.state,'inventory');
  }
});

test('only firefly quantities are bounded to one nine-bottle stack',()=>{
  const r=runtime();
  for(const [value,expected] of [[99,9],[3.9,3],[-2,0],['5',5],['bad',0],[Infinity,0],[NaN,0]]){
    assert.equal(r.I.normalizeQuantity('ch1_瓶装萤火虫',value),expected);
    r.flags.ch1_瓶装萤火虫=value;
    const held=r.I.owned();assert.equal(held.length,expected?1:0);
    if(expected){assert.equal(held[0].quantity,expected);assert.equal(held[0].maxStack,9);}
  }
  assert.equal(r.I.normalizeQuantity('任意剧情标记','原值'),'原值');
  assert.equal(r.I.normalizeQuantity('ch1_火柴',99),99);
});

test('right-click opens an in-bounds use menu without consumption and source changes dismiss it',()=>{
  const r=runtime();r.open();assert.equal(r.rightClick(),true);
  const menu=r.nodes.get('inventory-context-menu'),button=r.nodes.get('inventory-context-use');
  assert.equal(menu.hidden,false);assert.equal(button.disabled,false);assert.equal(button.textContent,'使用');
  assert.equal(menu.style.left,'1052px');assert.equal(menu.style.top,'622px');
  assert.equal(r.flags.ch1_瓶装萤火虫,3);assert.equal(r.starts,0);
  r.I.setSource(()=>[]);assert.equal(menu.hidden,true);
  button.dispatch('click');assert.equal(r.flags.ch1_瓶装萤火虫,3);assert.equal(r.starts,0);
  const blocked=runtime();blocked.open();blocked.active=true;blocked.rightClick();
  assert.equal(blocked.nodes.get('inventory-context-use').disabled,true);
  assert.match(blocked.nodes.get('inventory-context-status').textContent,/仍在飞舞/);
});

test('menu Enter and Space activate once without relying on a native button click',()=>{
  for(const id of ['bottled-fireflies','bottled-flame'])for(const key of ['Enter',' ']){
    const flag=id==='bottled-flame'?'ch1_瓶装火焰':'ch1_瓶装萤火虫';
    const r=runtime(3,id);r.open();r.rightClick();
    const menu=r.nodes.get('inventory-context-menu');let prevented=0,stopped=0;
    const event={key,repeat:false,preventDefault(){prevented++;},stopPropagation(){stopped++;}};
    menu.dispatch('keydown',{...event,repeat:true});
    assert.equal(r.starts,0,'held confirm does not consume');
    menu.dispatch('keydown',event);
    assert.equal(r.starts,1);assert.equal(r.flags[flag],2);assert.equal(r.game.state,'playing');
    menu.dispatch('keydown',event);assert.equal(r.starts,1);assert.equal(r.writes.length,1);
    assert.equal(prevented,3);assert.equal(stopped,3);
    const blocked=runtime(3,id);blocked.open();blocked.active=true;blocked.rightClick();
    blocked.nodes.get('inventory-context-menu').dispatch('keydown',event);
    assert.equal(blocked.starts,0);assert.equal(blocked.flags[flag],3);
  }
});

test('flame right-click opens a cancellable menu and choosing use saves exactly one deduction',()=>{
  const r=runtime(2,'bottled-flame');r.open();r.rightClick();
  const menu=r.nodes.get('inventory-context-menu'),button=r.nodes.get('inventory-context-use');
  assert.equal(menu.hidden,false);assert.equal(button.disabled,false);assert.equal(button.textContent,'使用');
  assert.match(r.nodes.get('inventory-context-status').textContent,/消耗 1 瓶.*120 秒/);
  assert.equal(r.flags.ch1_瓶装火焰,2);assert.equal(r.starts,0);assert.equal(r.writes.length,0);
  assert.equal(r.game.state,'inventory');
  menu.dispatch('keydown',{key:'Escape',preventDefault(){},stopPropagation(){}});
  assert.equal(menu.hidden,true);assert.equal(r.flags.ch1_瓶装火焰,2);assert.equal(r.starts,0);
  button.dispatch('click');assert.equal(r.writes.length,0,'a dismissed menu cannot spend a bottle');
  r.rightClick();button.dispatch('click');button.dispatch('click');
  assert.equal(menu.hidden,true);
  assert.equal(r.starts,1);assert.equal(r.flags.ch1_瓶装火焰,1);assert.equal(r.game.state,'playing');
  assert.deepEqual(r.writes,[['ch1_瓶装火焰',1]]);assert.match(r.toasts[0],/120 秒/);
  assert.equal(r.I.use(r.game,'bottled-flame'),false);assert.equal(r.starts,1);
  r.open();r.rightClick();assert.equal(menu.hidden,false);assert.equal(button.disabled,true);
  assert.equal(r.flags.ch1_瓶装火焰,1);assert.match(r.nodes.get('inventory-context-status').textContent,/仍在燃烧/);
  button.dispatch('click');assert.equal(r.flags.ch1_瓶装火焰,1);assert.equal(r.writes.length,1);
});

test('flame use rejects stale inventory sessions, unavailable effects and invalid quantities without consuming',()=>{
  for(const invalidate of [r=>{r.game.world={};},r=>{r.game.player.hp=0;},r=>{r.game.state='story';},
    r=>{r.I.setSource(()=>[]);},r=>{r.game.mode={};},r=>{r.flags.ch1_瓶装火焰=0;},
    r=>{r.accept=false;},r=>{delete r.G.BottledFlame;}]){
    const r=runtime(2,'bottled-flame');r.open();invalidate(r);const before=r.flags.ch1_瓶装火焰;
    assert.equal(r.I.use(r.game,'bottled-flame'),false);assert.equal(r.flags.ch1_瓶装火焰,before);assert.equal(r.writes.length,0);
  }
  const r=runtime(1,'bottled-flame');r.open();r.rightClick();r.nodes.get('inventory-context-use').dispatch('click');
  assert.equal(r.I.owned().length,0,'the final bottle leaves no empty stack');
  for(const [v,n] of [[99,5],[3.8,3],[-1,0],[NaN,0],[Infinity,0]])assert.equal(r.I.normalizeQuantity('ch1_瓶装火焰',v),n);
});
