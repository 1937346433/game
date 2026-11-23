'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const outputArg = process.argv.find(arg => arg.startsWith('--output-dir='));
const output = path.resolve(__dirname, '../../..', outputArg ? outputArg.slice('--output-dir='.length) : '.tmp-verify/courtyard-detail');
const runtimeArg = process.argv.find(arg => arg.startsWith('--runtime-dir='));
const runtimeRoot = runtimeArg ? path.resolve(__dirname, '../../..', runtimeArg.slice('--runtime-dir='.length)) : path.resolve(__dirname, '..');
const savedProps = path.join(output, 'baseline-props.js');
const baseline = process.argv.includes('--baseline');

async function main() {
  fs.mkdirSync(output, { recursive: true });
  if (process.argv.includes('--capture-baseline')) {
    assert.equal(fs.existsSync(savedProps), false, 'preserve the original comparison snapshot');
    fs.copyFileSync(path.resolve(__dirname, '../js/views/props.js'), savedProps);
    console.log('Saved courtyard model baseline.'); return;
  }
  if (baseline) assert.ok(fs.existsSync(savedProps), 'capture the baseline before modifying models');
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge, 'Edge is available');
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-courtyard-detail-'));
  const fallback = createServer();
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (baseline && pathname === '/js/views/props.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(fs.readFileSync(savedProps));
    } else if (runtimeArg && (pathname === '/index.html' || pathname.startsWith('/js/') || pathname.startsWith('/css/'))) {
      const file = path.resolve(runtimeRoot, '.' + pathname);
      const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }[path.extname(file)];
      if (!file.startsWith(runtimeRoot + path.sep) || !type) { res.writeHead(403); res.end(); return; }
      fs.readFile(file, (error, data) => {
        if (error) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(data);
      });
    } else fallback.emit('request', req, res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const pending = new Map(), errors = [];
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
    for (let i = 0; i < 150; i++) { if (await evaluate(expression)) return; await delay(50); }
    throw Error('Timed out: ' + expression);
  }
  async function saveCanvas(name, expression = 'G.Game.canvas.toDataURL("image/png")') {
    const url = await evaluate(expression);
    fs.writeFileSync(path.join(output, name + '.png'), Buffer.from(url.split(',')[1], 'base64'));
  }
  const sources = ['core.js', 'map-data.js', 'map.js', 'lights.js', 'render3d.js', 'player-rig.js', 'views/entities.js', 'views/props.js'];
  const sourceHashes = Object.fromEntries(sources.map(file => [file, createHash('sha256')
    .update(fs.readFileSync(baseline && file === 'views/props.js' ? savedProps : path.resolve(runtimeRoot, 'js', file))).digest('hex')]));
  const results = { version: baseline ? 'baseline' : 'refined', sourceHashes, views: [] };
  try {
    const portFile = path.join(profile, 'DevToolsActivePort'); let port;
    for (let i = 0; i < 150; i++) {
      try {
        const value = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
        if (Number.isInteger(value) && value > 0) { port = value; break; }
      } catch (error) { if (!['ENOENT', 'EBUSY', 'EACCES'].includes(error.code)) throw error; }
      await delay(50);
    }
    assert.ok(port, 'Edge publishes its debugger port');
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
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
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/index.html' });
    await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.save');
    await evaluate(`G.Story.clear();G.Game.startStory('ch1.courtyard');G.Input.clear();G.Game.time=7;G.Camera.shake=0;
      window.courtLayout=()=>JSON.stringify({grid:Array.from(G.Game.world.grid),markers:G.Game.world.markers,
        props:G.Game.world.props.map(p=>[p.kind,p.x,p.y,p.tw,p.th,p.h,p.rot,p.solidNow]),
        blocks:G.Game.world.blocks.map(b=>[b.x0,b.y0,b.x1,b.y1])});
      window.courtBefore=courtLayout();
      window.courtView=(x,y)=>{G.Game.player.x=x*32+16;G.Game.player.y=y*32+16;
        G.Game.player.dirX=0;G.Game.player.dirY=-1;G.Camera.snapTo(G.Game.player.x,G.Game.player.y,G.Game.world);
        G.Camera.shake=0;G.Render3D.snap(G.Game.player.x,G.Game.player.y);G.Game.render(0);};
      window.courtCrop=kind=>{const game=G.Game,p=game.world.props.find(p=>p.kind===kind),s=G.Views.props.propSize(p);
        const points=[];for(const x of [-.58,.58])for(const y of [-.58,.58])for(const z of [0,s.h*1.08]){
          const q=G.Render3D.project(p.x+x*s.sx,p.y+y*s.sy,z);
          points.push([q.x*game.canvas.width/G.Render3D.SW,q.y*game.canvas.height/G.Render3D.SH]);}
        const loX=Math.min(...points.map(p=>p[0])),hiX=Math.max(...points.map(p=>p[0]));
        const loY=Math.min(...points.map(p=>p[1])),hiY=Math.max(...points.map(p=>p[1]));
        const width=Math.max(90,(hiX-loX)*1.16,(hiY-loY)*4/3*1.1),height=width*3/4;
        const x=(loX+hiX-width)/2,y=(loY+hiY-height)/2;
        const canvas=document.createElement('canvas');canvas.width=640;canvas.height=480;
        const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=false;
        ctx.drawImage(game.canvas,x,y,width,height,0,0,640,480);return canvas.toDataURL('image/png');};`);
    assert.deepEqual(await evaluate(`['tree','bush','well','bench'].map(k=>G.Game.world.props.filter(p=>p.kind===k).length)`), [4, 7, 1, 2]);
    results.layoutHash = createHash('sha256').update(await evaluate('courtBefore')).digest('hex');
    for (const quality of ['fine', 'balanced', 'performance']) {
      await evaluate(`G.Render3D.setQuality(${JSON.stringify(quality)});`);
      for (const [view, x, y, kind] of [['entry', 16, 16.8], ['tree', 16, 10.6, 'tree'],
        ['well', 6, 11.4, 'well'], ['bench', 13.5, 13.8, 'bench'], ['bush', 7.2, 5.4, 'bush']]) {
        await evaluate(`courtView(${x},${y});for(let i=0;i<45;i++)G.Game.render(1/60);`);
        const metrics = await evaluate(`(()=>{const samples=[];for(let i=0;i<60;i++){
          const start=performance.now();G.Game.render(1/60);samples.push(performance.now()-start);}
          samples.sort((a,b)=>a-b);return {medianMs:+samples[30].toFixed(2),p95Ms:+samples[57].toFixed(2),
            triangles:G.Render3D.stats().tris,quality:G.Render3D.quality(),models:G.Views.props.courtyardModelStats?.()};})()`);
        assert.equal(await evaluate('courtLayout()===courtBefore'), true, 'rendering preserves courtyard layout and collision');
        assert.deepEqual(await evaluate('G.Map.errors()'), []);
        assert.ok(metrics.triangles > 0 && Number.isFinite(metrics.p95Ms));
        if (quality === 'fine') {
          await saveCanvas(results.version + '-' + view);
          if (kind) await saveCanvas(results.version + '-' + kind + '-detail', `courtCrop(${JSON.stringify(kind)})`);
        }
        results.views.push({ view, quality, ...metrics });
        console.log(quality + '/' + view + ': ' + JSON.stringify({ medianMs: metrics.medianMs, p95Ms: metrics.p95Ms, triangles: metrics.triangles }));
      }
    }
    // Inspect exposed board ends and stone seams as well as the production-facing views.
    if (process.argv.includes('--angles')) {
      await evaluate(`G.Render3D.setQuality('fine');`);
      for (const [kind, x, y] of [['tree', 16, 10.6], ['bush', 7.2, 5.4], ['well', 6, 11.4], ['bench', 13.5, 13.8]]) {
        for (const angle of [0, 45, 180]) {
          await evaluate(`window.courtTurnProp=G.Game.world.props.find(p=>p.kind===${JSON.stringify(kind)});
            window.courtOldRotation=courtTurnProp.rot;courtTurnProp.rot=${angle}*Math.PI/180;courtView(${x},${y});`);
          try {
            await saveCanvas(results.version + '-' + kind + '-angle-' + angle, `courtCrop(${JSON.stringify(kind)})`);
          } finally {
            await evaluate(`courtTurnProp.rot=courtOldRotation;courtView(${x},${y});`);
          }
          assert.equal(await evaluate('courtLayout()===courtBefore'), true);
        }
      }
      results.angleViews = 12;
    }
    await evaluate(`G.Render3D.setQuality('auto');courtView(16,10.6);for(let i=0;i<480;i++)G.Game.render(1/60);`);
    results.auto = await evaluate('G.Render3D.quality()');
    assert.equal(results.auto.mode, 'auto');
    assert.equal(await evaluate('G.Game.ctx.imageSmoothingEnabled'), false, 'preserve native pixel rendering');
    assert.equal(await evaluate('document.getElementById("errlog").hidden'), true);
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(output, results.version + '.json'), JSON.stringify(results, null, 2));
    console.log('PASS courtyard views, all three resolutions, unchanged collisions and automatic quality; exported model detail images.');
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill(); await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase());
    assert.match(path.basename(resolved), /^abyss-courtyard-detail-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
