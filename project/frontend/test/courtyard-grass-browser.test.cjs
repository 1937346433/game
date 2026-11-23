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
const root = path.resolve(__dirname, '..');
const output = path.resolve(root, '../../.tmp-verify/courtyard-grass');
const snapshot = path.join(output, 'runtime');
const baseline = process.argv.includes('--baseline');
const changed = ['/js/views/scene.js', '/js/render3d.js'];
const reportRoot = path.resolve(root, '../../output/courtyard-grass');

async function main() {
  fs.mkdirSync(output, { recursive: true });
  if (process.argv.includes('--capture-baseline')) {
    assert.equal(fs.existsSync(snapshot), false, 'do not overwrite the comparison baseline');
    fs.mkdirSync(snapshot);
    for (const file of ['js', 'css', 'index.html']) fs.cpSync(path.join(root, file), path.join(snapshot, file), { recursive: true });
    return;
  }
  const frozen = fs.existsSync(snapshot) && !process.argv.includes('--live');
  if (baseline) assert.ok(frozen, 'capture the runtime before changing grass');
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge, 'Edge is installed');
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-grass-'));
  const fallback = createServer();
  const server = http.createServer((req, res) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname.startsWith('/grass-review/')) {
      const file = path.resolve(reportRoot, '.' + pathname.slice('/grass-review'.length));
      const type = { '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(file)];
      if (!file.startsWith(reportRoot + path.sep) || !type) { res.writeHead(403); res.end(); return; }
      fs.readFile(file, (error, data) => { res.writeHead(error ? 404 : 200, { 'Content-Type': type }); res.end(error ? '' : data); }); return;
    }
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }[path.extname(pathname)];
    if (type && frozen && (pathname === '/index.html' || pathname.startsWith('/js/') || pathname.startsWith('/css/'))) {
      const base = !baseline && changed.includes(pathname) ? root : snapshot, file = path.resolve(base, '.' + pathname);
      if (!file.startsWith(base + path.sep)) { res.writeHead(403); res.end(); return; }
      fs.readFile(file, (error, data) => {
        if (error) { res.writeHead(404); res.end(); return; }
        if (pathname === '/js/views/scene.js') data = data.toString().replace('init: function (prim) { P = prim; }',
          'init: function (prim) { P = prim; window.grassTestPort = prim; }');
        res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(data);
      });
    } else fallback.emit('request', req, res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const pending = new Map(), errors = []; let ws, sequence = 0;
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error('Timeout: ' + method)); }, 25000);
      pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const r = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async function wait(expression) {
    for (let i = 0; i < 150; i++) { if (await evaluate(expression)) return; await delay(50); }
    throw Error('Timed out: ' + expression);
  }
  const version = baseline ? 'before' : 'after';
  async function capture(name) {
    const url = await evaluate('G.Game.canvas.toDataURL("image/png")');
    fs.writeFileSync(path.join(output, version + '-' + name + '.png'), Buffer.from(url.split(',')[1], 'base64'));
  }
  const hashes = Object.fromEntries(['index.html', 'js/game.js', 'js/map-data.js', ...changed.map(p => p.slice(1))].map(file => {
    const base = frozen && (baseline || !changed.includes('/' + file)) ? snapshot : root;
    return [file, createHash('sha256').update(fs.readFileSync(path.join(base, file))).digest('hex')];
  }));
  const results = { version, runtime: frozen ? 'frozen comparison runtime' : 'live runtime', hashes,
    machine: { platform: os.platform(), arch: os.arch(), cpu: os.cpus()[0]?.model, ramGiB: +(os.totalmem() / 2 ** 30).toFixed(1) }, views: [] };
  try {
    const portFile = path.join(profile, 'DevToolsActivePort'); let port;
    for (let i = 0; i < 150; i++) {
      try { port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]); if (port > 0) break; }
      catch (e) { if (!['ENOENT', 'EBUSY', 'EACCES'].includes(e.code)) throw e; }
      await delay(50);
    }
    assert.ok(port);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      const p = pending.get(data.id); if (!p) return;
      pending.delete(data.id); clearTimeout(p.timer);
      if (data.error) p.reject(Error(data.error.message)); else p.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    if (process.argv.includes('--report')) {
      await command('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/grass-review/index.html' });
      await wait('document.querySelectorAll("img").length===3&&Array.from(document.images).every(i=>i.complete&&i.naturalWidth>0)');
      const screenshot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(path.join(reportRoot, 'review.png'), Buffer.from(screenshot.data, 'base64'));
      await evaluate(`document.getElementById('view').value='roots';document.getElementById('view').dispatchEvent(new Event('change'));`);
      await wait('Array.from(document.images).every(i=>i.complete&&i.naturalWidth>0)');
      assert.equal(await evaluate('document.getElementById("after").getAttribute("src")'), 'after-roots.png');
      await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      assert.equal(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'), true);
      assert.deepEqual(errors, []); console.log('PASS comparison report: images, view selector and narrow layout.'); return;
    }
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/index.html' });
    await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.save');
    await evaluate(`G.Story.clear();G.Game.startStory('ch1.courtyard');G.Input.clear();G.Game.time=7;G.Camera.shake=0;
      window.grassLayout=()=>JSON.stringify({grid:Array.from(G.Game.world.grid),terrain:Array.from(G.Game.world.terrainGrid),
        markers:G.Game.world.markers,props:G.Game.world.props.map(p=>[p.kind,p.x,p.y,p.tw,p.th,p.h,p.rot,p.solidNow]),
        blocks:G.Game.world.blocks.map(b=>[b.x0,b.y0,b.x1,b.y1])});
      window.grassBefore=grassLayout();
      window.grassView=(x,y)=>{G.Game.player.x=x*32+16;G.Game.player.y=y*32+16;G.Game.player.dirX=0;G.Game.player.dirY=-1;
        G.Camera.snapTo(G.Game.player.x,G.Game.player.y,G.Game.world);G.Camera.shake=0;
        G.Render3D.snap(G.Game.player.x,G.Game.player.y);G.Game.render(0);};
      window.grassMeasure=()=>{const samples=[];for(let i=0;i<120;i++){const start=performance.now();G.Game.render(1/60);samples.push(performance.now()-start);}
        samples.sort((a,b)=>a-b);return {medianMs:samples[60],p95Ms:samples[114],triangles:G.Render3D.stats().tris,
          quality:G.Render3D.quality(),grass:G.Views.scene.grassStats?.()};};`);
    results.layoutHash = createHash('sha256').update(await evaluate('grassBefore')).digest('hex');
    if (!baseline) {
      results.firstSceneFrameMs = await evaluate(`(()=>{const start=performance.now();G.Game.render(0);return performance.now()-start;})()`);
      results.coldGrassFrameMs = await evaluate(`(()=>{G.Views.scene.invalidateGrass();
        const start=performance.now();G.Game.render(0);return performance.now()-start;})()`);
    }
    if (process.argv.includes('--smoke')) {
      for (const quality of ['fine', 'balanced', 'performance', 'auto']) {
        await evaluate(`G.Render3D.setQuality('${quality}');grassView(14,13.6);for(let i=0;i<90;i++)G.Game.render(1/60);`);
        const metrics = await evaluate('grassMeasure()'); results.views.push(metrics);
        assert.ok(metrics.grass.bytes <= 262144 && metrics.grass.triangles <= metrics.grass.triangleBudget);
      }
      results.simulationAndRender = await evaluate(`(()=>{const a=[];for(let i=0;i<120;i++){
        const start=performance.now();G.Game.update(1/60);G.Game.render(1/60);a.push(performance.now()-start);}
        a.sort((a,b)=>a-b);return {medianMs:a[60],p95Ms:a[114]};})()`);
      assert.equal(await evaluate('grassLayout()===grassBefore'), true);
      assert.deepEqual(await evaluate('G.Map.errors()'), []); assert.deepEqual(errors, []);
      fs.writeFileSync(path.join(output, 'live-smoke.json'), JSON.stringify(results, null, 2));
      console.log('PASS current game integration: ' + JSON.stringify({ coldGrassFrameMs: results.coldGrassFrameMs,
        simulationAndRender: results.simulationAndRender, cache: results.views[3].grass })); return;
    }
    if (process.argv.includes('--paired')) {
      assert.ok(!baseline && frozen, 'paired comparison requires the original scene snapshot');
      await evaluate('window.refinedGrassScene=G.Views.scene;');
      await evaluate(fs.readFileSync(path.join(snapshot, 'js/views/scene.js'), 'utf8'));
      await evaluate('window.baselineGrassScene=G.Views.scene;baselineGrassScene.init(grassTestPort);G.Views.scene=refinedGrassScene;');
      results.paired = [];
      for (const quality of ['fine', 'balanced', 'performance']) {
        await evaluate(`G.Render3D.setQuality('${quality}');`);
        for (const [view, x, y] of [['entry', 16, 16.8], ['path', 14, 13.6], ['roots', 3.8, 6.8], ['bush', 7.2, 5.4], ['wet', 5, 14.2]]) {
          await evaluate(`grassView(${x},${y});`);
          const pair = await evaluate(`(()=>{const samples={before:[],after:[]};for(const name of ['before','after','after','before']){
            G.Views.scene=name==='before'?baselineGrassScene:refinedGrassScene;for(let i=0;i<60;i++)G.Game.render(1/60);
            for(let i=0;i<100;i++){const start=performance.now();G.Game.render(1/60);samples[name].push(performance.now()-start);}}
            const result={};for(const name of ['before','after']){const a=samples[name].sort((a,b)=>a-b);result[name]={medianMs:a[100],p95Ms:a[190]};}
            G.Views.scene=refinedGrassScene;return result;})()`);
          results.paired.push({ view, quality, ...pair }); console.log('paired ' + quality + '/' + view + ': ' + JSON.stringify(pair));
        }
      }
      fs.writeFileSync(path.join(output, 'paired.json'), JSON.stringify(results, null, 2));
      assert.deepEqual(errors, []); return;
    }
    for (const quality of ['fine', 'balanced', 'performance']) {
      await evaluate(`G.Render3D.setQuality('${quality}');`);
      for (const [view, x, y] of [['entry', 16, 16.8], ['path', 14, 13.6], ['roots', 3.8, 6.8], ['bush', 7.2, 5.4], ['wet', 5, 14.2]]) {
        await evaluate(`grassView(${x},${y});for(let i=0;i<90;i++)G.Game.render(1/60);`);
        const metrics = await evaluate('grassMeasure()');
        if (!baseline) { assert.ok(metrics.grass.triangles <= metrics.grass.triangleBudget); assert.ok(metrics.grass.bytes <= 262144); }
        assert.equal(await evaluate('grassLayout()===grassBefore'), true);
        assert.deepEqual(await evaluate('G.Map.errors()'), []);
        results.views.push({ view, ...metrics });
        if (quality === 'fine') await capture(view);
        console.log(quality + '/' + view + ': ' + JSON.stringify({ median: metrics.medianMs, p95: metrics.p95Ms, grass: metrics.grass }));
      }
    }
    await evaluate(`G.Render3D.setQuality('fine');grassView(14,16.2);`); await capture('warm-lamp');
    for (const effect of ['Fireflies', 'BottledFlame']) {
      await evaluate(`grassView(12,14);G.${effect}.start(G.Game);G.${effect}.update(G.Game,.5);G.Game.render(0);`);
      assert.ok(await evaluate(`G.${effect}.items(G.Game).length>0`)); await capture(effect.toLowerCase());
      await evaluate(`G.${effect}.reset();G.Game.render(0);`);
    }
    // Pitch checks reuse production projection and depth, leaving the public camera unchanged.
    for (const [name, pitch] of [['low-angle', .48], ['top-angle', 1.12]]) {
      await evaluate(`grassView(12,14);window.originalGrassDraw=G.Views.scene.drawWorld;
        G.Views.scene.drawWorld=function(w){G.Render3D.setCamera(G.Game.player.x,G.Game.player.y-60,0,360,${pitch});originalGrassDraw(w);};
        G.Game.render(0);`);
      try { await capture(name); } finally { await evaluate('G.Views.scene.drawWorld=originalGrassDraw;G.Game.render(0);'); }
    }
    if (!baseline) {
      results.distribution = await evaluate('G.Views.scene.grassDistribution()');
      fs.writeFileSync(path.join(output, 'distribution.json'), JSON.stringify(results.distribution));
      delete results.distribution;
      const original = await evaluate('JSON.stringify(G.Views.scene.grassDistribution())');
      for (let i = 0; i < 4; i++) await evaluate(`G.Game.startStory('ch1.hall');G.Game.render(0);G.Game.startStory('ch1.courtyard');G.Game.render(0);`);
      assert.equal(await evaluate('JSON.stringify(G.Views.scene.grassDistribution())'), original);
      results.cache = await evaluate('G.Views.scene.grassStats()');
    }
    await evaluate(`G.Render3D.setQuality('auto');grassView(14,13.6);for(let i=0;i<480;i++)G.Game.render(1/60);`);
    results.auto = await evaluate('grassMeasure()');
    results.simulationAndRender = await evaluate(`(()=>{const a=[];for(let i=0;i<120;i++){
      const start=performance.now();G.Game.update(1/60);G.Game.render(1/60);a.push(performance.now()-start);}
      a.sort((a,b)=>a-b);return {medianMs:a[60],p95Ms:a[114]};})()`);
    assert.equal(results.auto.quality.mode, 'auto');
    assert.equal(await evaluate('G.Game.ctx.imageSmoothingEnabled'), false);
    assert.equal(await evaluate('document.getElementById("errlog").hidden'), true);
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(output, version + '.json'), JSON.stringify(results, null, 2));
    console.log('PASS grass views, quality budgets, lighting, camera pitch and repeat visits.');
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill(); await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase()); assert.match(path.basename(resolved), /^abyss-grass-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
