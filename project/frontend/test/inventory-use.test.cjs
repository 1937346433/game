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
    'inventory-description','inventory-note','inventory-page','inventory-close','inventory-detail','inventory-space','inventory-use']){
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
