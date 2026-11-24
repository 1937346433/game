'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawn}=require('node:child_process');
const {pathToFileURL}=require('node:url');
const {createServer}=require('./serve-editor.cjs');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function main(){
  const edge=process.env.EDGE_PATH||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge);
  const temp=fs.realpathSync(os.tmpdir()),profile=fs.mkdtempSync(path.join(temp,'abyss-interaction-state-'));
  const server=createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url=process.argv.includes('--file')?pathToFileURL(path.resolve(__dirname,'../index.html')).href:'http://127.0.0.1:'+server.address().port+'/index.html';
  const child=spawn(edge,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-extensions',
    '--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
  const exited=new Promise(resolve=>{child.once('exit',resolve);child.once('error',resolve);});
  let ws,sequence=0;const pending=new Map(),errors=[];
  function command(method,params={}){return new Promise((resolve,reject)=>{
    const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error('Timeout '+method));},20000);
    pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));
  });}
  async function evaluate(expression){const r=await command('Runtime.evaluate',{expression,returnByValue:true});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
  async function wait(expression){for(let i=0;i<100;i++){if(await evaluate(expression))return;await delay(40);}throw Error('Timed out: '+expression);}
  const frames=n=>evaluate(`for(let i=0;i<${n};i++){G.Game.update(1/60);G.Input.endFrame();G.Game.render(1/60);}`);
  async function press(code){const key=code==='Escape'?'Escape':code.slice(3).toLowerCase();const windowsVirtualKeyCode=code==='Escape'?27:key.toUpperCase().charCodeAt(0);
    await command('Input.dispatchKeyEvent',{type:'rawKeyDown',code,key,windowsVirtualKeyCode});await frames(1);
    await command('Input.dispatchKeyEvent',{type:'keyUp',code,key,windowsVirtualKeyCode});}
  const hint=id=>evaluate(`(()=>{const n=document.querySelector('[data-marker-id="${id}"]');return n&&{visited:n.dataset.interacted,brightness:Number(/brightness\\(([^)]+)\\)/.exec(getComputedStyle(n).filter)[1]),key:n.querySelector('.interaction-key').textContent,focused:n.classList.contains('is-focused')};})()`);
  async function load(){await command('Page.navigate',{url});await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.save');}
  async function study(){await evaluate(`G.Story.clear();G.Map.define('interaction.study',{name:'交互状态验证',spawn:[5,6],showExit:false,
      tiles:Array.from({length:12},(_,y)=>y===0||y===11?'############':'#AAAAAAAAAA#'),markers:{desk:[5,5],box:[7,5],once:[3,5]}});
    G.Story.define([
      {id:'visit.desk',map:'interaction.study',trigger:'interact',at:'marker:desk',once:false,label:'书桌',cmds:[{t:'add',flag:'visitCount',value:1}]},
      {id:'visit.box',map:'interaction.study',trigger:'interact',at:'marker:box',once:false,label:'木箱',hintStatus:'可检查',cmds:[]},
      {id:'visit.once',map:'interaction.study',trigger:'interact',at:'marker:once',label:'旧信',cmds:[{t:'add',flag:'onceCount',value:1}]}]);
    G.Game.startStory('interaction.study');G.Game.enemies=[];G.Input.clear();`);}
  try{
    const portFile=path.join(profile,'DevToolsActivePort');for(let i=0;i<100&&!fs.existsSync(portFile);i++)await delay(60);
    const port=Number(fs.readFileSync(portFile,'utf8').split('\n')[0]);
    const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
    ws.addEventListener('message',event=>{const data=JSON.parse(event.data);if(data.method==='Runtime.exceptionThrown')errors.push(data.params.exceptionDetails.text);
      const p=pending.get(data.id);if(!p)return;pending.delete(data.id);clearTimeout(p.timer);if(data.error)p.reject(Error(data.error.message));else p.resolve(data.result);});
    await command('Page.enable');await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument',{source:'window.requestAnimationFrame=()=>0;'});
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
    await command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
    await load();await study();await frames(40);
    assert.equal((await hint('visit.desk')).brightness,1);assert.equal((await hint('visit.box')).brightness,1);
    await press('KeyE');const first=await hint('visit.desk');
    assert.equal(first.visited,'true');assert.ok(first.brightness<1&&first.brightness>.9,JSON.stringify(first));
    await frames(10);const middle=await hint('visit.desk');assert.ok(middle.brightness<first.brightness&&middle.brightness>.55);
    await frames(30);const last=await hint('visit.desk');assert.ok(last.brightness>=.55&&last.brightness<.56);assert.equal(last.key,'E');
    assert.equal((await hint('visit.box')).brightness,1);
    assert.equal(await evaluate('Object.keys(G.Save.read().story.interactions).length'),1);
    console.log('PASS smooth dimming, bright untouched neighbour and immediate save');

    await load();await study();await frames(2);
    assert.equal((await hint('visit.desk')).brightness,.55);assert.equal((await hint('visit.box')).visited,'false');
    await evaluate("G.Game.loadMap('interaction.study');G.Game.state='playing'");await frames(2);
    assert.equal((await hint('visit.desk')).brightness,.55);
    console.log('PASS page reload and map re-entry restore brightness without a bright flash');

    await evaluate('G.Game.player.x=3.5*32;G.Game.player.y=6.5*32;G.Render3D.snap(G.Game.player.x,G.Game.player.y)');await frames(30);
    await press('KeyE');await frames(50);
    const once=await hint('visit.once');assert.equal(once.visited,'true');assert.equal(once.key,'✓');assert.equal(once.focused,false);
    await press('KeyE');assert.equal(await evaluate('G.Story.flag("onceCount")'),1);
    console.log('PASS consumed one-shot location stays dim and cannot be triggered again');

    // startStory loads Game.save, so seed that durable fixture as well as Story's
    // runtime. Otherwise the key and skipped opening dialogue are discarded.
    await load();await evaluate(`G.Story.load({story:{flags:{ch1_钥匙:1},seen:{'hall.awake':1},interactions:{}}});
      G.Story.flush(G.Game.save);
      G.Game.startStory('ch1.hall');G.Game.enemies=[];const a=G.Game.world.markers['地窖门'];
      G.Game.player.x=a.x;G.Game.player.y=a.y-42;G.Render3D.snap(a.x,a.y-42);`);await frames(40);
    assert.equal(await evaluate('G.Story.flag("ch1_钥匙")'),1);
    assert.equal(await evaluate('G.Game.state'),'playing','the seeded opening dialogue must remain skipped');
    await press('KeyE');assert.equal(await evaluate('G.ItemChoice.isOpen()'),true);
    await press('Escape');await frames(35);
    assert.equal((await hint('hall.door_open')).visited,'false');assert.equal((await hint('hall.door_open')).brightness,1);
    await press('KeyE');await evaluate(`document.querySelector('[data-choice-item="rust-key"]').click();document.querySelector('#choice-confirm').click()`);
    assert.equal(await evaluate('G.Story.isRunning()'),true);
    assert.equal(await evaluate('Object.keys(G.Save.read().story.interactions).length'),1);
    await load();await evaluate(`G.Game.startStory('ch1.hall');G.Game.enemies=[];const a=G.Game.world.markers['地窖门'];
      G.Game.player.x=a.x;G.Game.player.y=a.y-42;G.Render3D.snap(a.x,a.y-42);`);await frames(30);
    assert.equal((await hint('hall.door_already_open')).brightness,.55);
    assert.equal((await hint('hall.door_already_open')).visited,'true');
    console.log('PASS cancelled picker stays bright; confirmed door shares saved history with its open variant');

    await evaluate('document.getElementById("btn-reset-story").click()');await frames(1);assert.deepEqual(await evaluate('G.Save.read().story.interactions'),{});
    assert.deepEqual(errors,[]);console.log('PASS reset clears interaction history; no browser exceptions');
  }finally{
    if(ws?.readyState===WebSocket.OPEN){await command('Browser.close').catch(()=>{});ws.close();}
    if(child.exitCode===null)child.kill();await Promise.race([exited,delay(1000)]);await new Promise(resolve=>server.close(resolve));
    const resolved=fs.realpathSync(profile);assert.equal(path.dirname(resolved).toLowerCase(),temp.toLowerCase());assert.match(path.basename(resolved),/^abyss-interaction-state-/);
    fs.rmSync(resolved,{recursive:true,force:true,maxRetries:4,retryDelay:150});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
