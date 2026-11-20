'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge, 'Set EDGE_PATH to an Edge executable');
  const temp = fs.realpathSync(os.tmpdir());
  const profile = fs.mkdtempSync(path.join(temp, 'abyss-puzzle-test-'));
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = process.argv.includes('--file') ? pathToFileURL(path.join(__dirname, 'puzzle-lab.html')).href :
    'http://127.0.0.1:' + server.address().port + '/test/puzzle-lab.html';
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const pending = new Map(), exceptions = [];
  let ws, sequence = 0, checks = 0;
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 15000);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const reply = await command('Runtime.evaluate', { expression, returnByValue: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
    return reply.result.value;
  }
  async function wait(expression) {
    for (let attempt = 0; attempt < 100; attempt++) { if (await evaluate(expression)) return; await delay(50); }
    throw new Error('Page condition timed out: ' + expression + '; ' + exceptions.join('\n'));
  }
  async function includes(selector, expected) {
    const actual = await evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent`);
    assert.ok(actual.includes(expected), `${selector}: expected ${expected}, found ${actual}`);
  }
  const click = async selector => { await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await evaluate('step(1)'); };
  async function choice(label) {
    const selected = await evaluate(`(() => { const button=Array.from(document.querySelectorAll('#dlg-choices button')).find(b=>b.textContent.includes(${JSON.stringify(label)})); if(!button)return false; button.click(); return true; })()`);
    assert.ok(selected, 'Missing choice: ' + label); await evaluate('step(1)');
  }
  async function closePanel() {
    await press('Escape');
    await wait('G.Game.state === "playing"');
  }
  async function press(code, frames = 1) {
    const special = {Escape:['Escape',27], Enter:['Enter',13], ShiftLeft:['Shift',16]};
    const ascii = code.slice(3);
    const key = special[code] || [ascii.toLowerCase(),ascii.charCodeAt(0)];
    const event = {code,key:key[0],windowsVirtualKeyCode:key[1]};
    await command('Input.dispatchKeyEvent', { ...event, type: 'rawKeyDown' });
    await evaluate(`step(${frames})`);
    await command('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
    await evaluate('step(1)');
  }
  async function load(method = 'Page.navigate') {
    await command(method, method === 'Page.navigate' ? { url } : {});
    await wait('window.G && G.Game && G.Game.mode && G.Game.world && G.Game.state === "playing"');
    await evaluate('step(1)');
  }
  const pose = () => evaluate('({x:G.Game.player.x, y:G.Game.player.y, dirX:G.Game.player.dirX, dirY:G.Game.player.dirY})');
  const lamp = () => evaluate('G.Game.world.props.find(p => p.label === "供电灯").lit');
  const lampBrightness = () => evaluate(`(() => {
    const lamp=G.Game.world.props.find(p=>p.label==="供电灯"), point=G.Render3D.project(lamp.x,lamp.y,45);
    const pixels=G.Game.ctx.getImageData(Math.round(point.x*G.Game.canvas.width/320)-6,Math.round(point.y*G.Game.canvas.height/180)-6,12,12).data;
    let total=0; for(let i=0;i<pixels.length;i+=4) total+=pixels[i]+pixels[i+1]+pixels[i+2]; return total;
  })()`);
  const autoKey = 'abyss.puzzle-lab.v1', manualKey = 'abyss.puzzle-lab.checkpoint.v1';
  function passed(message) { console.log('PASS ' + (++checks) + ' ' + message); }
  async function screenshot(name) {
    if (!process.argv.includes('--screenshots') && !process.argv.includes('--art-screenshots')) return;
    const directory = path.resolve(__dirname, '../../../.tmp-verify/' +
      (process.argv.includes('--art-screenshots') ? 'painted-style' : 'interaction-hints'));
    fs.mkdirSync(directory, { recursive: true });
    await delay(260); // CSS and portrait image transitions use real time, unlike the game loop.
    await evaluate('G.Game.render(1/60)');
    const shot = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(directory, name + '.png'), Buffer.from(shot.data, 'base64'));
  }
  async function focusedHint(label) {
    assert.equal(await evaluate('document.querySelectorAll(".interaction-marker.is-focused").length'), 1);
    assert.equal(await evaluate('document.querySelector(".interaction-marker.is-focused .interaction-key").textContent'), 'E');
    assert.equal(await evaluate('document.querySelector(".interaction-marker.is-focused").dataset.markerId === document.querySelector("#prompt").dataset.target'), true);
    await includes('#prompt-label', label);
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let attempt = 0; attempt < 100 && !fs.existsSync(portFile); attempt++) await delay(100);
    assert.ok(fs.existsSync(portFile), 'Edge did not open its debugging port');
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') exceptions.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      const call = pending.get(data.id);
      if (!call) return;
      pending.delete(data.id); clearTimeout(call.timer);
      if (data.error) call.reject(new Error(data.error.message)); else call.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    const frames = await command('Page.addScriptToEvaluateOnNewDocument', { source: 'let nextFrame; window.requestAnimationFrame=callback=>{nextFrame=callback;}; window.step=count=>{while(count--) nextFrame((window.G?.Game?.lastTs || performance.now())+1000/60);};' });

    await command('Emulation.setDeviceMetricsOverride', { width:1280, height:720, deviceScaleFactor:1, mobile:false });
    await load();
    await evaluate('step(40)');
    assert.equal(await evaluate('G.Lights.playerLight() === null && !G.Lights.gloomOn()'), true);
    assert.ok(await evaluate('document.querySelectorAll(".interaction-marker").length') >= 2);
    assert.equal(await evaluate('document.querySelectorAll(".interaction-marker.is-focused").length'), 0);
    await screenshot('discovery');
    const normalSaveBefore = await evaluate('localStorage.getItem(G.Save.KEY)');
    assert.equal(await evaluate('G.Game.mode === G.PlayMode'), true);
    assert.equal(await evaluate('location.pathname.endsWith("/index.html")'), true);
    assert.equal(await evaluate('document.querySelectorAll("dialog").length'), 0);
    assert.equal(await evaluate('document.querySelectorAll("#stage").length'), 1);
    assert.deepEqual(await evaluate('G.Map.errors()'), []);
    const sharedStyles = await evaluate('Array.from(document.styleSheets).map(s=>s.href && new URL(s.href).pathname).filter(Boolean)');
    assert.equal(await evaluate('G.Game.player.speed'), 190);
    await press('KeyW', 90);
    await includes('#prompt', '检查机关门');
    await focusedHint('检查机关门');
    await screenshot('focused');
    assert.ok(await evaluate('G.Views.effects.markerStats().active') > 0);
    await press('KeyE'); await evaluate('step(180)');
    assert.equal(await evaluate('document.querySelector("#interaction-hints").classList.contains("hidden") && document.querySelector("#prompt").classList.contains("hidden")'), true);
    await includes('#dlg-text', '电源未接通');
    await screenshot('dialogue');
    const frozenPose = await pose();
    await press('KeyS', 15);
    assert.deepEqual(await pose(), frozenPose);
    await closePanel();
    await press('KeyS', 25); await press('KeyA', 20); await press('KeyE');
    await evaluate('step(180)'); await includes('#dlg-text', '481'); await closePanel();
    await evaluate('step(15)'); await focusedHint('查看便签'); await includes('#prompt-status', '已阅读');
    await press('KeyD', 50); await press('KeyW', 9); await press('KeyE');
    await includes('#map-text', '器材间');
    await press('KeyN'); await choice('桌上的便签'); await evaluate('step(180)');
    await includes('#dlg-text', '481'); await closePanel();
    passed('The test launcher uses the actual Game, HUD, Story typewriter and interaction particles');

    await press('Escape'); await click('#lab-tools'); await choice('切换低照明'); await closePanel();
    await press('Escape'); await click('#save-checkpoint');
    const savedPose = await pose();
    const checkpoint = await evaluate(`localStorage.getItem('${manualKey}')`);
    await includes('#checkpoint-info', '器材间');
    await click('#btn-resume');
    await press('KeyW', 13); await press('KeyE');
    await includes('#loot-popup-name', '铜钥匙');
    assert.equal(await evaluate('document.querySelector("#loot-popup").classList.contains("show")'), true);
    await evaluate('step(2)'); await includes('#prompt-status', '已取走');
    await press('KeyB');
    await includes('#inventory-name', '铜钥匙');
    assert.equal(await evaluate('document.querySelectorAll(".inventory-item").length'), 1);
    assert.ok(await evaluate('document.querySelector("#inventory-art canvas") !== null'));
    await screenshot('inventory');
    const inventoryPose = await pose();
    await press('KeyS', 15); assert.deepEqual(await pose(), inventoryPose);
    await closePanel();
    await press('KeyA', 20); await focusedHint('操作供电开关'); await screenshot('low-light'); await press('KeyE');
    await includes('#dlg-text', '供电：已切断');
    const darkCount = await evaluate('G.Lights.activeCount()');
    const darkLamp = await lampBrightness();
    await choice('接通电源'); await evaluate('step(1)');
    assert.equal(await lamp(), true);
    assert.ok(await evaluate('G.Lights.activeCount()') > darkCount);
    assert.ok(await lampBrightness() > darkLamp);
    await choice('切断电源'); await evaluate('step(1)');
    assert.equal(await lamp(), false);
    await choice('接通电源'); await closePanel();
    await press('KeyD', 20); await press('KeyS', 20); await press('KeyE');
    await includes('#map-text', '测试房');
    assert.equal(await lamp(), true);
    await press('KeyA', 20); await press('KeyW', 15); await press('KeyE');
    await choice('使用铜钥匙');
    await evaluate('document.querySelector("#dlg-input").value="111"');
    await choice('尝试开门'); await includes('#dlg-text', '密码不正确');
    const inputPose = await pose();
    await press('KeyW', 10); assert.deepEqual(await pose(), inputPose);
    await evaluate('document.querySelector("#dlg-input").value="481"');
    await press('Enter');
    await includes('#toast', '机关门已打开');
    await press('KeyW', 26); await includes('#toast', '抵达测试终点');
    passed('The native loot popup, grid inventory and dialogue choices complete the power/key/password puzzle');

    await press('Escape'); await click('#load-checkpoint'); await evaluate('step(1)');
    await includes('#map-text', '器材间');
    assert.deepEqual(await pose(), savedPose);
    assert.equal(await lamp(), false);
    assert.equal(await evaluate('G.Game.mode.snapshot().lowLight'), true);
    assert.equal(await evaluate('G.Lights.playerLight() === null && !G.Lights.gloomOn()'), true);
    await press('KeyB'); await includes('#inventory-name', '还没有物品'); await closePanel();
    await press('KeyN'); await choice('桌上的便签'); await evaluate('step(180)');
    await includes('#dlg-text', '481'); await closePanel();
    const rolledBack = await evaluate(`JSON.parse(localStorage.getItem('${autoKey}')).snapshot`);
    assert.deepEqual(rolledBack.solved, []);
    assert.equal(rolledBack.switches.power, false);
    assert.equal(rolledBack.completed, false);
    await press('KeyS', 7); await press('KeyE');
    await includes('#map-text', '测试房');
    assert.equal(await evaluate('G.Game.world.props.find(p => p.label === "机关门").solidNow'), true);
    passed('Native pause-menu checkpoints restore room, position, inventory, gate, lights and clue history');

    const beforeCorrupt = await pose();
    await evaluate(`localStorage.setItem('${manualKey}', '{broken')`);
    await press('Escape'); await click('#load-checkpoint'); await includes('#toast', '当前进度已保留');
    assert.deepEqual(await pose(), beforeCorrupt);
    await evaluate(`localStorage.setItem('${manualKey}', ${JSON.stringify(checkpoint)})`);
    await click('#load-checkpoint'); await press('KeyW', 5);
    const resumePose = await pose();
    await load('Page.reload'); await includes('#map-text', '器材间');
    assert.deepEqual(await pose(), resumePose);
    await press('KeyW', 8); await press('KeyE'); await includes('#loot-popup-name', '铜钥匙');
    passed('Corrupt checkpoints preserve play; automatic saves and pickup rollback remain compatible');

    // Effects and movement are exercised through production input/update, not a test simulation.
    await press('KeyS', 6);
    await press('KeyL', 1);
    assert.ok(await evaluate('G.Game.player.z') > 0);
    await evaluate('step(45)');
    assert.equal(await evaluate('G.Game.player.grounded'), true);
    await press('KeyJ', 1);
    assert.ok(await evaluate('G.Game.player.attacking') > 0);
    await evaluate('step(30)');
    await press('KeyS', 10);
    assert.ok(await evaluate('G.FootDust.items().length') > 0);
    await press('ShiftLeft', 1);
    assert.ok(await evaluate('G.Game.player.dashTime') > 0);
    await evaluate('step(15)');
    passed('Native attacks, jumps, dash motion and foot dust all run in the lab');

    await evaluate(`localStorage.setItem('${autoKey}', JSON.stringify({version:1, clues:['note'], items:['key'], solved:['door'], room:'puzzle.lab'}))`);
    await load('Page.reload');
    assert.equal(await lamp(), false);
    await press('KeyW', 50); await includes('#toast', '抵达测试终点');
    const upgraded = await evaluate(`JSON.parse(localStorage.getItem('${autoKey}'))`);
    assert.equal(upgraded.snapshot.version, 2);
    assert.deepEqual(upgraded.snapshot.solved, ['door']);
    await evaluate(`let saved=JSON.parse(localStorage.getItem('${autoKey}')); saved.snapshot.solved=[]; saved.snapshot.completed=false; saved.snapshot.player={x:144,y:144,dirX:1,dirY:0}; localStorage.setItem('${autoKey}',JSON.stringify(saved))`);
    await load('Page.reload');
    assert.deepEqual(await pose(), { x: 144, y: 240, dirX: 1, dirY: 0 });
    passed('Legacy saves upgrade and unsafe restored positions fall back to the room spawn');

    // Native save failures must be visible in pause, and must not cause per-frame retries.
    await evaluate('window.failedWrites=0; Storage.prototype.setItem=function(){failedWrites++; throw new Error("quota exceeded");}');
    await press('Escape'); await click('#save-checkpoint'); await includes('#toast', '保存未成功');
    await click('#btn-resume'); await press('KeyS', 1); await evaluate('step(120)');
    assert.ok(await evaluate('failedWrites') <= 5);
    await load('Page.reload');
    await press('Escape'); await click('#lab-tools'); await choice('重置测试房和检查点');
    assert.equal(await evaluate(`localStorage.getItem('${autoKey}')`), null);
    assert.equal(await evaluate(`localStorage.getItem('${manualKey}')`), null);
    assert.equal(await evaluate('document.querySelector("#load-checkpoint").disabled'), true);
    passed('Storage errors and reset work through the native pause and dialogue UI');

    // Compare real UI styling and renderer at multiple viewport sizes, including DPR 2.
    for (const viewport of [{width:1280,height:720,deviceScaleFactor:1,mobile:false},{width:800,height:450,deviceScaleFactor:2,mobile:false}]) {
      await command('Emulation.setDeviceMetricsOverride', viewport);
      await delay(80); // Let the native resize event finish before driving the paused animation loop.
      await evaluate('G.Game.resize(); step(2)');
      assert.equal(await evaluate('G.Game.canvas.width === Math.round(G.Game.canvas.clientWidth*G.Game.dpr)'), true);
      await press('KeyB');
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth && document.documentElement.scrollHeight<=innerHeight'), true);
      await closePanel();
      await press('Escape'); await click('#lab-tools');
      await screenshot('tools-' + viewport.width);
      assert.equal(await evaluate('(() => { const r=document.querySelector("#dialogue").getBoundingClientRect(), app=document.querySelector("#app").getBoundingClientRect(); return r.top>=app.top && r.bottom<=app.bottom; })()'), true);
      await evaluate('G.Input.clear(); window.dispatchEvent(new KeyboardEvent("keydown",{code:"ArrowUp",key:"ArrowUp"})); step(1); window.dispatchEvent(new KeyboardEvent("keyup",{code:"ArrowUp",key:"ArrowUp"})); step(1)');
      assert.equal(await evaluate('(() => {const r=document.querySelector("#dlg-choices button.active").getBoundingClientRect(), panel=document.querySelector("#dialogue").getBoundingClientRect();return r.top>=panel.top-1 && r.bottom<=panel.bottom+1;})()'), true);
      await closePanel();
    }
    const labStyle = await evaluate('({dialogue:getComputedStyle(document.querySelector(".dlg-box")).borderImageSource, inventory:getComputedStyle(document.querySelector(".inventory-frame")).backgroundImage})');
    const menuPose = await pose();
    await press('Escape'); await click('#btn-to-menu');
    assert.equal(await evaluate('G.Game.state'), 'menu');
    await click('#btn-story');
    assert.deepEqual(await pose(), menuPose);
    assert.equal(await evaluate('localStorage.getItem(G.Save.KEY)'), normalSaveBefore);
    const labSnapshot = await evaluate(`localStorage.getItem('${autoKey}')`);
    const regularURL = new URL('../index.html', url).href;
    await command('Page.navigate', {url:regularURL});
    await wait('window.G && G.Game && G.Game.canvas && !G.Game.mode');
    await evaluate('step(1)');
    assert.equal(await evaluate('document.querySelector("#lab-tools")'), null);
    assert.deepEqual(await evaluate('Array.from(document.styleSheets).map(s=>s.href && new URL(s.href).pathname).filter(Boolean)'), sharedStyles);
    assert.deepEqual(await evaluate('({dialogue:getComputedStyle(document.querySelector(".dlg-box")).borderImageSource, inventory:getComputedStyle(document.querySelector(".inventory-frame")).backgroundImage})'), labStyle);
    await click('#btn-story'); await evaluate('step(240)');
    assert.equal(await evaluate('G.Game.world.mapId'), 'ch1.hall');
    await evaluate('G.Story.stop(G.Game); G.Input.clear()');
    assert.equal(await evaluate('G.Lights.playerLight() === null && !G.Lights.gloomOn()'), true);
    await press('KeyB');
    assert.equal(await evaluate('G.Inventory.owned().length'), 0, 'lab key must not become a story item');
    assert.equal(await evaluate(`localStorage.getItem('${autoKey}')`), labSnapshot);
    if (process.argv.includes('--art-screenshots')) {
      await closePanel();
      await evaluate(`const desk=G.Game.world.markers['书桌']; G.Game.player.x=desk.x; G.Game.player.y=desk.y+40; G.Render3D.snap(desk.x,desk.y+40); step(30)`);
      await screenshot('story-room');
      console.log('Art render sample: ' + JSON.stringify(await evaluate(`(() => {
        const times=[]; for(let i=0;i<45;i++){const t=performance.now();G.Game.render(1/60);times.push(performance.now()-t);}
        times.sort((a,b)=>a-b);return {medianMs:+times[22].toFixed(2),p95Ms:+times[42].toFixed(2),triangles:G.Render3D.stats().tris};
      })()`)));
      await press('KeyB');
    }
    passed('Lab and normal game share actual styles, responsive canvas and UI; their inventories and saves remain isolated');

    // The production Story selector owns focus even when multiple targets share a radius.
    await closePanel();
    await evaluate(`G.Story.clear(); G.Game.enemies=[]; G.Story.define([
      {id:'hint.nearest',trigger:'interact',at:{x:G.Game.player.x,y:G.Game.player.y},radius:80,label:'检查最近物件',cmds:[{t:'set',flag:'hintUsed',value:1}]},
      {id:'hint.second',trigger:'interact',at:{x:G.Game.player.x+12,y:G.Game.player.y},radius:80,label:'检查另一件物品',cmds:[]}
    ]); step(30)`);
    await focusedHint('检查最近物件');
    await press('KeyE'); await evaluate('step(30)');
    assert.equal(await evaluate('G.Story.flag("hintUsed")'), 1);
    assert.equal(await evaluate(`!!document.querySelector('[data-marker-id="hint.nearest"]')`), false);
    await focusedHint('检查另一件物品');
    for (const viewport of [{width:1280,height:720,deviceScaleFactor:1,mobile:false},{width:800,height:450,deviceScaleFactor:2,mobile:false}]) {
      await command('Emulation.setDeviceMetricsOverride', viewport);
      await delay(80);
      await evaluate('G.Game.resize(); step(20)');
      await focusedHint('检查另一件物品');
      assert.equal(await evaluate(`(() => {const app=document.querySelector('#app').getBoundingClientRect();return ['#prompt','.is-focused .interaction-pin'].every(s=>{const r=document.querySelector(s).getBoundingClientRect();return r.left>=app.left && r.right<=app.right && r.top>=app.top && r.bottom<=app.bottom;});})()`), true);
    }
    await screenshot('small');
    await command('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".is-focused .interaction-pin"),"::before").animationName'), 'none');
    await press('KeyB');
    assert.equal(await evaluate('document.querySelector("#interaction-hints").classList.contains("hidden") && document.querySelector("#prompt").classList.contains("hidden")'), true);
    await closePanel();
    await press('Escape');
    assert.equal(await evaluate('document.querySelector("#interaction-hints").classList.contains("hidden") && document.querySelector("#prompt").classList.contains("hidden")'), true);
    passed('Interaction hints select one actual target, retire consumed events, remain legible at DPR 2, respect reduced motion and hide with modal UI');

    await command('Page.removeScriptToEvaluateOnNewDocument', {identifier:frames.identifier});
    await command('Page.navigate', {url});
    await wait('window.G && G.Game && G.Game.mode && G.Game.player && G.Render3D.stats().tris>0');
    assert.deepEqual(exceptions, []);
    assert.equal(await evaluate('document.getElementById("errlog").hidden'), true);
    passed('Production animation loop runs without browser exceptions');
    if (process.argv.includes('--regression')) {
      for (const name of ['story', 'map']) {
        // Legacy regression pages access an iframe, which requires an HTTP origin.
        await command('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/test/' + name + '.html'});
        await wait('/^(PASS|FAIL) /.test(document.title)');
        const title = await evaluate('document.title');
        const failures = await evaluate('Array.from(document.querySelectorAll("td.fail")).map(e=>e.parentElement.textContent)');
        assert.ok(title.startsWith('PASS '), name + ': ' + title + '\n' + failures.join('\n'));
        console.log(name + ': ' + title);
      }
    }
    if (process.argv.includes('--selftest')) {
      await command('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/test/selftest.html'});
      await wait('/^(PASS|FAIL) /.test(document.title)');
      const title = await evaluate('document.title');
      const failures = await evaluate('Array.from(document.querySelectorAll("td.fail")).map(e=>e.parentElement.textContent)');
      console.log('selftest: ' + title + '\n' + failures.join('\n'));
      assert.ok(title.startsWith('PASS '), 'Renderer selftest has failures (see above)');
    }
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill();
    await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolvedProfile = fs.realpathSync(profile);
    assert.equal(path.dirname(resolvedProfile).toLowerCase(), temp.toLowerCase());
    assert.match(path.basename(resolvedProfile), /^abyss-puzzle-test-/);
    fs.rmSync(resolvedProfile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
