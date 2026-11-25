'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function near(actual, expected) { assert.ok(Math.abs(actual - expected) < 1e-7, actual + ' != ' + expected); }

async function main() {
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge, 'Edge is available');
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-light-lifecycle-'));
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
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
  const read = () => evaluate('lifeRead()');
  const advance = dt => evaluate(`G.Game.update(${dt});G.Input.endFrame();G.Game.render(0);`);
  async function retained(expected, requireSnap = true) {
    const current = await read();
    near(current.bugRemaining, expected.bugRemaining); near(current.flameRemaining, expected.flameRemaining);
    assert.equal(current.bugs, expected.bugs); assert.equal(current.flames, expected.flames);
    assert.equal(current.bugDraws, current.bugs); assert.equal(current.flameDraws, current.flames);
    assert.equal(current.lights - current.markerLights, current.bugs + current.flames);
    assert.equal(current.chipHidden, current.flames === 0);
    assert.equal(await evaluate(`(()=>{const held=lifeHeld.slice(0,${expected.bugs}).concat(${expected.flames}?[lifeHeld[5]]:[]);
      return held.every((f,i)=>[...G.Fireflies.items(G.Game),...G.BottledFlame.items(G.Game)][i]===f);})()`), true);
    if (requireSnap) {
      assert.equal(await evaluate(`[...G.Fireflies.items(G.Game),...G.BottledFlame.items(G.Game)].every(f=>f.vx===0&&f.vy===0&&f.vz===0)`), true);
    }
    return current;
  }
  async function finishDoor(expected, destination) {
    const phases = new Set(), elapsed = await evaluate('G.Game.elapsed');
    const opening = await evaluate('!!(G.Game.doorTransition.animateDoor&&G.Game.doorTransition.sourceDoor)');
    await evaluate('window.lifeDoorPlayer=G.Game.player;');
    const envelope = await evaluate('[...G.Fireflies.items(G.Game),...G.BottledFlame.items(G.Game)].map(f=>[f.alpha,f.k])');
    const motion = await evaluate('[...G.Fireflies.items(G.Game),...G.BottledFlame.items(G.Game)].map(f=>[f.x,f.y,f.z,f.vx,f.vy,f.vz])');
    for (let frame = 0; frame < 24; frame++) {
      const rebound = await evaluate('G.Game.player!==lifeDoorPlayer');
      await retained(expected, rebound);
      assert.deepEqual(await evaluate('[...G.Fireflies.items(G.Game),...G.BottledFlame.items(G.Game)].map(f=>[f.alpha,f.k])'), envelope);
      if (!rebound) {
        assert.deepEqual(await evaluate('[...G.Fireflies.items(G.Game),...G.BottledFlame.items(G.Game)].map(f=>[f.x,f.y,f.z,f.vx,f.vy,f.vz])'), motion);
      }
      const phase = await evaluate('G.Game.doorTransition?.phase');
      if (!phase) break;
      phases.add(phase); await advance(.05);
    }
    assert.deepEqual([...phases], opening ? ['opening', 'out', 'load', 'in'] : ['out', 'load', 'in']);
    assert.equal(await evaluate('G.Game.doorTransition'), null);
    assert.equal(await evaluate('G.Game.world.mapId'), destination);
    near(await evaluate('G.Game.elapsed'), elapsed);
  }
  async function crossDoor(marker, expected, destination) {
    await evaluate(`(()=>{const at=G.Story.anchor(${JSON.stringify(marker)},G.Game.world);
      const event=lifeDoorEvents.find(e=>e.map===G.Game.world.mapId&&e.at===${JSON.stringify(marker)}),side=event.interactSide;
      G.Game.player.x=at.x+side[0]*48;G.Game.player.y=at.y+side[1]*48;G.Input.clear();G.Game.render(0);})()`);
    await retained(expected, false);
    await evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyE",key:"e"}));');
    await advance(.05);
    assert.equal(await evaluate('G.Game.doorTransition?.phase'),
      await evaluate('G.Game.doorTransition.animateDoor&&G.Game.doorTransition.sourceDoor?"opening":"out"'));
    await evaluate('window.dispatchEvent(new KeyboardEvent("keyup",{code:"KeyE",key:"e"}));');
    await finishDoor(expected, destination);
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    let port;
    for (let i = 0; i < 150; i++) {
      try {
        const value = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
        if (Number.isInteger(value) && value > 0) { port = value; break; }
      } catch (error) {
        if (!['ENOENT', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      }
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
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await command('Page.navigate', { url }); await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.save');
    await evaluate(`window.lifeDoorEvents=G.Story.all().filter(e=>['hall.door_already_open','cellar.return-hall'].includes(e.id));
      G.Story.clear();G.World.showPortal=false;G.Render3D.emitters=()=>[];
      const lifeTiles=Array.from({length:16},(_,y)=>y===0||y===15?'#'.repeat(20):'#'+'A'.repeat(18)+'#');
      G.Map.define('life.a',{name:'照明起点',spawn:[3,3],tiles:lifeTiles,next:'life.b',showExit:false,markers:{arrival:[4,4]}});
      G.Map.define('life.b',{name:'照明终点',spawn:[8.6,8],tiles:lifeTiles,next:'life.a',showExit:false,
        props:[{kind:'door',at:[9,8],tw:.04,th:8,pad:0,solid:true}]});
      G.Map.define('life.blocked',{name:'无可用落点',spawn:[3,3],exit:[3,3],showExit:false,
        tiles:['#######',...Array(5).fill('#AAAAA#'),'#######'],
        props:[{kind:'crate',at:[3,3],tw:5,th:5,pad:0,solid:true}]});
      const lifeBugDraw=G.Views.effects.drawFireflies,lifeFlameDraw=G.Views.effects.drawBottledFlame;
      window.lifeDraws={bugs:0,flames:0};
      G.Views.effects.drawFireflies=items=>{lifeDraws.bugs=items.length;lifeBugDraw(items);};
      G.Views.effects.drawBottledFlame=items=>{lifeDraws.flames=items.length;lifeFlameDraw(items);};
      window.lifeRead=()=>{lifeDraws.bugs=lifeDraws.flames=0;G.Game.render(0);
        return {bugs:G.Fireflies.items(G.Game).length,flames:G.BottledFlame.items(G.Game).length,
          bugRemaining:G.Fireflies.remaining(G.Game),flameRemaining:G.BottledFlame.remaining(G.Game),
          bugDraws:lifeDraws.bugs,flameDraws:lifeDraws.flames,lights:G.Lights.activeCount(),markerLights:G.Story.markers(G.Game).length,
          chipHidden:document.querySelector('#flame-chip').classList.contains('hidden'),
          countdown:document.querySelector('#flame-time').textContent};};
      G.Game.startStory('life.a');G.Game.enemies=[];
      G.Story.setFlag('ch1_瓶装萤火虫',3);G.Story.setFlag('ch1_瓶装火焰',3);G.Input.clear();
      G.Inventory.open(G.Game);if(!G.Inventory.use(G.Game,'bottled-fireflies'))throw Error('firefly use failed');
      G.Inventory.open(G.Game);if(!G.Inventory.use(G.Game,'bottled-flame'))throw Error('flame use failed');
      window.lifeHeld=[...G.Fireflies.items(G.Game),...G.BottledFlame.items(G.Game)];`);
    const initial = await read(); assert.equal(initial.bugRemaining, 60); assert.equal(initial.flameRemaining, 120);
    await advance(17);
    await evaluate('G.Game.player.x+=5'); await advance(.05);
    let before = await read();
    await evaluate('G.Game.loadMap("life.b");G.Game.enemies=[];'); await retained(before);
    assert.equal(await evaluate(`lifeHeld.every((f,i)=>!G.Game.world.blocksIn(f.x,f.y,i===5?5:0))`), true);
    assert.equal(await evaluate(`(()=>{G.Lights.accum(117,112,.6,0,0,1);return G.Lights.r+G.Lights.g+G.Lights.b;})()`), 0);
    assert.deepEqual(await evaluate('[G.Story.flag("ch1_瓶装萤火虫"),G.Story.flag("ch1_瓶装火焰")]'), [2, 2]);
    assert.equal(await evaluate('G.Inventory.use(G.Game,"bottled-flame")'), false);
    console.log('PASS real inventory use, first-frame scene rebinding, thin-door constraints and unchanged bottle quantities');

    await evaluate(`G.Story.start({id:'life.teleport',once:false,cmds:[
      {t:'tp',map:'life.a',to:'marker:arrival'},{t:'say',text:'转场期间照明暂停计时'}]},G.Game);`);
    await retained(before); assert.equal(await evaluate('G.Game.state'), 'story');
    assert.deepEqual(await evaluate('[G.Game.player.x,G.Game.player.y]'), [144, 144]);
    await advance(20); const dialogue = await read();
    near(dialogue.bugRemaining, before.bugRemaining); near(dialogue.flameRemaining, before.flameRemaining);
    await evaluate('G.Story.stop(G.Game);G.Input.clear();G.FX.burst(144,144,3,"#ffffff",100,2);G.Game.nextFloor();G.Game.enemies=[];');
    await retained(before); assert.equal(await evaluate('G.FX.count()'), 0);
    assert.equal(await evaluate('G.Game.world.mapId'), 'life.b');
    console.log('PASS story teleport, destination dialogue and the actual map-exit particle cleanup retain both deadlines');

    await evaluate('G.Game.loadFloor(2,G.Game.player.hp,G.Movement.capture(G.Game.player));G.Game.enemies=[];');
    await retained(before);
    await evaluate('window.lifeWorld=G.Game.world;window.lifeGrid=G.Game.world.grid;G.Game.nextFloor();G.Game.enemies=[];');
    await retained(before);
    assert.equal(await evaluate('G.Game.world===lifeWorld&&G.Game.world.grid!==lifeGrid&&G.Game.floor===3'), true);
    await evaluate('G.Game.restartLayer();G.Game.enemies=[];'); await retained(before);
    console.log('PASS dungeon loading, in-place next-floor generation and layer restart keep the remaining effect time');

    await evaluate('G.Story.define(lifeDoorEvents);G.Story.setFlag("ch1_开门次数",1);G.Game.loadMap("ch1.hall");G.Game.enemies=[];window.lifeHall=G.Game.world;');
    assert.equal(await evaluate('lifeDoorEvents.length'), 2);
    await crossDoor('marker:地窖门', before, 'ch1.cellar');
    await evaluate('G.Game.enemies=[];window.lifeCellar=G.Game.world;');
    await advance(2);
    const inCellar = await read();
    near(inCellar.bugRemaining, before.bugRemaining - 2); near(inCellar.flameRemaining, before.flameRemaining - 2);
    before = inCellar;
    await crossDoor('marker:门厅门', before, 'ch1.hall');
    assert.equal(await evaluate('G.Game.world===lifeHall'), true);
    await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await crossDoor('marker:地窖门', before, 'ch1.cellar');
    assert.equal(await evaluate('G.Game.world===lifeCellar'), true);
    await crossDoor('marker:门厅门', before, 'ch1.hall');
    await command('Emulation.setEmulatedMedia', { features: [] });
    assert.deepEqual(await evaluate('[G.Story.flag("ch1_瓶装萤火虫"),G.Story.flag("ch1_瓶装火焰")]'), [2, 2]);
    console.log('PASS actual E-key doors retain pooled effects, deadlines and fade through cached round trips and reduced-motion transitions');

    assert.equal(await evaluate('G.Game.travelDoor("life.blocked")'), true);
    await finishDoor(before, 'ch1.hall');
    assert.equal(await evaluate('G.Game.world===lifeHall'), true);
    assert.equal(await evaluate('G.Game.travelDoor("life.missing")'), false);
    await retained(before);
    console.log('PASS blocked and missing destinations keep the original scene and both effect deadlines after failed travel');

    await advance(before.bugRemaining - 1.5);
    const bugFade = await read(); near(bugFade.bugRemaining, 1.5); near(bugFade.flameRemaining, 61.5);
    const bugAlpha = await evaluate('G.Fireflies.items(G.Game).map(f=>f.alpha)');
    await crossDoor('marker:地窖门', bugFade, 'ch1.cellar');
    await evaluate('G.Game.loadMap("life.b");G.Game.enemies=[];'); await retained(bugFade);
    assert.deepEqual(await evaluate('G.Fireflies.items(G.Game).map(f=>f.alpha)'), bugAlpha);
    await advance(1.5); const onlyFlame = await read();
    assert.equal(onlyFlame.bugs, 0); assert.equal(onlyFlame.bugDraws, 0); assert.equal(onlyFlame.lights, 1);
    near(onlyFlame.flameRemaining, 60); assert.equal(onlyFlame.countdown, '01:00');
    await evaluate('G.Game.nextFloor();G.Game.enemies=[];');
    const afterExpiry = await read(); assert.equal(afterExpiry.bugs, 0); near(afterExpiry.flameRemaining, 60);
    console.log('PASS cross-scene fading and exact firefly expiry leave the independent flame and its countdown running');

    await advance(58.5); const flameFade = await read(); near(flameFade.flameRemaining, 1.5);
    const flameAlpha = await evaluate('G.BottledFlame.items(G.Game)[0].alpha');
    await evaluate('G.Game.loadMap("ch1.hall");G.Game.enemies=[];');
    await crossDoor('marker:地窖门', flameFade, 'ch1.cellar');
    await evaluate('G.Game.nextFloor();G.Game.enemies=[];');
    const finalScene = await read(); near(finalScene.flameRemaining, 1.5);
    assert.equal(await evaluate('G.BottledFlame.items(G.Game)[0].alpha'), flameAlpha);
    await advance(1.5); const expired = await read();
    assert.equal(expired.bugs + expired.flames + expired.bugDraws + expired.flameDraws + expired.lights - expired.markerLights, 0);
    assert.equal(expired.chipHidden, true); assert.equal(expired.flameRemaining, 0);
    console.log('PASS flame expiry at the original 120-second deadline removes body, halo, dynamic light and HUD together');

    for (const end of ['G.Game.toMenu()', 'G.Game.startRun(true)', 'G.Game.startStory("life.b")',
      'G.Story.load(G.Game.save)', 'G.Story.reset()', 'G.Game.player.hp=0;G.Game.onPlayerDeath()']) {
      await evaluate('G.Game.startStory("life.a");G.Game.enemies=[];G.Fireflies.start(G.Game);G.BottledFlame.start(G.Game);');
      assert.equal((await read()).bugs, 5);
      await evaluate(end); const cleared = await read();
      assert.equal(cleared.bugs + cleared.flames + cleared.bugDraws + cleared.flameDraws, 0, end);
      assert.equal(cleared.bugRemaining + cleared.flameRemaining, 0); assert.equal(cleared.chipHidden, true);
    }
    assert.deepEqual(errors, []); assert.equal(await evaluate('document.getElementById("errlog").hidden'), true);
    console.log('PASS new runs, menu, save reload, story reset and death still terminate effects without browser errors');
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill(); await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase());
    assert.match(path.basename(resolved), /^abyss-light-lifecycle-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
