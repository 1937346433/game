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
  assert.ok(edge, 'Set EDGE_PATH to Edge');
  const temp = fs.realpathSync(os.tmpdir());
  const profile = fs.mkdtempSync(path.join(temp, 'abyss-item-choice-'));
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = process.argv.includes('--file') ? pathToFileURL(path.resolve(__dirname, '../index.html')).href : 'http://127.0.0.1:' + server.address().port + '/index.html';
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const pending = new Map(), errors = [], passed = [];
  let ws, sequence = 0;
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 15000);
      pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function wait(expression) {
    for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await delay(40); }
    throw new Error('Timed out: ' + expression + '\n' + errors.join('\n'));
  }
  const step = (n = 2) => evaluate(`(() => {for(let i=0;i<${n};i++){G.Game.update(1/60);G.Input.endFrame();}G.Game.render(1/60);return G.Game.state;})()`);
  async function press(code) {
    const special = { Escape: ['Escape', 27], Enter: ['Enter', 13], ArrowDown: ['ArrowDown', 40], Tab: ['Tab', 9] };
    const letter = code.slice(3), key = special[code] || [letter.toLowerCase(), letter.charCodeAt(0)];
    const data = { code, key: key[0], windowsVirtualKeyCode: key[1] };
    await command('Input.dispatchKeyEvent', { ...data, type: 'rawKeyDown' }); await step();
    await command('Input.dispatchKeyEvent', { ...data, type: 'keyUp' }); await step();
  }
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const state = () => evaluate(`({flags:JSON.parse(JSON.stringify(G.Story.vars())),solid:G.Game.world.props.find(p=>p.label==='地窖门')?.solidNow,ui:G.ItemChoice.ui(),game:G.Game.state})`);
  const pass = label => { passed.push(label); console.log('PASS ' + label); };
  async function load() {
    await command('Page.navigate', { url }); await wait('window.G && G.Game && G.Game.canvas && G.Game.save && G.ItemChoice');
  }
  async function setup(flags = {}, marker = '地窖门') {
    await evaluate(`(() => {
      G.ItemChoice.dismiss();if(G.Inventory.isOpen())G.Inventory.close(G.Game);G.Story.stop(G.Game);
      G.Story.load({story:{flags:${JSON.stringify(flags)},seen:{'hall.awake':1}}});
      G.Game.startStory('ch1.hall');G.Game.enemies=[];
      const at=G.Game.world.markers[${JSON.stringify(marker)}];
      const point=G.Game.world.resolveCircle(at.x,at.y+(${JSON.stringify(marker)}==='地窖门'?-42:38),G.Game.player.r);
      G.Game.player.x=point.x;G.Game.player.y=point.y;
      G.Render3D.snap(point.x,point.y);G.Render3D.coverFade.reset();G.Camera.snapTo(point.x,point.y,G.Game.world);
    })()`); await step();
  }
  async function unselected(count) {
    assert.deepEqual(await evaluate('G.ItemChoice.ui()'), { open: true, selected: null, count });
    assert.equal(await evaluate('document.querySelector("#choice-confirm").disabled'), true);
    assert.equal(await evaluate('G.Story.isRunning()'), false);
  }
  const choose = id => click(`[data-choice-item="${id}"]`);
  const stopStory = async () => { await evaluate('G.Story.stop(G.Game);G.Input.clear()'); await step(); };
  const saveFlags = () => evaluate('G.Save.read().story.flags');
  async function screenshot(name) {
    const result = await command('Page.captureScreenshot', { format: 'png' });
    const directory = path.resolve(__dirname, '../../../.tmp-verify/item-choice'); fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, name + '.png'), Buffer.from(result.data, 'base64'));
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await delay(60);
    assert.ok(fs.existsSync(portFile));
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);
      const call = pending.get(message.id); if (!call) return;
      pending.delete(message.id); clearTimeout(call.timer);
      if (message.error) call.reject(new Error(message.error.message)); else call.resolve(message.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=function(){return 0;};' });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await load();
    assert.equal(await evaluate('document.querySelector("#preview-tools")'), null);
    await setup(); await press('KeyE'); await unselected(0);
    assert.match(await evaluate('document.querySelector(".choice-empty").textContent'), /背包为空/);
    assert.equal((await state()).solid, true);
    assert.equal(await evaluate('G.ItemChoice.confirm()'), false);
    assert.match(await evaluate('document.querySelector("#choice-hint").textContent'), /没有可用道具.*未执行/);
    await press('Escape'); assert.equal((await state()).game, 'playing');
    assert.equal((await state()).flags.ch1_开门次数, undefined);
    pass('Empty inventory opens the native picker and never runs the event');

    await setup({ ch1_钥匙: 1 }); await press('KeyE'); await unselected(1);
    await evaluate('document.querySelector("[data-choice-item]").dispatchEvent(new PointerEvent("pointerenter"))');
    await unselected(1);
    const pose = await evaluate('({x:G.Game.player.x,y:G.Game.player.y})');
    await press('KeyW'); await step(30);
    assert.deepEqual(await evaluate('({x:G.Game.player.x,y:G.Game.player.y})'), pose);
    await evaluate('document.querySelector("[data-choice-item]").focus()'); await press('Enter');
    assert.equal((await state()).flags.ch1_开门次数, undefined);
    assert.match(await evaluate('document.querySelector("#choice-hint").textContent'), /请先选择道具/);
    await choose('rust-key'); assert.equal((await state()).solid, true);
    await click('#choice-clear'); await unselected(1);
    await click('#choice-cancel'); assert.equal((await state()).flags.ch1_钥匙, 1);
    await press('KeyE'); await unselected(1); await click('#choice-inventory-close');
    pass('One item, hovering, selection, clearing, cancelling and reopening all preserve the locked world until confirmation');

    await setup({ ch1_钥匙: 1, ch1_开锁器: 2, ch1_撬棍: 1 });
    await press('KeyE'); await unselected(3); await choose('lockpick'); await screenshot('selected');
    await evaluate('document.querySelector("#choice-confirm").click();document.querySelector("#choice-confirm").click()');
    let s = await state();
    assert.equal(s.flags.ch1_开锁器, 1); assert.equal(s.flags.ch1_开门次数, 1); assert.equal(s.flags.ch1_钥匙, 1); assert.equal(s.flags.ch1_撬棍, 1); assert.equal(s.solid, false);
    assert.equal((await saveFlags()).ch1_开锁器, 1);
    await stopStory(); await screenshot('opened'); await press('KeyE');
    assert.equal(await evaluate('G.ItemChoice.isOpen()'), false); assert.equal((await state()).flags.ch1_开门次数, 1);
    await stopStory(); await press('KeyB');
    assert.equal(await evaluate('G.Game.state'), 'inventory');
    assert.equal(await evaluate('G.Inventory.owned().find(i=>i.id==="lockpick").quantity'), 1);
    assert.equal(await evaluate('Array.from(document.querySelectorAll("#inventory-grid .inventory-item")).every(b=>b.querySelector("canvas"))'), true);
    await press('KeyB');
    pass('Multiple choices commit one selected cost once, update native collision immediately, persist it and show the same inventory');

    await load(); await evaluate('G.Game.startStory()'); await step();
    assert.equal(await evaluate('G.Story.flag("ch1_开门次数")'), 1);
    assert.equal(await evaluate('G.Story.flag("ch1_开锁器")'), 1);
    assert.equal((await state()).solid, false);
    pass('Reload restores the selected item cost and opened door');

    for (const id of ['rust-key', 'prybar']) {
      await setup({ ch1_钥匙: 1, ch1_撬棍: 1 }); await press('KeyE'); await choose(id); await click('#choice-confirm');
      s = await state(); assert.equal(s.flags.ch1_钥匙, 1); assert.equal(s.flags.ch1_撬棍, 1); assert.equal(s.solid, false);
    }
    pass('Both reusable alternatives stay in the inventory after successful use');

    await setup({ ch1_火柴: 2 }); await press('KeyE'); await unselected(0);
    assert.match(await evaluate('document.querySelector(".choice-empty").textContent'), /不适用于/);
    await click('#choice-cancel'); assert.equal((await state()).flags.ch1_火柴, 2);
    pass('Owned but unsuitable items produce a distinct no-available-items message');

    await setup({ ch1_开锁器: 1 }); await press('KeyE'); await choose('lockpick');
    await evaluate('G.Story.setFlag("ch1_开锁器",0)'); await click('#choice-confirm');
    assert.equal((await state()).solid, true); assert.equal((await state()).flags.ch1_开锁器, 0);
    assert.equal((await state()).flags.ch1_开门次数, undefined); await unselected(0);
    await click('#choice-cancel');
    pass('An item removed while choosing cannot be consumed or open the door');

    await setup({ ch1_钥匙: 1 }); await press('KeyE'); await choose('rust-key');
    await evaluate('G.Game.loadMap("ch1.cellar",{fullHp:true})');
    assert.equal(await evaluate('G.ItemChoice.isOpen()'), false); assert.equal(await evaluate('G.ItemChoice.confirm()'), false);
    assert.equal((await state()).flags.ch1_钥匙, 1); assert.equal((await state()).flags.ch1_开门次数, undefined);
    assert.equal(await evaluate('document.querySelector(".stage-wrap").inert'), false);
    pass('Changing maps dismisses stale choices without costs or stuck input');

    await setup({ ch1_火柴: 2, ch1_打火石: 1, ch1_引火符: 1 }, '书房立灯');
    const lamp = 'G.Game.world.props.find(p=>p.label==="书房立灯").lit';
    assert.equal(await evaluate(lamp), false); await press('KeyE'); await unselected(3);
    await choose('match'); assert.equal(await evaluate(lamp), false); await click('#choice-confirm');
    assert.equal(await evaluate(lamp), true); assert.equal(await evaluate('G.Story.flag("ch1_火柴")'), 1);
    await stopStory(); await screenshot('lamp-lit');
    await load(); await evaluate('G.Game.startStory()'); await step();
    assert.equal(await evaluate(lamp), true); assert.equal(await evaluate('G.Story.flag("ch1_火柴")'), 1);
    pass('Native lamp light changes only after confirmation and survives a reload with the correct count');

    await setup({}, '工具箱'); await press('KeyE'); await stopStory();
    assert.equal(await evaluate('G.Story.flag("ch1_开锁器")'), 2); assert.equal(await evaluate('G.Story.flag("ch1_撬棍")'), 1);
    await press('KeyE'); await stopStory(); assert.equal(await evaluate('G.Story.flag("ch1_开锁器")'), 2);
    await setup({}, '引火用品箱'); await press('KeyE'); await stopStory();
    assert.equal(await evaluate('G.Story.flag("ch1_火柴")'), 2); assert.equal(await evaluate('G.Story.flag("ch1_打火石")'), 1); assert.equal(await evaluate('G.Story.flag("ch1_引火符")'), 1);
    pass('The normal storage-room boxes supply tools once, using the existing item gain and story save paths');

    await setup({ ch1_钥匙: 1 });
    await evaluate('G.Story.define([{id:"test.item-once",once:true,label:"测试机关",itemChoices:[{item:"rust-key"}],cmds:[{t:"set",flag:"test_commit",value:1}]}]);G.Story.start("test.item-once",G.Game)');
    assert.equal(await evaluate('G.Story.hasSeen("test.item-once")'), false);
    await click('#choice-cancel'); assert.equal(await evaluate('G.Story.hasSeen("test.item-once")'), false);
    await evaluate('G.Story.start("test.item-once",G.Game)'); await choose('rust-key'); await click('#choice-confirm');
    assert.equal(await evaluate('G.Story.hasSeen("test.item-once")'), true); assert.equal(await evaluate('G.Story.flag("test_commit")'), 1);
    pass('Once-only event progress is recorded only after an explicit confirmed choice');

    for (const width of [1280, 960, 800, 375]) {
      await command('Emulation.setDeviceMetricsOverride', { width, height: width === 375 ? 760 : Math.round(width * 9 / 16), deviceScaleFactor: 1, mobile: false });
      await setup({ ch1_钥匙: 1, ch1_开锁器: 2, ch1_撬棍: 1 }); await press('KeyE');
      assert.equal(await evaluate('Array.from(document.querySelectorAll("#item-choice-picker .choice-buttons button")).every(b=>{const r=b.getBoundingClientRect(),p=document.querySelector("#item-choice-picker").getBoundingClientRect();return r.left>=p.left-1&&r.right<=p.right+1&&r.bottom<=p.bottom+1})'), true);
      await click('#choice-cancel');
    }
    pass('Confirmed artwork and controls fit desktop and narrow native game windows');
    const portraitFlags={ch1_钥匙:1,ch1_开锁器:2,ch1_撬棍:1,ch1_火柴:2,ch1_打火石:1,ch1_引火符:1};
    for(const width of [1280,375]) {
      await command('Emulation.setDeviceMetricsOverride',{width,height:width===375?760:720,deviceScaleFactor:1,mobile:false});
      await setup(portraitFlags);await press('KeyB');
      const portraits=await evaluate(`Array.from(document.querySelectorAll('#inventory-grid .inventory-item')).map(button=>{
        const canvas=button.querySelector('canvas'),r=canvas.getBoundingClientRect(),b=button.getBoundingClientRect();
        return {width:canvas.width,height:canvas.height,pixels:canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.filter((v,i)=>i%4===3&&v>0).length,
          inside:r.left>=b.left&&r.right<=b.right&&r.top>=b.top&&r.bottom<=b.bottom};})`);
      assert.equal(portraits.length,6);portraits.forEach(p=>{assert.equal(p.width,48);assert.equal(p.height,64);assert.ok(p.pixels>220&&p.inside);});
      assert.equal(await evaluate(`new Set(Array.from(document.querySelectorAll('#inventory-grid canvas'),c=>c.toDataURL())).size`),6);
      await click('[data-slot="5"]');
      assert.equal(await evaluate(`document.querySelector('#inventory-art canvas').toDataURL()===G.Inventory.icon('talisman').toDataURL()`),true);
      await press('KeyB');
    }
    pass('All six refined portraits keep transparent artwork, distinct pixels and matching detail images on desktop and narrow grids');
    assert.deepEqual(errors, []);
    assert.equal(await evaluate('G.Story.errors().length'), 0);
    console.log('VERIFIED ' + passed.length + ' production item-choice groups (' + (process.argv.includes('--file') ? 'file' : 'HTTP') + ')');
  } finally {
    if (ws) ws.close(); child.kill(); await exited; server.close();
    for (const call of pending.values()) clearTimeout(call.timer);
    if (path.resolve(profile).startsWith(temp + path.sep)) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
