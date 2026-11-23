'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const output = path.resolve(__dirname, '../../../.tmp-verify/bottled-flame');
const tile = '#inventory-grid [data-item-id="bottled-flame"]';

async function main() {
  const edge = process.env.EDGE_PATH || [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  ].find(fs.existsSync);
  assert.ok(edge, 'Set EDGE_PATH to an Edge executable');
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-flame-'));
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
    '--no-default-browser-check', '--disable-background-networking', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  let ws, sequence = 0;
  const pending = new Map(), errors = [], checks = [];
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(new Error('Timeout ' + method)); }, 20000);
      pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const reply = await command('Runtime.evaluate', { expression, returnByValue: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
    return reply.result.value;
  }
  async function wait(expression) {
    for (let attempt = 0; attempt < 100; attempt++) { if (await evaluate(expression)) return; await delay(40); }
    throw new Error('Timed out: ' + expression);
  }
  const step = (frames = 1, dt = 1 / 60) => evaluate(`for(let i=0;i<${frames};i++){G.Game.update(${dt});G.Input.endFrame();}G.Game.render(1/60);`);
  async function press(code, modifiers = 0) {
    const special = { Escape: ['Escape', 27], Enter: ['Enter', 13], ContextMenu: ['ContextMenu', 93], F10: ['F10', 121] };
    const letter = code.slice(3), key = special[code] || [letter.toLowerCase(), letter.charCodeAt(0)];
    const data = { code, key: key[0], windowsVirtualKeyCode: key[1], modifiers };
    await command('Input.dispatchKeyEvent', { ...data, type: 'rawKeyDown' }); await step();
    await command('Input.dispatchKeyEvent', { ...data, type: 'keyUp' }); await step();
  }
  const count = () => evaluate('G.Story.flag("ch1_瓶装火焰")||0');
  const stats = () => evaluate('G.BottledFlame.stats(G.Game)');
  const menuOpen = () => evaluate('!document.querySelector("#inventory-context-menu").hidden');
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  async function context(selector = tile, edgePosition = false) {
    const point = await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'nearest'});
      const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    if (edgePosition) {
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('contextmenu',
        {bubbles:true,cancelable:true,button:2,clientX:innerWidth-2,clientY:innerHeight-2}))`);
    } else {
      await command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'right', buttons: 2, clickCount: 1, ...point });
      await command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'right', buttons: 0, clickCount: 1, ...point });
    }
  }
  async function screenshot(name) {
    const shot = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(output, name + '.png'), Buffer.from(shot.data, 'base64'));
  }
  function pass(message) { checks.push(message); console.log('PASS ' + message); }
  async function load() {
    await command('Page.navigate', { url });
    await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.save&&G.BottledFlame&&G.Inventory.use');
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let attempt = 0; attempt < 100 && !fs.existsSync(portFile); attempt++) await delay(100);
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true });
    });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.text);
      const item = pending.get(data.id); if (!item) return;
      pending.delete(data.id); clearTimeout(item.timer);
      if (data.error) item.reject(new Error(data.error.message)); else item.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await load();fs.mkdirSync(output,{recursive:true});
    await evaluate(`G.Story.load({story:{flags:{ch1_引火用品已取:1},seen:{'cellar.enter':1,'hall.awake':1}}});
      G.Game.startStory('ch1.cellar');G.Game.enemies=[];G.Story.stop(G.Game);
      const at=G.Game.world.markers['封火匣'],p=G.Game.world.resolveCircle(at.x,at.y+38,G.Game.player.r);
      Object.assign(G.Game.player,p);G.Render3D.snap(p.x,p.y);G.Input.clear();`);
    await step(3);await press('KeyE');
    assert.equal(await count(),2);assert.equal(await evaluate('G.Save.read().story.flags.ch1_瓶装火焰'),2);
    assert.equal(await evaluate('G.Story.flag("ch1_瓶装火焰已取")'),1);
    await evaluate('G.Story.stop(G.Game);G.Input.clear();G.Game.hideItemGet()');await press('KeyE');
    assert.equal(await count(),2);await evaluate('G.Story.stop(G.Game);G.Input.clear()');
    pass('The real cellar chest supplies and saves two bottles once through E interaction');

    await press('KeyB');assert.equal(await evaluate('G.Game.state'),'inventory');
    assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(tile)}).length`),1);
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(tile+' .inventory-quantity')}).textContent`),'2');
    await click(tile);assert.equal(await count(),2);assert.equal((await stats()).active,0);
    assert.match(await evaluate('document.querySelector("#inventory-use").textContent'),/右键.*选择.*使用/);
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(tile)}).getAttribute('aria-haspopup')`),'menu');
    await screenshot('inventory');await context();
    assert.equal(await menuOpen(),true);assert.equal(await count(),2);assert.equal((await stats()).active,0);
    assert.equal(await evaluate('G.Game.state'),'inventory');
    assert.match(await evaluate('document.querySelector("#inventory-context-status").textContent'),/消耗 1 瓶.*120 秒/);
    await screenshot('context-menu');await press('Escape');
    assert.equal(await menuOpen(),false);assert.equal(await count(),2);assert.equal(await evaluate('G.Game.state'),'inventory');
    await evaluate(`document.querySelector(${JSON.stringify(tile)}).focus()`);await press('ContextMenu');
    assert.equal(await menuOpen(),true);assert.equal(await count(),2);await press('Escape');await press('F10',8);
    assert.equal(await menuOpen(),true);assert.equal(await count(),2);await press('KeyB');
    assert.equal(await menuOpen(),false);assert.equal(await evaluate('G.Game.state'),'playing');assert.equal(await count(),2);
    pass('The amber bottle shows its stack; mouse and keyboard open a cancellable use menu without consumption');

    await evaluate(`G.Map.define('flame.study',{name:'瓶装火焰照明验证',spawn:[11,10],showExit:false,light:.65,
      tiles:Array.from({length:18},(_,y)=>y===0||y===17?'########################':'#AAAAAAAAAAAAAAAAAAAAAA#')});
      const originalEmitters=G.Render3D.emitters;
      G.Render3D.emitters=w=>w.mapId==='flame.study'?[]:originalEmitters(w);
      const originalDraw=G.Views.effects.drawBottledFlame;
      G.Views.effects.drawBottledFlame=items=>{const n=G.Render3D.stats().haloQueued;originalDraw(items);
        window.flameDrawCount=items.length;window.flameHaloCount=G.Render3D.stats().haloQueued-n;};
      G.Game.loadMap('flame.study',{fullHp:true});G.Game.state='playing';G.Game.enemies=[];G.Game.bullets=[];G.Game.pickups=[];
      G.Game.hideItemGet();G.Camera.shake=0;G.Input.clear();G.Render3D.setQuality('fine');G.Game.resize();
      G.Render3D.snap(G.Game.player.x,G.Game.player.y);for(let i=0;i<30;i++)G.Game.render(1/60);
      window.flameFloor=()=>{const p=G.Game.player,c=G.Game.canvas;let sum=0,n=0;
        for(const [dx,dy] of [[64,0],[64,24],[48,32],[-48,24]]){
          const q=G.Render3D.project(p.x+dx,p.y+dy,.6),data=G.Game.ctx.getImageData(
            Math.round(q.x*c.width/G.Render3D.SW)-2,Math.round(q.y*c.height/G.Render3D.SH)-2,4,4).data;
          for(let i=0;i<data.length;i+=4){sum+=data[i]+data[i+1]+data[i+2];n+=3;}}return sum/n;};
      window.flameProbe=(dx=64)=>{const p=G.Game.player;G.Lights.accum(p.x+dx,p.y,.6,0,0,1);
        return {r:G.Lights.r,g:G.Lights.g,b:G.Lights.b,count:G.Lights.activeCount()};};
      window.renderSample=()=>{for(let i=0;i<20;i++)G.Game.render(1/60);
        const a=[];for(let i=0;i<120;i++){const t=performance.now();G.Game.render(1/60);a.push(performance.now()-t);}
        a.sort((a,b)=>a-b);return {median:a[60],p95:a[114]};};`);
    const off=await evaluate('G.Game.render(1/60);({floor:flameFloor(),probe:flameProbe(),performance:renderSample()})');
    assert.ok(off.floor>0);assert.equal(off.probe.count,0);await screenshot('inactive');
    await press('KeyB');await context();
    assert.equal(await evaluate('G.Game.state'),'inventory');assert.equal(await count(),2);assert.equal((await stats()).active,0);
    await click('#inventory-context-use');await click('#inventory-context-use');await step(1);
    assert.equal(await evaluate('G.Game.state'),'playing');assert.equal(await count(),1);assert.equal(await menuOpen(),false);
    assert.equal(await evaluate('G.Save.read().story.flags.ch1_瓶装火焰'),1);
    const active=await stats();assert.equal(active.active,1);assert.ok(active.remaining>119.9&&active.remaining<=120);
    const on=await evaluate('G.Game.render(1/60);({floor:flameFloor(),probe:flameProbe(),performance:renderSample()})');
    assert.equal(on.probe.count,1);assert.ok(on.probe.r>on.probe.g&&on.probe.g>on.probe.b);
    assert.ok(on.floor>off.floor+2&&on.floor<100,'nearby floor gets usable warm light without becoming white');
    assert.equal((await evaluate('flameProbe(180)')).r,0);
    assert.equal(await evaluate('document.querySelector("#flame-time").textContent'),'02:00');
    assert.equal(await evaluate('document.querySelector("#flame-chip").classList.contains("hidden")'),false);
    assert.equal(await evaluate('flameDrawCount'),1);assert.equal(await evaluate('flameHaloCount'),1);
    await screenshot('active');
    pass('Choosing Use after a real right-click spends exactly one bottle, creates one warm light and starts the 120-second timer');

    await press('KeyB');const frozen=(await stats()).remaining;await context();
    assert.equal(await count(),1);assert.equal(await evaluate('G.Game.state'),'inventory');
    assert.equal(await menuOpen(),true);assert.equal(await evaluate('document.querySelector("#inventory-context-use").disabled'),true);
    assert.match(await evaluate('document.querySelector("#inventory-context-status").textContent'),/仍在燃烧/);
    await click('#inventory-context-use');assert.equal(await count(),1);
    await step(200,.05);assert.equal((await stats()).remaining,frozen);await press('KeyB');
    await evaluate('G.Game.pause()');const paused=(await stats()).remaining;
    await step(200,.05);assert.equal((await stats()).remaining,paused);await evaluate('G.Game.resume()');
    await evaluate('G.Story.start({id:"flame.pause",once:false,cmds:[{t:"say",text:"计时暂停"}]},G.Game)');
    const dialog=(await stats()).remaining;await step(200,.05);assert.equal((await stats()).remaining,dialog);
    await evaluate('G.Story.stop(G.Game);G.Input.clear()');
    pass('Use is disabled while a flame is active; inventory, pause and dialogue freeze the clock without extra cost');

    const oldLight=await evaluate('flameProbe(0).r');
    await evaluate('window.oldFlamePlayer={x:G.Game.player.x,y:G.Game.player.y};G.Game.player.x+=220;G.Game.player.z=18');await step(1);
    assert.equal(await evaluate(`(()=>{const f=G.BottledFlame.items(G.Game)[0],p=G.Game.player;
      return Math.abs(f.x-p.x-24)<.001&&Math.abs(f.y-p.y+12)<.001&&f.z>=p.z+30&&f.z<=p.z+34;})()`),true);
    assert.ok(oldLight>0);assert.equal(await evaluate('G.Lights.accum(oldFlamePlayer.x,oldFlamePlayer.y,.6,0,0,1);G.Lights.r'),0);
    await evaluate('G.Fireflies.start(G.Game);G.Game.render(1/60)');assert.equal(await evaluate('G.Lights.activeCount()'),6);
    await evaluate('G.Fireflies.update(G.Game,60);G.Game.render(1/60)');assert.equal(await evaluate('G.Lights.activeCount()'),1);
    pass('Teleportation rebases the orb, old light positions darken, and fireflies keep an independent lifetime');

    await evaluate(`G.Game.player.x=368;G.Game.player.y=336;G.Game.player.z=0;
      G.Game.player.stamina=100;G.Game.player.staminaDelay=0;G.Game.player.runExhausted=false;
      G.Input.clear();G.Fireflies.start(G.Game);G.Game.render(1/60);
      window.followSnapshot=()=>[...G.Fireflies.items(G.Game),...G.BottledFlame.items(G.Game)]
        .map(f=>({x:f.x,y:f.y,z:f.z,vx:f.vx,vy:f.vy,vz:f.vz,lag:f.targetX-f.x}));`);
    const keys={KeyD:{code:'KeyD',key:'d',windowsVirtualKeyCode:68},
      KeyA:{code:'KeyA',key:'a',windowsVirtualKeyCode:65},
      ShiftLeft:{code:'ShiftLeft',key:'Shift',windowsVirtualKeyCode:16}};
    const key=(code,down)=>command('Input.dispatchKeyEvent',{...keys[code],type:down?'rawKeyDown':'keyUp'});
    async function followScreenshot(name){
      // 批量模拟期间未逐帧渲染；截图时对齐相机，完整呈现玩家与全部跟随光源。
      await evaluate('G.Render3D.snap(G.Game.player.x,G.Game.player.y);G.Game.render(1/60)');
      await screenshot(name);
    }
    await key('KeyD',true);await step(60);
    const walking=await evaluate('followSnapshot()');
    walking.forEach(f=>assert.ok(f.vx>110&&f.vx<175&&f.lag>12&&f.lag<25,'walk follows with bounded lag'));
    await followScreenshot('inertia-walk');
    await key('ShiftLeft',true);await step(45);
    const running=await evaluate('followSnapshot()');
    running.forEach((f,i)=>{
      assert.ok(f.vx>165&&f.vx<235,'running keeps following');
      assert.ok(f.lag>walking[i].lag+3&&f.lag<34,'run lag increases continuously with speed');
    });
    await followScreenshot('inertia-run');
    await key('KeyD',false);await key('ShiftLeft',false);await step();
    const stopping=await evaluate('followSnapshot()');
    stopping.forEach((f,i)=>assert.ok(f.x>running[i].x&&f.vx>0,'light momentum survives player stop'));
    await step(60);
    assert.equal(await evaluate('followSnapshot().every(f=>Math.abs(f.vx)<35&&Math.abs(f.lag)<5)'),true);
    await key('KeyA',true);await key('ShiftLeft',true);await step(45);
    await key('KeyA',false);await key('KeyD',true);await step();
    assert.equal(await evaluate('followSnapshot().every(f=>f.vx<0)'),true,'a reversal retains the previous velocity before turning');
    await step(18);
    assert.equal(await evaluate('followSnapshot().every(f=>f.vx>110)'),true,'all lights turn and chase the player again');
    const rendered=await evaluate('JSON.stringify(followSnapshot())');
    await evaluate('for(let i=0;i<6;i++)G.Game.render(1/60)');
    assert.equal(await evaluate('JSON.stringify(followSnapshot())'),rendered,'rendering does not overwrite the simulated positions');
    assert.equal(await evaluate('G.Lights.activeCount()'),6);
    await followScreenshot('inertia-turn');
    await key('KeyD',false);await key('ShiftLeft',false);await step(60);
    await evaluate('G.Fireflies.reset();G.Game.render(1/60)');
    pass('Real WASD and Shift input preserves inertia through walking, running, stops and reversals for all six lights');

    await evaluate(`G.Game.update(G.BottledFlame.remaining(G.Game)-2);G.Input.endFrame();G.Game.render(1/60)`);
    assert.equal(await evaluate('document.querySelector("#flame-time").textContent'),'00:02');
    await step(1,1);const fade=await evaluate('G.BottledFlame.items(G.Game)[0].alpha');assert.ok(fade<=.500001);
    await evaluate('G.Game.update(G.BottledFlame.remaining(G.Game));G.Input.endFrame();G.Game.render(1/60)');
    assert.equal((await stats()).active,0);assert.equal(await evaluate('flameDrawCount'),0);assert.equal(await evaluate('flameHaloCount'),0);
    assert.deepEqual(await evaluate('flameProbe()'),{r:0,g:0,b:0,count:0});
    assert.equal(await evaluate('document.querySelector("#flame-chip").classList.contains("hidden")'),true);
    await screenshot('expired');
    pass('At 120 seconds the orb, glow, dynamic light and countdown disappear together after a two-second fade');

    await load();await evaluate('G.Game.startStory("ch1.cellar");G.Game.enemies=[];G.Story.stop(G.Game);G.Input.clear()');await step(2);
    assert.equal(await count(),1);assert.equal((await stats()).active,0);
    await press('KeyB');await evaluate(`document.querySelector(${JSON.stringify(tile)}).focus()`);await press('ContextMenu');
    assert.equal(await menuOpen(),true);assert.equal(await count(),1);assert.equal((await stats()).active,0);await press('Enter');
    assert.equal(await count(),0);assert.equal((await stats()).active,1);await press('KeyB');
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(tile)})===null`),true);await press('KeyB');
    const beforeMapChange=(await stats()).remaining;
    await evaluate('G.Game.loadMap("ch1.hall",{fullHp:true});G.Game.render(1/60)');
    assert.equal((await stats()).active,1);assert.equal((await stats()).remaining,beforeMapChange);
    assert.equal(await evaluate('document.querySelector("#flame-chip").classList.contains("hidden")'),false);
    await evaluate('G.Story.stop(G.Game);G.Game.state="playing";G.Story.setFlag("ch1_瓶装火焰",1);G.Input.clear()');
    await evaluate('G.BottledFlame.update(G.Game,G.BottledFlame.remaining(G.Game));G.Game.render(1/60)');
    await press('KeyB');await context();await click('#inventory-context-use');assert.equal((await stats()).active,1);
    await evaluate('G.Game.toMenu();G.Game.render(1/60)');assert.equal((await stats()).active,0);
    await load();assert.equal(await count(),0);assert.equal((await stats()).active,0);
    pass('Keyboard use spends the final bottle; maps retain its deadline, while reload and menu clear the effect');

    await evaluate('G.Game.startStory("ch1.hall");G.Game.enemies=[];G.Story.stop(G.Game);G.Game.state="playing";G.Story.setFlag("ch1_瓶装火焰",2);G.Input.clear()');
    await command('Emulation.setDeviceMetricsOverride',{width:375,height:760,deviceScaleFactor:1,mobile:false});
    await step(3);await press('KeyB');await click(tile);await screenshot('inventory-narrow');await context(tile,true);
    assert.equal(await menuOpen(),true);assert.equal(await count(),2);assert.equal((await stats()).active,0);
    assert.equal(await evaluate(`(()=>{const r=document.querySelector('#inventory-context-menu').getBoundingClientRect();
      return r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;})()`),true);
    await screenshot('context-menu-narrow');await click('#inventory-context-use');await step(1);
    assert.equal(await count(),1);assert.equal((await stats()).active,1);
    assert.equal(await evaluate(`(()=>{const r=document.querySelector('#flame-chip').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<innerHeight;})()`),true);
    await screenshot('active-narrow');
    await evaluate('G.Game.player.hp=0;G.Game.onPlayerDeath();G.Game.render(1/60)');assert.equal((await stats()).active,0);
    assert.equal(await evaluate('document.querySelector("#flame-chip").classList.contains("hidden")'),true);
    pass('The use menu and countdown fit a narrow viewport, and death clears the entire effect');
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks,off,on,initialStats:active,
      follow:{walking,running,stopping},fadeAlpha:fade},null,2));
    console.log('VERIFIED '+checks.length+' bottled flame browser groups');
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill(); await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase()); assert.match(path.basename(resolved), /^abyss-flame-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
