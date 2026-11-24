'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const output = path.resolve(__dirname, '../../../.tmp-verify/forest-path');

async function main() {
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge); fs.mkdirSync(output, { recursive: true });
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-forest-'));
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const pending = new Map(), errors = [], checks = [], samples = [];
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
    for (let i = 0; i < 180; i++) { if (await evaluate(expression)) return; await delay(40); }
    throw Error('Timed out: ' + expression + '; ' + errors.join('; '));
  }
  function pass(message) { checks.push(message); console.log('PASS ' + message); }
  async function shot(name) {
    const result = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(output, name + '.png'), Buffer.from(result.data, 'base64'));
  }
  async function position(marker) {
    await evaluate(`(()=>{const p=G.Game.world.markers[${JSON.stringify(marker)}];if(!p)throw Error('missing marker');
      G.Game.player.x=p.x;G.Game.player.y=p.y;G.Camera.snapTo(p.x,p.y,G.Game.world);G.Render3D.snap(p.x,p.y);G.Input.clear();G.Game.render(0);})()`);
  }
  async function interact() {
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'e',code:'KeyE'}));G.Game.update(1/60);G.Input.endFrame();
      window.dispatchEvent(new KeyboardEvent('keyup',{key:'e',code:'KeyE'}));G.Game.render(0);`);
  }
  async function finishTravel(map) {
    const phases = new Set();
    for (let i = 0; i < 30; i++) {
      const phase = await evaluate('G.Game.doorTransition?.phase'); if (!phase) break;
      phases.add(phase); await evaluate('G.Game.update(.05);G.Input.endFrame();G.Game.render(0);');
    }
    assert.equal(await evaluate('G.Game.doorTransition'), null);
    assert.equal(await evaluate('G.Game.world.mapId'), map);
    assert.ok(phases.has('load') && phases.has('in'));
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
    await evaluate(`G.Game.startStory('ch1.courtyard');G.Input.clear();G.SceneTitle.clear();G.Render3D.setQuality('fine');
      G.Story.setFlag('ch1_庭院灯已点亮',1);G.Fireflies.start(G.Game);G.BottledFlame.start(G.Game);
      G.Fireflies.update(G.Game,7);G.BottledFlame.update(G.Game,7);
      window.forestCourt=G.Game.world;
      window.effectTime=()=>[G.Fireflies.remaining(G.Game),G.BottledFlame.remaining(G.Game)];`);
    await position('森林来向'); await shot('courtyard-north');
    const effectTime = await evaluate('effectTime()');
    await interact(); assert.equal(await evaluate('!!G.Game.doorTransition'), true);
    await finishTravel('ch1.forest');
    assert.deepEqual(await evaluate('effectTime()'), effectTime);
    assert.equal(await evaluate('G.Game.player.dirY'), -1);
    assert.equal(await evaluate('document.getElementById("map-text").textContent'), await evaluate('G.Game.world.mapName'));
    assert.deepEqual(await evaluate('G.Map.errors()'), []);
    await evaluate('window.forestWorld=G.Game.world;');
    pass('the courtyard north gate enters the southern forest trail, facing north with both effect timers preserved');
    await position('庭院来向'); await interact(); await finishTravel('ch1.courtyard');
    assert.equal(await evaluate('G.Game.world===forestCourt'), true);
    assert.equal(await evaluate('G.Game.player.dirY'), 1);
    assert.equal(await evaluate('G.Game.world.props.find(p=>p.label==="庭院灯").lit'), true);
    await position('森林来向'); await interact(); await finishTravel('ch1.forest');
    assert.equal(await evaluate('G.Game.world===forestWorld'), true);
    assert.deepEqual(await evaluate('effectTime()'), effectTime);
    pass('the return gate restores the courtyard instance and keeps its lamp state; entering again reuses the forest instance');

    for(const [marker,dx,dy,flag]of [['林间长椅',1.5,0,'ch1_林间留言'],['林中雨痕',-1,0,'ch1_林路雨痕'],['林路尽头',0,1.2,'ch1_北侧密林']]){
      await evaluate(`(()=>{const a=G.Game.world.markers[${JSON.stringify(marker)}],p=G.Game.player;
        p.x=a.x+${dx}*32;p.y=a.y+${dy}*32;G.Camera.snapTo(p.x,p.y,G.Game.world);G.Render3D.snap(p.x,p.y);G.Input.clear();G.Story.update(G.Game,0);G.Game.render(0);})()`);
      await interact();assert.equal(await evaluate(`G.Story.flag(${JSON.stringify(flag)})`),1);
      assert.equal(await evaluate('G.Game.state'),'story');
      assert.ok((await evaluate('G.Story.ui().text')).length>10);
      await evaluate('G.Story.stop(G.Game);G.Input.clear();');
    }
    await position('庭院来向');
    pass('all three roadside investigation points respond to E and retain their story flags');

    // Walk the full route using real movement keys; pathfinding only supplies waypoints.
    const journey = await evaluate(`(()=>{
      const game=G.Game,w=game.world,p=game.player,T=G.TILE,step=16,W=w.W*2,H=w.H*2;
      const clear=(x,y)=>{if(x<0||y<0||x>=W||y>=H)return false;
        const px=x*step+8,py=y*step+8,q=w.resolveCircle(px,py,p.r);return Math.hypot(q.x-px,q.y-py)<.01;};
      const start=[Math.floor(p.x/step),Math.floor(p.y/step)],queue=[start],prev=new Map([[start[1]*W+start[0],-1]]);
      let end=-1;
      for(let at=0;at<queue.length;at++){const [x,y]=queue[at];if(y*step<13*T){end=y*W+x;break;}
        for(const [dx,dy] of [[0,-1],[-1,0],[1,0],[0,1]]){const xx=x+dx,yy=y+dy,k=yy*W+xx;
          if(prev.has(k)||!clear(xx,yy))continue;prev.set(k,y*W+x);queue.push([xx,yy]);}}
      if(end<0)throw Error('no path from southern entry to northern endpoint');
      const route=[];for(let k=end;k!==-1;k=prev.get(k))route.push([k%W*step+8,Math.floor(k/W)*step+8]);route.reverse();
      G.SceneTitle.clear();let frames=0;
      for(const [x,y]of route){for(let frame=0;frame<40;frame++){
        const dx=x-p.x,dy=y-p.y;if(Math.hypot(dx,dy)<3)break;
        G.Input.clear();const code=Math.abs(dx)>Math.abs(dy)?(dx<0?'KeyA':'KeyD'):(dy<0?'KeyW':'KeyS');
        window.dispatchEvent(new KeyboardEvent('keydown',{code,key:code.slice(3).toLowerCase()}));
        game.update(1/60);G.Input.endFrame();frames++;
        if(frame===39)throw Error('movement blocked at '+x+','+y+' from '+p.x+','+p.y);}}
      G.Input.clear();game.render(0);return {waypoints:route.length,frames,end:[p.x,p.y],map:w.mapId};})()`);
    assert.equal(journey.map, 'ch1.forest'); assert.ok(journey.end[1] < 13 * 32 + 16);
    fs.writeFileSync(path.join(output, 'journey.json'), JSON.stringify(journey, null, 2));
    pass('actual WASD movement traverses the complete northbound path without collision traps');

    await evaluate(`G.Fireflies.reset();G.BottledFlame.reset();window.forestView=(row)=>{const w=G.Game.world;let best=null;
      for(let y=row;y<=row+1;y++)for(let x=1;x<w.W-1;x++){if(w.terrainGrid[y*w.W+x]===1||w.isBlocked(x,y))continue;
        const px=x*32+16,py=y*32+16,q=w.resolveCircle(px,py,G.Game.player.r);if(Math.hypot(q.x-px,q.y-py)>.01)continue;
        if(!best||Math.abs(x-w.W/2)<best.score)best={x:px,y:py,score:Math.abs(x-w.W/2)};}
      if(!best)throw Error('no trail viewpoint '+row);G.Game.player.x=best.x;G.Game.player.y=best.y;
      G.Camera.snapTo(best.x,best.y,w);G.Render3D.snap(best.x,best.y);G.Camera.shake=0;G.SceneTitle.clear();G.Story.update(G.Game,0);G.Game.render(0);};`);
    for (const quality of ['fine', 'balanced', 'performance']) {
      await evaluate(`G.Render3D.setQuality(${JSON.stringify(quality)});`);
      for (const [name, row] of [['entry',52],['lower',43],['middle',33],['upper',21],['north',12]]) {
        await evaluate(`forestView(${row});for(let i=0;i<24;i++)G.Game.render(1/60);`);
        const metrics=await evaluate(`(()=>{const times=[];for(let i=0;i<40;i++){const t=performance.now();G.Game.render(1/60);times.push(performance.now()-t);}
          times.sort((a,b)=>a-b);return {median:times[20],p95:times[38],tris:G.Render3D.stats().tris,grass:G.Views.scene.grassStats()};})()`);
        samples.push({quality,name,...metrics}); assert.ok(metrics.tris>0 && Number.isFinite(metrics.p95));
        console.log(quality+'/'+name+': '+metrics.median+'/'+metrics.p95+' ms, '+metrics.tris+' triangles');
        if(quality==='fine')await shot('forest-'+name);
      }
    }
    pass('five forest viewpoints render without errors at all three quality levels');
    for(const [width,height,dpr]of [[1920,1080,1],[800,450,1],[375,812,2]]){
      await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:dpr,mobile:false});
      await evaluate('G.Game.resize();G.Render3D.setQuality("fine");forestView(33);');
      assert.equal(await evaluate(`(()=>{const a=document.getElementById('app').getBoundingClientRect(),m=document.getElementById('hud-location').getBoundingClientRect();
        return m.left>=a.left&&m.right<=a.right+.1&&m.top>=a.top&&m.bottom<=a.bottom;})()`),true);
      assert.equal(await evaluate('G.Game.ctx.imageSmoothingEnabled'),false);
      await shot('forest-'+width+'-dpr'+dpr);
    }
    await evaluate('G.Fireflies.start(G.Game);G.BottledFlame.start(G.Game);G.Game.render(0);');
    await shot('forest-active-items');
    await evaluate('G.Render3D.setQuality("auto");for(let i=0;i<360;i++)G.Game.render(1/60);');
    const auto=await evaluate('G.Render3D.quality()');assert.equal(auto.mode,'auto');
    pass('wide and narrow viewports keep the scene label and item statuses inside the game frame; automatic quality stays active');

    await evaluate('G.Game.persist();window.forestSaved=G.Game.save.sessions.story;window.forestSavedPosition=[G.Game.player.x,G.Game.player.y];G.Game.toMenu();');
    assert.equal(await evaluate('G.Game.continueSession("story",false)'),true);
    assert.equal(await evaluate('G.Game.world.mapId'),'ch1.forest');
    assert.deepEqual(await evaluate('[G.Game.player.x,G.Game.player.y]'),await evaluate('forestSavedPosition'));
    assert.equal(await evaluate('document.getElementById("errlog").hidden'),true);assert.deepEqual(errors,[]);
    pass('saving and continuing restores the exact forest position without runtime errors');
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks,journey,samples,auto},null,2));
  } finally {
    if(ws?.readyState===WebSocket.OPEN){await command('Browser.close').catch(()=>{});ws.close();}
    if(child.exitCode===null)child.kill();await Promise.race([exited,delay(1000)]);await new Promise(resolve=>server.close(resolve));
    const resolved=fs.realpathSync(profile);assert.equal(path.dirname(resolved).toLowerCase(),temp.toLowerCase());assert.match(path.basename(resolved),/^abyss-forest-/);
    fs.rmSync(resolved,{recursive:true,force:true,maxRetries:4,retryDelay:150});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
