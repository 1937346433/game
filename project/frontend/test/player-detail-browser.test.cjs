'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {spawn}=require('node:child_process');
const {createServer}=require('./serve-editor.cjs');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const output=path.resolve(__dirname,'../../../output/player-detail');
const baselineRoot=path.resolve(__dirname,'../../../.tmp-verify/player-detail/baseline-code');
const baseline=process.argv.includes('--baseline'),version=baseline?'before':'after';
const baselineFiles=['player-rig.js','views/entities.js'];
async function main(){
  if(process.argv.includes('--capture-baseline')){for(const name of baselineFiles){const target=path.join(baselineRoot,name);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(__dirname,'../js',name),target);}console.log('Saved original player model.');return;}
  if(baseline)for(const name of baselineFiles)assert.ok(fs.existsSync(path.join(baselineRoot,name)),'Capture baseline before editing: '+name);
  const edge=process.env.EDGE_PATH||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);assert.ok(edge,'Set EDGE_PATH');
  const temp=fs.realpathSync(os.tmpdir()),profile=fs.mkdtempSync(path.join(temp,'abyss-player-detail-')),fallback=createServer();
  const server=http.createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname,name=baselineFiles.find(file=>pathname==='/js/'+file);if(baseline&&name){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});res.end(fs.readFileSync(path.join(baselineRoot,name)));}else fallback.emit('request',req,res);});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const child=spawn(edge,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
  const exited=new Promise(resolve=>{child.once('exit',resolve);child.once('error',resolve);});let ws,sequence=0;const pending=new Map(),exceptions=[];
  function command(method,params={}){return new Promise((resolve,reject)=>{const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout: '+method));},20000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});}
  async function evaluate(expression){const reply=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(reply.exceptionDetails)throw new Error(reply.exceptionDetails.exception?.description||reply.exceptionDetails.text);return reply.result.value;}
  try{
    const portFile=path.join(profile,'DevToolsActivePort');for(let i=0;i<100&&!fs.existsSync(portFile);i++)await delay(100);assert.ok(fs.existsSync(portFile),'Browser launch failed');
    const port=Number(fs.readFileSync(portFile,'utf8').split('\n')[0]),targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
    ws.addEventListener('message',event=>{const data=JSON.parse(event.data);if(data.method==='Runtime.exceptionThrown')exceptions.push(data.params.exceptionDetails.exception?.description||data.params.exceptionDetails.text);const call=pending.get(data.id);if(!call)return;pending.delete(data.id);clearTimeout(call.timer);if(data.error)call.reject(new Error(data.error.message));else call.resolve(data.result);});
    await command('Page.enable');await command('Runtime.enable');await command('Emulation.setDeviceMetricsOverride',{width:1440,height:1120,deviceScaleFactor:1,mobile:false});
    await command('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/test/player-detail-preview.html'});
    for(let i=0;i<120;i++){if(await evaluate('document.body?.dataset.ready||document.body?.dataset.error'))break;await delay(100);}
    assert.equal(await evaluate('document.body.dataset.ready'),'true',await evaluate('document.body.dataset.error||document.getElementById("status")?.textContent'));
    const result=await evaluate('({stats:playerDetail.stats,snapshots:playerDetail.snapshots,capture:playerDetail.capture})');
    const baselineMetrics=path.join(output,'before-metrics.json');
    if(!baseline&&fs.existsSync(baselineMetrics)){const before=JSON.parse(fs.readFileSync(baselineMetrics,'utf8'));if(before.capture)assert.deepEqual(result.capture,before.capture,'Before/after use matching scene position, direction, resolution and crop');}
    assert.equal(result.snapshots.length,13);assert.equal(new Set(result.snapshots.slice(0,8).map(s=>s.checksum)).size,8,'Eight distinct rendered directions');
    assert.equal(new Set(result.snapshots.slice(8).map(s=>s.checksum)).size,5,'Five distinct animated poses');
    result.snapshots.forEach(s=>assert.equal(s.weaponVisible,s.action==='attack','Weapon visibility: '+s.action));
    assert.deepEqual(await evaluate('playerDetail.G.Map.errors()'),[]);assert.equal(await evaluate('playerDetail.G.Lights.playerLight()'),null);
    fs.mkdirSync(output,{recursive:true});
    const shot=await command('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});fs.writeFileSync(path.join(output,version+'-overview.png'),Buffer.from(shot.data,'base64'));
    for(const id of ['scene','close']){const data=await evaluate('document.getElementById('+JSON.stringify(id)+').toDataURL("image/png").split(",")[1]');fs.writeFileSync(path.join(output,version+'-'+id+'.png'),Buffer.from(data,'base64'));}
    const measurements=[];
    for(const mode of ['fine','balanced','performance']){
      const metrics=await evaluate(`(()=>{const G=playerDetail.G,g=playerDetail.game;G.Render3D.setQuality(${JSON.stringify(mode)});playerDetail.pose(Math.PI/4,'run');const times=[];for(let i=0;i<100;i++){g.time+=1/60;g.player.walkPhase+=.21;const t=performance.now();G.PlayerRig.update(g,1/60);G.Cape.update(g,1/60);g.render(1/60);if(i>=20)times.push(performance.now()-t);}times.sort((a,b)=>a-b);return {mode:${JSON.stringify(mode)},medianMs:+times[40].toFixed(2),p95Ms:+times[76].toFixed(2),triangles:G.Render3D.stats().tris,quality:G.Render3D.quality()};})()`);
      assert.equal(metrics.quality.mode,mode);assert.ok(metrics.medianMs<25,'Bounded sampled median: '+mode+' '+metrics.medianMs);measurements.push(metrics);
    }
    result.performance=measurements;
    result.hallPerformance=await evaluate(`(()=>{playerDetail.setupHall();const G=playerDetail.G,g=playerDetail.game,times=[];for(let i=0;i<210;i++){g.time=3+i/60;const t=performance.now();G.PlayerRig.update(g,1/60);G.Cape.update(g,1/60);g.render(1/60);if(i>=90)times.push(performance.now()-t);}times.sort((a,b)=>a-b);return {scene:'ch1.hall',x:g.player.x,y:g.player.y,samples:times.length,medianMs:+times[60].toFixed(2),p95Ms:+times[114].toFixed(2),triangles:G.Render3D.stats().tris,quality:G.Render3D.quality()};})()`);
    assert.equal(result.hallPerformance.quality.level,'fine');assert.equal(result.hallPerformance.samples,120);
    fs.writeFileSync(path.join(output,version+'-metrics.json'),JSON.stringify(result,null,2));assert.deepEqual(exceptions,[]);
    console.log('PASS Player browser: eight directions, five distinct action poses, attack-only weapon, no player light, finite geometry, three render quality levels and 120-frame hallway sample.');console.log(JSON.stringify({version,stats:result.stats,performance:measurements,hallPerformance:result.hallPerformance}));console.log('PREVIEW '+path.join(output,version+'-overview.png'));
  }finally{
    if(ws?.readyState===WebSocket.OPEN){await command('Browser.close').catch(()=>{});ws.close();}if(child.exitCode===null)child.kill();await Promise.race([exited,delay(1000)]);await new Promise(resolve=>server.close(resolve));
    const resolved=fs.realpathSync(profile);assert.equal(path.dirname(resolved).toLowerCase(),temp.toLowerCase());assert.match(path.basename(resolved),/^abyss-player-detail-/);fs.rmSync(resolved,{recursive:true,force:true,maxRetries:4,retryDelay:150});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
