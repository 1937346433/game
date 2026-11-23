'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const patches = require('./render-study-patches.js');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const baselineRig = () => patches.baselineRig(read('../js/player-rig.js'), read('fixtures/player-rig-before-study.js'));
function runtime() {
  const ctx = vm.createContext({console, performance});
  vm.runInContext(`var window=globalThis; window.addEventListener=function(){};
    var document={hidden:false}; var G={TILE:32,Views:{entities:{drawPlayer:function(){}},props:{drawProp:function(){}}},
    Game:{frame:function(){},render:function(){},update:function(){}},Input:{clear:function(){}},
    Render3D:{setQuality:function(){return true;},quality:function(){return {level:'fine'};}},
    Save:{defaults:function(){return {};}},Audio:{}};`, ctx);
  vm.runInContext(baselineRig(),ctx);
  vm.runInContext(read('render-study-model.js'),ctx);
  vm.runInContext(patches.rig(baselineRig()),ctx);
  vm.runInContext(read('../js/lights.js'),ctx);
  vm.runInContext(patches.lights(read('../js/lights.js')),ctx);
  vm.runInContext(read('render-candidate.js'),ctx);
  return ctx.G;
}
function world(divide=false) {
  return {W:16,H:16,light:1,seed:1,floor:1,props:[],grid:new Uint8Array(256),
    isWall(x,y){return x<0||y<0||x>=16||y>=16||divide&&x===7;}};
}
const lamp = {x:5.5*32,y:5.5*32,z:50,R:350,k:1,r:1,g:.7,b:.35};
function player() {return {x:144,y:170,z:0,dirX:1,dirY:0,vx:0,vy:0,speed:140,walkPhase:0,
  grounded:true,attacking:0,kind:'player',r:11,hp:100,hurtFlash:0,invuln:0};}

test('all in-memory patches validate and reject a mismatched production source',()=>{
  for(const [kind,file] of [['rig','player-rig.js'],['lights','lights.js'],['entities','views/entities.js'],['renderer','render3d.js']]) {
    const source=kind==='rig'?baselineRig():read('../js/'+file);new vm.Script(patches[kind](source));
  }
  assert.throws(()=>patches.rig('var unrelated = 1;'),/不匹配/);
});

test('candidate preserves bone matrices through eight directions and five actions without degenerate faces',()=>{
  const G=runtime(), p=player(), game={state:'playing',player:p,world:world(),time:0};
  const stats=G.RenderStudyRig.stats();
  assert.ok(stats.triangles>G.PlayerRig.stats().triangles+300);
  assert.ok(stats.triangles<=2200);assert.ok(stats.vertices<=1600);
  let buffer;
  for(let dir=0;dir<8;dir++) for(const action of ['idle','run','attack','jump','hit']) {
    p.dirX=Math.cos(dir*Math.PI/4);p.dirY=Math.sin(dir*Math.PI/4);
    p.vx=action==='run'?200:0;p.vy=0;p.walkPhase=1.3;
    p.attacking=action==='attack'?.12:0;p.hurtFlash=action==='hit'?.2:0;
    p.z=action==='jump'?13:0;p.grounded=action!=='jump';game.time+=1/60;
    G.PlayerRig.update(game,1/60);
    const base=G.PlayerRig.sample(p), saved=Array.from(base.positions);
    const candidate=G.RenderStudyRig.deformFrom(base);
    assert.deepEqual(Array.from(candidate.matrices),Array.from(base.matrices));
    assert.deepEqual(Array.from(base.positions),saved);
    assert.equal(candidate.weaponVisible,base.weaponVisible);
    assert.ok(candidate.positions.every(Number.isFinite));
    if(buffer) assert.equal(candidate.positions,buffer);buffer=candidate.positions;
    const pos=candidate.positions, ids=candidate.indices;
    for(let i=0;i<ids.length;i+=3) {
      const a=ids[i]*3,b=ids[i+1]*3,c=ids[i+2]*3;
      const ux=pos[b]-pos[a],uy=pos[b+1]-pos[a+1],uz=pos[b+2]-pos[a+2];
      const vx=pos[c]-pos[a],vy=pos[c+1]-pos[a+1],vz=pos[c+2]-pos[a+2];
      assert.ok(Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx)>1e-7,'face '+i/3);
    }
  }
  console.log('model budget',JSON.stringify({original:G.PlayerRig.stats(),candidate:stats}));
});

test('closed candidate components keep outward winding and positive volume',()=>{
  const G=runtime(),p=player(),mesh=G.RenderStudyRig.deformFrom(G.PlayerRig.sample(p));
  const ids=mesh.indices,pos=mesh.positions,parent=Array.from({length:pos.length/3},(_,i)=>i);
  function find(i){while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;}
  for(let i=0;i<ids.length;i+=3){const root=find(ids[i]);parent[find(ids[i+1])]=root;parent[find(ids[i+2])]=root;}
  const groups=new Map();for(let i=0;i<ids.length;i+=3){const root=find(ids[i]);if(!groups.has(root))groups.set(root,[]);groups.get(root).push(i);}
  for(const [root,faces] of groups){const edges=new Map();let volume=0;
    for(const i of faces){for(let j=0;j<3;j++){const a=ids[i+j],b=ids[i+(j+1)%3],key=[Math.min(a,b),Math.max(a,b)].join(':');
      const e=edges.get(key)||{count:0,wind:0};e.count++;e.wind+=a<b?1:-1;edges.set(key,e);}
      const a=ids[i]*3,b=ids[i+1]*3,c=ids[i+2]*3,o=root*3;
      const ux=pos[b]-pos[a],uy=pos[b+1]-pos[a+1],uz=pos[b+2]-pos[a+2],vx=pos[c]-pos[a],vy=pos[c+1]-pos[a+1],vz=pos[c+2]-pos[a+2];
      volume+=((pos[a]-pos[o])*(uy*vz-uz*vy)+(pos[a+1]-pos[o+1])*(uz*vx-ux*vz)+(pos[a+2]-pos[o+2])*(ux*vy-uy*vx))/6;
    }
    for(const e of edges.values()){assert.ok(e.count<=2);if(e.count===2)assert.equal(e.wind,0,'group '+root);}
    if([...edges.values()].every(e=>e.count===2))assert.ok(volume>0,'closed group '+root);
  }
});

test('candidate shadow samples respect a solid wall and the 8 MiB budget',()=>{
  const G=runtime();G.TestVisuals.setMode('enhanced');const L=G.Lights;
  L.preview(world(true),[lamp]);L.accum(6*32,5.5*32,.6,0,0,1);assert.ok(L.r>0);
  L.accum(9*32,5.5*32,.6,0,0,1);assert.equal(L.r,0);
  assert.equal(L.shadowStats().step,8);assert.ok(L.shadowStats().staticCacheBytes<=8*1024*1024);
});

test('material IDs control reflection; light/view direction and occlusion control highlights',()=>{
  const G=runtime();G.TestVisuals.setMode('enhanced');const api=G.TestVisuals,L=G.Lights;
  const x=5.5*32,y=5.5*32,z=12;
  api.setEye(x,y,z+100);L.preview(world(),[lamp]);
  function value(material){api.playerMaterial(material);L.accum(x,y,z,0,0,1);api.shade(0,0,1,200,180,120,x,y,z,0,0,0);return Array.from(api.color);}
  const cloth=value(1),steel=value(5),skin=value(3);
  assert.equal(cloth[0],0);assert.ok(steel[0]>skin[0]*5,'skin is not classified as metal');
  api.setEye(x+150,y,z+1);const oblique=value(5);assert.ok(oblique[0]<steel[0]*.3);
  L.preview(world(true),[lamp]);api.setEye(9*32,y,100);api.playerMaterial(5);
  L.accum(9*32,y,z,0,0,1);api.shade(0,0,1,200,180,120,9*32,y,z,0,0,0);assert.equal(api.color[0],0);
});

test('repeated A/B switching restores the unmodified baseline light object and mesh',()=>{
  const G=runtime(),baseline=G.Lights,baselineSample=G.PlayerRig.sample;
  baseline.preview(world(),[lamp]);baseline.accum(170,170,12,0,0,1);const before=[baseline.r,baseline.g,baseline.b];
  for(let i=0;i<5;i++){G.TestVisuals.setMode('enhanced');assert.notEqual(G.Lights,baseline);G.TestVisuals.setMode('original');assert.equal(G.Lights,baseline);}
  baseline.accum(170,170,12,0,0,1);assert.deepEqual([baseline.r,baseline.g,baseline.b],before);
  assert.equal(G.PlayerRig.sample,baselineSample);assert.equal(baseline.shadowStats().step,16);
  G.TestVisuals.setScope('model');G.TestVisuals.setMode('enhanced');assert.equal(G.Lights,baseline);
});

test('exact static visibility cache matches uncached shading and does not retain moving blockers',()=>{
  const G=runtime(),L=G.RenderStudyLights,w=world();G.TestVisuals.setMode('enhanced');
  G.Render3D.emitters=()=>[lamp];
  G.Render3D.propOccluder=p=>({x:p.x,y:p.y,c:Math.cos(p.rot),s:Math.sin(p.rot),hw:9,hh:13,bottom:0,top:30});
  w.props=[{kind:'crate',x:210,y:175,rot:.6}];
  const game={world:w,player:null,enemies:[],bullets:[],pickups:[],time:3};
  L.frame(game,180,180);
  const points=[];
  for(let x=150;x<270;x+=11)for(let y=130;y<225;y+=13)points.push([x,y,18]);
  function readAll(){return points.map(p=>{L.accum(...p,0,0,1);return [L.r,L.g,L.b];});}
  L.studyCacheEnabled=false;const expected=readAll();L.studyCacheEnabled=true;
  assert.deepEqual(readAll(),expected);assert.deepEqual(readAll(),expected);
  assert.ok(L.studyCacheStats().hits>0);assert.ok(L.studyCacheStats().bytes<1024*1024);
  game.player={...player(),x:200,y:175,r:16};L.frame(game,180,180);
  L.studyCacheEnabled=false;const blocked=readAll();L.studyCacheEnabled=true;
  assert.deepEqual(readAll(),blocked);assert.notDeepEqual(blocked,expected);
  game.player=null;w.props[0].x+=80;L.frame(game,180,180);
  L.studyCacheEnabled=false;const moved=readAll();L.studyCacheEnabled=true;
  assert.deepEqual(readAll(),moved);assert.notDeepEqual(moved,expected);
});

test('static indirect probes use lamps outside the camera cull and ignore dynamic actors',()=>{
  const G=runtime(),L=G.RenderStudyLights,w=world();
  w.W=100;w.H=20;w.grid=new Uint8Array(2000);w.isWall=(x,y)=>x<0||y<0||x>=100||y>=20;
  G.Render3D.emitters=()=>[{...lamp,x:2000,y:200,R:150}];
  L.frame({world:w,player:null,enemies:[],bullets:[],pickups:[],time:3},100,100);
  assert.equal(L.activeCount(),0);
  const lit=Array.from(L.studyProbe(2000,200,.6,0,0,1));assert.ok(lit[0]>0);
  L.frame({world:w,player:{...player(),x:2000,y:200},enemies:[],bullets:[],pickups:[],time:7},2000,200);
  assert.deepEqual(Array.from(L.studyProbe(2000,200,.6,0,0,1)),lit);
});
