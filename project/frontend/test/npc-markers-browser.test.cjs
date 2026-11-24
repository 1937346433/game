'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const output = path.resolve(__dirname, '../../../.tmp-verify/npc-markers');

async function main() {
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge, 'Edge is available'); fs.mkdirSync(output, { recursive: true });
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-npc-markers-'));
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const pending = new Map(), errors = [], checks = [], layouts = [];
  let ws, sequence = 0;
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error('Timeout: ' + method)); }, 20000);
      pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function wait(expression) {
    for (let i = 0; i < 180; i++) { if (await evaluate(expression)) return; await delay(40); }
    throw Error('Timed out: ' + expression + '; ' + errors.join('; '));
  }
  function pass(message) { checks.push(message); console.log('PASS ' + message); }
  const frames = n => evaluate(`for(let i=0;i<${n};i++){G.Game.update(1/60);G.Input.endFrame();G.Game.render(1/60);}`);
  async function shot(name) {
    await delay(100);
    const result = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(output, name + '.png'), Buffer.from(result.data, 'base64'));
  }
  async function approach(id, distance = 36) {
    await evaluate(`(()=>{if(G.Story.isRunning())G.Story.stop(G.Game);G.Game.state='playing';
      const n=G.NPCs.list(G.Game).find(n=>n.id===${JSON.stringify(id)});if(!n)throw Error('missing NPC');
      const p=G.Game.player;p.x=n.x;p.y=n.y+${distance};G.Camera.snapTo(p.x,p.y,G.Game.world);G.Render3D.snap(p.x,p.y);
      G.Camera.shake=0;G.Input.clear();G.SceneTitle.clear();})()`);
    await frames(45);
  }
  async function pressE() {
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'e',code:'KeyE'}));G.Game.update(1/60);G.Input.endFrame();
      window.dispatchEvent(new KeyboardEvent('keyup',{key:'e',code:'KeyE'}));G.Game.render(1/60);`);
  }
  async function choice(label) {
    assert.equal(await evaluate(`(()=>{const b=[...document.querySelectorAll('#dlg-choices button')].find(b=>b.textContent===${JSON.stringify(label)});
      if(!b||b.disabled)return false;b.click();return true;})()`), true, 'choice: ' + label);
    await frames(1);
  }
  async function state(id, expected) {
    assert.equal(await evaluate(`G.NPCs.marker(${JSON.stringify(id)}).state`), expected, id + ' logical state');
    const value = await evaluate(`npcMarkerRead(${JSON.stringify(id)})`);
    assert.ok(value && value.visible, id + ': visible ' + expected + ' ' + JSON.stringify(value));
    assert.equal(value.state, expected);
    assert.equal(value.generic, false); assert.equal(value.genericPin, false);
    assert.ok(value.icon, 'dedicated icon remains present');
    assert.ok(value.label.length > 0, 'state carries a readable label');
    return value;
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort'); let port;
    for (let i = 0; i < 150; i++) {
      try { port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]); if (port) break; }
      catch (error) { if (!['ENOENT', 'EBUSY', 'EACCES'].includes(error.code)) throw error; }
      await delay(50);
    }
    assert.ok(port);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      const item = pending.get(data.id); if (!item) return;
      pending.delete(data.id); clearTimeout(item.timer); if (data.error) item.reject(Error(data.error.message)); else item.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await command('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/index.html' });
    await wait('window.G&&G.Game&&G.Game.save&&G.NPCMarkers&&G.NPCs.marker');
    await evaluate(`window.npcMarkerRead=id=>{const n=document.querySelector('[data-marker-id="npc.'+id+'"]');if(!n)return null;
      const r=n.getBoundingClientRect(),s=getComputedStyle(n),art=n.querySelector('svg,img');
      return {state:n.dataset.npcState,label:n.getAttribute('aria-label')||n.dataset.label||'',generic:n.classList.contains('interaction-marker'),
        genericPin:!!n.querySelector('.interaction-pin'),icon:!!art,art:art&&art.outerHTML,
        visible:r.width>0&&s.visibility!=='hidden'&&Number(s.opacity)>.02&&!document.getElementById('interaction-hints').classList.contains('hidden'),
        text:n.textContent,focused:n.classList.contains('is-focused'),rect:{x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom},filter:s.filter};};
      G.Game.startStory('ch1.hall');G.Game.update(0);G.Story.update(G.Game,2);G.Story.stop(G.Game);G.Game.enemies=[];G.Game.player.invuln=99999;
      G.SceneTitle.clear();G.Render3D.setQuality('fine');`);
    await approach('keeper'); await state('keeper', 'available'); await shot('keeper-available');
    await pressE(); assert.equal(await evaluate('G.Game.state'), 'story');
    assert.equal(await evaluate('document.getElementById("interaction-hints").classList.contains("hidden")'), true);
    await choice('再会。'); await approach('keeper'); await state('keeper', 'available');
    assert.equal(await evaluate('npcMarkerRead("keeper").filter.includes("brightness")'), false, 'talk history does not dim the quest state');
    pass('the shipped keeper uses a dedicated available icon and remains available after a normal conversation');

    await evaluate(`G.Map.define('marker.study',{name:'任务对话图标验证',spawn:[12,10],outdoors:true,light:1.08,gate:false,showExit:false,
      tiles:Array.from({length:18},(_,y)=>y===0||y===17?'#'.repeat(24):'#'+'A'.repeat(22)+'#'),
      props:[{kind:'chest',at:[9,8],label:'普通箱子',solid:true}],markers:{box:[9,8]}});
      G.Quests.define([
        {id:'marker.delivery',title:'归还火柴',objectives:[{id:'stock',type:'collect',target:'match',count:1,consume:true}],rewards:{coins:1}},
        {id:'marker.locked',title:'尚未开放的委托',condition:{flag:'marker_unlocked',value:true},objectives:[{id:'stock',type:'collect',target:'flint',count:1}]},
        {id:'marker.message',title:'图标口信',objectives:[{id:'listener',type:'talk',target:'marker.listener',count:1}]}]);
      G.Dialogue.define([
        {id:'marker.main',npc:'marker.main',name:'测试委托人',start:'root',nodes:{root:{text:'选择接取或交付。',choices:[
          {label:'接取测试委托',condition:{quest:'marker.delivery',status:'available'},actions:[{type:'accept',quest:'marker.delivery'}]},
          {label:'交付测试委托',condition:{quest:'marker.delivery',status:'ready'},actions:[{type:'complete',quest:'marker.delivery'}]},
          {label:'再会。'}]}}},
        ...['locked','listener','sender'].map(id=>({id:'marker.'+id,npc:'marker.'+id,name:'测试交谈人',start:'root',nodes:{root:{text:'任务对话状态验证。',choices:[{label:'再会。'}]}}}))]);
      G.NPCs.define([
        {id:'marker.main',name:'测试委托人',map:'marker.study',at:{x:400,y:272},dialogue:'marker.main',quests:['marker.delivery']},
        {id:'marker.locked',name:'未开放委托',map:'marker.study',at:{x:176,y:272},dialogue:'marker.locked',quests:['marker.locked']},
        {id:'marker.listener',name:'口信收件人',map:'marker.study',at:{x:592,y:272},dialogue:'marker.listener'},
        {id:'marker.sender',name:'口信委托人',map:'marker.study',at:{x:592,y:432},dialogue:'marker.sender',quests:['marker.message']}]);
      G.Story.define([{id:'marker.box',map:'marker.study',at:'marker:box',trigger:'interact',once:false,label:'普通箱子',cmds:[]}]);
      G.Game.loadMap('marker.study');G.Game.enemies=[];G.Story.setFlag('ch1_火柴',0);G.SceneTitle.clear();`);
    await approach('marker.main'); const available = await state('marker.main', 'available'); await shot('available');
    const generic = await evaluate(`(()=>{const n=document.querySelector('[data-marker-id="marker.box"]');return n&&{generic:n.classList.contains('interaction-marker'),npc:n.classList.contains('npc-interaction-marker'),pin:!!n.querySelector('.interaction-pin')};})()`);
    assert.deepEqual(generic, { generic:true,npc:false,pin:true });
    assert.equal(await evaluate('document.getElementById("prompt").classList.contains("npc-interaction-prompt")'), true);
    assert.equal(await evaluate('document.getElementById("prompt").dataset.npcState'), 'available');
    const unfocused = await (async()=>{await approach('marker.main',100);return state('marker.main','available');})();
    assert.equal(unfocused.focused,false);assert.equal(unfocused.art,available.art,'focus adds a key badge without replacing the task glyph');
    await approach('marker.main');
    pass('NPC glyphs and prompts are independent of the ordinary chest pin; focus retains the task icon');

    await pressE(); await choice('接取测试委托'); await approach('marker.main'); await state('marker.main','active'); await shot('active');
    await evaluate('G.Story.setFlag("ch1_火柴",1);'); await frames(3); await state('marker.main','ready'); await shot('ready');
    await evaluate('G.Story.setFlag("ch1_火柴",0);'); await frames(3); await state('marker.main','active');
    await evaluate('G.Story.setFlag("ch1_火柴",1);'); await frames(3); await state('marker.main','ready');
    await pressE(); await choice('交付测试委托'); await approach('marker.main'); await state('marker.main','completed'); await shot('completed');
    assert.equal(await evaluate('G.Story.flag("ch1_火柴")'),0);assert.equal(await evaluate('G.Quests.complete("marker.delivery",G.Game)'),false);
    pass('acceptance, live inventory progress, real turn-in and completed state update without confusing conversation history with completion');

    await approach('marker.locked');await state('marker.locked','locked');await shot('locked');
    await approach('marker.listener');await state('marker.listener','talk');await shot('talk');
    assert.equal(await evaluate('G.Quests.accept("marker.message",G.Game)'),true);
    await frames(3);await state('marker.listener','objective');await shot('objective');
    await pressE();assert.equal(await evaluate('G.Quests.status("marker.message")'),'ready');await choice('再会。');
    await approach('marker.listener');const listener=await evaluate('G.NPCs.marker("marker.listener").state');
    assert.ok(['talk','completed'].includes(listener),'target NPC cannot claim a hand-in that belongs to the giver');
    await approach('marker.sender');await state('marker.sender','ready');
    pass('locked, ordinary talk and conversation-objective icons are distinct; finishing a talk objective marks only its giver as ready');

    await approach('marker.main');
    await evaluate('window.npcOriginalMarkers=G.Story.markers;G.Story.markers=game=>npcOriginalMarkers(game).filter(m=>m.npcId||m.id.startsWith("npc."));');
    await frames(90);assert.equal(await evaluate('G.Views.effects.markerStats().points'),0,'NPC markers never emit the generic object sparkles');
    await evaluate('G.Story.markers=npcOriginalMarkers;');await frames(30);
    await evaluate('G.Game.pause();G.Game.render(0);');assert.equal(await evaluate('document.getElementById("interaction-hints").classList.contains("hidden")'),true);
    await evaluate('G.Game.resume();G.Input.clear();');await frames(4);await state('marker.main','completed');
    await approach('marker.main',270);assert.ok(!(await evaluate('npcMarkerRead("marker.main")'))?.visible,'distant NPC marker hides');
    await approach('marker.main',100);
    await evaluate('window.npcLOS=G.Game.world.hasLineOfSight;G.Game.world.hasLineOfSight=()=>false;');await frames(90);
    assert.ok(!(await evaluate('npcMarkerRead("marker.main")'))?.visible,'unfocused marker respects line of sight');
    await evaluate('G.Game.world.hasLineOfSight=npcLOS;');await approach('marker.main');
    pass('NPCs do not share generic sparkle particles, and their icons respect pause, dialogue, distance and visibility');

    for(const [width,height,dpr]of [[1280,720,1],[800,450,1],[375,812,2]]){
      await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:dpr,mobile:false});await delay(100);
      await evaluate('G.Game.resize();');await approach('marker.main');
      let reference;
      for(const quality of ['fine','balanced','performance']){
        await evaluate(`G.Render3D.setQuality(${JSON.stringify(quality)});`);await frames(3);
        const value=await state('marker.main','completed');
        const app=await evaluate('(()=>{const r=document.getElementById("app").getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom};})()');
        assert.ok(value.rect.x>=app.x&&value.rect.right<=app.right&&value.rect.y>=app.y&&value.rect.bottom<=app.bottom,'marker fits '+width);
        if(reference){assert.ok(Math.abs(value.rect.width-reference.width)<.1);assert.ok(Math.abs(value.rect.height-reference.height)<.1);}
        reference=value.rect;layouts.push({width,height,dpr,quality,rect:value.rect});
      }
      await shot('viewport-'+width+'-dpr'+dpr);
      if(width===375){
        assert.equal(await evaluate('getComputedStyle(document.querySelector(".quest-tracker")).display'),'none','short viewport yields tracker space to the focused NPC');
        assert.ok(await evaluate('document.querySelector(".quest-launch").getClientRects().length>0'),'journal launch remains accessible');
        await approach('marker.main',100);
        assert.notEqual(await evaluate('getComputedStyle(document.querySelector(".quest-tracker")).display'),'none','tracker returns outside interaction range');
        await approach('marker.main');
      }
    }
    await command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await frames(3);
    const animations=await evaluate(`Array.from(document.querySelector('[data-marker-id="npc.marker.main"]').querySelectorAll('*')).map(n=>getComputedStyle(n).animationName)`);
    assert.ok(animations.every(name=>name==='none'),'reduced motion does not rely on animated clues');
    await state('marker.main','completed');
    pass('screen-space icons stay readable across 375–1280 px, DPR 1/2, all renderer qualities and reduced motion');
    assert.deepEqual(errors,[]);assert.equal(await evaluate('document.getElementById("errlog").hidden'),true);
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks,layouts},null,2));
  } finally {
    if(ws?.readyState===WebSocket.OPEN){await command('Browser.close').catch(()=>{});ws.close();}
    if(child.exitCode===null)child.kill();await Promise.race([exited,delay(1000)]);await new Promise(resolve=>server.close(resolve));
    const resolved=fs.realpathSync(profile);assert.equal(path.dirname(resolved).toLowerCase(),temp.toLowerCase());assert.match(path.basename(resolved),/^abyss-npc-markers-/);
    fs.rmSync(resolved,{recursive:true,force:true,maxRetries:4,retryDelay:150});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
