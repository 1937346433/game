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
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-knockback-test-'));
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = process.argv.includes('--file') ? pathToFileURL(path.resolve(__dirname, '../index.html')).href
    : 'http://127.0.0.1:' + server.address().port + '/index.html';
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const pending = new Map(), errors = [];
  let ws, sequence = 0;
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(Error('Timeout: ' + method)); }, 20000);
      pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function wait(expression) {
    for (let i = 0; i < 150; i++) { if (await evaluate(expression)) return; await delay(50); }
    throw Error('Timed out: ' + expression);
  }
  const frames = (count, dt = 1 / 60) => evaluate(`for(let i=0;i<${count};i++){
    G.Game.update(${dt});G.Input.endFrame();G.Game.render(${dt});}`);
  const snapshot = () => evaluate(`(()=>{const p=G.Game.player;return {
    x:p.x,y:p.y,hp:p.hp,knockX:p.knockX,knockY:p.knockY,invuln:p.invuln,stamina:p.stamina,
    vx:p.vx,vy:p.vy,running:p.running,z:p.z,attacking:p.attacking,taken:G.Game.stats.taken};})()`);
  const reset = (map = 'knockback.browser') => evaluate(`G.Story.clear();G.Game.startStory(${JSON.stringify(map)});
    G.Game.enemies=[];G.Input.clear();G.Game.player.x=256;G.Game.player.y=256;G.Render3D.snap(256,256);`);
  async function key(type, code) {
    const keys = { KeyW: ['w', 87], ShiftLeft: ['Shift', 16], KeyL: ['l', 76], Space: [' ', 32] };
    const [key, windowsVirtualKeyCode] = keys[code];
    await command('Input.dispatchKeyEvent', { type, code, key, windowsVirtualKeyCode });
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) await delay(50);
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true });
    });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      const p = pending.get(data.id); if (!p) return;
      pending.delete(data.id); clearTimeout(p.timer);
      if (data.error) p.reject(Error(data.error.message)); else p.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await command('Page.navigate', { url });
    await wait('window.G && G.Game && G.Game.canvas && G.Game.save');
    await evaluate(`G.Story.clear();const tiles=Array.from({length:16},(_,y)=>y===0||y===15?'#'.repeat(20):'#'+'A'.repeat(18)+'#');
      G.Map.define('knockback.browser',{name:'击退验证',spawn:[8,8],showExit:false,tiles});
      G.Map.define('knockback.door',{name:'击退门板验证',spawn:[4,5],showExit:false,tiles,
        props:[{kind:'door',at:[5,5],tw:.04,th:8,pad:0,solidIf:'!knockbackDoorOpen'}]});`);

    await reset();
    await evaluate(`const weak=G.createEnemy('slime',1),strong=G.createEnemy('slime',1);
      Object.assign(weak,{x:232,y:256,dmg:3,speed:0});Object.assign(strong,{x:256,y:280,dmg:12,speed:0});
      G.Game.enemies=[weak,strong];`);
    await frames(1);
    const hit = await snapshot();
    assert.equal(hit.x, 256); assert.equal(hit.y, 256); assert.equal(hit.hp, 97);
    assert.equal(hit.knockX, 0); assert.ok(hit.knockY < 0); assert.equal(hit.taken, 3);
    await frames(8);
    const displaced = await snapshot();
    assert.equal(displaced.x, 256); assert.ok(displaced.y < 240);
    assert.equal(displaced.vx, 0); assert.equal(displaced.vy, 0); assert.equal(displaced.stamina, 100);
    assert.ok(Math.abs(displaced.knockY) < Math.abs(hit.knockY));
    await evaluate('G.Ent.hurtPlayer(G.Game,40,1,0)'); assert.deepEqual(await snapshot(), displaced);
    console.log('PASS real monster update order, strongest simultaneous impulse, deceleration and hit protection');

    await evaluate('G.Game.pause()'); const frozen = await snapshot();
    await frames(120); assert.deepEqual(await snapshot(), frozen);
    await evaluate('G.Game.resume()'); await frames(4); assert.ok((await snapshot()).y < frozen.y);
    console.log('PASS the actual pause and resume controls freeze and continue knockback');

    await reset();
    await evaluate(`G.Game.bullets=[{x:243,y:256,vx:205,vy:0,r:5,dmg:6,life:3,color:'#c2b0ff'}];`);
    await frames(1); assert.equal((await snapshot()).hp, 94);
    assert.equal(await evaluate('G.Game.bullets.length'), 0);
    await frames(1); assert.ok((await snapshot()).x > 256);
    console.log('PASS projectile collision applies knockback in the flight direction');

    await reset('knockback.door');
    const barrier = await evaluate(`G.Story.setFlag('knockbackDoorOpen',0);G.Map.refreshBlocks(G.Game.world);
      const b=G.Game.world.blocks[0],p=G.Game.player;p.x=b.x0-p.r-1;p.y=176;
      G.Ent.hurtPlayer(G.Game,20,1,0);({left:b.x0,right:b.x1,start:p.x,r:p.r});`);
    for (let i = 0; i < 12; i++) {
      await frames(1, .05); const p = await snapshot();
      assert.ok(p.x + barrier.r <= barrier.left + .02, JSON.stringify(p));
    }
    await evaluate(`G.Story.setFlag('knockbackDoorOpen',1);G.Game.player.invuln=0;
      G.Game.player.x=${barrier.start};G.Ent.hurtPlayer(G.Game,9,1,0);`);
    assert.equal(await evaluate('G.Game.world.blocks.length'), 0);
    await frames(36); assert.ok((await snapshot()).x > barrier.right + barrier.r);
    console.log('PASS a real conditional thin door blocks the collider when closed and allows movement when opened');

    await reset(); await evaluate('G.Game.canvas.focus();G.Ent.hurtPlayer(G.Game,9,1,0)');
    for (const code of ['KeyW', 'ShiftLeft', 'KeyL', 'Space']) await key('rawKeyDown', code);
    await frames(1);
    for (const code of ['KeyL', 'Space']) await key('keyUp', code);
    await frames(10);
    const controlled = await snapshot();
    assert.ok(controlled.x > 270); assert.ok(controlled.y < 240); assert.ok(controlled.z > 0);
    assert.ok(controlled.attacking > 0); assert.equal(controlled.running, true);
    assert.ok(Math.abs(controlled.stamina - (100 - 20 * 11 / 60)) < 1e-7);
    for (const code of ['KeyW', 'ShiftLeft']) await key('keyUp', code);
    await frames(1); const released = await snapshot();
    assert.equal(released.vx, 0); assert.equal(released.vy, 0);
    assert.ok(released.x > controlled.x); assert.equal(released.stamina, controlled.stamina);
    console.log('PASS actual movement, run, jump and attack keys remain usable during knockback');

    await evaluate(`G.Game.loadMap('knockback.browser',{fullHp:true});G.Game.enemies=[];`);
    assert.equal((await snapshot()).knockX, 0); assert.equal((await snapshot()).knockY, 0);
    await evaluate('G.Ent.hurtPlayer(G.Game,200,1,0);G.Game.render(0)');
    assert.equal(await evaluate('G.Game.state'), 'over');
    const dead = await snapshot(); assert.equal(dead.hp, 0); assert.equal(dead.knockX, 0); assert.equal(dead.knockY, 0);
    assert.deepEqual(errors, []);
    assert.equal(await evaluate('document.getElementById("errlog").hidden'), true);
    console.log('PASS map transitions clear impulses, lethal hits stop motion and the complete game has no browser exceptions');
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill();
    await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase());
    assert.match(path.basename(resolved), /^abyss-knockback-test-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
