'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge, 'Set EDGE_PATH to a Chromium browser');
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-player-run-'));
  const output = path.resolve(__dirname, '../../../output/player-run'), server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  let ws, sequence = 0;
  const pending = new Map(), errors = [];
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 30000);
      pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const reply = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
    return reply.result.value;
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await delay(100);
    assert.ok(fs.existsSync(portFile), 'Browser launch failed');
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      const call = pending.get(data.id); if (!call) return;
      pending.delete(data.id); clearTimeout(call.timer);
      if (data.error) call.reject(new Error(data.error.message)); else call.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Emulation.setDeviceMetricsOverride', { width: 1100, height: 1220, deviceScaleFactor: 1, mobile: false });
    await command('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/test/player-run-preview.html?manual' });
    for (let i = 0; i < 150; i++) {
      if (await evaluate('document.body?.dataset.ready || document.body?.dataset.error')) break;
      await delay(100);
    }
    assert.equal(await evaluate('document.body.dataset.ready'), 'true', await evaluate('document.body.dataset.error || document.getElementById("status").textContent'));
    const checksums = await evaluate(`(() => {
      function checksum(canvas) { const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let hash=2166136261;for(let i=0;i<data.length;i+=4)hash=Math.imul(hash^data[i]^data[i+1]<<8^data[i+2]<<16,16777619);return hash>>>0; }
      return {walk:playerRun.atlas.walk.map(checksum),run:playerRun.atlas.run.map(checksum)};
    })()`);
    assert.equal(checksums.walk.length, 48); assert.equal(checksums.run.length, 48);
    assert.ok(new Set(checksums.walk).size > 40 && new Set(checksums.run).size > 40);
    assert.ok(checksums.walk.every((value, i) => value !== checksums.run[i]), 'Every matching gait phase renders distinctly');
    const results = [];
    for (let direction = 0; direction < 8; direction++) {
      const result = await evaluate(`(() => {
        const api=playerRun;api.reset();api.controls.yaw=${direction}*Math.PI/4;api.controls.mode='walk';
        for(let i=0;i<35;i++)api.step(1/60,false);
        const walk=api.state();document.querySelector('[data-mode="run"]').click();
        for(let i=0;i<45;i++)api.step(1/60,false);
        const run=api.step(1/60);document.querySelector('[data-mode="walk"]').click();
        for(let i=0;i<35;i++)api.step(1/60,false);
        const released=api.state();document.querySelector('[data-mode="idle"]').click();
        for(let i=0;i<35;i++)api.step(1/60,false);
        return {direction:${direction},walk,run,released,idle:api.step(1/60)};
      })()`);
      for (const mode of ['walk', 'run', 'released', 'idle']) assert.equal(result[mode].finite, true);
      assert.ok(Math.abs(result.walk.speed - 140) < 1e-6 && Math.abs(result.run.speed - 200) < 1e-6);
      assert.ok(result.run.run > .999 && result.released.run < .01 && result.idle.move < .001);
      assert.equal(result.idle.speed, 0); results.push(result);
    }
    const actions = await evaluate(`(() => {
      const api=playerRun;api.reset();api.controls.mode='run';api.controls.yaw=Math.PI/4;
      for(let i=0;i<35;i++)api.step(1/60,false);
      document.getElementById('jump').click();const jump=api.step(1/60);
      document.getElementById('attack').click();let finite=true,landed=false;
      for(let i=0;i<60;i++){finite=api.step(1/60,false).finite&&finite;landed=landed||api.game.player.justLanded;}
      document.getElementById('direction').value='3.141592653589793';
      document.getElementById('direction').dispatchEvent(new Event('change'));
      const before=api.state().yaw,after=api.step(1/60).yaw;
      return {jump:!jump.grounded,finite,landed,turn:Math.abs(Math.atan2(Math.sin(after-before),Math.cos(after-before)))};
    })()`);
    assert.ok(actions.jump && actions.finite && actions.landed && actions.turn <= 10 / 60 + 1e-8);
    await evaluate(`(() => {const api=playerRun;api.reset();document.querySelector('[data-mode="run"]').click();const direction=document.getElementById('direction');direction.value=String(Math.PI/4);direction.dispatchEvent(new Event('change'));for(let i=0;i<45;i++)api.step(1/60,false);api.step(1/60);api.comparison(.13);})()`);
    fs.mkdirSync(output, { recursive: true });
    const screenshot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.writeFileSync(path.join(output, 'preview.png'), Buffer.from(screenshot.data, 'base64'));
    const cycles = await evaluate(`(() => {
      return Object.fromEntries(['walk','run'].map(mode => {
        const c=document.createElement('canvas');c.width=384*8;c.height=320;const ctx=c.getContext('2d');
        for(let i=0;i<8;i++)ctx.drawImage(playerRun.atlas[mode][i*6],i*384,0);
        return [mode,c.toDataURL('image/png').split(',')[1]];
      }));
    })()`);
    for (const mode of ['walk', 'run']) fs.writeFileSync(path.join(output, mode + '-cycle.png'), Buffer.from(cycles[mode], 'base64'));
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(output, 'metrics.json'), JSON.stringify({ directions: results, actions }, null, 2));
    console.log('PASS 96 rendered gait frames; eight-direction walk/run/idle transitions; jump, landing, attack and smooth turning; no browser errors.');
    console.log('PREVIEW ' + path.join(output, 'preview.png'));
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill();
    await Promise.race([exited, delay(1000)]); await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase()); assert.match(path.basename(resolved), /^abyss-player-run-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
