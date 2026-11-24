'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const output = path.resolve(__dirname, '../../../.tmp-verify/forest-boundary');

async function main() {
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge, 'Edge is installed'); fs.mkdirSync(output, { recursive: true });
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-forest-boundary-'));
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const pending = new Map(), errors = [], checks = [], views = [], contacts = [];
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
    throw Error('Timed out: ' + expression + '; ' + errors.join('; '));
  }
  function pass(message) { checks.push(message); console.log('PASS ' + message); }
  async function shot(name) {
    const result = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(output, name + '.png'), Buffer.from(result.data, 'base64'));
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
      pending.delete(data.id); clearTimeout(item.timer); if (data.error) item.reject(Error(data.error.message)); else item.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await command('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/index.html' });
    await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.save');
    await evaluate(`G.Game.startStory('ch1.forest');G.Story.stop(G.Game);G.Story.clear();G.Input.clear();
      G.Game.enemies=[];G.Game.time=7;G.Camera.shake=0;G.SceneTitle.clear();G.Render3D.setQuality('fine');
      G.Fireflies.reset();G.BottledFlame.reset();
      window.boundaryDefinition=JSON.stringify(G.Map.source('ch1.forest'));
      window.boundaryLayout=()=>JSON.stringify({grid:Array.from(G.Game.world.grid),terrain:Array.from(G.Game.world.terrainGrid),
        markers:G.Game.world.markers,props:G.Game.world.props.map(p=>[p.kind,p.x,p.y,p.tw,p.th,p.h,p.rot,p.solidNow]),
        blocks:G.Game.world.blocks.map(b=>[b.x0,b.y0,b.x1,b.y1])});
      window.boundaryOriginal=boundaryLayout();
      window.boundaryClear=(x,y)=>{const w=G.Game.world,p=G.Game.player,q=w.resolveCircle(x,y,p.r);
        return !w.isSolidAt(x,y)&&Math.hypot(q.x-x,q.y-y)<.05;};
      window.boundaryPlace=(x,y)=>{const p=G.Game.player;p.x=x;p.y=y;p.z=0;p.vz=0;p.dirX=0;p.dirY=-1;
        G.Input.clear();G.Camera.snapTo(x,y,G.Game.world);G.Render3D.snap(x,y);G.Camera.shake=0;G.SceneTitle.clear();G.Game.render(0);};
      window.boundaryView=(row)=>{const w=G.Game.world;let candidates=[];
        for(let x=1;x<w.W-1;x++){const px=x*32+16,py=row*32+16;
          if(!w.isBlocked(x,row)&&w.terrainGrid[row*w.W+x]!==1&&boundaryClear(px,py))candidates.push(x);}
        if(!candidates.length)throw Error('no clear road viewpoint '+row);
        const x=candidates[Math.floor(candidates.length/2)]*32+16;boundaryPlace(x,row*32+16);return{x,y:row*32+16};};
      window.boundaryHold=(codes,frames)=>{const p=G.Game.player;G.Input.clear();
        for(const code of codes)window.dispatchEvent(new KeyboardEvent('keydown',{code,key:code.slice(3).toLowerCase()}));
        for(let frame=0;frame<frames;frame++){G.Game.update(1/60);G.Input.endFrame();
          if(!boundaryClear(p.x,p.y))throw Error('player entered solid geometry at '+p.x+','+p.y);
          if(p.z!==0)throw Error('walking boundary player left the ground');}
        G.Input.clear();G.Camera.snapTo(p.x,p.y,G.Game.world);G.Render3D.snap(p.x,p.y);G.Game.render(0);return{x:p.x,y:p.y};};`);
    await evaluate('boundaryView(52);');
    const beforeHash = createHash('sha256').update(await evaluate('boundaryOriginal')).digest('hex');
    const initialStats = await evaluate('G.Views.forestBoundary.stats()');
    assert.ok(initialStats && typeof initialStats === 'object', 'forest boundary exposes bounded render statistics');
    assert.ok(initialStats.trees > 0 && initialStats.shrubs > 0 && initialStats.segments > 0, 'tree, understory and collision contour layers exist');
    assert.ok(Number.isFinite(initialStats.bytes) && initialStats.bytes > 0, 'finite boundary cache');

    for (const [name, row] of [['entry',52],['lower',43],['middle',33],['upper',21],['north',12]]) {
      for (const [side, code, inward] of [['left','KeyA','KeyD'],['right','KeyD','KeyA']]) {
        const start = await evaluate(`boundaryView(${row})`);
        const contact = await evaluate(`boundaryHold([${JSON.stringify(code)}],150)`);
        const settled = await evaluate(`boundaryHold([${JSON.stringify(code)}],35)`);
        assert.ok(Math.abs(settled.x-contact.x)<.1 && Math.abs(settled.y-contact.y)<.1, 'outward input settles against the visible forest boundary');
        assert.ok(Math.abs(settled.x-start.x)>12, name + '/' + side + ' can approach the boundary from the road');
        await shot(name + '-' + side + '-contact');
        const along = await evaluate(`boundaryHold([${JSON.stringify(code)},'KeyW'],55)`);
        const escaped = await evaluate(`boundaryHold([${JSON.stringify(inward)}],30)`);
        assert.ok(Math.hypot(escaped.x-along.x,escaped.y-along.y)>10, name + '/' + side + ' can move back out of edge contact');
        contacts.push({name,row,side,start,contact:settled,along,escaped});
        assert.equal(await evaluate('boundaryLayout()===boundaryOriginal'),true);
      }
    }
    pass('ten left/right edge approaches stop on collision, slide safely and can return to the road without ground penetration');

    for (const quality of ['fine','balanced','performance']) {
      await evaluate(`G.Render3D.setQuality(${JSON.stringify(quality)});`);
      for (const [name,row] of [['entry',52],['lower',43],['middle',33],['upper',21],['north',12]]) {
        await evaluate(`boundaryView(${row});for(let i=0;i<20;i++)G.Game.render(1/60);`);
        const metrics = await evaluate(`(()=>{const a=[];for(let i=0;i<30;i++){const t=performance.now();G.Game.render(1/60);a.push(performance.now()-t);}
          a.sort((a,b)=>a-b);return {medianMs:a[15],p95Ms:a[28],triangles:G.Render3D.stats().tris,boundary:G.Views.forestBoundary.stats()};})()`);
        assert.ok(metrics.triangles>0 && Number.isFinite(metrics.p95Ms));
        assert.ok(metrics.boundary.triangles > 0 && metrics.boundary.drawnTrees > 0 && metrics.boundary.drawnShrubs > 0);
        assert.equal(metrics.boundary.builds, initialStats.builds, 'camera movement and quality switches reuse the same boundary cache');
        assert.ok(metrics.boundary.bytes <= 512 * 1024, 'boundary cache stays bounded even when another mesh detail level is initialized');
        views.push({quality,name,...metrics});
        if(quality==='fine')await shot(name+'-center');
        console.log(quality+'/'+name+': '+metrics.medianMs+'/'+metrics.p95Ms+' ms, '+metrics.triangles+' triangles');
      }
    }
    pass('five full scenes render at all three quality settings with recorded boundary and frame budgets');

    await evaluate('G.Render3D.setQuality("fine");');
    for (const [name,pitch] of [['low',.48],['high',1.12]]) for(const row of [43,33,21]) {
      await evaluate(`boundaryView(${row});window.boundaryOriginalDraw=G.Views.scene.drawWorld;
        window.boundaryOriginalFade=G.Render3D.coverFade.enabled;G.Render3D.coverFade.enabled=false;
        G.Views.scene.drawWorld=function(w){G.Render3D.setCamera(G.Game.player.x,G.Game.player.y-60,0,360,${pitch});boundaryOriginalDraw(w);};
        G.Game.render(0);`);
      try { await shot('pitch-'+name+'-'+row); }
      finally { await evaluate('G.Views.scene.drawWorld=boundaryOriginalDraw;G.Render3D.coverFade.enabled=boundaryOriginalFade;G.Game.render(0);'); }
    }
    pass('lower and higher camera pitch render the vegetation as grounded geometry from six supplementary viewpoints');

    for(const [width,height,dpr]of [[1920,1080,1],[800,450,1],[375,812,2]]) {
      await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:dpr,mobile:false});
      // Emulation schedules the native resize event asynchronously. Let it settle
      // before drawing, otherwise a later resize can clear the frozen test canvas.
      await delay(100);
      await evaluate('G.Game.resize();boundaryView(33);');
      assert.equal(await evaluate(`(()=>{const a=document.getElementById('app').getBoundingClientRect(),m=document.getElementById('hud-location').getBoundingClientRect();
        return m.left>=a.left&&m.right<=a.right+.1&&m.top>=a.top&&m.bottom<=a.bottom;})()`),true);
      assert.equal(await evaluate('G.Game.ctx.imageSmoothingEnabled'),false);
      assert.equal(await evaluate(`(()=>{const c=G.Game.canvas,data=G.Game.ctx.getImageData(0,0,c.width,c.height).data;let lit=0;
        for(let i=0;i<data.length;i+=128)if(data[i]+data[i+1]+data[i+2]>24)lit++;return lit>100;})()`),true,
        'the actual game canvas contains scene pixels after resize');
      await shot('viewport-'+width+'-dpr'+dpr);
    }
    pass('wide, narrow and high-DPR outputs preserve the forest silhouettes and HUD bounds');

    await evaluate('G.Game.loadMap("ch1.courtyard");G.Game.render(0);G.Game.loadMap("ch1.forest");boundaryView(33);');
    assert.equal(await evaluate('boundaryLayout()===boundaryOriginal'),true);
    assert.equal(await evaluate('JSON.stringify(G.Map.source("ch1.forest"))===boundaryDefinition'),true);
    await evaluate('G.Render3D.setQuality("auto");for(let i=0;i<360;i++)G.Game.render(1/60);');
    const auto=await evaluate('G.Render3D.quality()');assert.equal(auto.mode,'auto');
    assert.deepEqual(errors,[]);assert.deepEqual(await evaluate('G.Map.errors()'),[]);
    assert.equal(await evaluate('document.getElementById("errlog").hidden'),true);
    pass('scene revisits retain identical map, props, collision and source data without runtime errors');
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks,beforeHash,initialStats,contacts,views,auto},null,2));
  }finally{
    if(ws?.readyState===WebSocket.OPEN){await command('Browser.close').catch(()=>{});ws.close();}
    if(child.exitCode===null)child.kill();await Promise.race([exited,delay(1000)]);await new Promise(resolve=>server.close(resolve));
    const resolved=fs.realpathSync(profile);assert.equal(path.dirname(resolved).toLowerCase(),temp.toLowerCase());assert.match(path.basename(resolved),/^abyss-forest-boundary-/);
    fs.rmSync(resolved,{recursive:true,force:true,maxRetries:4,retryDelay:150});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
