'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const edge = process.env.EDGE_PATH || [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  ].find(fs.existsSync);
  assert.ok(edge, 'Set EDGE_PATH to an Edge executable');

  const temp = fs.realpathSync(os.tmpdir());
  const profile = fs.mkdtempSync(path.join(temp, 'abyss-breakables-test-'));
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const pending = new Map(), exceptions = [];
  let ws, sequence = 0;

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
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(expression)) return;
      await delay(50);
    }
    throw new Error('Page condition timed out: ' + expression + '; ' + exceptions.join('\n'));
  }
  async function key(code, down) {
    const values = { Space: [' ', 32], KeyD: ['d', 68], ShiftLeft: ['Shift', 16] }[code];
    await command('Input.dispatchKeyEvent', {
      type: down ? 'rawKeyDown' : 'keyUp', code, key: values[0], windowsVirtualKeyCode: values[1]
    });
  }
  async function step(count = 1) {
    await evaluate(`(() => {for(let i=0;i<${count};i++){G.Game.update(1/60);G.Input.endFrame();}G.Game.render(1/60);})()`);
  }
  async function defineAndStart(id, wall = false, barrelAt = 5) {
    const rows = Array.from({ length: 10 }, (_, y) => {
      if (y === 0 || y === 9) return '############';
      if (wall && y === 5) return '#AAA#AAAAAA#';
      return '#AAAAAAAAAA#';
    });
    await evaluate(`G.Story.clear();G.Map.define(${JSON.stringify(id)},{name:'木桶验证',seed:731,
      tiles:${JSON.stringify(rows)},spawn:[${wall ? 3 : 4},5],
      props:[{kind:'barrel',at:[${barrelAt},5],tw:.8,th:.8,h:18}]});
      if(G.Map.errors().length)throw new Error(G.Map.errors().join('；'));
      G.Game.startStory(${JSON.stringify(id)});G.Game.enemies=[];`);
    assert.equal(await evaluate('G.Game.state'), 'playing');
    assert.equal(await evaluate('G.Game.world.props.filter(p=>p.kind==="barrel").length'), 1);
  }

  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let attempt = 0; attempt < 100 && !fs.existsSync(portFile); attempt++) await delay(100);
    assert.ok(fs.existsSync(portFile), 'Edge did not open its debugging port');
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') {
        exceptions.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      }
      const call = pending.get(data.id);
      if (!call) return;
      pending.delete(data.id); clearTimeout(call.timer);
      if (data.error) call.reject(new Error(data.error.message)); else call.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await command('Page.navigate', { url });
    await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.state==="menu"');

    await defineAndStart('barrel.browser.attack');
    await evaluate('G.Game.player.facing=0;G.Audio.play=name=>{(window.barrelSounds||(window.barrelSounds=[])).push(name)}');
    await key('Space', true); await step(); await key('Space', false);
    assert.equal(await evaluate('G.Game.world.props[0].broken'), false, 'windup does not break props');
    for(let i=0;i<14&&!await evaluate('G.Game.world.props[0].broken');i++)await step();
    assert.equal(await evaluate('G.Game.world.props[0].broken'), true, 'a real attack input breaks the barrel');
    assert.equal(await evaluate('G.Game.world.blocks.length'), 0, 'the broken barrel no longer blocks movement');
    assert.equal(await evaluate('G.Breakables.stats().shards'), 10, 'breakage creates the bounded wood and hoop debris');
    assert.equal(await evaluate('barrelSounds.includes("wood-break")'), true, 'breakage plays its sound');
    assert.ok(await evaluate('G.Game.pickups.some(item=>item.type==="coin"&&item.value>=1&&item.value<=3)'),
      'breakage drops one to three coins');
    assert.equal(await evaluate('G.Game.stats.kills'), 0, 'a prop does not count as an enemy kill');
    await evaluate('G.Game.render(1/60)');
    assert.equal(await evaluate('document.getElementById("errlog").hidden'), true);

    await evaluate('G.Game.loadMap("barrel.browser.attack",{fullHp:true})');
    assert.equal(await evaluate('G.Game.world.props[0].broken'), true, 're-entering the map remembers the destroyed barrel');
    await evaluate('G.Game.startStory("barrel.browser.attack")');
    assert.equal(await evaluate('G.Game.world.props[0].broken'), false, 'starting a new run restores it');

    await defineAndStart('barrel.browser.wall', true);
    await evaluate('G.Game.player.facing=0;G.Audio.play=name=>{(window.barrelSounds||(window.barrelSounds=[])).push(name)}');
    await key('Space', true); await step(); await key('Space', false); await step(14);
    assert.equal(await evaluate('G.Game.world.props[0].broken'), false, 'a wall protects a barrel from attacks');
    assert.equal(await evaluate('G.Game.pickups.length'), 0);

    await defineAndStart('barrel.browser.run', false, 7);
    await key('KeyD', true); await key('ShiftLeft', true); await step(90);
    await key('KeyD', false); await key('ShiftLeft', false); await step();
    assert.equal(await evaluate('G.Game.world.props[0].broken'), true, 'deliberate running collision breaks the barrel');
    assert.equal(await evaluate('G.Game.world.blocks.length'), 0);
    assert.ok(await evaluate('G.Breakables.stats().shards <= G.Breakables.stats().shardCapacity'));
    await step(360);
    assert.equal(await evaluate('G.Breakables.stats().shards'), 0, 'debris expires after its short lifetime');
    assert.deepEqual(exceptions, []);
    console.log('PASS Browser: attacks, wall protection, running collision, drops, debris, audio and map persistence');
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill();
    await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase());
    assert.match(path.basename(resolved), /^abyss-breakables-test-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
