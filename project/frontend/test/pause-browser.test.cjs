'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge, 'Edge is available');
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-pause-test-'));
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const pending = new Map(), errors = [];
  let ws, sequence = 0;
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(Error('Timeout: ' + method)); }, 15000);
      pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const r = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async function wait(expression) {
    for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await delay(50); }
    throw Error('Timed out: ' + expression);
  }
  async function load(target = url) {
    await command('Page.navigate', { url: target });
    await wait('window.G && G.Game && G.Game.canvas && G.Game.save');
    await evaluate('document.fonts.ready');
  }
  const frames = n => evaluate(`for(let i=0;i<${n};i++){G.Game.update(1/60);G.Input.endFrame();}G.Game.render(0);`);
  async function key(code, modifiers = 0, autoRepeat = false) {
    const keys = { Escape: ['Escape', 27], ArrowDown: ['ArrowDown', 40], ArrowUp: ['ArrowUp', 38],
      Tab: ['Tab', 9], Enter: ['Enter', 13], Space: [' ', 32], KeyP: ['p', 80] };
    const [key, windowsVirtualKeyCode] = keys[code];
    await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode, modifiers, autoRepeat });
    await frames(1);
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, modifiers });
  }
  async function click(selector) {
    const point = await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
  }
  const state = () => evaluate('G.Game.state');
  const focus = () => evaluate('document.activeElement.id');
  const output = path.resolve(__dirname, '../../../.tmp-verify/pause-menu');
  async function screenshot(name) {
    const image = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(output, name + '.png'), Buffer.from(image.data, 'base64'));
  }
  try {
    fs.mkdirSync(output, { recursive: true });
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await delay(60);
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      const p = pending.get(data.id); if (!p) return;
      pending.delete(data.id); clearTimeout(p.timer);
      if (data.error) p.reject(Error(data.error.message)); else p.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await load();
    const art = await evaluate(`(async()=>{const i=new Image();i.src='assets/ui/pause-frame.png';await i.decode();const c=document.createElement('canvas');c.width=c.height=1;const x=c.getContext('2d');x.drawImage(i,0,0);return [i.naturalWidth,i.naturalHeight,x.getImageData(0,0,1,1).data[3]];})()`);
    assert.deepEqual(art, [1086, 1448, 0]);
    await evaluate('G.Story.clear()');
    await click('#btn-start'); await frames(1);
    await key('Escape'); assert.equal(await state(), 'paused'); assert.equal(await focus(), 'btn-resume');
    await delay(260);
    const frozen = await evaluate('[G.Game.player.x,G.Game.player.y,G.Game.elapsed,G.Game.player.hp,G.Game.enemies.map(e=>[e.x,e.y])]');
    await frames(120);
    assert.deepEqual(await evaluate('[G.Game.player.x,G.Game.player.y,G.Game.elapsed,G.Game.player.hp,G.Game.enemies.map(e=>[e.x,e.y])]'), frozen);
    await key('ArrowDown'); assert.equal(await focus(), 'btn-restart-layer');
    await key('ArrowDown'); assert.equal(await focus(), 'btn-to-menu');
    await key('Tab'); assert.equal(await focus(), 'btn-resume');
    await key('Tab', 8); assert.equal(await focus(), 'btn-to-menu');
    await key('ArrowDown'); await key('Enter'); assert.equal(await state(), 'playing'); assert.equal(await focus(), 'stage');
    assert.equal(await evaluate('document.querySelector("#pause").inert'), true);
    await delay(220);
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#pause")).visibility'), 'hidden');
    await key('Escape'); await key('Escape', 0, true); assert.equal(await state(), 'paused');
    await key('Escape'); assert.equal(await state(), 'playing');
    await key('Escape', 0, true); assert.equal(await state(), 'playing', 'Held Escape cannot reopen the menu');
    await key('KeyP'); assert.equal(await state(), 'paused');
    await key('Space'); assert.equal(await state(), 'playing');
    assert.equal(await evaluate('G.Input.down("attack") || G.Input.pressed("attack")'), false);
    console.log('PASS Escape/P toggle, held-key guard, arrows/Tab focus loop, Enter/Space and frozen world');

    await evaluate(`G.Story.load({story:{flags:{},seen:{'hall.awake':1},interactions:{}}});G.Game.startStory('ch1.hall');G.Game.elapsed=754;G.Game.updateHud();G.Game.render(0);G.Game.pause();`);
    assert.equal(await evaluate('document.querySelector("#pause-place").textContent'), await evaluate('G.Game.world.mapName'));
    assert.equal(await evaluate('document.querySelector("#pause-time").textContent'), '12:34');
    for (const viewport of [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }, { width: 960, height: 540 },
      { width: 800, height: 450 }, { width: 667, height: 375 }, { width: 568, height: 320 },
      { width: 375, height: 812 }, { width: 320, height: 568 }]) {
      await command('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: false });
      await delay(280); await evaluate('G.Game.resize();G.Game.render(0)');
      const layout = await evaluate(`(()=>{const content=document.querySelector('.pause-content');const els=[...document.querySelectorAll('#pause-title,.pause-context,#pause .btn,.pause-foot')];return {overflow:content.scrollHeight>content.clientHeight+1,boxes:els.map(el=>{const r=el.getBoundingClientRect();return {id:el.id,x:r.x,y:r.y,right:r.right,bottom:r.bottom,w:r.width,h:r.height};}),hit:[...document.querySelectorAll('#pause button')].map(el=>{const r=el.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.id;})};})()`);
      assert.equal(layout.overflow, false, 'No standard menu scrolling at ' + JSON.stringify(viewport));
      assert.deepEqual(layout.hit, ['btn-resume', 'btn-restart-layer', 'btn-to-menu']);
      for (const box of layout.boxes) {
        assert.ok(box.x >= 0 && box.right <= viewport.width && box.y >= 0 && box.bottom <= viewport.height, JSON.stringify({ viewport, box }));
        if (box.id.startsWith('btn-')) assert.ok(box.h >= 44);
      }
      await screenshot('pause-' + viewport.width + 'x' + viewport.height);
    }
    console.log('PASS original transparent image, live location/time, eight responsive layouts and 44px controls');
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await delay(60);
    await click('#btn-restart-layer'); assert.equal(await state(), 'playing');
    assert.equal(await evaluate('G.Game.world.mapId'), 'ch1.hall');
    await evaluate('G.Game.pause()'); await delay(250); await click('#btn-to-menu'); assert.equal(await state(), 'menu');
    await click('#btn-start'); await key('Escape'); await delay(250); await click('#btn-restart-layer'); assert.equal(await state(), 'playing');
    assert.equal(await evaluate('G.Game.floor'), 1);
    // Reopening during the fade-out must cancel hiding immediately.
    await evaluate('G.Game.pause();G.Game.resume();G.Game.pause()'); await delay(260);
    assert.equal(await state(), 'paused');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#pause")).opacity'), '1');
    await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#pause")).transitionDuration'), '0s');
    await key('Escape');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#pause")).visibility'), 'hidden');
    console.log('PASS both restart paths, return to menu, interrupted transitions and reduced motion');

    await load(url + '?mode=puzzle-lab'); await key('Escape');
    assert.equal(await state(), 'paused');
    await click('#save-checkpoint');
    assert.match(await evaluate('document.querySelector("#checkpoint-info").textContent'), /检查点：/);
    await click('#load-checkpoint'); assert.equal(await state(), 'playing');
    await key('Escape'); assert.equal(await state(), 'paused');
    await key('Escape'); assert.equal(await state(), 'playing');
    await load(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
    await evaluate(`G.Game.startRun();G.Game.pause();`);
    assert.equal(await state(), 'paused');
    assert.equal(await evaluate(`(async()=>{const i=new Image();i.src='assets/ui/pause-frame.png';await i.decode();return i.naturalWidth;})()`), 1086);
    assert.deepEqual(errors, []);
    assert.equal(await evaluate('document.getElementById("errlog").hidden'), true);
    console.log('PASS puzzle checkpoint extension, file:// loading and no browser exceptions');
    console.log('PREVIEWS ' + output);
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill();
    await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase());
    assert.match(path.basename(resolved), /^abyss-pause-test-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
