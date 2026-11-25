'use strict';
/* 第一章《逆灯》真实页面回归：在无头 Edge 里把正片从开场走到北门，
   用的是页面上真正的对白框、选项按钮、提示卡片、任务追踪、道具弹窗、结算页和渲染器。
   Node 版（chapter1.test.cjs）管剧情逻辑的各条分支；这里只走一条路，盯的是"接上 DOM 和渲染之后有没有出错"。
     node project/frontend/test/chapter1-browser.test.cjs            常规回归
     node project/frontend/test/chapter1-browser.test.cjs --screenshots   另存关键画面到 output/chapter1/ */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

/* 注入页面的小工具。整个函数会被序列化后在页面里执行，所以不能引用外面的变量。 */
function pageHelpers() {
  const G = window.G, game = G.Game;
  const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code: code, key: code, bubbles: true }));
  const buttons = () => Array.from(document.querySelectorAll('#dlg-choices button'));
  const labelOf = button => {
    const label = button.querySelector('.dlg-choice-label');
    return (label ? label.textContent : button.childNodes[0].textContent).trim();
  };
  function standable(x, y) {
    const world = game.world;
    if (x < 0 || y < 0 || x >= world.pixelW || y >= world.pixelH || world.isSolidAt(x, y)) return false;
    const resolved = world.resolveCircle(x, y, game.player.r);
    return Math.hypot(resolved.x - x, resolved.y - y) < .05 &&
      G.NPCs.list(game).every(npc => Math.hypot(x - npc.x, y - npc.y) >= game.player.r + npc.r - G.Physics.SLOP);
  }
  const api = window.ch1 = {
    choices: [],     // 出现过的每一次选择：提示语、选项、徽标、色调
    step(count, dt) {
      for (let i = 0; i < (count === undefined ? 1 : count); i++) {
        if (game.player) game.player.invuln = 1e6;   // 只验流程，不验走位
        game.update(dt || 1 / 60); G.Input.endFrame();
      }
      game.render(dt || 1 / 60);
    },
    tap(code) { key('keydown', code); api.step(1); key('keyup', code); G.Input.endFrame(); },
    settleDoor() { for (let i = 0; i < 400 && game.doorTransition; i++) api.step(1, .05); },
    /* 把正在播的剧情播完：对白按回车翻页，选择用鼠标点按钮 */
    play(picks, shared) {
      const queue = shared ? picks : (picks || []).slice(), seen = [];
      for (let guard = 0; guard < 3000 && G.Story.isRunning(); guard++) {
        const ui = G.Story.ui();
        if (ui.kind === 'choice') {
          const all = buttons(), names = all.map(labelOf);
          api.choices.push({ text: ui.text, labels: names,
            tags: all.map(b => { const tag = b.querySelector('.dlg-choice-tag'); return tag ? tag.textContent : ''; }),
            tones: all.map(b => b.getAttribute('data-choice-tone') || '') });
          if (!queue.length) throw Error('没有为这个选择准备答案：' + ui.text + ' / ' + names.join(' | '));
          const want = queue.shift(), index = names.indexOf(want);
          if (index < 0) throw Error('找不到选项「' + want + '」：' + names.join(' | '));
          if (all[index].disabled) throw Error('选项不可用：' + want);
          if (document.getElementById('dlg-text').textContent !== ui.text) throw Error('选择框的提示语和解释器不一致');
          seen.push(ui.text, want);
          all[index].click(); api.step(1);
        } else if (ui.kind === 'say') {
          G.Story.update(game, 10);   // 打字机走完
          const shown = document.getElementById('dlg-text').textContent, who = document.getElementById('dlg-who');
          if (shown !== ui.text) throw Error('对白框显示的是 ' + JSON.stringify(shown) + '，应为 ' + JSON.stringify(ui.text));
          if ((ui.who || '') !== (who.classList.contains('hidden') ? '' : who.textContent)) throw Error('说话人显示不一致：' + ui.who);
          if (document.getElementById('dialogue').classList.contains('hidden')) throw Error('对白框没有显示');
          seen.push(ui.text);
          api.tap('Enter');
        } else api.step(30);
        api.settleDoor();
      }
      api.settleDoor();
      if (G.Story.isRunning()) throw Error('剧情没有播完');
      if (!shared && queue.length) throw Error('有没用上的选项：' + queue.join(' | '));
      if (!document.getElementById('dialogue').classList.contains('hidden')) throw Error('剧情结束后对白框没有收起');
      return seen;
    },
    /* 在锚点周围由近及远找一个站得进去、且 accept 认可的位置 */
    stand(at, reach, accept, what) {
      for (let distance = 0; distance <= reach; distance += 6) {
        const steps = distance ? 24 : 1;
        for (let n = 0; n < steps; n++) {
          const angle = Math.PI / 2 + n * Math.PI * 2 / steps;
          const x = at.x + Math.cos(angle) * distance, y = at.y + Math.sin(angle) * distance;
          if (!standable(x, y)) continue;
          game.player.x = x; game.player.y = y; game.state = 'playing';
          G.Camera.snapTo(x, y, game.world);
          if (accept()) return;
        }
      }
      throw Error('找不到能站进去的位置：' + what);
    },
    /* 走到事件跟前，确认提示卡片指的就是它，再按 E */
    interact(id, picks) {
      const event = G.Story.find(id);
      if (!event) throw Error('没有事件 ' + id);
      if (event.map !== game.world.mapId) throw Error(id + ' 不在当前地图 ' + game.world.mapId);
      const prompt = document.getElementById('prompt');
      api.stand(G.Story.anchor(event.at, game.world), (event.radius || 62) - 1, () => {
        G.Story.update(game, 0);
        if (G.Story.isRunning()) throw Error('走向 ' + id + ' 的路上先触发了 ' + G.Story.currentId());
        return !prompt.classList.contains('hidden') && prompt.getAttribute('data-target') === id;
      }, id);
      api.lastPrompt = prompt.getAttribute('aria-label');
      api.tap('KeyE');
      return api.play(picks);
    },
    talk(npc, picks) { return api.interact('npc.' + npc, picks); },
    /* 真实按键持续跑向 NPC：撞到后仍能从接触位置直接按 E 交谈。 */
    collideNPC(id) {
      const npc = G.NPCs.list(game).find(n => n.id === id), p = game.player;
      if (!npc) throw Error('没有 NPC ' + id);
      const gap = p.r + npc.r;
      const routes = [[0, 1, 'KeyW'], [-1, 0, 'KeyD'], [1, 0, 'KeyA'], [0, -1, 'KeyS']];
      const route = routes.find(([dx, dy]) => Array.from({ length: 17 }, (_, i) => gap + i)
        .every(distance => standable(npc.x + dx * distance, npc.y + dy * distance)));
      if (!route) throw Error(id + ' 没有可走到接触点的路径');
      const [dx, dy, code] = route;
      p.x = npc.x + dx * (gap + 16); p.y = npc.y + dy * (gap + 16);
      p.stamina = p.maxStamina; p.runExhausted = false; p.knockX = p.knockY = 0;
      G.Input.clear(); key('keydown', code); key('keydown', 'ShiftLeft'); key('keydown', 'KeyL');
      try {
        for (let frame = 0; frame < 45; frame++) {
          game.update(1 / 60); G.Input.endFrame();
          if (game.state !== 'playing') throw Error(id + ' 移动被剧情打断');
          if (!standable(p.x, p.y)) throw Error(id + ' 移动时穿进 NPC 或场景');
          if ((p.x - npc.x) * dx + (p.y - npc.y) * dy <= 0) throw Error(id + ' 被穿过');
          const current = G.NPCs.list(game).find(n => n.id === id);
          if (current.x !== npc.x || current.y !== npc.y) throw Error(id + ' 被推离站位');
        }
      } finally { G.Input.clear(); }
      const distance = Math.hypot(p.x - npc.x, p.y - npc.y);
      if (distance > gap + 1) throw Error(id + ' 未移动到碰撞体');
      G.Render3D.snap(p.x, p.y); game.render(1 / 60);
      const at = { x: p.x, y: p.y };
      api.step(15);
      if (p.x !== at.x || p.y !== at.y) throw Error(id + ' 接触后抖动');
      api.tap('KeyE');
      if (G.Story.currentId() !== 'npc.' + id || document.getElementById('dialogue').classList.contains('hidden'))
        throw Error(id + ' 碰撞后不能交谈');
      G.Story.suspendRuntime(); game.state = 'playing';
      return { id, distance };
    },
    touch(id, picks) {
      const event = G.Story.find(id);
      api.stand(G.Story.anchor(event.at, game.world), (event.radius || 46) - 1, () => true, id);
      api.step(1);
      if (G.Story.currentId() !== id) throw Error('走进去触发的不是 ' + id + '，而是 ' + G.Story.currentId());
      return api.play(picks);
    },
    /* 把排着队的剧情（进图的 auto、条件成立的 when）一段接一段播完 */
    settle(picks) {
      const queue = (picks || []).slice(), seen = [];
      for (let round = 0; round < 8; round++) {
        for (let n = 0; n < 6 && !G.Story.isRunning(); n++) api.step(1);
        if (!G.Story.isRunning()) break;
        seen.push.apply(seen, api.play(queue, true));
      }
      if (queue.length) throw Error('有没用上的选项：' + queue.join(' | '));
      return seen;
    },
    enter(map) {
      if (!game.loadMap(map)) throw Error('进不去 ' + map);
      game.state = 'playing'; api.step(1);
    },
    slay(tag) {
      const wave = game.enemies.filter(e => e.alive && e.tag === tag);
      wave.forEach(enemy => G.Ent.damageEnemy(game, enemy, 1e6, false, 1, 0, 0));
      return wave.length;
    },
    choice(text) {
      const found = api.choices.filter(entry => entry.text.indexOf(text) >= 0).pop();
      if (!found) throw Error('没有出现过这个选择：' + text);
      return found;
    },
    tracker() { return Array.from(document.querySelectorAll('#quest-tracker .quest-tracker-title')).map(node => node.textContent.replace(/^[◇✓]\s*/, '')); },
    /* 画一帧，返回可复查的工作量计数：提交的三角形数、静态光源数。
       不取耗时 —— 这台机器上同一份工作量的计时能差出好几倍，说明不了问题。 */
    renderLoad() {
      for (let i = 0; i < 3; i++) game.render(1 / 60);
      return { tris: G.Render3D.stats().tris, lights: G.Render3D.emitters(game.world).length };
    }
  };
}

async function main() {
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge, 'Chromium browser required');
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-chapter1-'));
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  let ws, sequence = 0; const pending = new Map(), errors = [];
  function command(method, params = {}) { return new Promise((resolve, reject) => {
    const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error('Timeout ' + method)); }, 30000);
    pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
  }); }
  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  /* 调页面里的 ch1.<name>(...args)；参数走 JSON，不用手拼引号 */
  const call = (name, ...args) => evaluate('ch1.' + name + '(' + args.map(arg => JSON.stringify(arg)).join(',') + ')');
  const flag = name => evaluate('G.Story.flag(' + JSON.stringify(name) + ')');
  const status = id => evaluate('G.Quests.status(' + JSON.stringify(id) + ')');
  async function wait(expression) { for (let i = 0; i < 160; i++) { if (await evaluate(expression)) return; await delay(50); } throw Error('Timed out: ' + expression); }
  async function load() {
    await command('Page.navigate', { url });
    await wait('window.G&&G.Game&&G.Game.save&&G.QuestUI&&G.Endings&&G.Map.has("ch1.town")');
    await delay(60);
    await evaluate('(' + pageHelpers.toString() + ')()');
  }
  async function healthy(where) {
    assert.deepEqual(errors, [], where + ': uncaught browser exceptions');
    assert.equal(await evaluate('document.getElementById("errlog").hidden'), true, where + ': ' + await evaluate('document.getElementById("errlog").textContent'));
    assert.deepEqual(await evaluate('G.Story.errors()'), [], where);
    assert.deepEqual(await evaluate('G.Map.errors()'), [], where);
  }
  async function shot(name) {
    if (!process.argv.includes('--screenshots')) return;
    await evaluate('G.Game.render(1/60)'); await delay(80);
    const dir = path.resolve(__dirname, '../../..', 'output/chapter1'); fs.mkdirSync(dir, { recursive: true });
    const result = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(dir, name + '.png'), Buffer.from(result.data, 'base64'));
  }
  /* 把剧情停在下一个选择上，方便截图：返回后仍由 play 接着播 */
  async function holdAtChoice() {
    await evaluate(`(()=>{for(let n=0;n<400&&G.Story.isRunning()&&G.Story.ui().kind!=='choice';n++){
      if(G.Story.ui().kind==='say'){G.Story.update(G.Game,10);ch1.tap('Enter');}else ch1.step(30);}})()`);
  }

  try {
    const portFile = path.join(profile, 'DevToolsActivePort'); for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) await delay(60);
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      const p = pending.get(data.id); if (!p) return;
      pending.delete(data.id); clearTimeout(p.timer); if (data.error) p.reject(Error(data.error.message)); else p.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    // 游戏自己的动画循环停掉，由测试一帧一帧地推
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await load();
    assert.equal(await evaluate('document.getElementById("btn-story").textContent'), '进入第一章');
    assert.equal(await evaluate('G.Quests.lastError()+G.Dialogue.lastError()'), '');

    /* ---------- 序：门厅 ---------- */
    await evaluate('document.getElementById("btn-story").click();ch1.step(1)');
    assert.equal(await evaluate('G.Story.currentId()'), 'hall.awake');
    await holdAtChoice(); await shot('01-opening-choice');
    assert.equal(await evaluate('document.querySelectorAll("#dlg-choices button").length'), 3);
    await call('play', ['宅里的人呢？']);
    assert.equal(await flag('ch1_序章'), 1);
    assert.deepEqual(await call('tracker'), ['主线 · 无人应门', '空宅里的十二个人'], 'both quests are pinned to the HUD tracker');
    assert.equal(await evaluate('document.getElementById("toast-text").textContent'), '新的委托：主线 · 无人应门');
    assert.equal(await evaluate('document.getElementById("map-text").textContent'), '一层 · 门厅');

    // 任务日志：剧情委托接到之前不露面，接到之后不能放弃
    await call('tap', 'KeyQ');
    assert.equal(await evaluate('G.Game.state'), 'quests');
    await evaluate(`document.querySelector('[data-quest-filter="all"]').click()`);
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(".quest-entry")).map(e=>e.getAttribute("data-quest-id"))'),
      ['keeper.embers', 'keeper.patrol', 'keeper.message', 'ch1.main.house', 'ch1.side.traces']);
    await evaluate(`document.querySelector('[data-quest-id="ch1.main.house"]').click()`);
    assert.equal(await evaluate('!!document.getElementById("quest-track")&&!document.getElementById("quest-abandon")'), true, 'a story quest can be tracked but not abandoned');
    assert.equal(await evaluate('document.querySelectorAll(".quest-objective").length'), 2);
    await shot('02-journal');
    await evaluate(`document.querySelector('[data-quest-id="keeper.embers"]').click()`);
    assert.equal(await evaluate('document.getElementById("quest-abandon")'), null, 'an unaccepted commission has nothing to abandon either');
    await evaluate('document.getElementById("quest-close").click();ch1.step(1)');
    assert.equal(await evaluate('G.Game.state'), 'playing');
    console.log('PASS opening, first choice, story-driven quests on the tracker and in the journal');

    await call('interact', 'hall.duty-log', ['不留名']);
    assert.match(await evaluate('ch1.lastPrompt'), /门房桌/);
    await call('interact', 'hall.ledger');
    await call('interact', 'hall.desk');
    assert.equal(await evaluate('document.getElementById("loot-popup").classList.contains("show")&&document.getElementById("loot-popup-name").textContent'), '生锈的钥匙');
    await evaluate('G.Game.hideItemGet()');
    assert.match((await call('interact', 'hall.diary')).join(''), /太暗/);
    await evaluate('G.Story.setFlag("ch1_书房灯已点亮",1)');
    assert.match((await call('interact', 'hall.diary')).join(''), /先开途，再还名，后熄灯/);
    assert.equal(await flag('ch1_线索'), 5);
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("#quest-tracker .quest-tracker-goal")).map(n=>n.textContent.replace(/\\s+/g," "))'),
      ['找到办法，下到地窖 0/1', '记下庄园里的痕迹 5/8'], 'the tracker follows flag objectives live');
    await healthy('hall');
    console.log('PASS hall investigation: prompts, clue counter, key pickup popup and lamp-gated diary page');

    /* ---------- 地窖：收灯 ---------- */
    await evaluate('G.Story.setFlag("ch1_开门次数",1)');
    await call('interact', 'hall.door_already_open');
    assert.equal(await evaluate('G.Game.world.mapId'), 'ch1.cellar');
    await call('settle');
    assert.equal(await status('ch1.main.house'), 'completed'); assert.equal(await status('ch1.main.rite'), 'active');
    assert.deepEqual(await call('tracker'), ['主线 · 逆灯', '空宅里的十二个人'], 'the tracker lists quests in journal order, main line first');
    await call('interact', 'cellar.stele', ['对照工钱簿上的名字']);
    const steleChoice = await call('choice', '十二行名字');
    assert.deepEqual(steleChoice.tags, ['线索解锁', '', '']); assert.deepEqual(steleChoice.tones, ['clue', '', '']);
    await call('touch', 'cellar.altar');
    await call('interact', 'cellar.rite', ['开始收灯']);
    assert.match(await evaluate('ch1.lastPrompt'), /祭坛上的逆灯.*尚未收灯/);
    assert.equal(await evaluate('G.Game.enemies.filter(e=>e.tag==="ch1.rite.residue").length'), 3);
    await call('step', 20); await shot('03-rite-first-wave');

    // 打到一半关页面：续玩回来，这一波还在，旗标也还认得
    await evaluate('G.Game.persist()');
    await load(); await wait('G.Game._activeSession');
    assert.equal(await evaluate('G.Game.world.mapId'), 'ch1.cellar');
    assert.equal(await evaluate('G.Game.enemies.filter(e=>e.alive&&e.tag==="ch1.rite.residue"&&e.clearFlag==="ch1_守影已清").length'), 3);
    assert.equal(await flag('ch1_守影在场'), 1); assert.equal(await status('ch1.main.rite'), 'active');
    assert.deepEqual(await call('tracker'), ['主线 · 逆灯', '空宅里的十二个人']);
    assert.equal(await call('slay', 'ch1.rite.residue'), 3);
    await call('settle', ['十二个人在哪里？', '我是来收灯的。', '把刀推回去']);
    const demand = await call('choice', '刻刀的柄是温的');
    assert.deepEqual(demand.labels, ['把刀推回去', '在空行上刻下自己的名字']); assert.deepEqual(demand.tones, ['', 'danger']);
    assert.deepEqual(await evaluate('G.Game.enemies.filter(e=>e.tag==="ch1.rite.master").map(e=>e.type).sort()'), ['crawler', 'crawler', 'shooter']);
    await call('step', 45); await shot('04-rite-lamp-shade');   // 放大过的头目和它的冷火弹照常进渲染
    await healthy('second wave');
    await call('slay', 'ch1.rite.master');
    await call('settle', ['先开途，再还名，后熄灯', '咬破舌尖，默念收灯诀', '不答', '用左手抓起提灯，按在自己胸口']);
    const method = await call('choice', '按什么次序收');
    assert.deepEqual(method.tags.slice(0, 2), ['手记所载', '']); assert.equal(method.tones[0], 'truth');
    assert.equal(await flag('ch1_附身'), 1); assert.equal(await flag('ch1_收灯方式'), '正礼');
    assert.equal(await evaluate('G.Game.player.hp===G.Game.player.maxHp'), true);
    assert.equal(await status('ch1.main.rite'), 'completed'); assert.equal(await status('ch1.main.report'), 'active');
    console.log('PASS cellar: clue-tagged options, both waves, mid-fight save and resume, the rite and the possession');

    /* ---------- 上楼、出林 ---------- */
    await call('interact', 'cellar.return-hall');
    assert.equal(await evaluate('G.Game.world.mapId'), 'ch1.hall');
    await call('settle');
    await call('talk', 'keeper', ['（说说地窖里的事）', '两个。']);
    assert.match(await evaluate('ch1.lastPrompt'), /守灯人 · 阿衡/);
    assert.equal(await flag('ch1_对阿衡'), '坦白');
    await evaluate('G.Game.hideItemGet()');
    await call('enter', 'ch1.forest');
    await call('touch', 'forest.ambush', ['……只这一次']);
    await call('interact', 'forest.north', ['回白汀城']);
    assert.equal(await evaluate('G.Game.world.mapId'), 'ch1.town');
    await call('settle');
    assert.equal(await evaluate('document.getElementById("map-text").textContent'), '白汀城 · 署前街');
    assert.equal(await flag('ch1_到城'), 1);
    await call('step', 10); await shot('05-town-street');
    await healthy('town');

    /* ---------- 白汀城 ---------- */
    assert.match((await call('interact', 'town.north-gate')).join(''), /先去都署/);
    await call('interact', 'town.to-office');
    assert.equal(await evaluate('document.getElementById("map-text").textContent'), '白汀城 · 都署');
    await call('step', 10); await shot('06-office');
    await call('talk', 'chief', ['复命：栖灯庄园的案子', '十二个名字，不该是一句「迁居」', '地窖里有东西跟我上来了。在我身上']);
    assert.equal(await status('ch1.main.report'), 'completed'); assert.equal(await status('ch1.main.origin'), 'active');
    assert.equal(await status('ch1.side.traces'), 'active', 'seven clues are one short of the bonus');
    await call('interact', 'office.to-town');
    assert.match((await call('interact', 'town.notice')).join(''), /亡十二人，名录附后/);
    await call('talk', 'mother', ['（回答她）', '庄园出了事。都署会给个说法，你再等一等']);
    await call('interact', 'town.to-antique');
    assert.equal(await evaluate('document.getElementById("map-text").textContent'), '白汀城 · 拾遗斋');
    await call('step', 10); await shot('07-antique');
    const appraisal = (await call('talk', 'antiquarian', ['请他看拓片', '逆灯的残卷是你卖给他的。十二条人命'])).join('\n');
    assert.match(appraisal, /「司　烛」/); assert.match(appraisal, /信封上我不落名字/);
    assert.equal(await status('ch1.main.north'), 'active');
    await call('interact', 'antique.to-town');
    await healthy('before departure');
    console.log('PASS manor to town: doors both ways, three new scenes, report, appraisal and the townsfolk');

    /* ---------- 三张新图真的画得出来，工作量和旧图在一个量级 ---------- */
    const work = {};
    for (const map of ['ch1.courtyard', 'ch1.hall', 'ch1.cellar', 'ch1.town', 'ch1.office', 'ch1.antique']) {
      await call('enter', map);
      await evaluate('G.Story.stop(G.Game);G.Game.state="playing"');
      work[map] = await call('renderLoad');
      assert.ok(work[map].tris > 500, map + ' draws geometry');
    }
    const heaviest = Math.max(work['ch1.courtyard'].tris, work['ch1.hall'].tris, work['ch1.cellar'].tris);
    for (const map of ['ch1.town', 'ch1.office', 'ch1.antique']) {
      assert.ok(work[map].tris <= heaviest * 1.5, map + ' submits ' + work[map].tris + ' triangles at its entrance; the heaviest existing entrance submits ' + heaviest);
      assert.ok(work[map].lights <= work['ch1.cellar'].lights, map + ' has ' + work[map].lights + ' static lights');
    }
    console.log('triangles / static lights at each entrance: ' + Object.entries(work).map(([map, n]) => map.slice(4) + ' ' + n.tris + ' / ' + n.lights).join(', '));
    await healthy('render');

    /* ---------- 出发 ---------- */
    await call('enter', 'ch1.town');
    await call('interact', 'town.north-gate', ['出发']);
    assert.equal(await evaluate('G.Game.state'), 'ending');
    assert.equal(await evaluate('document.getElementById("ending-screen").classList.contains("hidden")'), false);
    assert.equal(await evaluate('document.getElementById("ending-title").textContent'), '第一章 · 逆灯');
    assert.equal(await evaluate('document.getElementById("ending-category").textContent'), '普通结局');
    assert.equal(await evaluate('document.getElementById("ending-progress-text").textContent'), '结局收集 1 / 7（14%）');
    assert.match(await evaluate('document.getElementById("ending-epilogue").textContent'), /都长没有摇那只铃/);
    const kept = await evaluate('Array.from(document.querySelectorAll("#ending-choices-list .ending-choice-item")).length');
    assert.ok(kept >= 10, 'the summary lists this run\'s recorded choices: ' + kept);
    await shot('08-chapter-clear');
    assert.equal(await evaluate('G.Game.save.sessions.story'), null);
    for (const id of ['ch1.main.house', 'ch1.main.rite', 'ch1.main.report', 'ch1.main.origin', 'ch1.main.north']) assert.equal(await status(id), 'completed', id);
    await healthy('ending');
    console.log('PASS departure: chapter summary with recorded choices; no browser, story or map errors');

    /* 单独检查全部六名 NPC 的实体接触；剧情全流程已在上面完成。 */
    const contacts = [];
    for (const map of ['ch1.hall', 'ch1.courtyard', 'ch1.town', 'ch1.office', 'ch1.antique']) {
      await evaluate('G.Game.loadMap(' + JSON.stringify(map) + ');G.Story.suspendRuntime();G.Game.state="playing";G.Game.enemies=[];');
      const ids = await evaluate('G.NPCs.list(G.Game).map(n=>n.id)');
      for (const id of ids) contacts.push(await call('collideNPC', id));
    }
    assert.equal(contacts.length, 6);
    await healthy('NPC collision');
    console.log('PASS real keyboard running/jumping, stable collision and E dialogue for ' + contacts.map(c => c.id).join(', '));
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill(); await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile); assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase()); assert.match(path.basename(resolved), /^abyss-chapter1-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
