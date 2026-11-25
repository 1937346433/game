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
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-npc-quests-'));
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = process.argv.includes('--file') ? pathToFileURL(path.resolve(__dirname, '../index.html')).href : 'http://127.0.0.1:' + server.address().port + '/index.html';
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  let ws, sequence = 0; const pending = new Map(), errors = [];
  function command(method, params = {}) { return new Promise((resolve, reject) => {
    const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error('Timeout ' + method)); }, 20000);
    pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
  }); }
  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function wait(expression) { for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await delay(50); } throw Error('Timed out: ' + expression); }
  const frames = n => evaluate(`for(let i=0;i<${n};i++){G.Game.update(1/60);G.Input.endFrame();}G.Game.render(1/60);`);
  async function press(code) {
    const key = ({ Escape: 'Escape', Enter: 'Enter', ArrowDown: 'ArrowDown', ArrowUp: 'ArrowUp', Tab: 'Tab' })[code] || code.slice(3).toLowerCase();
    const keyCode = ({ Escape: 27, Enter: 13, ArrowDown: 40, ArrowUp: 38, Tab: 9 })[code] || key.toUpperCase().charCodeAt(0);
    await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', code, key, windowsVirtualKeyCode: keyCode }); await frames(1);
    await command('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: keyCode });
  }
  async function choose(label) {
    assert.equal(await evaluate(`(()=>{const b=[...document.querySelectorAll('#dlg-choices button')].find(b=>b.textContent===${JSON.stringify(label)});if(!b||b.disabled)return false;b.click();return true;})()`), true, 'select ' + label + ' / ' + JSON.stringify(await evaluate('G.Story.ui()')));
    await frames(1);
  }
  async function endTalk() {
    const found = await evaluate(`(()=>{const b=[...document.querySelectorAll('#dlg-choices button')].find(b=>!b.disabled&&['再会。','出发。','告辞。','结束对话','我这就去。','我会转告他。'].includes(b.textContent));if(!b)return false;b.click();return true;})()`);
    assert.equal(found, true, JSON.stringify(await evaluate('G.Story.ui()'))); await frames(1);
  }
  async function visit(npc) {
    await evaluate(`(()=>{const n=G.NPCs.list(G.Game).find(n=>n.id===${JSON.stringify(npc)});if(!n)throw Error('missing npc');G.Game.player.x=n.x;G.Game.player.y=n.y+36;G.Render3D.snap(n.x,n.y+36);G.Input.clear();})()`);
    await frames(1); await press('KeyE');
    assert.equal(await evaluate('G.Game.state'), 'story');
  }
  async function load() { await command('Page.navigate', { url }); await wait('window.G&&G.Game&&G.Game.save&&G.QuestUI'); await delay(40); }
  const status = id => evaluate(`G.Quests.status(${JSON.stringify(id)})`);
  const labels = () => evaluate('G.Story.ui().labels');
  async function compactMenu() {
    const visible = await labels();
    assert.ok(visible.includes('我能做什么？') && visible.includes('聊聊这座宅子'));
    assert.ok(visible.length <= 4 && !visible.some(label => /接取|交付|报告：/.test(label)), visible.join(' | '));
    assert.equal(await evaluate('document.querySelectorAll("#dlg-choices button").length'), visible.length, 'old submenu buttons removed');
  }
  async function shot(name) {
    if (!process.argv.includes('--screenshots')) return;
    await delay(60); await evaluate('G.Game.render(1/60)');
    const dir = path.resolve(__dirname, '../../..', 'output/npc-quests'); fs.mkdirSync(dir, { recursive: true });
    const result = await command('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(dir, name + '.png'), Buffer.from(result.data, 'base64'));
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort'); for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await delay(60);
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data); if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      const p = pending.get(data.id); if (!p) return; pending.delete(data.id); clearTimeout(p.timer); if (data.error) p.reject(Error(data.error.message)); else p.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await load();
    assert.equal(await evaluate('G.Quests.list().length'), 10, await evaluate('G.Quests.lastError()'));
    assert.equal(await evaluate('G.Dialogue.list().length'), 6, await evaluate('G.Dialogue.lastError()'));
    await evaluate(`G.Game.startStory('ch1.hall');G.Game.update(0);G.Story.update(G.Game,2);G.Story.stop(G.Game);G.Game.player.invuln=9999;`);
    await visit('keeper');
    assert.equal(await evaluate(`document.querySelectorAll('#dlg-choices button:disabled').length`), 0);
    await compactMenu();
    await shot('dialogue');
    await choose('我能做什么？');
    assert.deepEqual(await labels(), ['接取「留一簇火」', '接取「廊下的异响」', '返回主菜单', '我这就去。']);
    await shot('dialogue-tasks');
    await choose('返回主菜单'); await compactMenu(); await shot('dialogue-return');
    await choose('聊聊这座宅子');
    assert.equal(await evaluate(`document.querySelectorAll('#dlg-choices button:disabled').length`), 1, 'locked secret is inside the topic list');
    await choose('返回主菜单'); await compactMenu();
    await choose('我能做什么？');
    await press('Enter'); // keyboard selection accepts the first available quest
    assert.equal(await status('keeper.embers'), 'active');
    await choose('返回主菜单'); await compactMenu(); await choose('我能做什么？');
    assert.deepEqual(await labels(), ['接取「廊下的异响」', '返回主菜单', '我这就去。']);
    await choose('返回主菜单'); await choose('我能做什么？');
    await choose('接取「廊下的异响」'); await endTalk();
    assert.equal(await status('keeper.patrol'), 'active');
    console.log('PASS real NPC proximity/E, locked branches, keyboard and mouse acceptance');

    await press('KeyQ'); assert.equal(await evaluate('G.Game.state'), 'quests');
    const before = await evaluate('({x:G.Game.player.x,y:G.Game.player.y,time:G.Game.time,hp:G.Game.player.hp,enemies:G.Game.enemies.map(e=>[e.x,e.y])})');
    await frames(120); assert.deepEqual(await evaluate('({x:G.Game.player.x,y:G.Game.player.y,time:G.Game.time,hp:G.Game.player.hp,enemies:G.Game.enemies.map(e=>[e.x,e.y])})'), before);
    await shot('journal');
    await evaluate(`document.querySelector('[data-quest-id="keeper.embers"]').click();document.querySelector('#quest-abandon').click()`);
    await press('Escape'); assert.equal(await evaluate('G.Game.state'), 'quests');
    await evaluate(`document.querySelector('#quest-abandon').click();document.querySelector('#quest-abandon-confirm').click()`);
    assert.equal(await status('keeper.embers'), 'abandoned');
    await press('Escape'); await visit('keeper'); await compactMenu(); await choose('我能做什么？'); await choose('接取「留一簇火」'); await endTalk();
    console.log('PASS journal freezes world, escape cancels confirmation, abandon and reaccept');

    // Use the shipped supply interaction and the combat damage pipeline.
    await evaluate(`G.Story.start('hall.fire-supplies',G.Game)`);
    for (let i = 0; i < 30 && await evaluate('G.Story.isRunning()'); i++) await press('Enter');
    assert.equal(await status('keeper.embers'), 'ready');
    await evaluate(`(()=>{const e=G.Game.enemies.find(e=>e.alive);if(!e)throw Error('missing enemy');G.Ent.damageEnemy(G.Game,e,10000,false,1,0,0);G.Ent.damageEnemy(G.Game,e,10000,false,1,0,0);})()`);
    assert.equal(await status('keeper.patrol'), 'ready'); assert.equal(await evaluate('G.Game.stats.kills'), 1);
    await visit('keeper'); const coins = await evaluate('G.Game.stats.coins'), matches = await evaluate('G.Quests.quantity("match")');
    await compactMenu(); await choose('我能做什么？');
    assert.deepEqual((await labels()).slice(0, 2), ['交付「留一簇火」', '报告：怪物已被击败']);
    await evaluate('G.Game.persist()'); await load(); await wait('G.Game._activeSession');
    assert.deepEqual((await labels()).slice(0, 2), ['交付「留一簇火」', '报告：怪物已被击败'], 'submenu resumes after reload');
    assert.equal(await evaluate('G.Game.stats.coins'), coins, 'navigation grants no rewards');
    await choose('返回主菜单'); await compactMenu(); await choose('我能做什么？');
    await choose('交付「留一簇火」');
    assert.equal(await status('keeper.embers'), 'completed'); assert.equal(await evaluate('G.Game.stats.coins'), coins + 12);
    assert.equal(await evaluate('G.Quests.quantity("match")'), matches - 1);
    assert.equal(await evaluate('G.Quests.reputation()'), 1);
    await evaluate('G.Game.persist()');
    const savedText = await evaluate('G.Story.ui().text'); await load();
    await wait('G.Game._activeSession'); assert.equal(await status('keeper.embers'), 'completed');
    assert.equal(await evaluate('G.Story.ui().text'), savedText, 'resume after reward does not replay choice');
    assert.equal(await evaluate('G.Game.stats.coins'), coins + 12);
    assert.equal(await evaluate('G.Quests.complete("keeper.embers",G.Game)'), false);
    await choose('听听新委托'); await choose('接取「雨后的口信」'); await endTalk();
    console.log('PASS collection/combat events, atomic rewards, prerequisites and mid-dialogue reload');

    await evaluate(`G.Game.loadMap('ch1.courtyard');G.Game.state='playing';G.Input.clear()`); await visit('gardener');
    assert.equal(await status('keeper.message'), 'ready');
    assert.match(await evaluate('G.Story.ui().text'), /阿衡的灯/); await endTalk();
    await evaluate(`G.Game.loadMap('ch1.hall');G.Game.state='playing';G.Input.clear()`); await visit('keeper');
    await compactMenu(); await choose('我能做什么？'); await choose('报告：口信已经带到');
    await choose('继续交谈'); await compactMenu(); await choose('我能做什么？'); await choose('报告：怪物已被击败'); await endTalk();
    assert.equal(await status('keeper.message'), 'completed'); assert.equal(await status('keeper.patrol'), 'completed');
    await evaluate(`G.Story.setFlag('ch1_钥匙',1);window.secretCalls=0;G.Dialogue.on('keeper.secret',()=>secretCalls++)`);
    await visit('keeper'); await choose('聊聊这座宅子'); await choose('询问旧宅的秘密'); assert.equal(await evaluate('secretCalls'), 1); await endTalk();
    console.log('PASS cross-map talk, dynamic entry, quest turn-in and custom event callback');

    await press('KeyQ'); await evaluate(`document.querySelector('[data-quest-filter="completed"]').click()`); await shot('completed');
    await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 720, deviceScaleFactor: 1, mobile: false });
    await evaluate('G.Game.resize()'); await frames(1); await shot('journal-mobile');
    assert.equal(await evaluate(`(()=>{const r=document.querySelector('.quest-panel').getBoundingClientRect();return r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight})()`), true);
    for (let i = 0; i < 18; i++) { await press('Tab'); assert.equal(await evaluate(`document.querySelector('#quest-journal').contains(document.activeElement)`), true); }
    await evaluate('G.Game.persist()'); await load(); await wait('G.Game._activeSession');
    assert.equal(await evaluate('G.Game.state'), 'quests'); assert.equal(await evaluate('G.QuestUI.isOpen()'), true);
    await press('Escape'); await visit('keeper'); await shot('dialogue-mobile');
    await compactMenu(); await choose('我能做什么？');
    assert.deepEqual(await labels(), ['返回主菜单', '我这就去。'], 'completed tasks no longer clutter the list');
    await shot('dialogue-tasks-mobile'); await choose('返回主菜单'); await compactMenu();
    assert.equal(await evaluate(`document.querySelector('#dialogue-scene').parentNode===document.body`), true);
    assert.equal(await evaluate(`(()=>{const r=document.querySelector('#dialogue').getBoundingClientRect();return r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight})()`), true);
    assert.deepEqual(errors, []); assert.deepEqual(await evaluate('G.Story.errors()'), []);
    await press('ArrowUp'); await press('Enter');
    assert.equal(await evaluate('G.Game.state'), 'playing');
    assert.equal(await evaluate(`document.querySelector('#dialogue-scene').parentNode!==document.body`), true);
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await evaluate('G.Game.resize();G.Game.player.invuln=0'); await frames(1); await shot('npc-world');
    console.log('PASS narrow viewport, focus trap, journal save/resume; no browser errors');
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill(); await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile); assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase()); assert.match(path.basename(resolved), /^abyss-npc-quests-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
