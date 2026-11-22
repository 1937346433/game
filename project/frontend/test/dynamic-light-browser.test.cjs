'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const output = path.resolve(__dirname, '../../../.tmp-verify/dynamic-light');

async function main() {
  const edge = process.env.EDGE_PATH || [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  ].find(fs.existsSync);
  assert.ok(edge, 'Set EDGE_PATH to an Edge executable');
  const temp = fs.realpathSync(os.tmpdir());
  const profile = fs.mkdtempSync(path.join(temp, 'abyss-dynamic-light-'));
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
    '--no-default-browser-check', '--disable-background-networking', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  let ws, sequence = 0;
  const pending = new Map(), errors = [];
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('Timeout ' + method)); }, 20000);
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
    throw new Error('Timed out: ' + expression);
  }
  async function screenshot(name) {
    const shot = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(output, name + '.png'), Buffer.from(shot.data, 'base64'));
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let attempt = 0; attempt < 100 && !fs.existsSync(portFile); attempt++) await delay(100);
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.text);
      const item = pending.get(data.id);
      if (!item) return;
      pending.delete(data.id); clearTimeout(item.timer);
      if (data.error) item.reject(new Error(data.error.message)); else item.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/index.html' });
    await wait('window.G&&G.Game&&G.Game.canvas&&G.Lights&&G.Lights.visibilityAt');
    await evaluate(`
      G.Story.clear();
      G.Map.define('dynamic.light.study', {
        name:'动态光照验证',seed:6123,spawn:[15,14],showExit:false,light:.65,
        tiles:Array.from({length:20},(_,y)=>y===0||y===19?'##############################':'#AAAAAAAAAAAAAAAAAAAAAAAAAAAA#'),
        props:[{kind:'lamp',at:[9,9],label:'移动光源',tw:.5,th:.5,solid:false,lit:false}]
      });
      // Retain production lamp positions, heights, intensity and models. Remove
      // procedural wall torches so they cannot illuminate either probe region.
      const collectEmitters=G.Render3D.emitters;
      G.Render3D.emitters=world=>collectEmitters(world).filter(source=>(world.props||[]).some(prop=>
        prop.kind==='lamp'&&source.x===prop.x&&source.y===prop.y));
      G.Game.startStory('dynamic.light.study');G.Story.clear();G.Input.clear();
      G.Game.enemies=[];G.Game.bullets=[];G.Game.pickups=[];G.Game.time=3;G.Camera.shake=0;
      G.Game.resize();G.Render3D.snap(G.Game.player.x,G.Game.player.y);
      window.lightStudy={world:G.Game.world,playerX:G.Game.player.x,playerY:G.Game.player.y,
        lamp:G.Game.world.props.find(prop=>prop.label==='移动光源'),left:304,right:688,y:304};
      window.samplePatch=(x,y,z)=>{
        const point=G.Render3D.project(x,y,z),canvas=G.Game.canvas;
        const px=Math.round(point.x*canvas.width/G.Render3D.SW),py=Math.round(point.y*canvas.height/G.Render3D.SH);
        if(px<6||py<6||px>=canvas.width-6||py>=canvas.height-6)throw Error('Probe outside frame: '+[x,y,z,px,py]);
        const pixels=G.Game.ctx.getImageData(px-5,py-5,10,10).data;
        let total=0,max=0;
        for(let i=0;i<pixels.length;i+=4){const value=(pixels[i]+pixels[i+1]+pixels[i+2])/3;total+=value;max=Math.max(max,value);}
        return {mean:+(total/(pixels.length/4)).toFixed(3),max:+max.toFixed(3),x:px,y:py};
      };
      window.sampleLightState=(position,on)=>{
        const study=lightStudy;study.lamp.x=study[position];study.lamp.y=study.y;study.lamp.lit=on;
        // Deliberately render only one frame: no reset, warmup, movement or
        // delayed fade may hide stale light at the previous source position.
        G.Game.render(1/60);
        return {left:samplePatch(study.left+12,study.y+34,.6),right:samplePatch(study.right+12,study.y+34,.6),
          head:samplePatch(study.lamp.x,study.lamp.y+4,45),halos:G.Render3D.stats().haloDrawn,
          leftVisibility:G.Lights.visibilityAt(study.left+12,study.y+34,.6),
          rightVisibility:G.Lights.visibilityAt(study.right+12,study.y+34,.6),
          player:[G.Game.player.x,G.Game.player.y],sameWorld:G.Game.world===study.world,
          lights:G.Lights.activeCount(),quality:G.Render3D.quality().level};
      };
    `);
    assert.deepEqual(await evaluate('G.Map.errors()'), []);
    fs.mkdirSync(output, { recursive: true });
    const results = { viewport: [1280, 720], modes: [] };
    for (const mode of ['fine', 'balanced', 'performance']) {
      await evaluate(`G.Render3D.setQuality(${JSON.stringify(mode)})`);
      const off = await evaluate('sampleLightState("left",false)');
      await screenshot(mode + '-off');
      assert.ok(await evaluate('G.Lights.gloomAt(lightStudy.left+12,lightStudy.y+34)<=.003&&G.Lights.gloomAt(lightStudy.right+12,lightStudy.y+34)<=.003'),
        'both probes are outside the player visibility circle');
      const left = await evaluate('sampleLightState("left",true)');
      await screenshot(mode + '-left');
      const right = await evaluate('sampleLightState("right",true)');
      await screenshot(mode + '-right');
      const restored = await evaluate('sampleLightState("right",false)');
      for (const state of [off, left, right, restored]) {
        assert.equal(state.sameWorld, true, 'same world object throughout source movement');
        assert.deepEqual(state.player, [496, 464], 'player stays fixed');
        assert.equal(state.quality, mode);
      }
      assert.equal(off.lights, 0); assert.equal(restored.lights, 0);
      assert.equal(left.lights, 1); assert.equal(right.lights, 1);
      assert.ok(left.left.mean > off.left.mean + 6, mode + ': left floor becomes visibly lit');
      assert.ok(right.right.mean > off.right.mean + 6, mode + ': light follows to the right floor');
      assert.ok(Math.abs(right.left.mean - off.left.mean) < 2, mode + ': abandoned floor darkens in the next frame');
      assert.ok(Math.abs(restored.left.mean - off.left.mean) < 2 && Math.abs(restored.right.mean - off.right.mean) < 2,
        mode + ': switching off restores darkness at both locations');
      assert.ok(left.leftVisibility > off.leftVisibility + .1 && right.rightVisibility > off.rightVisibility + .1);
      assert.ok(right.leftVisibility <= .003 && restored.rightVisibility <= .003);
      assert.ok(left.halos > 0 && right.halos > 0, 'distant active lamp has a visible halo');
      assert.equal(off.halos, 0); assert.equal(restored.halos, 0);
      assert.ok(left.head.max > off.head.max + 20, 'lamp head is visible beyond the player circle');
      results.modes.push({ mode, off, left, right, restored });
      console.log('PASS '+mode+': '+JSON.stringify({off:[off.left.mean,off.right.mean],left:[left.left.mean,left.right.mean],
        right:[right.left.mean,right.right.mean],restored:[restored.left.mean,restored.right.mean],halos:left.halos}));
    }
    assert.deepEqual(errors, [], 'no browser exceptions during dynamic light transitions');
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    console.log('PREVIEW ' + path.join(output, 'fine-left.png'));
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill();
    await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase());
    assert.match(path.basename(resolved), /^abyss-dynamic-light-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
