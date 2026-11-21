'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const kinds=['urn','planter','sack','books','rug','banner'];
function runtime() {
  const c=vm.createContext({console,setTimeout,clearTimeout,performance,document:{getElementById:()=>null},localStorage:{getItem:()=>null,setItem(){}}});
  vm.runInContext('var window=globalThis;window.addEventListener=function(){};',c);
  for(const name of ['core','world','map','story','story-data','map-data','editor-model','render3d']) {
    if(name==='render3d')c.G.Views={effects:{init:p=>{c.port=p;},ready:()=>false}};
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',name+'.js'),'utf8'),c);
  }
  return c;
}
function reachable(world) {
  const step=8, radius=8, width=world.W*4, height=world.H*4, seen=new Set();
  function clear(x,y) {
    const px=x*step+step/2,py=y*step+step/2;
    if(x<0||y<0||x>=width||y>=height)return false;
    const resolved=world.resolveCircle(px,py,radius);
    return Math.hypot(resolved.x-px,resolved.y-py)<.01;
  }
  let start=null;
  for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++) {
    const sx=Math.floor(world.spawn.x/step)+x,sy=Math.floor(world.spawn.y/step)+y;
    if(clear(sx,sy))start=[sx,sy];
  }
  assert.ok(start,'spawn has clearance');
  const queue=[start];seen.add(start[1]*width+start[0]);
  for(let at=0;at<queue.length;at++) {
    const [x,y]=queue[at];
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const xx=x+dx,yy=y+dy,key=yy*width+xx;
      if(seen.has(key)||!clear(xx,yy))continue;
      seen.add(key);queue.push([xx,yy]);
    }
  }
  return (point,range=44)=>queue.some(([x,y])=>Math.hypot(x*step+step/2-point.x,y*step+step/2-point.y)<=range);
}

test('handmade scenes place all six decoration types with valid wall mounts and accessible story anchors',()=>{
  const {G}=runtime();
  G.Story.setFlag('ch1_开门次数',1);
  for(const [id,count] of [['ch1.hall',19],['ch1.cellar',17]]) {
    const world=G.Map.build(id),decor=world.props.filter(p=>kinds.includes(p.kind));
    assert.equal(decor.length,count);
    for(const p of decor) {
      assert.equal(world.isBlocked(Math.floor(p.x/32),Math.floor(p.y/32)),false,p.kind+' on floor');
      if(p.kind==='banner') {
        assert.ok(world.isWall(Math.floor((p.x+Math.sin(p.rot)*3)/32),Math.floor((p.y-Math.cos(p.rot)*3)/32)),'banner has a backing wall');
        assert.equal(p.solidNow,false);
      }
      if(['rug','books'].includes(p.kind))assert.equal(p.solidNow,false);
      if(p.solidNow)for(const spawn of [world.spawn,...world.spawnDefs]) {
        assert.ok(!world.blocks.filter(b=>b.prop===p).some(b=>spawn.x>b.x0-9&&spawn.x<b.x1+9&&spawn.y>b.y0-9&&spawn.y<b.y1+9),'decoration cannot overlap a spawn');
      }
      assert.equal(p.lit,false,'decorations do not add lights');
    }
    const canReach=reachable(world);
    for(const [name,point] of Object.entries(world.markers)) assert.ok(canReach(point),id+' reachable marker '+name);
    assert.ok(canReach(world.portal,14),'exit remains accessible');
  }
  assert.deepEqual(Array.from(G.Map.errors()),[]);
});

test('procedural decoration is bounded, repeatable and leaves dungeon generation unchanged',()=>{
  const current=runtime().G,plain=runtime().G;
  plain.World.buildProps=function(){this.props=[];this.blocks=[];};
  for(const seed of [1,1701,7919,51321,99999]) {
    const w=current.World.generate(seed,3),other=plain.World.generate(seed,3);
    assert.deepEqual(Array.from(w.grid),Array.from(other.grid));
    assert.equal(JSON.stringify(w.decor),JSON.stringify(other.decor),'no change to the map RNG sequence');
    assert.equal(JSON.stringify(w.spawn),JSON.stringify(other.spawn));
    assert.ok(w.props.length>0&&w.props.length<=w.rooms.length*2&&w.props.length<=26);
    const snapshot=JSON.stringify(w.props);w.buildProps();assert.equal(JSON.stringify(w.props),snapshot);
    for(const p of w.props) {
      assert.ok(Math.hypot(p.x-w.spawn.x,p.y-w.spawn.y)>=64);
      assert.ok(Math.hypot(p.x-w.portal.x,p.y-w.portal.y)>=64);
      assert.ok(w.isWall(Math.floor(p.x/32),Math.floor(p.y/32)-1),'only at the room perimeter');
    }
    const canReach=reachable(w);
    assert.ok(canReach(w.portal,12),'portal path preserved');
    for(const room of w.rooms)assert.ok(canReach({x:room.cx*32,y:room.cy*32},16),'all rooms remain connected');
  }
});

test('editor-created decorations retain default proportions and collision choices on round trip',()=>{
  const r=runtime(),M=r.AbyssEditorModel;
  const project=M.fromCatalog({entry:r.G.Map.entry(),scenes:r.G.Map.ids().map(id=>({id,source:r.G.Map.source(id),parsed:r.G.Map.get(id)})),ui:[]});
  const scene=project.scenes[0];
  for(const kind of kinds) {
    const n=M.node('prop',400,320,kind);scene.nodes.push(n);
    assert.equal(n.components.Appearance.height,undefined,'retain renderer default height');
    assert.equal(n.components.Collision.solid,!['rug','banner','books'].includes(kind));
  }
  M.validate(project);
  const compiled=M.compileScene(scene);
  assert.deepEqual(Array.from(compiled.props.slice(-6),p=>p.kind),kinds);
  assert.equal(r.G.Map.validate(scene.id,compiled).length,0);
});

test('thin decorations do not block light and planter occlusion follows the pot rather than the foliage',()=>{
  const {G}=runtime(),R=G.Render3D;
  for(const kind of ['rug','banner'])assert.equal(R.propOccluder({kind,tw:1,th:1,x:100,y:100}),null);
  const pot=R.propOccluder({kind:'planter',tw:1,th:1,x:100,y:100});
  assert.ok(pot.top>10&&pot.top<16,'the sparse canopy is not a solid light blocker');
  for(const kind of ['urn','sack','books'])assert.ok(R.propOccluder({kind,tw:1,th:1,x:100,y:100}).top>1);
});

test('mounted cloth follows its backing wall through the player cover fade',()=>{
  const r=runtime(),R=r.G.Render3D;
  const banner={kind:'banner',x:16,y:31.1,rot:Math.PI,tw:1,th:1,solidNow:false};
  const world={W:5,H:5,isWall:(x,y)=>x===0&&y===1,props:[banner]};
  const game={world,player:{x:16,y:16,z:0}};
  R.setCamera(16,16,0,330,.78);
  for(let i=0;i<20;i++)R.coverFade.update(game,1/60);
  const state=R.coverFade.state('w:0,1');assert.ok(state&&state.alpha<.5,'wall actually fades');
  assert.equal(r.port.propFade(banner),state.alpha,'cloth cannot remain opaque on a transparent wall');
});
