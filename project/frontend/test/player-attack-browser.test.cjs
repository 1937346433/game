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
  const profile = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'player-attack-'));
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
    await command('Page.addScriptToEvaluateOnNewDocument',{source:'window.requestAnimationFrame=function(){return 0;};'});
    await command('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/index.html'});
    await until('window.G&&G.Game&&G.Game.canvas&&G.Game.save');
    await evaluate("G.Save.read=()=>G.Save.defaults();G.Save.write=()=>true;G.Game.tickAutosave=()=>{};G.Audio.play=()=>{};G.Audio.blip=()=>{};G.Story.clear();");
    await evaluate("G.Map.define('attack.browser',{name:'持剑验证',seed:91,spawn:[7,7],showExit:false,tiles:Array.from({length:16},(_,y)=>y===0||y===15?'################':'#AAAAAAAAAAAAAA#')});");
    const step=(n=1)=>evaluate('for(let i=0;i<'+n+';i++){G.Game.update(1/60);G.Input.endFrame();G.Game.render(1/60);}');
    async function key(code,down=true,repeat=false){const pair={KeyJ:['j',74],KeyW:['w',87],KeyD:['d',68],KeyL:['l',76],ShiftLeft:['Shift',16]}[code];
      await command('Input.dispatchKeyEvent',{type:down?'rawKeyDown':'keyUp',key:pair[0],code,windowsVirtualKeyCode:pair[1],autoRepeat:repeat});}
    const reset=()=>evaluate("G.Game.startStory('attack.browser');G.Game.enemies=[];G.Game.player.x=240;G.Game.player.y=240;G.Game.player.facing=0;G.Game.player.dirX=1;G.Game.player.dirY=0;G.Input.clear();G.Game.canvas.focus();G.Render3D.snap(240,240);");
    assert.equal(await evaluate('G.PlayerRig.stats().triangles'),1800);
    assert.equal(await evaluate('G.PlayerRig.stats().vertices'),1130);
    assert.equal(await evaluate('!!(G.TestVisuals||G.RenderStudyLights||G.RenderStudyRig)'),false,'production loads no candidate lighting');
    assert.equal(await evaluate('G.Lights.shadowStats().step'),16,'production keeps existing shadow sampling');
    await reset();
    await evaluate("window.target=G.createEnemy('crawler',1);Object.assign(target,{x:270,y:240,hp:1000,maxHp:1000,speed:0,attackCd:999});G.Game.enemies=[target];");
    await key('KeyJ');await step();await key('KeyJ',false);
    assert.equal(await evaluate('target.hp'),1000,'windup does not hit');
    assert.ok(await evaluate('G.PlayerRig.sample(G.Game.player).weaponVisible'));
    await step(11);const hp=await evaluate('target.hp');assert.ok(hp<1000);
    await step(22);assert.equal(await evaluate('target.hp'),hp,'one hit per target');
    assert.equal(await evaluate('G.Game.player.attacking'),0);
    await reset();await key('KeyJ');await step();await key('KeyJ',false);await step(14);
    await key('KeyJ');await step();await key('KeyJ',false);await step(12);
    assert.equal(await evaluate('G.PlayerAttack.peek(G.Game.player).serial'),2,'buffered real key');
    await reset();await key('KeyJ');await step();await key('KeyJ',true,true);await step(35);await key('KeyJ',false);
    assert.equal(await evaluate('G.PlayerAttack.peek(G.Game.player).serial'),1,'OS repeat does not auto attack');
    await reset();await key('KeyJ');await step();await key('KeyJ',false);await step(14);
    await key('KeyJ');await step();await key('KeyJ',false);
    await evaluate('G.Game.pause()');const clock=await evaluate('G.PlayerAttack.peek(G.Game.player).time');await step(12);
    assert.equal(await evaluate('G.PlayerAttack.peek(G.Game.player).time'),clock);
    await evaluate('G.Game.resume()');await step(30);
    assert.equal(await evaluate('G.PlayerAttack.peek(G.Game.player).serial'),1,'pause cancels queued attack');
    await reset();await key('KeyJ');await key('KeyD');await key('ShiftLeft');await key('KeyL');await step();
    await key('KeyJ',false);await key('KeyL',false);await step(7);
    assert.ok(await evaluate('G.Game.player.x>240&&G.Game.player.z>0&&G.Game.player.attacking>0&&G.Game.player.running'));
    await key('KeyD',false);await key('ShiftLeft',false);await step(40);
    // Capture an actual in-progress strike; loading preserves cooldown but cannot replay damage.
    await reset();await key('KeyJ');await step();await key('KeyJ',false);
    const save=await evaluate('(()=>{const s=G.SessionSave.capture(G.Game);if(!s)return null;const p=G.SessionSave.prepare(s).player;return {valid:G.SessionSave.valid(s),stored:s.player.attacking,restored:p.attacking,cd:p.attackCd};})()');
    assert.ok(save&&save.valid&&save.stored>0);assert.equal(save.restored,0);assert.ok(save.cd>0);
    assert.deepEqual(errors,[]);
    assert.equal(await evaluate('document.getElementById("errlog").hidden'),true);
    console.log('PASS model-only production: real attack inputs, hit timing, buffer, autorepeat, pause, running/jumping, save restoration, original lighting');
    // Existing A/B page remains usable after applying the model; no screenshot.
    await command('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/test/render-comparison.html'});
    await until("document.body.dataset.ready==='true'||!!document.body.dataset.error");
    assert.equal(await evaluate('document.body.dataset.error||null'),null);
    assert.equal(await evaluate('document.getElementById("game").contentWindow.G.TestVisuals.scope()'),'model');
    assert.equal(await evaluate('document.getElementById("game").contentWindow.G.TestVisuals.stats().triangles'),1394);
    await evaluate('document.getElementById("enhanced").click()');
    assert.equal(await evaluate('document.getElementById("game").contentWindow.G.TestVisuals.stats().triangles'),1800);
    assert.equal(await evaluate('document.getElementById("game").contentWindow.G.Lights.shadowStats().step'),16);
    assert.deepEqual(errors,[]);console.log('PASS preserved before/after model preview with original lighting');
  } finally {
    for(const p of pending.values()){clearTimeout(p.timer);p.reject(new Error('Browser closing'));}pending.clear();
    if(ws?.readyState===WebSocket.OPEN){try{await command('Browser.close');}catch{}ws.close();}
    await Promise.race([exited,wait(2500)]);if(child.exitCode===null)child.kill();
    await new Promise(resolve=>server.close(resolve));
    // Retain the temporary isolated browser profile; no recursive deletion.
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
