'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const output = path.resolve(__dirname, '../../../.tmp-verify/courtyard-gate');

async function main() {
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge); fs.mkdirSync(output, { recursive: true });
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-iron-gate-'));
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const pending = new Map(), errors = [], checks = [], samples = [];
  let ws, sequence = 0;
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error('Timeout: ' + method)); }, 25000);
      pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function wait(expression) {
    for (let i = 0; i < 180; i++) { if (await evaluate(expression)) return; await delay(40); }
    throw Error('Timed out: ' + expression);
  }
  function pass(text) { checks.push(text); console.log('PASS ' + text); }
  async function shot(name) {
    const result = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(output, name + '.png'), Buffer.from(result.data, 'base64'));
    const crop = await evaluate(`(()=>{const game=G.Game,p=game.world.props.find(p=>p.doorStyle==='iron-double'),points=[];
      for(const x of [-65,65])for(const y of [-25,55])for(const z of [0,70]){
        const q=G.Render3D.project(p.x+x,p.y+y,z);points.push([q.x*game.canvas.width/G.Render3D.SW,q.y*game.canvas.height/G.Render3D.SH]);}
      const x0=Math.min(...points.map(p=>p[0])),x1=Math.max(...points.map(p=>p[0]));
      const y0=Math.min(...points.map(p=>p[1])),y1=Math.max(...points.map(p=>p[1]));
      const w=Math.max(x1-x0,(y1-y0)*4/3)*1.08,h=w*3/4;
      const c=document.createElement('canvas');c.width=800;c.height=600;const ctx=c.getContext('2d');ctx.imageSmoothingEnabled=false;
      ctx.drawImage(game.canvas,(x0+x1-w)/2,(y0+y1-h)/2,w,h,0,0,800,600);return c.toDataURL('image/png');})()`);
    fs.writeFileSync(path.join(output, name + '-detail.png'), Buffer.from(crop.split(',')[1], 'base64'));
  }
  async function interact() {
    await evaluate(`G.Input.clear();window.dispatchEvent(new KeyboardEvent('keydown',{key:'e',code:'KeyE'}));
      G.Game.update(1/60);G.Input.endFrame();window.dispatchEvent(new KeyboardEvent('keyup',{key:'e',code:'KeyE'}));G.Game.render(0);`);
    assert.equal(await evaluate('!!G.Game.doorTransition'), true);
  }
  async function finishTravel(map) {
    const phases = new Set();
    const source = await evaluate('({map:G.Game.world.mapId,x:G.Game.player.x,y:G.Game.player.y,opening:!!(G.Game.doorTransition.animateDoor&&G.Game.doorTransition.sourceDoor)})');
    for (let i = 0; i < 30; i++) {
      const state = await evaluate('G.Game.doorTransition&&({phase:G.Game.doorTransition.phase,alpha:G.Game.doorTransition.alpha,progress:G.Game.doorTransition.doorProgress,map:G.Game.world.mapId,x:G.Game.player.x,y:G.Game.player.y})');
      if (!state) break;
      phases.add(state.phase);
      if (state.phase !== 'in') {
        assert.equal(state.map, source.map);
        assert.deepEqual([state.x, state.y], [source.x, source.y], 'player stays in front of the source door until loading');
      }
      if (state.phase === 'opening') assert.equal(state.alpha, 0, 'opening remains visible before fading');
      if (source.opening && ['out', 'load'].includes(state.phase)) assert.equal(state.progress, 1, 'entry waits for the fully open door');
      if (state.phase === 'load') assert.equal(state.alpha, 1);
      await evaluate('G.Game.update(.05);G.Input.endFrame();G.Game.render(0);');
    }
    assert.equal(await evaluate('G.Game.doorTransition'), null);
    assert.equal(await evaluate('G.Game.world.mapId'), map);
    assert.deepEqual([...phases], source.opening ? ['opening', 'out', 'load', 'in'] : ['out', 'load', 'in']);
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort'); let port;
    for (let i = 0; i < 150; i++) {
      try { port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]); if (port) break; }
      catch (error) { if (!['ENOENT', 'EBUSY', 'EACCES'].includes(error.code)) throw error; }
      await delay(50);
    }
    assert.ok(port);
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
    await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.save');
    await evaluate(`G.Game.startStory('ch1.courtyard');G.Story.stop(G.Game);G.Input.clear();G.SceneTitle.clear();
      G.Game.time=7;G.Camera.shake=0;G.Render3D.setQuality('fine');
      window.gatePlace=(marker,dx=0,dy=0)=>{const p=G.Game.world.markers[marker];Object.assign(G.Game.player,{x:p.x+dx,y:p.y+dy,z:0,vz:0,dirX:0,dirY:-1});
        G.Camera.snapTo(G.Game.player.x,G.Game.player.y,G.Game.world);G.Render3D.snap(G.Game.player.x,G.Game.player.y);
        G.Input.clear();G.SceneTitle.clear();G.Story.update(G.Game,0);G.Game.render(0);};gatePlace('森林来向',0,22);`);
    for (const quality of ['fine', 'balanced', 'performance']) {
      await evaluate(`G.Render3D.setQuality(${JSON.stringify(quality)});for(let i=0;i<16;i++)G.Game.render(1/60);`);
      const metrics = await evaluate(`(()=>{const times=[];for(let i=0;i<30;i++){const t=performance.now();G.Game.render(1/60);times.push(performance.now()-t);}
        times.sort((a,b)=>a-b);return {median:times[15],p95:times[28],tris:G.Render3D.stats().tris};})()`);
      assert.ok(metrics.tris > 0 && Number.isFinite(metrics.p95)); samples.push({ quality, ...metrics });
      await shot('courtyard-closed-' + quality);
    }
    await evaluate('G.Render3D.setQuality("fine");gatePlace("森林来向",0,22);');
    // The opening stage has its own leaf progress and no transition blackout.
    for (const [name, progress] of [['half-open', .5], ['open', 1]]) {
      await evaluate(`G.Game.doorTransition={phase:'opening',alpha:0,doorProgress:${progress},animateDoor:true,sourceDoor:G.Game.world.props.find(p=>p.doorStyle==='iron-double')};G.Render3D.render(G.Game,0);`);
      await shot('courtyard-' + name);
    }
    await evaluate('G.Game.doorTransition=null;G.Game.render(0);');
    pass('the complete gate and its animated leaves render at all three quality levels');

    for (const dx of [-31, 0, 31]) {
      await evaluate(`gatePlace('森林来向',${dx});window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyW',key:'w'}));
        for(let i=0;i<90;i++){G.Game.update(1/60);G.Input.endFrame();}G.Input.clear();G.Game.render(0);`);
      const at = await evaluate('({x:G.Game.player.x,y:G.Game.player.y,r:G.Game.player.r})');
      assert.ok(at.y >= 32 + at.r - .1, 'closed gate blocks each lane of the widened opening');
    }
    pass('the closed gate seals all three entrance lanes against real player movement');
    await evaluate(`gatePlace('森林来向');G.Story.setFlag('ch1_庭院灯已点亮',1);
      G.Game.world.props.find(p=>p.kind==='barrel').broken=true;G.Fireflies.start(G.Game);G.BottledFlame.start(G.Game);
      window.gateCourt=G.Game.world;window.effectTime=()=>[G.Fireflies.remaining(G.Game),G.BottledFlame.remaining(G.Game)];`);
    await interact();
    const effectTime = await evaluate('effectTime()');
    await finishTravel('ch1.forest');
    assert.deepEqual(await evaluate('effectTime()'), effectTime);
    assert.equal(await evaluate('G.Game.player.dirY'), -1);
    assert.equal(await evaluate('G.Game.world.props.find(p=>p.kind==="door").doorStyle'), 'iron-double');
    await evaluate(`G.Fireflies.reset();G.BottledFlame.reset();gatePlace('庭院来向');`);
    await shot('forest-reverse');
    await interact(); await finishTravel('ch1.courtyard');
    assert.equal(await evaluate('G.Game.world===gateCourt'), true);
    assert.equal(await evaluate('G.Game.world.props.find(p=>p.kind==="barrel").broken'), true);
    assert.equal(await evaluate('G.Game.world.props.find(p=>p.label==="庭院灯").lit'), true);
    assert.equal(await evaluate('G.Game.player.dirY'), 1);
    pass('E waits for the complete opening before travel in both directions, with safe arrivals and preserved courtyard progress');

    await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await evaluate(`gatePlace('森林来向');`); await interact();
    assert.equal(await evaluate('G.Game.doorTransition.animateDoor'), false);
    await finishTravel('ch1.forest');
    await interact(); await finishTravel('ch1.courtyard');
    pass('reduced motion keeps the gate closed during the brief transition and still allows return travel');
    await command('Emulation.setEmulatedMedia', { features: [] });

    await evaluate(`gatePlace('森林来向',0,22);G.Game.persist();G.Game.toMenu();`);
    assert.equal(await evaluate('G.Game.continueSession("story",false)'), true);
    assert.equal(await evaluate('G.Game.world.props.at(-1).doorStyle'), 'iron-double');
    await evaluate('window.gateReloadPending=true;');
    await command('Page.reload', { ignoreCache: true });
    await wait('!window.gateReloadPending&&window.G&&G.Game&&G.Game.canvas&&G.Game.save');
    assert.equal(await evaluate('G.Game.continueSession("story",false)'), true);
    assert.equal(await evaluate('G.Game.world.mapId'), 'ch1.courtyard');
    assert.equal(await evaluate('G.Game.world.props.at(-1).tw'), 3);
    await evaluate('G.SceneTitle.clear();G.Render3D.setQuality("fine");G.Game.render(0);');
    await shot('courtyard-final');
    assert.deepEqual(await evaluate('G.Map.errors()'), []);
    assert.deepEqual(errors, []); assert.equal(await evaluate('document.getElementById("errlog").hidden'), true);
    pass('save, continue and page reload retain the iron gate and restored state without runtime errors');
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ checks, samples }, null, 2));
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill();
    await Promise.race([exited, delay(1000)]); await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase()); assert.match(path.basename(resolved), /^abyss-iron-gate-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
