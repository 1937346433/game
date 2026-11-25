'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function runtime(){
  const c=vm.createContext({console,setTimeout,clearTimeout,performance,document:{getElementById(){return null;}}});c.window=c;c.addEventListener=()=>{};
  for(const file of ['core','world','map','story','map-data','views/forest-boundary'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',file+'.js'),'utf8'),c);
  vm.runInContext('Math.random=()=>{throw Error("boundary consumed gameplay RNG")}',c);
  const F=c.G.Views.forestBoundary,world=c.G.Map.build('ch1.forest'),triangles=[],camera={x:528,y:1000};let level=2,fade=1,ghost=false;
  F.init({tri:(...a)=>triangles.push({a,ghost}),camera:()=>camera,qualityLevel:()=>level,boundaryFade:()=>fade,
    beginCover(){ghost=true;},endCover(){ghost=false;},boundsVisible:()=>true});
  return{G:c.G,F,world,triangles,camera,set level(v){level=v;},set fade(v){fade=v;},draw(faded=false){triangles.length=0;F.draw(world,faded);return triangles.slice();}};
}
test('every natural terrain edge receives grounded understory while map and saved object data stay unchanged',()=>{
  const r=runtime(),before=JSON.stringify(r.world),d=r.F.distribution(r.world),w=r.world;
  let expected=0;
  for(let y=0;y<w.H;y++)for(let x=0;x<w.W;x++)if(w.grid[y*w.W+x]===2&&w.terrainGrid[y*w.W+x]===1)
    for(const[dx,dy]of [[1,0],[-1,0],[0,1],[0,-1]])if(x+dx>=0&&y+dy>=0&&x+dx<w.W&&y+dy<w.H&&w.grid[(y+dy)*w.W+x+dx]===0)expected++;
  assert.equal(d.segments.length,expected);assert.equal(d.shrubs.length,expected);
  for(const s of d.shrubs){const e=d.segments[s.segment],mx=(e.ax+e.bx)/2,my=(e.ay+e.by)/2;
    assert.ok(s.h>=18&&s.h<=29);assert.ok(s.rx>=23);
    const inward=(s.x-mx)*e.nx+(s.y-my)*e.ny;
    assert.ok(inward-s.ry>=0&&inward-s.ry<1,'understory reaches the blocked edge without extending into walkable ground');
    for(const t of [.125,.375,.625,.875]){
      const px=e.ax+(e.bx-e.ax)*t,py=e.ay+(e.by-e.ay)*t;
      const along=Math.abs((px-s.x)*Math.cos(s.yaw)+(py-s.y)*Math.sin(s.yaw));
      assert.ok(along<s.rx,'overlapping foliage covers the full boundary length');
    }
  }
  for(const tree of d.trees){assert.equal(w.grid[Math.floor(tree.y/32)*w.W+Math.floor(tree.x/32)],2);assert.ok(tree.z0>0&&tree.h>tree.z0);
    for(let k=0;k<16;k++){const a=k*Math.PI/8,x=tree.x+Math.cos(a)*tree.rx*.30,y=tree.y+Math.sin(a)*tree.rx*.30;
      assert.equal(w.grid[Math.floor(y/32)*w.W+Math.floor(x/32)],2,'exposed roots do not project into walkable ground');}
  }
  assert.equal(JSON.stringify(w),before);
});
test('large and small trees interleave with stable irregular spacing, proportions and rotations',()=>{
  const r=runtime(),d=r.F.distribution(r.world),snapshot=JSON.stringify(d);
  assert.ok(d.trees.length>60&&d.trees.length<200);
  const small=d.trees.filter(t=>!t.large),large=d.trees.filter(t=>t.large);
  assert.ok(small.length>large.length*.6&&large.length>small.length*.6);
  assert.ok(Math.max(...small.map(t=>t.h))<Math.min(...large.map(t=>t.h)));
  assert.ok(new Set(d.trees.map(t=>t.h.toFixed(1))).size>30);
  assert.ok(new Set(d.trees.map(t=>t.yaw.toFixed(2))).size>30);
  for(const level of [0,1,2]){r.level=level;r.camera.y+=30;r.draw();assert.equal(JSON.stringify(r.F.distribution(r.world)),snapshot);}
  const other=runtime();assert.equal(JSON.stringify(other.F.distribution(other.world)),snapshot);
});
test('all geometry has finite outward unit normals and ground contact at every detail level',()=>{
  const r=runtime();
  for(const level of [0,1,2]){
    r.level=level;const calls=r.draw();assert.ok(calls.length>1000);
    let ground=0;
    for(const{a}of calls){assert.ok(a.every(Number.isFinite));assert.ok(Math.abs(Math.hypot(...a.slice(0,3))-1)<1e-6);
      const u=[a[9]-a[6],a[10]-a[7],a[11]-a[8]],v=[a[12]-a[6],a[13]-a[7],a[14]-a[8]];
      const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
      assert.ok(Math.hypot(...n)>1e-8);assert.ok((n[0]*a[0]+n[1]*a[1]+n[2]*a[2])/Math.hypot(...n)>.99999);
      for(const z of [a[8],a[11],a[14]]){assert.ok(z>=0&&z<=115);if(z===0)ground++;}
    }
    assert.ok(ground>0,'roots and understory start on the ground plane');
  }
});
test('cover fade retains opaque trunks and shrubs, redrawing only crowns in the transparent pass',()=>{
  const r=runtime();r.fade=.3;const low=r.draw(),crowns=r.draw(true);
  assert.ok(low.length&&crowns.length);assert.ok(low.every(t=>!t.ghost)&&crowns.every(t=>t.ghost));
  assert.ok(crowns.every(({a})=>Math.min(a[8],a[11],a[14])>=49*.24-.001));
  r.fade=1;assert.equal(r.draw(true).length,0);
  const complete=r.draw();assert.equal(complete.length,low.length+crowns.length);
});
test('ordinary courtyard and interior maps generate no barrier and caches stay bounded',()=>{
  const r=runtime();
  for(const level of [0,2]){r.level=level;for(const y of [400,1000,1700]){r.camera.y=y;r.draw();}}
  const before=r.F.stats();assert.ok(before.bytes<512*1024);assert.ok(before.meshes<=21);
  for(let i=0;i<10;i++)r.draw();assert.deepEqual(r.F.stats(),before);
  for(const id of ['ch1.courtyard','ch1.hall','ch1.cellar'])assert.equal(r.F.items(r.G.Map.build(id)).length,0);
});
