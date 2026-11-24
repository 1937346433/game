'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function runtime(){
  const events=[],c=vm.createContext({console,performance,document:{createElement(){return{getContext(){return{
    createImageData(w,h){return{data:new Uint8ClampedArray(w*h*4)};},putImageData(){}};}};}}});c.window=c;
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/core.js'),'utf8'),c);
  let port,trees=[];
  c.G.Views={scene:{init(){},ready:()=>true,drawTorchGlow(){},drawTorchFlame(){},drawWorld(){events.push('world');},drawFadedWalls(){events.push('faded-world');}},
    forestBoundary:{init(p){port=p;},items(){return trees;},draw(w,faded){events.push(faded?'faded-crowns':'roots-and-crowns');}},
    entities:{init(){},ready:()=>true,drawPlayer(){events.push('player');}}};
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/render3d.js'),'utf8'),c);
  const noop=()=>{},ctx={setTransform:noop,save:noop,restore:noop,drawImage:noop,translate:noop,scale:noop,fillRect:noop,
    createRadialGradient:()=>({addColorStop:noop}),fillText:noop,strokeText:noop};
  const world={W:32,H:56,showPortal:false,props:[],isWall:()=>false,grid:new Uint8Array(32*56)};
  const game={state:'playing',canvas:{width:960},ctx,dpr:1,world,player:{kind:'player',x:480,y:900,z:0,hp:100},enemies:[],pickups:[],bullets:[],time:7};
  return{G:c.G,game,events,get port(){return port;},set trees(value){trees=value;},frame(){events.length=0;c.G.Render3D.render(game,1/60);}};
}
test('derived crowns use the existing cover fade and render exactly once in each correct pass',()=>{
  const r=runtime();r.trees=[{index:0,x:480,y:950,z0:25,h:150,rx:50,ry:50}];
  for(let i=0;i<60;i++)r.frame();
  assert.ok(r.port.boundaryFade(0)<.5,'tree between camera and player fades');
  assert.deepEqual(r.events,['world','roots-and-crowns','player','faded-world','faded-crowns']);
  r.game.player.x=800;
  for(let i=0;i<100;i++)r.frame();
  assert.ok(r.port.boundaryFade(0)>.99,'moving away restores opacity');
  assert.equal(r.game.world.props.length,0,'derived cover never modifies saved props');
});
test('conservative vegetation bounds keep visible and near-plane-crossing geometry at every resolution',()=>{
  const r=runtime();r.frame();
  for(const quality of ['fine','balanced','performance']){
    r.G.Render3D.setQuality(quality);r.frame();r.G.Render3D.setCamera(0,0,0,300,0);
    assert.equal(r.port.boundsVisible(-20,-20,-20,20,20,20),true);
    assert.equal(r.port.boundsVisible(-20,280,-20,20,310,20),true);
    assert.equal(r.port.boundsVisible(3000,-20,-20,3100,20,20),false);
    assert.equal(r.port.boundsVisible(-20,500,-20,20,600,20),false);
  }
});
