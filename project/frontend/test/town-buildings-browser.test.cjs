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
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge, 'Chromium browser required');
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-buildings-'));
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = process.argv.includes('--file') ? pathToFileURL(path.resolve(__dirname, '../index.html')).href : 'http://127.0.0.1:' + server.address().port + '/index.html';
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  let ws, sequence = 0; const pending = new Map(), errors = [];
  function command(method, params = {}) { return new Promise((resolve, reject) => {
    const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error('Timeout ' + method)); }, 30000);
    pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
  }); }
  async function evaluate(expression) {
    const r = await command('Runtime.evaluate', { expression, returnByValue: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async function wait(expression) { for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await delay(50); } throw Error('Timed out: ' + expression); }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 120 && !fs.existsSync(portFile); i++) await delay(60);
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      const p = pending.get(data.id); if (!p) return;
      pending.delete(data.id); clearTimeout(p.timer); if (data.error) p.reject(Error(data.error.message)); else p.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await command('Page.navigate', { url });
    await wait('window.G&&G.Game&&G.Game.save&&G.Map.has("ch1.town")');
    await evaluate('G.Game.startStory("ch1.town");G.Story.suspendRuntime();G.Story.setFlag("ch1_到城",1);G.Game.state="playing";G.SceneTitle.clear();G.Render3D.setQuality("fine");');
    assert.equal(await evaluate('G.Game.world.props.filter(p=>p.kind==="house").length'), 6);
    assert.equal(await evaluate('G.Render3D.emitters(G.Game.world).length'), 4, 'buildings do not add lights');
    const views = [['office', 208, 45], ['antique', 816, 45], ['west-street', 200, 310], ['east-street', 820, 350], ['south-gate', 528, 576]];
    const out = path.resolve(__dirname, '../../../output/town-buildings');
    if (process.argv.includes('--screenshots')) fs.mkdirSync(out, { recursive: true });
    for (const [name, x, y] of views) {
      const result = await evaluate(`(()=>{
        const g=G.Game;g.player.x=${x};g.player.y=${y};G.Render3D.snap(${x},${y});
        const resolved=g.world.resolveCircle(${x},${y},g.player.r);
        for(let i=0;i<8;i++)g.render(1/60);
        return {clearance:Math.hypot(resolved.x-${x},resolved.y-${y}),tris:G.Render3D.stats().tris};
      })()`);
      assert.ok(result.clearance < .05, name + ': camera position is walkable');
      assert.ok(result.tris > 500 && result.tris < 16000, name + ': bounded rendered geometry');
      if (process.argv.includes('--screenshots')) {
        const capture = await command('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(capture.data, 'base64'));
      }
      console.log('PASS ' + name + ': ' + result.tris + ' triangles, clear street');
    }
    const cover = await evaluate(`(()=>{
      const g=G.Game;g.player.x=96;g.player.y=112;G.Render3D.snap(96,112);
      for(let i=0;i<30;i++)g.render(1/60);
      const index=g.world.props.findIndex(p=>p.label==='西街瓦舍');
      const pushed=g.world.resolveCircle(96,176,g.player.r);
      return {alpha:G.Render3D.coverFade.state('p:'+index).alpha, push:Math.hypot(pushed.x-96,pushed.y-176)};
    })()`);
    assert.ok(cover.alpha < .5, 'a house between the camera and player fades');
    assert.ok(cover.push > 48, 'faded house retains its footprint');
    console.log('PASS houses preserve player visibility and solid collision');
    assert.deepEqual(errors, []); assert.deepEqual(await evaluate('G.Map.errors()'), []);
    assert.equal(await evaluate('document.getElementById("errlog").hidden'), true);
    console.log('PASS town buildings render with no browser errors');
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill(); await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase()); assert.match(path.basename(resolved), /^abyss-buildings-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
