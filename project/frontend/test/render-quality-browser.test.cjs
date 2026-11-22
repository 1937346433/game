'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const {spawn} = require('node:child_process');
const {createServer} = require('./serve-editor.cjs');
const delay = ms=>new Promise(resolve=>setTimeout(resolve,ms));
const blood = process.argv.includes('--blood');
const wall = process.argv.includes('--wall');
const decor = process.argv.includes('--decor');
const glow = process.argv.includes('--glow');
const gloom = process.argv.includes('--gloom');
const output = path.resolve(__dirname,'../../../.tmp-verify/',gloom?'indoor-darkness':glow?'light-glow':decor?'scene-decor':wall?'wall-realism':blood?'blood-detail':process.argv.includes('--floor')?'floor-detail':'render-resolution');
const baseline = process.argv.includes('--baseline');
const quality = (process.argv.find(arg=>arg.startsWith('--quality='))||'--quality=auto').split('=')[1];
async function main() {
  const baselineFiles=gloom?['lights.js','render3d.js','views/effects.js']:decor?['render3d.js','views/props.js','map-data.js','world.js']:['render3d.js','player-rig.js','views/scene.js','views/props.js','views/entities.js'];
  if(process.argv.includes('--capture-baseline')) {
    for(const name of baselineFiles){
      const target=path.join(output,'baseline-code',name);fs.mkdirSync(path.dirname(target),{recursive:true});
      fs.copyFileSync(path.join(__dirname,'../js',name),target);
    }
    console.log('Saved renderer baseline for subsequent --baseline comparisons.');return;
  }
  if(baseline)assert.ok(fs.existsSync(path.join(output,'baseline-code/render3d.js')),'Capture baseline with --capture-baseline before changing the renderer.');
  const edge=process.env.EDGE_PATH||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge);
  const temp=fs.realpathSync(os.tmpdir()),profile=fs.mkdtempSync(path.join(temp,'abyss-shadow-test-'));
  const fallback=createServer();
  const server=http.createServer((req,res)=>{
    const pathname=new URL(req.url,'http://localhost').pathname;
    const name=baselineFiles.find(name=>pathname==='/js/'+name);
    if(baseline&&name){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});res.end(fs.readFileSync(path.join(output,'baseline-code',name)));}
    else fallback.emit('request',req,res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const child=spawn(edge,['--headless=new','--disable-gpu','--no-first-run','--disable-extensions','--no-default-browser-check',
    '--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
  const exited=new Promise(resolve=>{child.once('exit',resolve);child.once('error',resolve);});
  let ws,sequence=0;const pending=new Map(),errors=[];
  function command(method,params={}){return new Promise((resolve,reject)=>{
    const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(new Error('Timeout '+method));},20000);
    pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));
  });}
  async function evaluate(expression){const r=await command('Runtime.evaluate',{expression,returnByValue:true});
    if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
  async function wait(expression){for(let i=0;i<100;i++){if(await evaluate(expression))return;await delay(50);}throw new Error('Timed out: '+expression);}
  try {
    const portFile=path.join(profile,'DevToolsActivePort');
    for(let i=0;i<100&&!fs.existsSync(portFile);i++)await delay(100);
    const port=Number(fs.readFileSync(portFile,'utf8').split('\n')[0]);
    const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
    ws.addEventListener('message',event=>{const data=JSON.parse(event.data);
      if(data.method==='Runtime.exceptionThrown')errors.push(data.params.exceptionDetails.text);
      const p=pending.get(data.id);if(!p)return;pending.delete(data.id);clearTimeout(p.timer);
      if(data.error)p.reject(new Error(data.error.message));else p.resolve(data.result);
    });
    await command('Page.enable');await command('Runtime.enable');
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
    await command('Page.addScriptToEvaluateOnNewDocument',{source:'window.requestAnimationFrame=()=>0;'});
    await command('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/index.html'});
    await wait('window.G&&G.Game&&G.Game.canvas');
    await evaluate(`G.Story.clear();
      G.Map.define('shadow.study',{name:'光影验证',spawn:[7,8],showExit:false,light:.65,
        tiles:Array.from({length:12},(_,y)=>y===0||y===11?'################':'#AAAAAAAAAAAAAA#'),
        props:[{kind:'lamp',at:[4,4]},{kind:'shelf',at:[6,6],tw:1.2},{kind:'crate',at:[9,6]},
          {kind:'desk',at:[4,8]},{kind:'pillar',at:[11,4]}]});
      G.Game.startStory('shadow.study');G.Game.time=3;G.Game.enemies=[];G.Game.resize();
      window.renderFrames=(n)=>{for(let i=0;i<n;i++)G.Game.render(1/60);}; renderFrames(30);`);
    fs.mkdirSync(output,{recursive:true});
    const results={version:baseline?(wall||decor||glow||gloom?'baseline-'+quality:'baseline'):quality,scenes:[]};
    for(const scene of (process.argv.includes('--validate-only')?[]:decor?['hall-entry','hall-library','hall-study','cellar-entry','cellar-altar','dungeon']:['normal','low-light','multiple-lights','hall','dungeon'])) {
      await evaluate(`if(G.Render3D.setQuality)G.Render3D.setQuality(${JSON.stringify(quality)})`);
      if(scene==='dungeon') await evaluate('G.Game.startRun();G.Game.seedBase=1701;G.Game.loadFloor(3);G.Story.clear();G.Input.clear();');
      else if(decor) {
        const positions={'hall-entry':['ch1.hall',4,16],'hall-library':['ch1.hall',6,6.8],'hall-study':['ch1.hall',26,14.5],
          'cellar-entry':['ch1.cellar',4.3,5.5],'cellar-altar':['ch1.cellar',25.5,14.8]};
        const [map,x,y]=positions[scene];
        await evaluate(`G.Game.startStory(${JSON.stringify(map)});G.Story.clear();G.Game.enemies=[];
          G.Game.player.x=(${x}+.5)*32;G.Game.player.y=(${y}+.5)*32;G.Render3D.snap(G.Game.player.x,G.Game.player.y);`);
      }
      else
      await evaluate(scene==='hall'?`G.Game.startStory('ch1.hall');G.Story.clear();G.Game.enemies=[];const desk=G.Game.world.markers['书桌'];G.Game.player.x=desk.x;G.Game.player.y=desk.y+40;G.Render3D.snap(desk.x,desk.y+40);`:
        `G.Game.startStory('shadow.study');G.Game.enemies=[];`);
      if(scene==='low-light')await evaluate('G.Game.world.light=.18');
      if(scene==='multiple-lights')await evaluate(`for(let i=0;i<12;i++)G.Game.world.props.push({kind:'lamp',x:48+(i%6)*64,y:48+Math.floor(i/6)*256,tw:.5,th:.5,solid:false,lit:true});G.Lights.reset();`);
      if(blood) {
        await evaluate(`G.Blood.update(G.Game,0);
          if(G.Game.world.handmade && G.Game.currentMap==='ch1.hall') {
            G.Game.player.x=9.5*32;G.Game.player.y=16.4*32;G.Render3D.snap(G.Game.player.x,G.Game.player.y);
          } else if(G.Game.world.props) {
            G.Game.world.props.push({kind:'blood',x:208,y:304,tw:1.8,th:1.45,rot:.35,solid:false},
              {kind:'blood',x:310,y:270,tw:1.15,th:1.6,rot:1.3,solid:false});
          }
          G.Game.player.hp=100;G.Game.player.invuln=0;G.Ent.hurtPlayer(G.Game,14,1,0);G.Camera.shake=0;`);
        assert.equal(await evaluate('G.Blood.stats().active'),1,'player damage leaves a stain');
        await evaluate('G.Ent.hurtPlayer(G.Game,14,1,0)');
        assert.equal(await evaluate('G.Blood.stats().active'),1,'invulnerability blocks duplicate stains');
        await evaluate(`var bloodEnemy=G.createEnemy('crawler',1);bloodEnemy.x=G.Game.player.x+24;bloodEnemy.y=G.Game.player.y-10;
          G.Ent.damageEnemy(G.Game,bloodEnemy,8,false,1,.4,60);`);
        assert.equal(await evaluate('G.Blood.stats().active'),2,'enemy damage leaves a stain');
        if(scene==='multiple-lights')await evaluate(`for(let i=0;i<80;i++)G.Blood.impact(G.Game,{x:160+i%8*12,y:240+Math.floor(i/8)*9,hp:10},1,.2,12)`);
        if(scene==='low-light')await evaluate('for(let i=0;i<300;i++)G.Blood.update(G.Game,.05)');
      }
      const firstFrameMs=await evaluate('G.Game.time=3;(()=>{const t=performance.now();G.Game.render(1/60);return +(performance.now()-t).toFixed(2)})()');
      await evaluate('renderFrames(360)');
      assert.deepEqual(await evaluate('G.Map.errors()'),[]);
      assert.equal(await evaluate('G.Lights.playerLight()===null'),true);
      if(!baseline)assert.equal(await evaluate('G.Lights.gloomOn()'),true);
      const metrics=await evaluate(`(()=>{const times=[];for(let i=0;i<120;i++){const t=performance.now();G.Game.render(1/60);times.push(performance.now()-t);}times.sort((a,b)=>a-b);
        return {medianMs:+times[60].toFixed(2),p95Ms:+times[114].toFixed(2),triangles:G.Render3D.stats().tris,lights:G.Lights.activeCount(),
          halos:G.Render3D.stats().haloDrawn,haloSamples:G.Render3D.stats().haloSamples,haloBufferBytes:G.Render3D.stats().haloBufferBytes,
          blood:G.Blood?G.Blood.stats():null,bloodPixels:G.Render3D.stats().bloodPixels,bloodSamples:G.Render3D.stats().bloodSamples,
          quality:G.Render3D.quality?G.Render3D.quality():{width:G.Render3D.SW,height:G.Render3D.SH}};})()`);
      const shot=await command('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(path.join(output,results.version+'-'+scene+'.png'),Buffer.from(shot.data,'base64'));
      results.scenes.push({scene,firstFrameMs,...metrics});console.log(scene+': '+JSON.stringify({firstFrameMs,...metrics}));
      if(!baseline) {
        assert.ok(metrics.quality.width>=384&&metrics.quality.width<=640);
        assert.ok(metrics.quality.bufferBytes<13*1024*1024);
        assert.equal(await evaluate('G.Game.ctx.imageSmoothingEnabled'),false);
        if(glow){
          assert.ok(metrics.halos>=0&&metrics.halos<=64,'bounded light halos: '+scene);
          if(['normal','low-light','multiple-lights'].includes(scene)) assert.ok(metrics.halos>0,'scene lights remain visible beyond the player area: '+scene);
          assert.ok(metrics.haloSamples<=64*Math.PI*97*97,'bounded halo sampling: '+scene);
          assert.ok(metrics.haloBufferBytes<=940000,'fixed halo buffer: '+scene);
        }
        if(blood) {
          assert.ok(metrics.blood.active>0&&metrics.blood.active<=48);
          assert.ok(metrics.blood.textureBytes<=129024);
          assert.ok(metrics.bloodPixels>0,'blood lies above the stone floor');
          assert.ok(metrics.bloodSamples<=Math.round(48000*metrics.quality.width*metrics.quality.height/(640*360))+1);
        }
        if(quality==='auto') {assert.ok(metrics.medianMs<16.67,'60fps median budget: '+scene);assert.ok(metrics.p95Ms<25,'tail latency budget: '+scene);}
      }
    }
    assert.deepEqual(errors,[]);
    if(results.scenes.length)fs.writeFileSync(path.join(output,results.version+'.json'),JSON.stringify(results,null,2));
    if((!baseline || wall) && !decor && !glow && !gloom) {
      await evaluate(`G.Map.define('wall.detail.study',{name:'墙体细节验证',seed:2819,light:.72,spawn:[13,18],
        tiles:Array.from({length:26},(_,y)=>Array.from({length:26},(_,x)=>{
          if(x===0||y===0||x===25||y===25)return '#';
          if(y===5&&x>2&&x<23&&x!==13)return '#';
          if(x===4&&y>5&&y<20)return '#';
          if(x===21&&y>7&&y<22)return '#';
          return 'A';
        }).join(''))});
        G.Game.startStory('wall.detail.study');G.Game.enemies=[];
        if(G.Render3D.setQuality)G.Render3D.setQuality(${JSON.stringify(quality)});
        window.setWallStudy=(x,y)=>{G.Game.player.x=x;G.Game.player.y=y;G.Render3D.snap(x,y);};`);
      const wallViews=[['near',13*32,8*32],['far',13*32,11*32],['west-corner',7*32,13*32],['east-corner',18*32,13*32]];
      const wallModes=quality==='auto'?['fine','balanced','performance']:[quality];
      results.walls=[];
      for(const mode of wallModes) {
        await evaluate(`G.Render3D.setQuality(${JSON.stringify(mode)});`);
        for(const [view,x,y] of wallViews) {
          await evaluate(`setWallStudy(${x+16},${y+16});renderFrames(60);`);
          const metrics=await evaluate(`(()=>{const times=[];for(let i=0;i<60;i++){const t=performance.now();G.Game.render(1/60);times.push(performance.now()-t);}times.sort((a,b)=>a-b);
            return {medianMs:+times[30].toFixed(2),p95Ms:+times[57].toFixed(2),triangles:G.Render3D.stats().tris,
              surfaces:G.Render3D.stats().wallSurfaces,pixels:G.Render3D.stats().wallPixels,
              materials:G.Views.scene.wallMaterialStats?G.Views.scene.wallMaterialStats():null,
              quality:G.Render3D.quality?G.Render3D.quality():{width:G.Render3D.SW,height:G.Render3D.SH}};})()`);
          assert.ok(metrics.triangles>0&&metrics.triangles<6000,'wall view triangle budget: '+mode+'/'+view+' '+metrics.triangles);
          assert.equal(metrics.quality.mode,mode,'wall view quality mode: '+view);
          assert.ok(metrics.quality.width>=384&&metrics.quality.width<=640,'wall view resolution: '+mode+'/'+view);
          assert.ok(metrics.medianMs<16.67,'60fps wall median budget: '+mode+'/'+view+' '+metrics.medianMs);
          assert.ok(metrics.p95Ms<25,'wall tail latency budget: '+mode+'/'+view+' '+metrics.p95Ms);
          if(!baseline&&wall){
            assert.ok(metrics.surfaces>0&&metrics.pixels>0,'wall material path is visible');
            assert.ok(metrics.materials.bytes<=393120,'bounded wall texture cache');
          }
          results.walls.push({mode,view,...metrics});
          const shot=await command('Page.captureScreenshot',{format:'png'});
          fs.writeFileSync(path.join(output,results.version+'-wall-'+mode+'-'+view+'.png'),Buffer.from(shot.data,'base64'));
          console.log('wall-'+mode+'-'+view+': '+JSON.stringify(metrics));
        }
      }
    }
    if(results.scenes.length || results.walls)fs.writeFileSync(path.join(output,results.version+'.json'),JSON.stringify(results,null,2));
    if(!baseline)for(const page of ['selftest','perf']){
      await command('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/test/'+page+'.html'});
      await wait('/^(PASS|FAIL) /.test(document.title)');
      const title=await evaluate('document.title');
      const failures=await evaluate('Array.from(document.querySelectorAll("td.fail")).map(e=>e.parentElement.textContent)');
      console.log(page+': '+title);
      assert.ok(title.startsWith('PASS '),page+': '+failures.join('\n'));
    }
    assert.deepEqual(errors,[],'no browser exceptions during the wall and self-test passes');
  } finally {
    if(ws?.readyState===WebSocket.OPEN){await command('Browser.close').catch(()=>{});ws.close();}
    if(child.exitCode===null)child.kill();await Promise.race([exited,delay(1000)]);
    await new Promise(resolve=>server.close(resolve));
    const resolved=fs.realpathSync(profile);assert.equal(path.dirname(resolved).toLowerCase(),temp.toLowerCase());assert.match(path.basename(resolved),/^abyss-shadow-test-/);
    fs.rmSync(resolved,{recursive:true,force:true,maxRetries:4,retryDelay:150});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
