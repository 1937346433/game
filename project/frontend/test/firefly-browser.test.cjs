'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const output = path.resolve(__dirname, '../../../.tmp-verify/fireflies');
const tile = '#inventory-grid [data-item-id="bottled-fireflies"]';

async function main() {
  const edge = process.env.EDGE_PATH || [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  ].find(fs.existsSync);
  assert.ok(edge, 'Set EDGE_PATH to an Edge executable');
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-fireflies-'));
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
  const count = () => evaluate('G.Story.flag("ch1_瓶装萤火虫")||0');
  const stats = () => evaluate('G.Fireflies.stats(G.Game)');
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
    await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.save&&G.Fireflies&&G.Inventory.use');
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
    await load(); fs.mkdirSync(output, { recursive: true });
    await evaluate(`G.Story.load({story:{flags:{ch1_引火用品已取:1},seen:{'hall.awake':1}}});
      G.Game.startStory('ch1.hall');G.Game.enemies=[];
      const chest=G.Game.world.markers['萤火虫匣'];const p=G.Game.world.resolveCircle(chest.x,chest.y+40,G.Game.player.r);
      G.Game.player.x=p.x;G.Game.player.y=p.y;G.Render3D.snap(p.x,p.y);G.Input.clear();`);
    await step(3); await press('KeyE');
    assert.equal(await count(), 3, 'actual E interaction supplies three bottles to an existing save');
    assert.equal(await evaluate('G.Story.flag("ch1_萤火虫已取")'), 1);
    await evaluate('G.Story.stop(G.Game);G.Input.clear();G.Game.hideItemGet()'); await step(3); await press('KeyE');
    assert.equal(await count(), 3, 'the supply chest cannot be farmed');
    await evaluate('G.Story.stop(G.Game);G.Input.clear()');
    assert.equal(await evaluate('G.Save.read().story.flags.ch1_瓶装萤火虫'), 3);
    pass('The real storage-room chest supplies three bottles once, including old fire-supply saves');

    await press('KeyB'); assert.equal(await evaluate('G.Game.state'), 'inventory');
    assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(tile)}).length`), 1);
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(tile + ' .inventory-quantity')}).textContent`), '3');
    assert.deepEqual(await evaluate(`(()=>{const c=document.querySelector(${JSON.stringify(tile + ' canvas')});return [c.width,c.height];})()`), [48, 64]);
    assert.match(await evaluate('document.querySelector("#inventory-note").textContent'), /9.*1 格/);
    await click(tile); assert.equal(await count(), 3); assert.equal((await stats()).active, 0);
    await context(); assert.equal(await menuOpen(), true); assert.equal(await count(), 3);
    assert.equal(await evaluate('document.querySelector("#inventory-context-use").textContent'), '使用');
    await screenshot('context-menu');
    await press('Escape'); assert.equal(await menuOpen(), false); assert.equal(await evaluate('G.Game.state'), 'inventory');
    await context('#inventory-grid [data-cell="39"]'); assert.equal(await menuOpen(), false);
    await evaluate(`document.querySelector(${JSON.stringify(tile)}).focus()`); await press('F10', 8);
    assert.equal(await menuOpen(), true); await press('Escape');
    assert.equal(await count(), 3); assert.equal(await evaluate('document.querySelectorAll("#inventory-context-menu").length'), 1);
    assert.equal(await evaluate('document.querySelector("#item-choice-picker #inventory-context-menu")'), null);
    pass('Inventory shows one stack and bottle art; right-click and keyboard menus cancel without consumption');

    await command('Emulation.setDeviceMetricsOverride', { width: 375, height: 760, deviceScaleFactor: 1, mobile: false });
    await evaluate('G.Game.resize()'); await context(tile, true);
    assert.equal(await evaluate(`(()=>{const r=document.querySelector('#inventory-context-menu').getBoundingClientRect();
      return r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;})()`), true);
    await screenshot('context-menu-narrow'); await press('Escape'); await press('KeyB');
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    pass('The context menu stays inside a narrow viewport even when opened at its bottom-right edge');

    await evaluate(`G.Map.define('firefly.study',{name:'萤火虫微光验证',spawn:[11,10],showExit:false,light:.65,
      tiles:Array.from({length:18},(_,y)=>y===0||y===17?'########################':'#AAAAAAAAAAAAAAAAAAAAAA#')});
      const originalEmitters=G.Render3D.emitters;
      G.Render3D.emitters=world=>world.mapId==='firefly.study'?[]:originalEmitters(world);
      const originalDrawFireflies=G.Views.effects.drawFireflies;
      G.Views.effects.drawFireflies=items=>{const before=G.Render3D.stats().haloQueued;
        originalDrawFireflies(items);window.fireflyDrawCount=items.length;
        window.fireflyHaloCount=G.Render3D.stats().haloQueued-before;};
      G.Game.loadMap('firefly.study',{fullHp:true});G.Game.state='playing';G.Game.enemies=[];G.Game.bullets=[];G.Game.pickups=[];
      G.Game.hideItemGet();G.Camera.shake=0;G.Input.clear();G.Render3D.setQuality('fine');G.Game.resize();
      G.Render3D.snap(G.Game.player.x,G.Game.player.y);for(let i=0;i<30;i++)G.Game.render(1/60);
      window.fireflyProbe=()=>{const p=G.Game.player;G.Lights.accum(p.x+24,p.y,.6,0,0,1);
        return {r:G.Lights.r,g:G.Lights.g,b:G.Lights.b,count:G.Lights.activeCount()};};
      window.fireflyFloor=()=>{const p=G.Game.player,c=G.Game.canvas;let total=0,samples=0;
        for(const offset of [[32,12],[-32,12],[24,28],[-24,28]]){
          const point=G.Render3D.project(p.x+offset[0],p.y+offset[1],.6);
          const data=G.Game.ctx.getImageData(Math.round(point.x*c.width/G.Render3D.SW)-2,
            Math.round(point.y*c.height/G.Render3D.SH)-2,4,4).data;
          for(let i=0;i<data.length;i+=4){total+=data[i]+data[i+1]+data[i+2];samples+=3;}}
        return total/samples;};
      window.fireflyRenderSample=()=>{
        for(let i=0;i<20;i++)G.Game.render(1/60);
        const times=[];for(let i=0;i<120;i++){const t=performance.now();G.Game.render(1/60);times.push(performance.now()-t);}
        times.sort((a,b)=>a-b);return {medianMs:times[60],p95Ms:times[114],quality:G.Render3D.quality().level,
          lights:G.Lights.activeCount(),fireflies:G.Fireflies.items(G.Game).length};};
      window.captureFireflyPixels=()=>{const p=G.Render3D.project(G.Game.player.x,G.Game.player.y,16),c=G.Game.canvas;
        return G.Game.ctx.getImageData(Math.round(p.x*c.width/G.Render3D.SW)-120,
          Math.round(p.y*c.height/G.Render3D.SH)-120,240,240).data;};`);
    const unlitSample = await evaluate(`(()=>{G.Game.render(1/60);
      window.unlitFireflyPixels=captureFireflyPixels();
      return {floor:fireflyFloor(),light:fireflyProbe()};})()`);
    assert.equal(unlitSample.light.count, 0);
    const floorOff = unlitSample.floor;
    assert.ok(floorOff > 0, 'the unlit floor sample comes from a rendered frame, not an empty resized canvas');
    const performanceOff = await evaluate('fireflyRenderSample()');
    await press('KeyB'); await context();
    await evaluate('document.querySelector("#inventory-context-use").click();document.querySelector("#inventory-context-use").click();G.Game.render(1/60)');
    assert.equal(await evaluate('G.Game.state'), 'playing'); assert.equal(await count(), 2);
    let active = await stats(); assert.equal(active.active, 5); assert.equal(active.remaining, 60);
    assert.equal(active.duration, 60); assert.equal(active.radius, 32); assert.equal(active.lightRadius, 64);
    const litSample = await evaluate(`(()=>{G.Game.render(1/60);
      return {floor:fireflyFloor(),light:fireflyProbe()};})()`);
    const light = litSample.light; assert.equal(light.count, 5);
    const floorOn = litSample.floor;
    assert.ok(floorOn > floorOff + .1 && floorOn - floorOff < 12 && floorOn < 45,
      'real floor pixels receive a small lift rather than broad bright illumination: '+floorOff+' -> '+floorOn);
    assert.equal(await evaluate('fireflyDrawCount'), 5);
    assert.ok(light.r > 0 && light.g > 0 && light.g < .09, 'five emitters add restrained actual light');
    assert.equal(await evaluate(`G.Fireflies.items(G.Game).every(f=>
      Math.hypot(f.x-G.Game.player.x,f.y-G.Game.player.y)<=32&&f.z>=12&&f.z<=26&&f.k>0&&f.k<=.018&&f.R===64)`), true);
    assert.ok(await evaluate(`(()=>{G.Game.render(1/60);const now=captureFireflyPixels();let brighter=0;
      for(let i=0;i<now.length;i+=4)if(now[i]+now[i+1]+now[i+2]>unlitFireflyPixels[i]+unlitFireflyPixels[i+1]+unlitFireflyPixels[i+2]+3)brighter++;
      return brighter;})()`) > 50, 'the visible swarm and its weak light affect the actual canvas');
    await screenshot('active');
    const performanceOn = await evaluate('fireflyRenderSample()');
    pass('Using one bottle closes inventory, consumes exactly one and renders five tightly bounded weak lights');

    await press('KeyB'); const inventoryTime = (await stats()).remaining;
    await context(); assert.equal(await evaluate('document.querySelector("#inventory-context-use").disabled'), true);
    assert.match(await evaluate('document.querySelector("#inventory-context-status").textContent'), /仍在飞舞/);
    assert.equal(await evaluate('G.Inventory.use(G.Game,"bottled-fireflies")'), false);
    await step(120, .05); assert.equal((await stats()).remaining, inventoryTime); assert.equal(await count(), 2);
    await press('KeyB');
    await evaluate('G.Game.pause()'); const pausedTime = (await stats()).remaining;
    await step(120, .05); assert.equal((await stats()).remaining, pausedTime); await evaluate('G.Game.resume()');
    await evaluate(`G.Story.start({id:'firefly.pause',once:false,cmds:[{t:'say',text:'微光计时暂停'}]},G.Game)`);
    const storyTime = (await stats()).remaining; await step(120, .05); assert.equal((await stats()).remaining, storyTime);
    await evaluate('G.Story.stop(G.Game);G.Input.clear()');
    pass('Repeated use is disabled without cost, and inventory, pause and dialogue freeze the lifetime');

    const beforeMove = await evaluate('G.Fireflies.items(G.Game).map(f=>[f.x,f.y,f.z])');
    await evaluate('G.Game.player.x+=48;G.Game.player.y+=16'); await step(10);
    const afterMove = await evaluate('G.Fireflies.items(G.Game).map(f=>[f.x,f.y,f.z])');
    assert.notDeepEqual(afterMove, beforeMove);
    assert.equal(await evaluate('G.Fireflies.items(G.Game).every(f=>Math.hypot(f.x-G.Game.player.x,f.y-G.Game.player.y)<=64)'), true);
    await step(60);
    assert.equal(await evaluate('G.Fireflies.items(G.Game).every(f=>Math.hypot(f.x-G.Game.player.x,f.y-G.Game.player.y)<=32)'), true);
    await evaluate(`while(G.Fireflies.remaining(G.Game)>3.01){G.Game.update(Math.min(.05,G.Fireflies.remaining(G.Game)-3));G.Input.endFrame();}
      G.Game.render(1/60);`);
    const fullGain = await evaluate('G.Fireflies.items(G.Game).reduce((s,f)=>s+f.k,0)');
    await step(30, .05); const fade = await stats();
    const fadedGain = await evaluate('G.Fireflies.items(G.Game).reduce((s,f)=>s+f.k,0)');
    assert.equal(fade.active, 5); assert.ok(fade.remaining > 1.45 && fade.remaining < 1.55);
    assert.ok(fadedGain < fullGain * .8, 'the final three seconds fade the actual light strength');
    await evaluate('G.Game.update(G.Fireflies.remaining(G.Game));G.Input.endFrame();G.Game.render(1/60)');
    assert.equal((await stats()).active, 0); assert.equal((await stats()).remaining, 0);
    assert.deepEqual(await evaluate('fireflyProbe()'), { r: 0, g: 0, b: 0, count: 0 });
    assert.equal(await evaluate('fireflyDrawCount'), 0);
    assert.equal(await evaluate('fireflyHaloCount'), 0, 'no firefly halo is submitted after expiry');
    await evaluate('document.querySelector("#toast").classList.remove("show")');
    await screenshot('expired'); assert.equal(await count(), 2);
    pass('The swarm follows movement, fades over its final three seconds and removes particles and light together at 60 seconds');

    await load(); await evaluate('G.Game.startStory("ch1.hall");G.Game.enemies=[];G.Story.stop(G.Game);G.Input.clear()'); await step(2);
    assert.equal(await count(), 2); assert.equal((await stats()).active, 0);
    await press('KeyB'); await evaluate(`document.querySelector(${JSON.stringify(tile)}).focus()`); await press('ContextMenu');
    assert.equal(await menuOpen(), true); await press('Enter'); assert.equal(await count(), 1); assert.equal((await stats()).active, 5);
    const beforeMapChange = (await stats()).remaining;
    await evaluate('G.Game.loadMap("ch1.cellar",{fullHp:true});G.Game.enemies=[];G.Game.render(1/60)');
    assert.equal((await stats()).active, 5); assert.equal((await stats()).remaining, beforeMapChange);
    await step(2);await evaluate('G.Story.stop(G.Game);G.Input.clear();G.Game.state="playing"');
    await evaluate('G.Fireflies.update(G.Game,G.Fireflies.remaining(G.Game));G.Game.render(1/60)');
    assert.equal((await stats()).active, 0);
    await press('KeyB'); assert.equal(await evaluate('G.Game.state'),'inventory');
    await context(); await click('#inventory-context-use');
    assert.equal(await count(), 0); assert.equal((await stats()).active, 5);
    await evaluate('G.Game.toMenu();G.Game.render(1/60)'); assert.equal((await stats()).active, 0);
    await load(); assert.equal(await count(), 0); assert.equal((await stats()).active, 0);
    assert.equal(await evaluate('G.Inventory.owned().some(i=>i.id==="bottled-fireflies")'), false);
    pass('Maps retain the swarm and its deadline; keyboard use works, while reload and menu clear temporary effects');

    assert.deepEqual(errors, [], 'no browser exceptions');
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ checks, floorPixels:{off:floorOff,on:floorOn},
      renderPerformance:{off:performanceOff,on:performanceOn},initialLight: light, initialStats: active,
      fade: { remaining: fade.remaining, fullGain, fadedGain } }, null, 2));
    console.log('VERIFIED ' + checks.length + ' firefly browser groups');
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill(); await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase()); assert.match(path.basename(resolved), /^abyss-fireflies-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
