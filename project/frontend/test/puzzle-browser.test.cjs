'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge, 'Set EDGE_PATH to an Edge executable');
  const temp = fs.realpathSync(os.tmpdir());
  const profile = fs.mkdtempSync(path.join(temp, 'abyss-puzzle-test-'));
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = process.argv.includes('--file') ? pathToFileURL(path.join(__dirname, 'puzzle-lab.html')).href :
    'http://127.0.0.1:' + server.address().port + '/test/puzzle-lab.html';
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const pending = new Map(), exceptions = [];
  let ws, sequence = 0, checks = 0;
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
  async function evaluateAsync(expression) {
    const reply = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
    return reply.result.value;
  }
  async function wait(expression) {
    for (let attempt = 0; attempt < 100; attempt++) { if (await evaluate(expression)) return; await delay(50); }
    throw new Error('Page condition timed out: ' + expression + '; ' + exceptions.join('\n'));
  }
  async function includes(selector, expected) {
    const actual = await evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent`);
    assert.ok(actual.includes(expected), `${selector}: expected ${expected}, found ${actual}`);
  }
  const click = async selector => { await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await evaluate('step(1)'); };
  async function choice(label) {
    const selected = await evaluate(`(() => { const button=Array.from(document.querySelectorAll('#dlg-choices button')).find(b=>b.textContent.includes(${JSON.stringify(label)})); if(!button)return false; button.click(); return true; })()`);
    assert.ok(selected, 'Missing choice: ' + label); await evaluate('step(1)');
  }
  async function closePanel() {
    await press('Escape');
    await wait('G.Game.state === "playing"');
  }
  async function press(code, frames = 1) {
    const special = {Escape:['Escape',27], Enter:['Enter',13], ShiftLeft:['Shift',16]};
    const ascii = code.slice(3);
    const key = special[code] || [ascii.toLowerCase(),ascii.charCodeAt(0)];
    const event = {code,key:key[0],windowsVirtualKeyCode:key[1]};
    await command('Input.dispatchKeyEvent', { ...event, type: 'rawKeyDown' });
    await evaluate(`step(${frames})`);
    await command('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
    await evaluate('step(1)');
  }
  // 按世界距离走测试路线，使解谜导航与移动速度参数解耦。
  async function walk(code, distance) {
    const speed = await evaluate('G.Game.player.speed');
    await press(code, Math.round(distance / speed * 60));
  }
  async function load(method = 'Page.navigate') {
    await command(method, method === 'Page.navigate' ? { url } : {});
    await wait('window.G && G.Game && G.Game.mode && G.Game.world && G.Game.state === "playing"');
    await evaluate('step(1)');
  }
  const pose = () => evaluate('({x:G.Game.player.x, y:G.Game.player.y, dirX:G.Game.player.dirX, dirY:G.Game.player.dirY})');
  const staminaRing = () => evaluate(`(() => {
    const ring=document.querySelector('#stamina-ring'), fill=document.querySelector('#stamina-fill');
    return {alpha:Number(getComputedStyle(ring).opacity), visibility:getComputedStyle(ring).visibility,
      hidden:ring.getAttribute('aria-hidden'), offset:parseFloat(getComputedStyle(fill).strokeDashoffset),
      value:Number(ring.getAttribute('aria-valuenow'))};
  })()`);
  const healthSnapshot = `(() => {
      const bar=document.querySelector('#hp-bar');
      const ratio=(cell,selector)=>{
        let layer=cell.querySelector(selector);
        if(layer && layer.tagName.toLowerCase()!=='rect') layer=layer.querySelector('rect');
        return parseFloat(getComputedStyle(layer).width)/Number(layer.getAttribute('width'));
      };
      return {hp:Number(bar.getAttribute('aria-valuenow')),max:Number(bar.getAttribute('aria-valuemax')),
        cells:Array.from(document.querySelectorAll('#hp-fill g')).map(cell=>({
          trail:ratio(cell,'.health-trail'),body:ratio(cell,'.health-body')
        }))};
    })()`;
  async function advanceHealthUntil(condition, description) {
    const health = await evaluate(`(() => {
      for(let frame=0;frame<240;frame++) {
        step(1);
        const h=${healthSnapshot};
        if(${condition}) return h;
      }
      return null;
    })()`);
    assert.ok(health, 'Health bar did not reach '+description);
    return health;
  }
  const healthTotal = (health, layer) => health.cells.reduce((sum, cell) => sum+cell[layer], 0);
  async function healthBar(expectedHp, expectedMax, expectedCells) {
    const expected = expectedCells.reduce((sum,value)=>sum+value,0);
    const health = await advanceHealthUntil(
      `Math.abs(h.cells.reduce((sum,cell)=>sum+cell.body,0)-${expected})<.005 && `+
      `h.cells.every(cell=>cell.trail<.005)`,
      'both layers to settle at '+expectedHp+'/'+expectedMax);
    assert.equal(health.hp, expectedHp); assert.equal(health.max, expectedMax);
    assert.equal(health.cells.length, 8);
    health.cells.forEach((value,i)=>{
      assert.ok(Math.abs(value.body-expectedCells[i])<.005,
        'Health body cell '+i+': '+value.body+' != '+expectedCells[i]);
      assert.ok(value.trail<.005, 'Health trail cell '+i+' should clear after the body catches up');
    });
    return health;
  }
  async function healthAnimation(direction, startHp, targetHp, trigger) {
    await evaluate(`G.Game.player.maxHp=100;G.Game.player.hp=${startHp};G.Game.render(1/60)`);
    const start = await healthBar(startHp,100,Array.from({length:8},(_,i)=>
      Math.max(0,Math.min(1,startHp/100*8-i))));
    const startTotal = healthTotal(start,'body');
    const targetTotal = targetHp/100*8;
    await evaluate(trigger);
    const targetAttr = `Number(document.querySelector('#hp-bar').getAttribute('aria-valuenow'))===${targetHp}`;
    const trailExpr = 'h.cells.reduce((sum,cell)=>sum+cell.trail,0)';
    const bodyExpr = 'h.cells.reduce((sum,cell)=>sum+cell.body,0)';
    const isAhead = direction==='damage'
      ? `(${trailExpr}>.01 && ${bodyExpr}<${startTotal} && ${bodyExpr}>${targetTotal})`
      : `(${trailExpr}>.01 && ${bodyExpr}>${startTotal} && ${bodyExpr}<${targetTotal})`;
    const startStage = await advanceHealthUntil(
      `${targetAttr} && h.cells.some(cell=>Math.abs(cell.trail-cell.body)>.01) && `+
      `Math.abs(h.cells.reduce((sum,cell)=>sum+cell.body,0)-${startTotal})<.02`,
      direction+' transition layer to move before body');
    const startTrail = healthTotal(startStage,'trail');
    assert.ok(startTrail>.01, direction+' transition layer must move toward the target first');

    const followStage = await advanceHealthUntil(
      `${targetAttr} && ${isAhead}`,
      direction+' body to follow the transition layer');
    const trailTotal = healthTotal(followStage,'trail');
    const bodyTotal = healthTotal(followStage,'body');
    assert.ok(trailTotal>.01, direction+' transition layer must remain visible while the body follows');
    assert.ok(direction==='damage' ? bodyTotal<startTotal : bodyTotal>startTotal,
      direction+' body must move toward the target');
    return healthBar(targetHp,100,Array.from({length:8},(_,i)=>
      Math.max(0,Math.min(1,targetHp/100*8-i))));
  }
  async function ringFollowsPlayer() {
    const delta = await evaluate(`(() => {
      const g=G.Game, p=G.PlayerRig.joint(g.player,'chest'), q=G.Render3D.project(p.x,p.y,p.z);
      const canvas=g.canvas.getBoundingClientRect(), ring=document.querySelector('#stamina-ring').getBoundingClientRect();
      const offset=Math.max(40*canvas.width/G.VIEW_W,ring.width/2+18);
      return {x:ring.left+ring.width/2-canvas.left-q.x/G.Render3D.SW*canvas.width-offset,
        y:ring.top+ring.height/2-canvas.top-q.y/G.Render3D.SH*canvas.height,
        width:ring.width,height:ring.height};
    })()`);
    assert.ok(Math.abs(delta.x)<.1 && Math.abs(delta.y)<.1, 'Ring must follow this frame’s chest projection: '+JSON.stringify(delta));
    assert.ok(Math.abs(delta.width-delta.height)<.1, 'Ring stays circular');
  }
  const lamp = () => evaluate('G.Game.world.props.find(p => p.label === "供电灯").lit');
  const lampBrightness = (near=true) => evaluate(`(() => {
    const lamp=G.Game.world.props.find(p=>p.label==="供电灯"), player=G.Game.player, x=player.x, y=player.y;
    try {
      if(${near}){player.x=lamp.x;player.y=lamp.y+32;G.Render3D.snap(player.x,player.y);}
      G.Game.render(1/60);
      const point=G.Render3D.project(lamp.x,lamp.y,45);
      const pixels=G.Game.ctx.getImageData(Math.round(point.x*G.Game.canvas.width/G.Render3D.SW)-6,Math.round(point.y*G.Game.canvas.height/G.Render3D.SH)-6,12,12).data;
      let total=0;for(let i=0;i<pixels.length;i+=4)total+=pixels[i]+pixels[i+1]+pixels[i+2];return total;
    } finally {player.x=x;player.y=y;G.Render3D.snap(x,y);G.Game.render(1/60);}
  })()`);
  const autoKey = 'abyss.puzzle-lab.v1', manualKey = 'abyss.puzzle-lab.checkpoint.v1';
  function passed(message) { console.log('PASS ' + (++checks) + ' ' + message); }
  async function screenshot(name) {
    if (!process.argv.includes('--screenshots') && !process.argv.includes('--art-screenshots')) return;
    const directory = path.resolve(__dirname, '../../../.tmp-verify/' +
      (process.argv.includes('--art-screenshots') ? 'painted-style' : 'interaction-hints'));
    fs.mkdirSync(directory, { recursive: true });
    await delay(260); // CSS and portrait image transitions use real time, unlike the game loop.
    await evaluate('G.Game.render(1/60)');
    const shot = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(directory, name + '.png'), Buffer.from(shot.data, 'base64'));
  }
  async function focusedHint(label) {
    assert.equal(await evaluate('document.querySelectorAll(".interaction-marker.is-focused").length'), 1);
    assert.equal(await evaluate('document.querySelector(".interaction-marker.is-focused .interaction-key").textContent'), 'E');
    assert.equal(await evaluate('document.querySelector(".interaction-marker.is-focused").dataset.markerId === document.querySelector("#prompt").dataset.target'), true);
    await includes('#prompt-label', label);
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let attempt = 0; attempt < 100 && !fs.existsSync(portFile); attempt++) await delay(100);
    assert.ok(fs.existsSync(portFile), 'Edge did not open its debugging port');
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') exceptions.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      const call = pending.get(data.id);
      if (!call) return;
      pending.delete(data.id); clearTimeout(call.timer);
      if (data.error) call.reject(new Error(data.error.message)); else call.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    const frames = await command('Page.addScriptToEvaluateOnNewDocument', { source: 'let nextFrame; window.requestAnimationFrame=callback=>{nextFrame=callback;}; window.step=count=>{while(count--) nextFrame((window.G?.Game?.lastTs || performance.now())+1000/60);};' });

    await command('Emulation.setDeviceMetricsOverride', { width:1280, height:720, deviceScaleFactor:1, mobile:false });
    await command('Emulation.setEmulatedMedia', { features:[{name:'prefers-reduced-motion',value:'no-preference'}] });
    await load();
    assert.ok(await evaluateAsync('document.fonts.load("16px GamePixel").then(faces=>faces.some(face=>face.status==="loaded"))'),
      'The supplied pixel font must load successfully');
    assert.ok((await evaluate('getComputedStyle(document.body).fontFamily')).startsWith('GamePixel'),
      'The supplied pixel font must be the game UI font');
    passed('The supplied pixel font loads and is applied to the game UI');
    if (process.argv.includes('--health-only')) {
      await evaluate('G.Story.clear();G.Game.enemies=[];G.Game.player.hp=80;G.Game.player.invuln=0;G.Game.render(1/60)');
      await healthAnimation('damage',80,50,
        'G.Game.player.invuln=0;G.Ent.hurtPlayer(G.Game,30,1,0);G.Game.render(1/60)');
      await healthAnimation('heal',50,72,
        'G.Game.pickups.push({type:"heart",x:G.Game.player.x,y:G.Game.player.y,life:10});step(1)');
      assert.deepEqual(exceptions, []);
      console.log('PASS Health bar damage and healing animate in the browser');
      return;
    }
    await evaluate('step(40)');
    assert.equal(await evaluate('G.Lights.playerLight() === null && G.Lights.gloomOn()'), true);
    assert.ok(await evaluate('document.querySelectorAll(".interaction-marker").length') >= 2);
    assert.equal(await evaluate('document.querySelectorAll(".interaction-marker.is-focused").length'), 0);
    await screenshot('discovery');
    const normalSaveBefore = await evaluate('localStorage.getItem(G.Save.KEY)');
    assert.equal(await evaluate('G.Game.mode === G.PlayMode'), true);
    assert.equal(await evaluate('location.pathname.endsWith("/index.html")'), true);
    assert.equal(await evaluate('document.querySelectorAll("dialog").length'), 0);
    assert.equal(await evaluate('document.querySelectorAll("#stage").length'), 1);
    assert.deepEqual(await evaluate('G.Map.errors()'), []);
    const sharedStyles = await evaluate('Array.from(document.styleSheets).map(s=>s.href && new URL(s.href).pathname).filter(Boolean)');
    assert.equal(await evaluate('G.Game.player.speed'), 140);
    await walk('KeyW', 285);
    await includes('#prompt', '检查机关门');
    await focusedHint('检查机关门');
    await screenshot('focused');
    assert.ok(await evaluate('G.Views.effects.markerStats().active') > 0);
    await press('KeyE'); await evaluate('step(180)');
    assert.equal(await evaluate('document.querySelector("#interaction-hints").classList.contains("hidden") && document.querySelector("#prompt").classList.contains("hidden")'), true);
    await includes('#dlg-text', '电源未接通');
    await screenshot('dialogue');
    const frozenPose = await pose();
    await walk('KeyS', 47.5);
    assert.deepEqual(await pose(), frozenPose);
    await closePanel();
    await walk('KeyS', 79.166667); await walk('KeyA', 63.333333); await press('KeyE');
    await evaluate('step(180)'); await includes('#dlg-text', '481'); await closePanel();
    await evaluate('step(15)'); await focusedHint('查看便签'); await includes('#prompt-status', '已阅读');
    await walk('KeyD', 158.333333); await walk('KeyW', 28.5); await press('KeyE');
    await includes('#map-text', '器材间');
    await press('KeyN'); await choice('桌上的便签'); await evaluate('step(180)');
    await includes('#dlg-text', '481'); await closePanel();
    passed('The test launcher uses the actual Game, HUD, Story typewriter and interaction particles');

    await press('Escape'); await click('#lab-tools'); await choice('切换低照明'); await closePanel();
    await press('Escape');
    await evaluate('G.Game.player.stamina=63;G.Game.player.staminaDelay=1;G.Game.updateStaminaHud()');
    await click('#save-checkpoint');
    const savedPose = await pose();
    const checkpoint = await evaluate(`localStorage.getItem('${manualKey}')`);
    await includes('#checkpoint-info', '器材间');
    await click('#btn-resume');
    await walk('KeyW', 41.166667); await press('KeyE');
    await includes('#loot-popup-name', '铜钥匙');
    assert.equal(await evaluate('document.querySelector("#loot-popup").classList.contains("show")'), true);
    await evaluate('step(2)'); await includes('#prompt-status', '已取走');
    await press('KeyB');
    await includes('#inventory-name', '铜钥匙');
    assert.equal(await evaluate('document.querySelectorAll(".inventory-item").length'), 1);
    assert.ok(await evaluate('document.querySelector("#inventory-art canvas") !== null'));
    await screenshot('inventory');
    const inventoryPose = await pose();
    await walk('KeyS', 47.5); assert.deepEqual(await pose(), inventoryPose);
    await closePanel();
    await walk('KeyA', 63.333333); await focusedHint('操作供电开关'); await screenshot('low-light'); await press('KeyE');
    await includes('#dlg-text', '供电：已切断');
    const darkCount = await evaluate('G.Lights.activeCount()');
    const darkLamp = await lampBrightness();
    const darkRemoteLamp = await lampBrightness(false);
    await choice('接通电源'); await evaluate('step(1)');
    assert.equal(await lamp(), true);
    assert.ok(await evaluate('G.Lights.activeCount()') > darkCount);
    assert.ok(await lampBrightness() > darkLamp,'switching on the lamp is visible when approached');
    assert.ok(await lampBrightness(false) > darkRemoteLamp+20,'a lit distant lamp becomes visible beyond the player micro-light');
    await choice('切断电源'); await evaluate('step(1)');
    assert.equal(await lamp(), false);
    assert.ok(await lampBrightness(false) <= darkRemoteLamp+20,'switching the lamp off restores distant darkness');
    await choice('接通电源'); await closePanel();
    await walk('KeyD', 63.333333); await walk('KeyS', 63.333333); await press('KeyE');
    await includes('#map-text', '测试房');
    assert.equal(await lamp(), true);
    await walk('KeyA', 63.333333); await walk('KeyW', 47.5); await press('KeyE');
    assert.equal(await evaluate('G.ItemChoice.isOpen() && G.ItemChoice.ui().selected === null'), true);
    assert.equal(await evaluate('document.querySelector("#choice-confirm").disabled'), true);
    await click('[data-choice-item="key"]');
    await click('#choice-confirm');
    await evaluate('document.querySelector("#dlg-input").value="111"');
    await choice('尝试开门'); await includes('#dlg-text', '密码不正确');
    const inputPose = await pose();
    await walk('KeyW', 31.666667); assert.deepEqual(await pose(), inputPose);
    await evaluate('document.querySelector("#dlg-input").value="481"');
    await press('Enter');
    await includes('#toast', '机关门已打开');
    await walk('KeyW', 82.333333); await includes('#toast', '抵达测试终点');
    passed('The native loot popup, grid inventory and dialogue choices complete the power/key/password puzzle');

    await press('Escape'); await click('#load-checkpoint'); await evaluate('step(1)');
    await includes('#map-text', '器材间');
    assert.deepEqual(await pose(), savedPose);
    assert.equal(await lamp(), false);
    assert.equal(await evaluate('G.Game.mode.snapshot().lowLight'), true);
    assert.equal(await evaluate('G.Game.player.stamina'),63);
    assert.equal((await staminaRing()).visibility, 'visible');
    assert.ok(Math.abs((await staminaRing()).offset-37)<.01);
    await ringFollowsPlayer();
    assert.equal(await evaluate('G.Lights.playerLight() === null && G.Lights.gloomOn()'), true);
    await press('KeyB'); await includes('#inventory-name', '还没有物品'); await closePanel();
    await press('KeyN'); await choice('桌上的便签'); await evaluate('step(180)');
    await includes('#dlg-text', '481'); await closePanel();
    const rolledBack = await evaluate(`JSON.parse(localStorage.getItem('${autoKey}')).snapshot`);
    assert.deepEqual(rolledBack.solved, []);
    assert.equal(rolledBack.switches.power, false);
    assert.equal(rolledBack.completed, false);
    await walk('KeyS', 22.166667); await press('KeyE');
    await includes('#map-text', '测试房');
    assert.equal(await evaluate('G.Game.world.props.find(p => p.label === "机关门").solidNow'), true);
    passed('Native pause-menu checkpoints restore room, position, inventory, gate, lights and clue history');

    const beforeCorrupt = await pose();
    await evaluate(`localStorage.setItem('${manualKey}', '{broken')`);
    await press('Escape'); await click('#load-checkpoint'); await includes('#toast', '当前进度已保留');
    assert.deepEqual(await pose(), beforeCorrupt);
    await evaluate(`localStorage.setItem('${manualKey}', ${JSON.stringify(checkpoint)})`);
    await click('#load-checkpoint'); await walk('KeyW', 15.833333);
    const resumePose = await pose();
    await load('Page.reload'); await includes('#map-text', '器材间');
    assert.deepEqual(await pose(), resumePose);
    await walk('KeyW', 25.333333); await press('KeyE'); await includes('#loot-popup-name', '铜钥匙');
    passed('Corrupt checkpoints preserve play; automatic saves and pickup rollback remain compatible');

    // Effects and movement are exercised through production input/update, not a test simulation.
    await walk('KeyS', 19);
    await press('KeyL', 1);
    assert.ok(await evaluate('G.Game.player.z') > 0);
    await evaluate('step(45)');
    assert.equal(await evaluate('G.Game.player.grounded'), true);
    await press('KeyJ', 1);
    assert.ok(await evaluate('G.Game.player.attacking') > 0);
    await evaluate('step(30)');
    await walk('KeyS', 31.666667);
    assert.ok(await evaluate('G.FootDust.items().length') > 0);
    const stationaryPose = await pose();
    await press('ShiftLeft', 15);
    assert.deepEqual(await pose(), stationaryPose, 'Shift without movement cannot propel the player');
    assert.equal(await evaluate('G.Game.player.running'), false);
    passed('Native attacks, jumps and foot dust run in the lab; Shift alone causes no movement');

    await evaluate(`G.Game.mode.persist();localStorage.setItem('${autoKey}', JSON.stringify({version:1, clues:['note'], items:['key'], solved:['door'], room:'puzzle.lab'}))`);
    await load('Page.reload');
    assert.equal(await lamp(), false);
    await walk('KeyW', 158.333333); await includes('#toast', '抵达测试终点');
    const upgraded = await evaluate(`JSON.parse(localStorage.getItem('${autoKey}'))`);
    assert.equal(upgraded.snapshot.version, 2);
    assert.deepEqual(upgraded.snapshot.solved, ['door']);
    await evaluate(`G.Game.mode.persist();let saved=JSON.parse(localStorage.getItem('${autoKey}')); saved.snapshot.solved=[]; saved.snapshot.completed=false; saved.snapshot.player={x:144,y:144,dirX:1,dirY:0}; localStorage.setItem('${autoKey}',JSON.stringify(saved))`);
    await load('Page.reload');
    assert.deepEqual(await pose(), { x: 144, y: 240, dirX: 1, dirY: 0 });
    passed('Legacy saves upgrade and unsafe restored positions fall back to the room spawn');

    // Native save failures must be visible in pause, and must not cause per-frame retries.
    await evaluate('window.failedWrites=0; Storage.prototype.setItem=function(){failedWrites++; throw new Error("quota exceeded");}');
    await press('Escape'); await click('#save-checkpoint'); await includes('#toast', '保存未成功');
    await click('#btn-resume'); await walk('KeyS', 3.166667); await evaluate('step(120)');
    assert.ok(await evaluate('failedWrites') <= 5);
    await load('Page.reload');
    await press('Escape'); await click('#lab-tools'); await choice('重置测试房和检查点');
    assert.equal(await evaluate(`localStorage.getItem('${autoKey}')`), null);
    assert.equal(await evaluate(`localStorage.getItem('${manualKey}')`), null);
    assert.equal(await evaluate('document.querySelector("#load-checkpoint").disabled'), true);
    passed('Storage errors and reset work through the native pause and dialogue UI');

    // Compare real UI styling and renderer at multiple viewport sizes, including DPR 2.
    for (const viewport of [{width:1280,height:720,deviceScaleFactor:1,mobile:false},{width:800,height:450,deviceScaleFactor:2,mobile:false}]) {
      await command('Emulation.setDeviceMetricsOverride', viewport);
      await delay(80); // Let the native resize event finish before driving the paused animation loop.
      await evaluate('G.Game.resize(); step(2)');
      assert.equal(await evaluate('G.Game.canvas.width === Math.round(G.Game.canvas.clientWidth*G.Game.dpr)'), true);
      await press('KeyB');
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth && document.documentElement.scrollHeight<=innerHeight'), true);
      await closePanel();
      await press('Escape'); await click('#lab-tools');
      await screenshot('tools-' + viewport.width);
      assert.equal(await evaluate('(() => { const r=document.querySelector("#dialogue").getBoundingClientRect(), app=document.querySelector("#app").getBoundingClientRect(); return r.top>=app.top && r.bottom<=app.bottom; })()'), true);
      await evaluate('G.Input.clear(); window.dispatchEvent(new KeyboardEvent("keydown",{code:"ArrowUp",key:"ArrowUp"})); step(1); window.dispatchEvent(new KeyboardEvent("keyup",{code:"ArrowUp",key:"ArrowUp"})); step(1)');
      assert.equal(await evaluate('(() => {const r=document.querySelector("#dlg-choices button.active").getBoundingClientRect(), panel=document.querySelector("#dialogue").getBoundingClientRect();return r.top>=panel.top-1 && r.bottom<=panel.bottom+1;})()'), true);
      await closePanel();
    }
    const labStyle = await evaluate('({dialogue:getComputedStyle(document.querySelector(".dlg-box")).borderImageSource, inventory:getComputedStyle(document.querySelector(".inventory-frame")).backgroundImage})');
    const menuPose = await pose();
    await press('Escape'); await click('#btn-to-menu');
    assert.equal(await evaluate('G.Game.state'), 'menu');
    await click('#btn-story');
    assert.deepEqual(await pose(), menuPose);
    assert.equal(await evaluate('localStorage.getItem(G.Save.KEY)'), normalSaveBefore);
    const labSnapshot = await evaluate(`localStorage.getItem('${autoKey}')`);
    const regularURL = new URL('../index.html', url).href;
    await command('Page.navigate', {url:regularURL});
    await wait('window.G && G.Game && G.Game.canvas && !G.Game.mode');
    await evaluate('step(1)');
    assert.equal(await evaluate('document.querySelector("#lab-tools")'), null);
    assert.deepEqual(await evaluate('Array.from(document.styleSheets).map(s=>s.href && new URL(s.href).pathname).filter(Boolean)'), sharedStyles);
    assert.deepEqual(await evaluate('({dialogue:getComputedStyle(document.querySelector(".dlg-box")).borderImageSource, inventory:getComputedStyle(document.querySelector(".inventory-frame")).backgroundImage})'), labStyle);
    await click('#btn-story'); await evaluate('step(240)');
    assert.equal(await evaluate('G.Game.world.mapId'), 'ch1.hall');
    await evaluate('G.Story.stop(G.Game); G.Input.clear()');
    assert.equal(await evaluate('G.Lights.playerLight() === null && G.Lights.gloomOn()'), true);
    await press('KeyB');
    assert.equal(await evaluate('G.Inventory.owned().length'), 0, 'lab key must not become a story item');
    assert.equal(await evaluate(`localStorage.getItem('${autoKey}')`), labSnapshot);
    if (process.argv.includes('--art-screenshots')) {
      await closePanel();
      await evaluate(`const desk=G.Game.world.markers['书桌']; G.Game.player.x=desk.x; G.Game.player.y=desk.y+40; G.Render3D.snap(desk.x,desk.y+40); step(30)`);
      await screenshot('story-room');
      console.log('Art render sample: ' + JSON.stringify(await evaluate(`(() => {
        const times=[]; for(let i=0;i<45;i++){const t=performance.now();G.Game.render(1/60);times.push(performance.now()-t);}
        times.sort((a,b)=>a-b);return {medianMs:+times[22].toFixed(2),p95Ms:+times[42].toFixed(2),triangles:G.Render3D.stats().tris};
      })()`)));
      await press('KeyB');
    }
    passed('Lab and normal game share actual styles, responsive canvas and UI; their inventories and saves remain isolated');

    // The production Story selector owns focus even when multiple targets share a radius.
    await closePanel();
    await evaluate(`G.Story.clear(); G.Game.enemies=[]; G.Story.define([
      {id:'hint.nearest',trigger:'interact',at:{x:G.Game.player.x,y:G.Game.player.y},radius:80,label:'检查最近物件',cmds:[{t:'set',flag:'hintUsed',value:1}]},
      {id:'hint.second',trigger:'interact',at:{x:G.Game.player.x+12,y:G.Game.player.y},radius:80,label:'检查另一件物品',cmds:[]}
    ]); step(30)`);
    await focusedHint('检查最近物件');
    await press('KeyE'); await evaluate('step(30)');
    assert.equal(await evaluate('G.Story.flag("hintUsed")'), 1);
    assert.equal(await evaluate(`!!document.querySelector('[data-marker-id="hint.nearest"]')`), false);
    await focusedHint('检查另一件物品');
    for (const viewport of [{width:1280,height:720,deviceScaleFactor:1,mobile:false},{width:800,height:450,deviceScaleFactor:2,mobile:false}]) {
      await command('Emulation.setDeviceMetricsOverride', viewport);
      await delay(80);
      await evaluate('G.Game.resize(); step(20)');
      await focusedHint('检查另一件物品');
      assert.equal(await evaluate(`(() => {const app=document.querySelector('#app').getBoundingClientRect();return ['#prompt','.is-focused .interaction-pin'].every(s=>{const r=document.querySelector(s).getBoundingClientRect();return r.left>=app.left && r.right<=app.right && r.top>=app.top && r.bottom<=app.bottom;});})()`), true);
    }
    await screenshot('small');
    await command('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".is-focused .interaction-pin"),"::before").animationName'), 'none');
    await press('KeyB');
    assert.equal(await evaluate('document.querySelector("#interaction-hints").classList.contains("hidden") && document.querySelector("#prompt").classList.contains("hidden")'), true);
    await closePanel();
    await press('Escape');
    assert.equal(await evaluate('document.querySelector("#interaction-hints").classList.contains("hidden") && document.querySelector("#prompt").classList.contains("hidden")'), true);
    passed('Interaction hints select one actual target, retire consumed events, remain legible at DPR 2, respect reduced motion and hide with modal UI');

    // Exercise held-key movement, resource/HUD updates and suspension through the actual game loop.
    await click('#btn-resume');
    await command('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
    await evaluate(`G.Story.clear();G.Map.define('movement.verify',{name:'移动验证',spawn:[2,3],showExit:false,
      tiles:Array.from({length:7},(_,y)=>y===0||y===6?'#'.repeat(128):'#'+'A'.repeat(126)+'#')});
      G.Game.loadMap('movement.verify',{fullHp:true});G.Game.state='playing';G.Input.clear();step(2)`);
    assert.equal(await evaluate('document.querySelector("#errlog").hidden'), true);
    assert.equal((await staminaRing()).hidden, 'true');
    assert.equal(await evaluate('document.querySelector("#hud-health #stamina-ring") === null && document.querySelector("#stamina-bar") === null'), true);
    await press('ShiftLeft', 10);
    assert.equal((await staminaRing()).visibility, 'hidden', 'Idle Shift does not display a full ring');
    const startMove = await pose();
    await press('KeyD', 60);
    assert.ok(Math.abs((await pose()).x-startMove.x-140)<.01);
    await command('Input.dispatchKeyEvent',{type:'rawKeyDown',code:'KeyD',key:'d',windowsVirtualKeyCode:68});
    await command('Input.dispatchKeyEvent',{type:'rawKeyDown',code:'ShiftLeft',key:'Shift',windowsVirtualKeyCode:16});
    await evaluate('step(60)');
    assert.ok(Math.abs(await evaluate('G.Game.player.vx')-200)<.01);
    assert.ok(Math.abs(await evaluate('G.Game.player.stamina')-80)<.01);
    assert.equal(await evaluate('G.Game.player.invuln'),0);
    assert.equal(await evaluate('document.querySelector("#hud-health").textContent.trim()'), '');
    assert.ok(Math.abs((await staminaRing()).value-80)<=1);
    assert.equal((await staminaRing()).alpha, 1);
    assert.equal((await staminaRing()).hidden, 'false');
    assert.ok(Math.abs((await staminaRing()).offset-20)<.01);
    await ringFollowsPlayer(); await screenshot('stamina-running');
    await evaluate('step(240)');
    assert.equal(await evaluate('G.Game.player.stamina'),0);
    assert.equal(await evaluate('G.Game.player.running'),false);
    assert.equal(await evaluate('document.querySelector("#stamina-ring").classList.contains("exhausted")'), true);
    assert.equal((await staminaRing()).offset, 100);
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#stamina-fill")).opacity'), '0');
    await screenshot('stamina-empty');
    await evaluate('step(120)');
    assert.ok(Math.abs(await evaluate('G.Game.player.vx')-140)<.01);
    assert.ok(Math.abs(await evaluate('G.Game.player.stamina')-25)<.01);
    assert.equal(await evaluate('document.querySelector("#stamina-ring").classList.contains("exhausted")'), true);
    await command('Input.dispatchKeyEvent',{type:'keyUp',code:'ShiftLeft',key:'Shift',windowsVirtualKeyCode:16});
    await evaluate('step(1)');
    await command('Input.dispatchKeyEvent',{type:'rawKeyDown',code:'ShiftLeft',key:'Shift',windowsVirtualKeyCode:16});
    await evaluate('step(12)');
    assert.equal(await evaluate('G.Game.player.running'),true);
    await command('Input.dispatchKeyEvent',{type:'keyUp',code:'ShiftLeft',key:'Shift',windowsVirtualKeyCode:16});
    await command('Input.dispatchKeyEvent',{type:'keyUp',code:'KeyD',key:'d',windowsVirtualKeyCode:68});
    await evaluate('step(1)');
    const beforePauseStamina = await evaluate('G.Game.player.stamina');
    await press('Escape'); await evaluate('step(180)');
    assert.equal(await evaluate('G.Game.player.stamina'),beforePauseStamina);
    assert.equal((await staminaRing()).visibility, 'hidden');
    await click('#btn-resume'); await press('KeyB');
    const beforeInventoryStamina = await evaluate('G.Game.player.stamina');
    await evaluate('step(180)');assert.equal(await evaluate('G.Game.player.stamina'),beforeInventoryStamina);
    assert.equal((await staminaRing()).visibility, 'hidden');
    await closePanel();
    await evaluate(`G.Story.start({id:'movement.pause',once:false,cmds:[{t:'say',text:'暂停体力计时'}]},G.Game)`);
    const beforeDialogueStamina = await evaluate('G.Game.player.stamina');
    await evaluate('step(180)');assert.equal(await evaluate('G.Game.player.stamina'),beforeDialogueStamina);
    assert.equal((await staminaRing()).visibility, 'hidden');
    await evaluate('G.Story.stop(G.Game);G.Input.clear();G.Game.loadMap("ch1.hall")');
    assert.equal(await evaluate('G.Game.player.stamina'),beforeDialogueStamina);
    assert.equal(await evaluate('G.Game.player.running'),false);
    passed('Walking reaches 140 and held Shift reaches 200; stamina exhausts and recovers without auto-restarting, and modal UI freezes resources');

    await evaluate('G.Story.clear();G.Game.enemies=[];step(1)');
    assert.equal((await staminaRing()).visibility, 'visible');
    await ringFollowsPlayer(); await screenshot('stamina-recovering');
    await press('KeyL', 4);
    assert.ok(await evaluate('G.Game.player.z') > 0);
    await ringFollowsPlayer(); await screenshot('stamina-jumping');
    for (const viewport of [{width:1280,height:800,deviceScaleFactor:1,mobile:false},
      {width:800,height:450,deviceScaleFactor:2,mobile:false}]) {
      await command('Emulation.setDeviceMetricsOverride', viewport); await delay(80);
      await evaluate('G.Game.resize();G.Game.render(0)');
      await ringFollowsPlayer();
    }
    await evaluate('for(let i=0;i<600 && G.Game.player.stamina<G.Game.player.maxStamina;i++)step(1)');
    assert.equal(await evaluate('G.Game.player.stamina'),100);
    assert.equal((await staminaRing()).offset,0);
    assert.equal((await staminaRing()).alpha,1);
    await evaluate('step(14)'); assert.ok((await staminaRing()).alpha>.99);
    await evaluate('step(20)');
    const fading = await staminaRing();
    assert.ok(fading.alpha>0 && fading.alpha<.9);
    assert.equal(fading.visibility,'visible');
    await screenshot('stamina-fading');
    await command('Input.dispatchKeyEvent',{type:'rawKeyDown',code:'KeyS',key:'s',windowsVirtualKeyCode:83});
    await command('Input.dispatchKeyEvent',{type:'rawKeyDown',code:'ShiftLeft',key:'Shift',windowsVirtualKeyCode:16});
    await evaluate('step(1)');
    assert.ok(await evaluate('G.Game.player.stamina')<100);
    assert.equal((await staminaRing()).alpha,1,'New consumption cancels the fade in the same frame');
    await command('Input.dispatchKeyEvent',{type:'keyUp',code:'ShiftLeft',key:'Shift',windowsVirtualKeyCode:16});
    await command('Input.dispatchKeyEvent',{type:'keyUp',code:'KeyS',key:'s',windowsVirtualKeyCode:83});
    await evaluate('step(150)');
    assert.equal((await staminaRing()).alpha,0);
    assert.equal((await staminaRing()).visibility,'hidden');
    assert.equal((await staminaRing()).hidden,'true');
    await screenshot('stamina-full-hidden');

    // The approved frame sits directly on the world, and follows real health data in every state.
    await command('Emulation.setDeviceMetricsOverride', {width:1280,height:720,deviceScaleFactor:1,mobile:false});
    await delay(80);
    await evaluate('G.Game.resize();G.Game.player.maxHp=100;G.Game.player.hp=100;G.Game.render(0)');
    await healthBar(100,100,[1,1,1,1,1,1,1,1]);
    const healthBackdrop = await evaluate(`['#hud-health','#hp-bar'].map(s=>{
      const css=getComputedStyle(document.querySelector(s));return [css.backgroundColor,css.backgroundImage,css.borderTopWidth,css.boxShadow,css.backdropFilter];
    })`);
    assert.deepEqual(healthBackdrop,Array.from({length:2},()=>['rgba(0, 0, 0, 0)','none','0px','none','none']));
    assert.equal(await evaluate(`(() => {const s=document.querySelector('.health-art').getBoundingClientRect();return Math.abs(s.width/s.height-1248/91)<.1;})()`),true);
    await screenshot('health-full-no-panel');
    for (const [hp,max,cells] of [[70,100,[1,1,1,1,1,.6,0,0]],[50,100,[1,1,1,1,0,0,0,0]],
      [15,100,[1,.2,0,0,0,0,0,0]],[0,100,[0,0,0,0,0,0,0,0]],[60,120,[1,1,1,1,0,0,0,0]]]) {
      await evaluate(`G.Game.player.hp=${hp};G.Game.player.maxHp=${max};G.Game.render(0)`);
      await healthBar(hp,max,cells);
      if(hp===70)await screenshot('health-partial-no-panel');
    }
    await healthAnimation('damage',80,50,
      'G.Game.player.invuln=0;G.Ent.hurtPlayer(G.Game,30,1,0);G.Game.render(1/60)');
    await healthAnimation('heal',50,72,
      'G.Game.pickups.push({type:"heart",x:G.Game.player.x,y:G.Game.player.y,life:10});step(1)');
    await evaluate('G.Game.loadMap("ch1.hall",{hp:25});G.Game.render(0)');
    await healthBar(25,100,[1,1,0,0,0,0,0,0]);
    await command('Emulation.setDeviceMetricsOverride', {width:640,height:360,deviceScaleFactor:2,mobile:false});
    await delay(80);await evaluate('G.Game.resize();G.Game.render(0)');
    assert.equal(await evaluate(`(() => {const h=document.querySelector('#hud-health').getBoundingClientRect(),a=document.querySelector('#app').getBoundingClientRect();return h.left>=a.left&&h.right<=a.right;})()`),true);
    await healthBar(25,100,[1,1,0,0,0,0,0,0]);
    await screenshot('health-small-no-panel');
    await evaluate('G.Game.player.invuln=0;G.Ent.hurtPlayer(G.Game,200,1,0);G.Game.render(0)');
    assert.equal(await evaluate('G.Game.state'),'over');
    await healthBar(0,100,[0,0,0,0,0,0,0,0]);
    passed('Eight health cells use the supplied transparent frame without a background panel, reflect damage/healing/death and handle changed health caps and viewport sizes');
    await evaluate('G.Game.toMenu();G.Game.render(0)');
    assert.equal((await staminaRing()).visibility,'hidden');
    passed('Character stamina ring tracks the animated chest, jump, camera and viewport; recovery holds then fades and renewed consumption cancels fading');

    await command('Page.removeScriptToEvaluateOnNewDocument', {identifier:frames.identifier});
    await command('Page.navigate', {url});
    await wait('window.G && G.Game && G.Game.mode && G.Game.player && G.Render3D.stats().tris>0');
    assert.deepEqual(exceptions, []);
    assert.equal(await evaluate('document.getElementById("errlog").hidden'), true);
    passed('Production animation loop runs without browser exceptions');
    if (process.argv.includes('--regression')) {
      for (const name of ['story', 'map', 'flow']) {
        // Legacy regression pages access an iframe, which requires an HTTP origin.
        await command('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/test/' + name + '.html'});
        await wait('/^(PASS|FAIL) /.test(document.title)');
        const title = await evaluate('document.title');
        const failures = await evaluate('Array.from(document.querySelectorAll("td.fail")).map(e=>e.parentElement.textContent)');
        assert.ok(title.startsWith('PASS '), name + ': ' + title + '\n' + failures.join('\n'));
        console.log(name + ': ' + title);
      }
    }
    if (process.argv.includes('--selftest')) {
      await command('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/test/selftest.html'});
      await wait('/^(PASS|FAIL) /.test(document.title)');
      const title = await evaluate('document.title');
      const failures = await evaluate('Array.from(document.querySelectorAll("td.fail")).map(e=>e.parentElement.textContent)');
      console.log('selftest: ' + title + '\n' + failures.join('\n'));
      assert.ok(title.startsWith('PASS '), 'Renderer selftest has failures (see above)');
    }
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill();
    await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolvedProfile = fs.realpathSync(profile);
    assert.equal(path.dirname(resolvedProfile).toLowerCase(), temp.toLowerCase());
    assert.match(path.basename(resolvedProfile), /^abyss-puzzle-test-/);
    fs.rmSync(resolvedProfile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
