/* No screenshots. Headless Edge functional checks and numeric timings only. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawn} = require('node:child_process');
const {createServer} = require('./serve-editor.cjs');
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function main() {
  const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge,'Edge available');
  const profile = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'render-study-v2-'));
  const server = createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const child = spawn(edge,['--headless=new','--no-first-run','--no-default-browser-check','--disable-extensions',
    '--disable-background-networking','--disable-background-timer-throttling','--remote-debugging-port=0',
    '--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
  const exited=new Promise(resolve=>{child.once('exit',resolve);child.once('error',resolve);});
  let ws,sequence=0;const pending=new Map(),errors=[];
  function command(method,params={}) {return new Promise((resolve,reject)=>{
    const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(new Error('Timeout: '+method));},30000);
    pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));
  });}
  async function evaluate(expression) {const result=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
    return result.result.value;
  }
  async function until(expression) {for(let i=0;i<150;i++){if(await evaluate(expression))return;await wait(100);}
    console.error('runtime diagnostics',JSON.stringify(await evaluate(`({stats:window.api?api.stats():null,childHidden:window.w?w.document.hidden:null,state:window.G?G.Game.state:null})`)),errors);
    throw new Error('Timed out: '+expression);}
  const results={screenshots:false,environment:{cpus:os.cpus()[0]?.model,logicalCpus:os.cpus().length},scenes:[]};
  try {
    const portFile=path.join(profile,'DevToolsActivePort');
    for(let i=0;i<100&&!fs.existsSync(portFile);i++)await wait(100);
    const port=Number(fs.readFileSync(portFile,'utf8').split('\n')[0]);
    const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
    ws.addEventListener('message',event=>{const data=JSON.parse(event.data);
      if(data.method==='Runtime.exceptionThrown')errors.push(data.params.exceptionDetails.exception?.description||data.params.exceptionDetails.text);
      const p=pending.get(data.id);if(!p)return;pending.delete(data.id);clearTimeout(p.timer);
      if(data.error)p.reject(new Error(data.error.message));else p.resolve(data.result);
    });
    await command('Page.enable');await command('Runtime.enable');
    await command('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
    await command('Page.addScriptToEvaluateOnNewDocument',{source:`window.__raf=window.requestAnimationFrame.bind(window);
      window.__studyRAF=true;window.requestAnimationFrame=function(callback){return window.__raf(function(ts){if(window.__studyRAF)callback(ts);});};`});
    await command('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/test/render-comparison.html'});
    await until(`document.body.dataset.ready==='true'||!!document.body.dataset.error`);
    assert.equal(await evaluate(`document.body.dataset.error||null`),null);
    await evaluate(`window.w=document.getElementById('game').contentWindow;window.G=w.G;window.api=G.TestVisuals;`);
    results.browser=await evaluate('navigator.userAgent');
    assert.equal(await evaluate('api.version'),2);
    assert.equal(await evaluate('api.stats().triangles'),1394);
    assert.ok(await evaluate('G.Story.all().length>0'),'interactions remain registered');
    // Freeze at the UI, switch mesh without changing simulation, then restore it.
    await evaluate(`document.getElementById('freeze').click();window.frozenState=[G.Game.time,G.Game.player.x,G.Game.player.y];document.getElementById('enhanced').click();`);
    await wait(180);
    assert.deepEqual(await evaluate('[G.Game.time,G.Game.player.x,G.Game.player.y]'),await evaluate('frozenState'));
    assert.equal(await evaluate('api.stats().triangles'),1800);
    await evaluate(`document.getElementById('original').click()`);await wait(100);
    assert.equal(await evaluate('api.stats().triangles'),1394);
    assert.equal(await evaluate('G.Lights.shadowStats().step'),16);
    await evaluate(`document.getElementById('enhanced').click();var s=document.getElementById('scope');s.value='model';s.dispatchEvent(new Event('change'));`);
    assert.equal(await evaluate('G.Lights.shadowStats().step'),16);
    await evaluate(`var s=document.getElementById('scope');s.value='lighting';s.dispatchEvent(new Event('change'));`);
    assert.equal(await evaluate('api.stats().triangles'),1394);
    assert.equal(await evaluate('G.Lights.shadowStats().step'),8);
    await evaluate(`var s=document.getElementById('scope');s.value='both';s.dispatchEvent(new Event('change'));document.getElementById('freeze').click();`);
    await until('api.stats().samples>=45');
    assert.ok(await evaluate('api.stats().workP95>=api.stats().p95Ms'),'work timings include render');
    results.live=await evaluate('api.stats()');
    // Keyboard movement, attack and jump through real input.
    await evaluate(`api.setup('studio');G.Game.player.x=300;G.Game.player.y=340;G.Render3D.snap(300,340);G.Game.canvas.focus();w.focus();`);
    const before=await evaluate('G.Game.player.x');
    await command('Input.dispatchKeyEvent',{type:'keyDown',key:'d',code:'KeyD',windowsVirtualKeyCode:68});await wait(280);
    await command('Input.dispatchKeyEvent',{type:'keyUp',key:'d',code:'KeyD',windowsVirtualKeyCode:68});
    assert.ok(await evaluate('G.Game.player.x')>before+4,'keyboard movement');
    for(const [key,code,vk,expression] of [['j','KeyJ',74,'G.Game.player.attacking>0'],['l','KeyL',76,'G.Game.player.z>0']]){
      await command('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:vk});await wait(70);
      assert.ok(await evaluate(expression),code+' works');await command('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk});
    }
    // Deterministic simulation batches give equal poses and workload. Browser
    // composition is excluded here and is reported separately by live rAF stats.
    await evaluate(`w.__studyRAF=false;window.__studyRAF=false;api.freeze(false);`);await wait(80);
    for(const scene of ['hall','studio','cellar','courtyard']) for(const quality of ['fine','balanced','performance']) {
      for(const mode of ['original','enhanced']) {
        const values=await evaluate(`(()=>{
          api.setup(${JSON.stringify(scene)});G.Render3D.setQuality(${JSON.stringify(quality)});api.setMode(${JSON.stringify(mode)});
          const game=G.Game,p=game.player,baseX=p.x,baseY=p.y;
          G.Camera.shake=0;
          function tick(){ game.update(1/60);game.render(1/60);G.Input.endFrame(); }
          for(let i=0;i<170;i++)tick();
          const samples=[];let render=[];
          for(let i=0;i<90;i++){const start=performance.now();tick();samples.push(performance.now()-start);render.push(api.lastRenderMs);}
          samples.sort((a,b)=>a-b);render.sort((a,b)=>a-b);
          return {mode:${JSON.stringify(mode)},scene:${JSON.stringify(scene)},quality:${JSON.stringify(quality)},
            workMedian:samples[45],workP95:samples[85],renderMedian:render[45],renderP95:render[85],
            geometry:api.stats().triangles,shadow:G.Lights.shadowStats(),probeBytes:api.stats().probeBytes,
            probeProgress:api.stats().probeProgress,errors:G.Map.errors(),state:game.state,position:[p.x,p.y]};
        })()`);
        assert.deepEqual(values.errors,[]);assert.equal(values.state,'playing');
        assert.ok(Number.isFinite(values.workP95));assert.ok(values.shadow.staticCacheBytes<=8*1024*1024);
        assert.ok(values.probeBytes<=2*1024*1024);results.scenes.push(values);
        console.log([scene,quality,mode].join('/')+': '+JSON.stringify({workMedian:values.workMedian,workP95:values.workP95,renderP95:values.renderP95,probeProgress:values.probeProgress}));
      }
    }
    const auto=await evaluate(`(()=>{api.setup('hall');api.setMode('enhanced');G.Render3D.setQuality('auto');
      for(let i=0;i<760;i++){G.Game.update(1/60);G.Game.render(1/60);G.Input.endFrame();}
      return {quality:G.Render3D.quality(),metrics:api.stats()};})()`);
    results.auto=auto;assert.equal(auto.quality.mode,'auto');console.log('auto '+JSON.stringify(auto.quality));
    // Reset clears changed scene state; save isolation is active before init.
    assert.equal(await evaluate('G.Save.read().resumeSlot'),null);
    assert.deepEqual(errors,[]);
    const output=path.resolve(__dirname,'../../../.tmp-verify/render-study-v2.json');
    fs.writeFileSync(output,JSON.stringify(results,null,2));
    console.log('No-screenshot browser checks passed. Numeric report: '+output);
  } finally {
    for(const p of pending.values()){clearTimeout(p.timer);p.reject(new Error('Browser closing'));}pending.clear();
    if(ws?.readyState===WebSocket.OPEN){try{await command('Browser.close');}catch{}ws.close();}
    await Promise.race([exited,wait(2500)]);if(child.exitCode===null)child.kill();
    await new Promise(resolve=>server.close(resolve));
    // Retain the temporary isolated browser profile; no recursive deletion.
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
