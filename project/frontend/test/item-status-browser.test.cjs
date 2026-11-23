'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const output = path.resolve(__dirname, '../../../.tmp-verify/item-status');
function near(a, b, message) { assert.ok(Math.abs(a - b) < .01, message + ': ' + a + ' / ' + b); }

async function main() {
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge, 'Edge is available');
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-item-status-'));
  fs.mkdirSync(output, { recursive: true });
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
    for (let i = 0; i < 150; i++) { if (await evaluate(expression)) return; await delay(40); }
    throw Error('Timed out: ' + expression);
  }
  function pass(message) { checks.push(message); console.log('PASS ' + message); }
  async function shot(name) {
    const result = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(output, name + '.png'), Buffer.from(result.data, 'base64'));
    if (/^(full|half|quarter)-1280$/.test(name)) {
      const detail = await command('Page.captureScreenshot', { format: 'png', clip: {x:856,y:8,width:416,height:60,scale:2} });
      fs.writeFileSync(path.join(output, name + '-detail.png'), Buffer.from(detail.data, 'base64'));
    }
  }
  const read = () => evaluate('statusRead()');
  async function assertTimes(bugs, flame) {
    const state = await read();
    for (const [name, expected, duration] of [['bugs', bugs, 60], ['flame', flame, 120]]) {
      near(state[name].remaining, expected, name + ' true remaining');
      near(state[name].cut, (1 - expected / duration) * 100, name + ' top-to-bottom mask');
      assert.equal(state[name].hidden, expected <= 0);
      assert.equal(state[name].now, Math.ceil(expected));
    }
    return state;
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort'); let port;
    for (let i = 0; i < 150; i++) {
      try { port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]); if (port) break; }
      catch (error) { if (!['ENOENT', 'EBUSY', 'EACCES'].includes(error.code)) throw error; }
      await delay(50);
    }
    assert.ok(port, 'Edge publishes its debugger port');
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      const item = pending.get(data.id); if (!item) return;
      pending.delete(data.id); clearTimeout(item.timer);
      if (data.error) item.reject(Error(data.error.message)); else item.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await command('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/index.html' });
    await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.save&&G.ItemStatus');
    await evaluate(`G.Story.clear();G.Game.startStory('ch1.courtyard');G.Story.stop(G.Game);G.Input.clear();
      G.Render3D.setQuality('fine');G.SceneTitle.clear();
      window.statusRead=()=>{G.ItemStatus.render(G.Game);const read=(id,effect)=>{const el=document.getElementById(id);
        return {remaining:effect.remaining(G.Game),hidden:el.classList.contains('hidden'),
          cut:parseFloat(getComputedStyle(el.querySelector('.item-status-fill')).clipPath.slice(6)),now:Number(el.getAttribute('aria-valuenow')),
          label:el.getAttribute('aria-label'),time:el.querySelector('.item-status-time').textContent};};
        return {bugs:read('firefly-chip',G.Fireflies),flame:read('flame-chip',G.BottledFlame)};};
      window.statusLayout=()=>{const rect=el=>{const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
        const map=document.querySelector('#hud-location .chip:not(.hidden)');
        return {app:rect(document.getElementById('app')),health:rect(document.getElementById('hud-health')),map:rect(map),
          bugs:rect(document.getElementById('firefly-chip')),flame:rect(document.getElementById('flame-chip')),
          text:map.querySelector('b').textContent,icons:Array.from(document.querySelectorAll('.item-status-disc canvas')).map(rect),
          round:getComputedStyle(document.querySelector('.item-status-disc')).borderRadius,
          run:Array.from(document.querySelectorAll('#hud-run .chip:not(.hidden)')).map(rect)};};`);
    await assertTimes(0, 0);
    assert.equal(await evaluate('document.getElementById("item-status").classList.contains("hidden")'), true);
    await evaluate(`G.Story.setFlag('ch1_瓶装萤火虫',1);G.Story.setFlag('ch1_瓶装火焰',1);
      G.Inventory.open(G.Game);if(!G.Inventory.use(G.Game,'bottled-fireflies'))throw Error('firefly use failed');
      G.Inventory.open(G.Game);if(!G.Inventory.use(G.Game,'bottled-flame'))throw Error('flame use failed');G.Game.render(0);`);
    await assertTimes(60, 120);
    assert.deepEqual(await evaluate('[G.Story.flag("ch1_瓶装萤火虫"),G.Story.flag("ch1_瓶装火焰")]'), [0, 0]);
    assert.equal(await evaluate(`['firefly-bottle','flame-bottle'].every((name,i)=>{
      const nodes=document.querySelectorAll('.item-status-badge')[i].querySelectorAll('canvas'),url=G.Inventory.icon(name).toDataURL();
      return nodes.length===2&&Array.from(nodes).every(c=>c.toDataURL()===url);})`), true);
    await shot('full-1280');
    pass('both inventory effects show their shared icons even after the last bottle is consumed');

    await evaluate('G.Fireflies.update(G.Game,30);G.BottledFlame.update(G.Game,60);G.Game.render(0);');
    await assertTimes(30, 60);
    await shot('half-1280');
    for (const state of ['paused', 'inventory', 'story', 'item-choice']) {
      await evaluate(`G.Game.state=${JSON.stringify(state)};G.Fireflies.update(G.Game,10);G.BottledFlame.update(G.Game,10);
        for(let i=0;i<20;i++)G.ItemStatus.render(G.Game);`);
      await assertTimes(30, 60);
    }
    await evaluate(`G.Game.state='playing';Object.defineProperty(document,'hidden',{configurable:true,value:true});G.Game.update(10);`);
    await assertTimes(30, 60); await evaluate('delete document.hidden;');
    pass('half-height masks freeze with pauses, inventory, dialogue, item selection and hidden pages');

    await evaluate('G.Game.pause();G.Game.render(0);'); await shot('paused-1280');
    await evaluate('G.Game.resume();G.Input.clear();G.Game.persist();window.statusHeld=G.Game.save.sessions.story;');
    assert.deepEqual(await evaluate('[statusHeld.effects.fireflies,statusHeld.effects.flame]'), [30, 60]);
    await evaluate('G.Game.toMenu();G.Game.render(0);'); await assertTimes(0, 0);
    assert.equal(await evaluate('G.Game.continueSession("story",false)'), true);
    await evaluate('G.SceneTitle.clear();G.Game.render(0);'); await assertTimes(30, 60);
    pass('returning to the menu clears the HUD; continuing restores exact remaining proportions');

    for (const [width, height, dpr] of [[1920,1080,1],[1280,720,1],[960,540,2],[800,450,1],[568,320,1],[375,667,2],[320,568,1]]) {
      await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
      let previous;
      for (const scene of ['ch1.hall', 'ch1.cellar', 'ch1.courtyard', 'endless', 'long-name']) {
        await evaluate(`G.Game.loadMap('ch1.courtyard');G.Game.world.mapName=G.Map.get('ch1.courtyard').name;G.Story.stop(G.Game);G.Input.clear();
          ${scene === 'endless' ? 'G.Game.loadFloor(2,G.Game.player.hp);G.Game.enemies=[];' :
            scene === 'long-name' ? "G.Game.world.mapName='旧宅 · 雨后庭院北侧回廊与废弃温室入口';G.Game.syncHudMode();" :
            'G.Game.loadMap(' + JSON.stringify(scene) + ');'}
          G.SceneTitle.clear();G.Game.resize();G.Game.render(0);`);
        await assertTimes(30, 60);
        const layout = await evaluate('statusLayout()');
        assert.equal(layout.round, '50%');
        for (const key of ['map', 'bugs', 'flame']) {
          const r = layout[key], a = layout.app;
          assert.ok(r.left >= a.left && r.right <= a.right && r.top >= a.top && r.bottom <= a.bottom, scene + '/' + width + ' ' + key + ' inside game');
          assert.ok(r.left >= layout.health.right + 4, 'status row separated from health');
        }
        assert.ok(layout.app.right - layout.map.right <= 20, 'scene tag anchored at upper right');
        assert.ok(layout.map.top - layout.app.top <= 24, 'scene name stays on top row');
        assert.ok(layout.health.left - layout.app.left <= 20, 'health anchored at upper left');
        assert.ok(layout.flame.left >= layout.bugs.right + 4 && layout.map.left >= layout.flame.right + 4, 'badges stay to the left of the scene tag without overlap');
        for (const key of ['bugs', 'flame']) {
          near(layout[key].width, layout[key].height, 'round badge');
          assert.ok(layout[key].width >= 32 && layout[key].width <= 42, 'readable bounded badge size');
          near(layout[key].top + layout[key].height / 2, layout.map.top + layout.map.height / 2, 'same row');
        }
        if (scene !== 'endless') {
          if (previous) { near(layout.bugs.left, previous.bugs.left, 'scene switch preserves x'); near(layout.bugs.top, previous.bugs.top, 'scene switch preserves y'); }
          previous = layout;
        }
        for (const r of layout.run) assert.ok(r.right <= layout.app.right && r.bottom <= layout.app.bottom, 'dungeon statistics fit');
        layouts.push({width,height,dpr,scene,...layout});
        if (scene === 'ch1.courtyard') await shot('courtyard-' + width + '-dpr' + dpr);
      }
    }
    pass('35 layouts retain round badges beside the scene name at 320–1920 px and DPR 1/2, including long names and dungeons');

    await command('Emulation.setDeviceMetricsOverride', { width:1280,height:720,deviceScaleFactor:1,mobile:false });
    await evaluate('G.Game.loadMap("ch1.courtyard");G.SceneTitle.clear();G.Game.resize();G.Input.clear();');
    let iconBounds;
    for (const quality of ['fine','balanced','performance']) {
      await evaluate(`G.Render3D.setQuality(${JSON.stringify(quality)});G.Game.render(0);`);
      const next = await evaluate('statusLayout()');
      if (iconBounds) assert.deepEqual(next, iconBounds, 'render resolution never scales HUD');
      iconBounds = next;
    }
    await evaluate(`G.Game.travelDoor('ch1.hall');`);
    for (let i=0;i<32&&await evaluate('!!G.Game.doorTransition');i++) {
      await evaluate('G.Game.update(.05);G.Input.endFrame();G.Game.render(0);'); await assertTimes(30,60);
    }
    assert.equal(await evaluate('G.Game.world.mapId'), 'ch1.hall');
    pass('quality changes and door transitions preserve badge geometry and effect deadlines');

    await evaluate('G.Fireflies.update(G.Game,15);G.BottledFlame.update(G.Game,30);G.Game.render(0);');
    await assertTimes(15,30); await shot('quarter-1280');
    await command('Emulation.setEmulatedMedia', { features:[{name:'prefers-reduced-motion',value:'reduce'}] });
    await assertTimes(15,30);
    await evaluate('G.Fireflies.update(G.Game,15);G.BottledFlame.update(G.Game,15);G.Game.render(0);');
    await assertTimes(0,15);
    assert.equal(await evaluate('document.getElementById("item-status").classList.contains("hidden")'),false);
    await evaluate('G.BottledFlame.update(G.Game,15);G.Game.render(0);'); await assertTimes(0,0);
    assert.equal(await evaluate('document.getElementById("item-status").classList.contains("hidden")'),true);
    await evaluate('G.Fireflies.start(G.Game);G.BottledFlame.start(G.Game);G.Game.player.hp=0;G.Game.onPlayerDeath();G.Game.render(0);');
    await assertTimes(0,0);
    pass('quarter masks, reduced motion, independent expiry and death clear the correct statuses');
    assert.equal(await evaluate('document.getElementById("errlog").hidden'), true);
    // Editor relocates this existing builtin as a unit; badges must move with the label.
    await command('Page.navigate', {url:'http://127.0.0.1:'+server.address().port+'/editor.html'});
    await wait('window.AbyssEditor&&AbyssEditor.getProject()&&document.getElementById("bridge-status").textContent.includes("已同步")');
    const editorCheck = await evaluate(`(()=>{const frame=document.querySelector('iframe'),w=frame.contentWindow;
      return {ready:!!w.G.ItemStatus,inside:w.document.getElementById('hud-location').contains(w.document.getElementById('item-status')),
        hidden:w.document.getElementById('item-status').classList.contains('hidden'),errorHidden:w.document.getElementById('errlog').hidden};})()`);
    assert.deepEqual(editorCheck,{ready:true,inside:true,hidden:true,errorHidden:true});
    pass('editor preview keeps the status group inside the movable scene-label builtin and hides effects while editing');
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks,layouts},null,2));
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(()=>{}); ws.close(); }
    if(child.exitCode===null)child.kill(); await Promise.race([exited,delay(1000)]);
    await new Promise(resolve=>server.close(resolve));
    const resolved=fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(),temp.toLowerCase());assert.match(path.basename(resolved),/^abyss-item-status-/);
    fs.rmSync(resolved,{recursive:true,force:true,maxRetries:4,retryDelay:150});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
