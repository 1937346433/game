'use strict';
/* 第一章《逆灯》：内容体检 + 引擎新指令 + 无头全流程。
   全流程用的是真正的 Game / Story / Quests / Dialogue / SessionSave，只把 DOM、音频和按键换成桩；
   交互一律先找一个"人站得进去"的位置再按 E，所以这里走得通的路，在浏览器里也走得通。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const plain = value => JSON.parse(JSON.stringify(value));
const FILES = ['core', 'world', 'physics', 'entities', 'map', 'portrait-rules', 'story', 'story-data', 'map-data',
  'inventory', 'quests', 'dialogue', 'endings', 'endings-data', 'npcs', 'quest-data', 'chapter1-data',
  'views/props', 'render3d', 'session-save', 'game', 'editor-model'];
const MANOR = ['ch1.hall', 'ch1.cellar', 'ch1.courtyard', 'ch1.forest'];
const TOWN = ['ch1.town', 'ch1.office', 'ch1.antique'];
const MAPS = MANOR.concat(TOWN);
/* 改写前就存在、被别的测试直接点名的事件：它们不挂 ch1_序章 这道闸 */
const LEGACY = new Set(['hall.awake', 'hall.desk', 'cellar.enter', 'cellar.stele', 'cellar.altar',
  'courtyard.well', 'forest.traces', 'forest.north']);

function runtime(options = {}) {
  const warnings = [], storage = Object.create(null);
  const c = vm.createContext({ console: { log() {}, warn: (...args) => warnings.push(args.join(' ')) },
    performance, setTimeout, clearTimeout,
    document: { hidden: false, getElementById: () => null },
    localStorage: { getItem: key => key in storage ? storage[key] : null, setItem: (key, value) => { storage[key] = String(value); } } });
  c.window = c; c.addEventListener = () => {}; c.matchMedia = () => ({ matches: true });
  for (const file of FILES) {
    if (options.chapter === false && file === 'chapter1-data') continue;
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8'), c, { filename: file + '.js' });
  }
  const G = c.G, game = G.Game, keys = new Set(), toasts = [], offered = [];
  G.Input.pressed = key => keys.has(key);
  G.Input.consume = key => keys.delete(key);
  G.Input.down = () => false;
  G.Input.axis = () => ({ x: 0, y: 0 });
  G.Audio.play = G.Audio.blip = () => {};
  game.save = G.Save.defaults();
  game.stats = { kills: 0, coins: 0, dealt: 0, taken: 0 };
  game.syncHudMode = game.updateHealthHud = game.updateStaminaHud = () => {};
  game.persist = () => true;
  game.toast = message => toasts.push(message);
  G.Story.load(game.save);
  G.Endings.load(game.save);
  // Game.init 里挂的那个回调：旗标一变，重算挡路、同步委托进度
  G.Story.onChange(() => {
    if (game.world && game.world.props) G.Map.refreshBlocks(game.world);
    G.Quests.sync(game);
  });

  function standable(x, y) {
    const world = game.world;
    if (x < 0 || y < 0 || x >= world.pixelW || y >= world.pixelH || world.isSolidAt(x, y)) return false;
    const resolved = world.resolveCircle(x, y, game.player.r);
    return Math.hypot(resolved.x - x, resolved.y - y) < .05 &&
      G.NPCs.list(game).every(npc => Math.hypot(x - npc.x, y - npc.y) >= game.player.r + npc.r - G.Physics.SLOP);
  }
  /* 在锚点周围由近及远找落脚点；accept 说了算（比如"此刻 E 选中的正是这个事件"） */
  function stand(at, reach, accept, what) {
    for (let distance = 0; distance <= reach; distance += 6) {
      const steps = distance ? 24 : 1;
      for (let n = 0; n < steps; n++) {
        const angle = Math.PI / 2 + n * Math.PI * 2 / steps;
        const x = at.x + Math.cos(angle) * distance, y = at.y + Math.sin(angle) * distance;
        if (!standable(x, y)) continue;
        game.player.x = x; game.player.y = y; game.state = 'playing';
        if (accept()) return;
      }
    }
    assert.fail('找不到能站进去的位置：' + what);
  }

  const r = {
    c, G, game, toasts, warnings, offered,
    flag: name => G.Story.flag(name),
    status: id => G.Quests.status(id),
    ui: () => G.Story.ui(),
    frame(dt = 1 / 60, key) {
      if (key) keys.add(key);
      if (game.player) game.player.invuln = 1e6;   // 流程测试不测走位：别让路过的怪打断剧情
      game.update(dt);
      keys.clear();
    },
    enter(map) {
      assert.equal(game.loadMap(map, { fullHp: true }), true, 'load ' + map);
      game.state = 'playing';
      r.frame();
    },
    /* 把正在播的剧情播完。picks 按顺序给出要选的选项文字；没给就报错，免得测试自己瞎选 */
    play(picks = [], shared = false) {
      const queue = shared ? picks : picks.slice(), seen = [];
      for (let guard = 0; guard < 4000 && G.Story.isRunning(); guard++) {
        const ui = G.Story.ui();
        if (ui.kind === 'choice') {
          seen.push(ui.text);
          offered.push({ text: ui.text, labels: plain(ui.labels), tags: plain(ui.tags), enabled: plain(ui.enabled) });
          assert.ok(queue.length, '没有为这个选择准备答案：' + ui.text + ' / ' + ui.labels.join(' | '));
          const want = queue.shift(), index = ui.labels.indexOf(want);
          assert.notEqual(index, -1, '找不到选项「' + want + '」：' + ui.labels.join(' | '));
          assert.equal(ui.enabled[index], true, '选项不可用：' + want);
          for (let n = 0; n < 80 && G.Story.ui().choiceIndex !== index; n++) r.frame(1 / 60, 'down');
          assert.equal(G.Story.ui().choiceIndex, index);
          seen.push(want);
          r.frame(1 / 60, 'confirm');
        } else if (ui.kind === 'say') {
          seen.push(ui.text);
          r.frame(10);                     // 打字机走完
          r.frame(1 / 60, 'confirm');      // 翻页
        } else r.frame(1);                 // wait
        for (let n = 0; n < 400 && game.doorTransition; n++) r.frame(.05);
      }
      for (let n = 0; n < 400 && game.doorTransition; n++) r.frame(.05);
      assert.equal(G.Story.isRunning(), false, '剧情没有播完');
      if (!shared) assert.deepEqual(queue, [], '有没用上的选项');
      return seen;
    },
    /* 走到事件跟前按 E。引擎自己挑离得最近的那个事件，这里确认它挑中的正是 id */
    interact(id, picks) {
      const event = G.Story.find(id);
      assert.ok(event, 'no event ' + id);
      assert.equal(event.map, game.world.mapId, id + ' 不在当前地图');
      const at = G.Story.anchor(event.at, game.world);
      assert.ok(at, id + ' 的锚点解析不出来');
      stand(at, (event.radius || 62) - 1, () => {
        G.Story.update(game, 0);
        assert.equal(G.Story.isRunning(), false, '走向 ' + id + ' 的路上先触发了 ' + G.Story.currentId());
        const focused = G.Story.markers(game).find(marker => marker.focused);
        return !!focused && focused.id === id;
      }, id);
      // 提示卡片上聚焦的目标，就是这一帧 E 会启动的那个事件（同一次 nearestInteract 的结果）。
      // 门这类事件一启动就结束，所以不能事后去问 currentId。
      keys.add('interact'); G.Story.update(game, 0); keys.clear();
      return r.play(picks);
    },
    talk(npc, picks) { return r.interact('npc.' + npc, picks); },
    /* 走进触碰圈 */
    touch(id, picks) {
      const event = G.Story.find(id), at = G.Story.anchor(event.at, game.world);
      stand(at, (event.radius || 46) - 1, () => true, id);
      G.Story.update(game, 0);
      assert.equal(G.Story.currentId(), id, '走进去触发的不是 ' + id);
      return r.play(picks);
    },
    /* 清掉某一波；返回清掉了几只 */
    slay(tag) {
      const wave = game.enemies.filter(e => e.alive && e.tag === tag);
      for (const enemy of wave) G.Ent.damageEnemy(game, enemy, 1e6, false, 1, 0, 0);
      return wave.length;
    },
    /* 把排着队的剧情（进图的 auto、条件成立的 when）一段接一段播完 */
    settle(picks = []) {
      const queue = picks.slice(), seen = [];
      for (let round = 0; round < 8; round++) {
        for (let n = 0; n < 6 && !G.Story.isRunning(); n++) r.frame();
        if (!G.Story.isRunning()) break;
        seen.push(...r.play(queue, true));
      }
      assert.deepEqual(queue, [], '有没用上的选项');
      return seen;
    },
    /* 确认眼下没有任何剧情在排队 */
    quiet() {
      for (let n = 0; n < 6; n++) r.frame();
      assert.equal(G.Story.isRunning(), false, '不该有剧情自己冒出来：' + G.Story.currentId());
    },
    /* 最近一次出现过这段提示语的选择 */
    choice(text) {
      const found = offered.filter(entry => entry.text.includes(text)).pop();
      assert.ok(found, '没有出现过这个选择：' + text);
      return found;
    }
  };
  return r;
}

/* ---------- 遍历工具 ---------- */
function walk(cmds, visit) {
  for (const cmd of cmds || []) {
    if (!cmd) continue;
    visit(cmd, false);
    if (cmd.t === 'if') { walk(cmd.then, visit); walk(cmd.else, visit); }
    if (cmd.t === 'choice') for (const option of cmd.options || []) { visit(option, true); walk(option.cmds, visit); }
  }
}
function identifiers(cond) {
  if (typeof cond !== 'string') return [];
  return (cond.replace(/'[^']*'|"[^"]*"/g, ' ').match(/[A-Za-z_一-龥][A-Za-z0-9_.一-龥]*/g) || [])
    .filter(name => !['true', 'false', 'null'].includes(name));
}
/* 手工地图上的事件（不含程序化示例和 NPC 自动生成的交互） */
function sceneEvents(G) {
  return G.Story.all().filter(e => e.map !== '__procedural' && !e.id.startsWith('npc'));
}
/* 以玩家半径做一遍洪泛：返回"从出生点走得到的位置"判定函数 */
function reachability(world, npcs = []) {
  const step = 8, width = Math.ceil(world.pixelW / step), height = Math.ceil(world.pixelH / step), seen = new Uint8Array(width * height);
  const clear = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    const px = x * step + step / 2, py = y * step + step / 2;
    const resolved = world.resolveCircle(px, py, 11);
    return !world.isSolidAt(px, py) && Math.hypot(resolved.x - px, resolved.y - py) < .05 &&
      npcs.every(npc => Math.hypot(px - npc.x, py - npc.y) >= 11 + npc.r);
  };
  const sx = Math.floor(world.spawn.x / step), sy = Math.floor(world.spawn.y / step), queue = [];
  for (let radius = 0; radius < 6 && !queue.length; radius++) {
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      if (!queue.length && clear(sx + dx, sy + dy)) { queue.push([sx + dx, sy + dy]); seen[(sy + dy) * width + sx + dx] = 1; }
    }
  }
  assert.ok(queue.length, world.mapId + ' 的出生点没有落脚处');
  for (let at = 0; at < queue.length; at++) {
    const [x, y] = queue[at];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const xx = x + dx, yy = y + dy, key = yy * width + xx;
      if (xx < 0 || yy < 0 || xx >= width || yy >= height || seen[key] || !clear(xx, yy)) continue;
      seen[key] = 1; queue.push([xx, yy]);
    }
  }
  const cells = queue.map(([x, y]) => ({ x: x * step + step / 2, y: y * step + step / 2 }));
  const reach = (point, range) => cells.some(cell => Math.hypot(cell.x - point.x, cell.y - point.y) <= range);
  reach.cells = cells;
  return reach;
}

/* ============================================================
   一、内容体检
   ============================================================ */
test('the chapter loads without map, story, quest or dialogue errors', () => {
  const { G, warnings } = runtime();
  assert.deepEqual(plain(G.Map.errors()), []);
  assert.deepEqual(plain(G.Story.errors()), []);
  assert.equal(G.Quests.lastError(), ''); assert.equal(G.Dialogue.lastError(), '');
  assert.deepEqual(warnings, []);
  for (const id of MAPS) assert.ok(G.Map.build(id), id);
  assert.deepEqual(plain(G.Map.errors()), [], 'building the scenes reports nothing');
  assert.deepEqual(plain(G.Map.ids()), MAPS);
  assert.equal(G.Map.entry(), 'ch1.hall');
  assert.deepEqual(plain(G.Quests.list().filter(q => q.definition.scripted).map(q => q.id)), ['ch1.main.house', 'ch1.main.rite',
    'ch1.main.report', 'ch1.main.origin', 'ch1.main.north', 'ch1.side.traces', 'ch1.side.mother']);
  assert.deepEqual(plain(G.Quests.list().filter(q => !q.definition.scripted).map(q => q.id)), ['keeper.embers', 'keeper.patrol', 'keeper.message']);
  assert.deepEqual(plain(G.Dialogue.list().map(tree => tree.id)), ['keeper', 'gardener', 'chief', 'antiquarian', 'gatekeeper', 'mother']);
  for (const id of ['ch1_clear', 'ch1_end_thirteenth', 'ch1_end_vessel']) assert.ok(G.Endings.get(id), id);
  assert.deepEqual(plain(G.Endings.list().slice(0, 4).map(e => e.id)), ['end_normal_01', 'end_bad_01', 'end_true_01', 'end_hidden_01'],
    'the four template slots keep their place in the gallery');
});

test('every reference in the script points at something that exists', () => {
  const { G } = runtime(), worlds = Object.fromEntries(MAPS.map(id => [id, G.Map.build(id)]));
  const doorAt = (world, anchor) => {
    const at = G.Story.anchor(anchor, world);
    return at && world.props.find(p => p.kind === 'door' && p.doorway && Math.hypot(p.x - at.x, p.y - at.y) < 1);
  };
  /* 没绑地图的"库事件"里的刷怪，按它被哪张图上的事件引用来定位 */
  const waveMaps = new Map();
  for (const event of sceneEvents(G)) walk(event.cmds, cmd => {
    if (cmd.t === 'spawn' && event.map) waveMaps.set(cmd.tag, event.map);
  });
  let doors = 0, spawns = 0;
  for (const event of sceneEvents(G)) {
    walk(event.cmds, cmd => {
      if (cmd.t === 'call' || cmd.t === 'goto') assert.ok(G.Story.find(cmd.id), event.id + ' → ' + cmd.id);
      if (cmd.t === 'quest') {
        assert.ok(G.Quests.get(cmd.id), event.id + ' → quest ' + cmd.id);
        assert.ok(G.Quests.get(cmd.id).definition.scripted, cmd.id + ' is driven by the story, so it must be scripted');
        assert.ok(['accept', 'complete'].includes(cmd.action));
      }
      if (cmd.t === 'ending') assert.ok(G.Endings.get(cmd.id), event.id + ' → ending ' + cmd.id);
      if (cmd.t === 'door') {
        doors++;
        const target = worlds[cmd.map];
        assert.ok(target, event.id + ' → map ' + cmd.map);
        assert.ok(G.Story.anchor(cmd.to, target), event.id + ' → arrival ' + cmd.to);
        if (cmd.entryDoor) assert.ok(doorAt(target, cmd.entryDoor), event.id + ' → arrival door ' + cmd.entryDoor);
        if (cmd.from) assert.ok(doorAt(worlds[event.map], cmd.from), event.id + ' → source door ' + cmd.from);
      }
      if (cmd.t === 'spawn') {
        assert.ok(cmd.tag && cmd.flag, event.id + ': a story wave needs a tag and a clear flag');
        const world = worlds[event.map || waveMaps.get(cmd.tag)];
        assert.ok(world, event.id + ': the wave ' + cmd.tag + ' belongs to a known scene');
        for (const unit of cmd.list) {
          spawns++;
          assert.ok(Object.hasOwn(G.ENEMY_TYPES, unit.kind), unit.kind);
          const at = G.Story.anchor(unit.at, world);
          assert.ok(at, event.id + ' spawn anchor');
          assert.equal(world.isSolidAt(at.x, at.y), false, event.id + ' spawns inside a wall');
        }
      }
    });
  }
  assert.ok(doors >= 7 && spawns >= 10);
  for (const tree of G.Dialogue.list()) for (const node of Object.values(tree.nodes)) for (const option of node.choices || []) {
    for (const action of option.actions || []) {
      if (action.type === 'call') assert.ok(G.Story.find(action.event), tree.id + ' → ' + action.event);
      if (['accept', 'complete'].includes(action.type)) assert.ok(G.Quests.get(action.quest), tree.id + ' → ' + action.quest);
    }
  }
});

test('every flag a condition reads is written somewhere: no silent typos', () => {
  const { G } = runtime(), written = new Set(['npc_reputation']), read = new Map();
  const note = (cond, where) => { for (const name of identifiers(cond)) if (!read.has(name)) read.set(name, where); };
  for (const item of G.Inventory.all()) written.add(item.flag);
  for (const event of G.Story.all()) {
    note(event.cond, event.id); note(event.interactedIf, event.id);
    walk(event.cmds, cmd => {
      if (cmd.t === 'set' || cmd.t === 'add') written.add(cmd.flag);
      if (cmd.t === 'spawn') written.add(cmd.flag);
      note(cmd.cond, event.id); note(cmd.clueCond, event.id);
    });
  }
  for (const source of MAPS.map(id => G.Map.source(id))) for (const prop of source.props) {
    for (const key of ['solidIf', 'litIf', 'emptyIf']) note(prop[key], 'map prop');
  }
  for (const tree of G.Dialogue.list()) {
    for (const entry of tree.entries || []) note(entry.condition, tree.id);
    for (const node of Object.values(tree.nodes)) for (const option of node.choices || []) {
      note(option.condition, tree.id); note(option.clueCond, tree.id);
      for (const action of option.actions || []) if (action.type === 'flag') written.add(action.flag);
    }
  }
  for (const quest of G.Quests.list()) for (const goal of quest.definition.objectives) {
    if (goal.type === 'flag') read.set(goal.target, quest.id);
  }
  assert.ok(read.size > 40);
  const unknown = [...read].filter(([name]) => !written.has(name)).map(([name, where]) => name + ' @ ' + where);
  assert.deepEqual(unknown, []);
});

test('every interaction point, touch zone and NPC can actually be walked up to', () => {
  const { G } = runtime();
  G.Story.setFlag('ch1_开门次数', 1);
  for (const map of MAPS) {
    const world = G.Map.build(map), reach = reachability(world, G.NPCs.list({ world }));
    for (const [name, point] of Object.entries(world.markers)) assert.ok(reach(point, 44), map + ' marker ' + name);
    for (const event of sceneEvents(G).filter(e => e.map === map && e.at)) {
      const at = G.Story.anchor(event.at, world);
      assert.ok(at, event.id + ' anchor resolves');
      const radius = (event.radius || (event.trigger === 'touch' ? 46 : 62)) - 4;
      if (event.interactSide) {
        // 嵌墙门：只能从门的室内一侧、正对门扇的位置交互
        const side = event.interactSide, front = { x: at.x + side[0] * 34, y: at.y + side[1] * 34 };
        assert.ok(reach(front, 12), event.id + ' has standing room in front of the door');
      } else assert.ok(reach(at, radius), event.id + ' is reachable');
    }
    for (const npc of G.NPCs.list({ world })) assert.ok(reach(npc, 50), map + ' npc ' + npc.id);
  }
  // 都长和岑九站在桌子后面：人不必绕过去，站在桌前隔着桌面就在交谈半径（58）之内
  for (const [map, id, desk] of [['ch1.office', 'chief', '签押案'], ['ch1.antique', 'antiquarian', '柜台']]) {
    const world = G.Map.build(map), reach = reachability(world, G.NPCs.list({ world }));
    const npc = G.NPCs.list({ world }).find(entry => entry.id === id), table = world.markers[desk];
    assert.ok(npc.y < table.y && Math.abs(npc.x - table.x) < 1, id + ' stands behind the middle of the ' + desk);
    const front = reach.cells.filter(cell => cell.y > table.y + 16 && Math.hypot(cell.x - npc.x, cell.y - npc.y) <= 58 - 4);
    assert.ok(front.length >= 10, id + ' can be addressed across the desk from ' + front.length + ' standing spots');
  }
});

test('anyone close enough to use the altar has already walked through its first-look trigger', () => {
  const { G } = runtime(), world = G.Map.build('ch1.cellar'), reach = reachability(world);
  const look = G.Story.find('cellar.altar'), rite = G.Story.find('cellar.rite');
  const zone = G.Story.anchor(look.at, world), altar = G.Story.anchor(rite.at, world);
  const spots = reach.cells.filter(cell => Math.hypot(cell.x - altar.x, cell.y - altar.y) <= rite.radius);
  assert.ok(spots.length > 40, 'the altar can be approached from several sides');
  for (const spot of spots) assert.ok(Math.hypot(spot.x - zone.x, spot.y - zone.y) <= look.radius,
    'standing at ' + Math.round(spot.x) + ',' + Math.round(spot.y) + ' reaches the altar without having seen it');
});

test('lines carry explicit speaker metadata, and new triggers stay dormant until the prologue has played', () => {
  const { G } = runtime(), R = G.PortraitRules;
  const before = new Set(runtime({ chapter: false }).G.Story.all().map(event => event.id));
  const chapter = G.Story.all().filter(event => !before.has(event.id) && !event.id.startsWith('npc'));
  assert.ok(chapter.length > 50, 'chapter1-data.js defines ' + chapter.length + ' events');
  for (const id of LEGACY) assert.ok(chapter.some(event => event.id === id), id + ' now lives in the chapter script');
  let lines = 0, gated = 0;
  for (const event of chapter) {
    walk(event.cmds, (cmd, isOption) => {
      if (isOption || !['say', 'choice'].includes(cmd.t)) return;
      assert.equal(typeof cmd.dialogueType, 'string', event.id + ': ' + cmd.text);
      assert.notEqual(cmd.speakerId, undefined, event.id + ': ' + cmd.text);
      assert.equal(R.validNode(cmd), true, event.id + ': ' + cmd.text);
      assert.ok(cmd.text && cmd.text.length <= 140, event.id + ': one beat per box — ' + cmd.text);
      if (cmd.t === 'choice') {
        assert.ok(cmd.options.length >= 2, event.id + ': a choice offers at least two options');
        assert.ok(cmd.options.some(option => !option.cond && !option.clueCond), event.id + ': one option is always available');
      }
      lines++;
    });
    if (MANOR.includes(event.map) && event.trigger && !LEGACY.has(event.id)) {
      assert.ok(identifiers(event.cond).includes('ch1_序章'), event.id + ' would fire before the prologue');
      gated++;
    }
  }
  assert.ok(lines > 250, 'the chapter has ' + lines + ' lines');
  assert.ok(gated >= 20, gated + ' manor events wait for the prologue');
});

test('the three town scenes survive an editor import and compile round trip', () => {
  const r = runtime(), { G } = r, M = r.c.AbyssEditorModel;
  const project = M.fromCatalog({ entry: G.Map.entry(), scenes: G.Map.ids().map(id => ({
    id, source: G.Map.source(id), parsed: G.Map.get(id) })), ui: [] });
  M.validate(project);
  assert.deepEqual(plain(project.scenes.map(scene => scene.id)), MAPS);
  for (const id of TOWN) {
    const original = G.Map.build(id), compiled = M.compileScene(project.scenes.find(scene => scene.id === id));
    assert.deepEqual(plain(G.Map.validate(id, compiled)), [], id);
    assert.deepEqual(plain(compiled.tiles), plain(G.Map.source(id).tiles));
    G.Map.replace(id, compiled);
    const restored = G.Map.build(id);
    assert.deepEqual(Array.from(restored.grid), Array.from(original.grid), id + ' collision grid');
    assert.deepEqual(plain(restored.markers), plain(original.markers), id + ' markers');
    assert.equal(restored.props.length, original.props.length, id + ' props');
    assert.equal(restored.props.filter(p => p.kind === 'door' && p.doorway).length, original.props.filter(p => p.kind === 'door' && p.doorway).length);
  }
});

test('new scenes stay inside the light budget of the heaviest existing scene', () => {
  const { G } = runtime();
  const sources = id => G.Render3D.emitters(G.Map.build(id)).length;
  const budget = Math.max(...MANOR.map(sources));
  assert.equal(budget, 5, 'the cellar: four wall torches and the glowing stele');
  for (const id of TOWN) assert.ok(sources(id) <= budget, id + ' has ' + sources(id) + ' static light sources; the budget is ' + budget);
  // 天快亮了：署前街只留四盏还亮着，其余的灯柱都在，只是熄了
  const lamps = G.Map.build('ch1.town').props.filter(p => p.kind === 'lamp');
  assert.equal(lamps.length, 11); assert.equal(lamps.filter(p => p.lit).length, 4);
  assert.ok(lamps.find(p => p.label === '署前街灯').lit, 'the one street lamp the story looks at is still burning');
});

/* ============================================================
   二、引擎新指令
   ============================================================ */
test('an unset flag never equals a piece of text', () => {
  const { G } = runtime();
  assert.equal(G.Story.test("收灯方式 == '正礼'"), false, 'undefined is 0, and 0 is not a word');
  assert.equal(G.Story.test("收灯方式 != '正礼'"), true);
  G.Story.setFlag('收灯方式', '砸灯');
  assert.equal(G.Story.test("收灯方式 == '正礼'"), false); assert.equal(G.Story.test("收灯方式 == '砸灯'"), true);
  G.Story.setFlag('计数', 3);
  assert.equal(G.Story.test("计数 == '3'"), true, 'numeric text still compares as a number');
  assert.equal(G.Story.test("计数 == 3 && 没设过 == 0 && !没设过"), true);
  assert.equal(G.Story.test("计数 == '三'"), false);
  assert.equal(G.Story.selfTest().cases.filter(entry => !entry.pass).length, 0);
});

test('when-triggers fire once as soon as their condition holds, and only on their own map', () => {
  const r = runtime(), { G, game } = r;
  G.Story.define([
    { id: 't.when', map: 'ch1.hall', trigger: 'when', cond: 't_ready', cmds: [{ t: 'add', flag: 't_count', value: 1 }] },
    { id: 't.elsewhere', map: 'ch1.cellar', trigger: 'when', cond: 't_ready', cmds: [{ t: 'add', flag: 't_other', value: 1 }] }
  ]);
  r.enter('ch1.hall'); G.Story.stop(game);
  for (let n = 0; n < 5; n++) r.frame();
  assert.equal(r.flag('t_count'), undefined);
  G.Story.setFlag('t_ready', 1);
  for (let n = 0; n < 5; n++) r.frame();
  assert.equal(r.flag('t_count'), 1, 'fires exactly once');
  assert.equal(r.flag('t_other'), undefined, 'another map keeps waiting');
  assert.equal(G.Story.hasSeen('t.when'), true);
  assert.equal(G.Story.markers(game).some(marker => marker.id === 't.when'), false, 'state triggers draw no marker in the world');
  assert.deepEqual(plain(G.Story.errors()), []);
});

test('quest commands hand over and settle scripted quests; flag objectives follow story state live', () => {
  const r = runtime(), { G, game } = r;
  assert.equal(G.Quests.define([{ id: 't.q', scripted: true, title: '测试委托', objectives: [
    { id: 'a', type: 'flag', target: 't_seen', count: 1 }, { id: 'b', type: 'flag', target: 't_count', count: 3 },
    { id: 'c', type: 'flag', target: 't_text', count: 1 }], rewards: { coins: 7 } }]), true, G.Quests.lastError());
  assert.equal(G.Quests.define([{ id: 't.bad', scripted: 'yes', title: 'x', objectives: [{ id: 'a', type: 'flag', target: 'f', count: 1 }] }]), false);
  assert.equal(G.Quests.define([{ id: 't.bad', title: 'x', objectives: [{ id: 'a', type: 'flag', target: 'f', count: 1, retroactive: true }] }]), false);
  G.Story.define([{ id: 't.give', once: false, cmds: [{ t: 'quest', id: 't.q', action: 'accept' }] },
    { id: 't.settle', once: false, cmds: [{ t: 'quest', id: 't.q', action: 'complete' }] },
    { id: 't.unknown', once: false, cmds: [{ t: 'quest', id: 'no.such.quest', action: 'accept' }, { t: 'quest', id: 't.q', action: 'explode' }] }]);
  r.enter('ch1.hall'); G.Story.stop(game);
  G.Story.start('t.settle', game);
  assert.equal(r.status('t.q'), 'available', 'completing a quest nobody holds does nothing');
  G.Story.start('t.give', game);
  assert.equal(r.status('t.q'), 'active'); assert.deepEqual(r.toasts.splice(0), ['新的委托：测试委托']);
  G.Story.start('t.give', game); assert.deepEqual(r.toasts, [], 'accepting twice is silent');
  assert.equal(G.Quests.abandon('t.q', game), false); assert.match(G.Quests.lastError(), /不能放弃/);
  G.Story.setFlag('t_seen', true); G.Story.setFlag('t_count', 2); G.Story.setFlag('t_text', '正礼');
  assert.deepEqual(plain(G.Quests.get('t.q').progress), { a: 1, b: 2, c: 1 });
  G.Story.start('t.settle', game); assert.equal(r.status('t.q'), 'active', 'not ready yet');
  G.Story.setFlag('t_count', 5);
  assert.equal(r.status('t.q'), 'ready'); assert.equal(G.Quests.get('t.q').progress.b, 3, 'progress is capped at the goal');
  G.Story.setFlag('t_count', 1); assert.equal(r.status('t.q'), 'active', 'and falls back when the flag does');
  G.Story.setFlag('t_count', 3);
  G.Story.start('t.settle', game);
  assert.equal(r.status('t.q'), 'completed'); assert.equal(game.stats.coins, 7);
  assert.deepEqual(r.toasts.splice(0), ['委托完成：测试委托']);
  G.Story.start('t.settle', game); assert.equal(game.stats.coins, 7, 'never paid twice');
  G.Story.start('t.unknown', game);
  assert.equal(G.Story.isRunning(), false); assert.deepEqual(plain(G.Story.errors()), []);
  const saved = G.Quests.exportState(); G.Quests.loadState(saved);
  assert.equal(r.status('t.q'), 'completed');
});

test('heal restores, wounds without killing, and clamps to the health bar', () => {
  const r = runtime(), { G, game } = r;
  G.Story.define([{ id: 't.heal', once: false, cmds: [{ t: 'heal', amt: -30 }] },
    { id: 't.mend', once: false, cmds: [{ t: 'heal', amt: 12 }] }, { id: 't.full', once: false, cmds: [{ t: 'heal', full: true }] }]);
  r.enter('ch1.hall'); G.Story.stop(game);
  const max = game.player.maxHp;
  G.Story.start('t.heal', game); assert.equal(game.player.hp, max - 30);
  G.Story.start('t.mend', game); assert.equal(game.player.hp, max - 18);
  for (let n = 0; n < 10; n++) G.Story.start('t.heal', game);
  assert.equal(game.player.hp, 1, 'scripted damage never kills');
  G.Story.start('t.full', game); assert.equal(game.player.hp, max);
  G.Story.start('t.mend', game); assert.equal(game.player.hp, max);
});

test('story waves spawn once, scale their leader, and raise their flag only when the last one falls', () => {
  const r = runtime(), { G, game } = r;
  const wave = { t: 'spawn', tag: 't.wave', flag: 't_cleared', list: [
    { kind: 'slime', at: { room: '祭坛', dx: -120 } }, { kind: 'shooter', at: { room: '祭坛', dx: 120 }, hp: 6, dmg: 1.5, r: 1.4 },
    { kind: 'dragon', at: { room: '祭坛' } }, { kind: 'slime', at: 'marker:没有这个标记' }] };
  G.Story.define([{ id: 't.spawn', once: false, cmds: [wave] }]);
  r.enter('ch1.cellar'); G.Story.stop(game);
  const before = game.enemies.length, base = G.createEnemy('shooter', 1);
  G.Story.start('t.spawn', game);
  const spawned = game.enemies.filter(e => e.tag === 't.wave');
  assert.equal(spawned.length, 2, 'unknown kinds and unresolved anchors are skipped');
  assert.equal(game.enemies.length, before + 2);
  const leader = spawned.find(e => e.type === 'shooter');
  assert.equal(leader.maxHp, base.maxHp * 6); assert.equal(leader.hp, leader.maxHp);
  assert.equal(leader.dmg, Math.round(base.dmg * 1.5)); assert.equal(leader.r, Math.round(base.r * 1.4));
  assert.ok(spawned.every(e => e.clearFlag === 't_cleared' && e.attackCd > 0 && !game.world.isSolidAt(e.x, e.y)));
  G.Story.start('t.spawn', game);
  assert.equal(game.enemies.filter(e => e.tag === 't.wave').length, 2, 'a living wave is not doubled');
  G.Ent.damageEnemy(game, spawned[0], 1e6, false, 1, 0, 0);
  assert.equal(r.flag('t_cleared'), undefined, 'one survivor keeps the flag down');
  const untagged = game.enemies.find(e => e.alive && !e.tag);
  G.Ent.damageEnemy(game, untagged, 1e6, false, 1, 0, 0);
  assert.equal(r.flag('t_cleared'), undefined, 'map enemies do not count toward the wave');
  G.Ent.damageEnemy(game, spawned[1], 1e6, false, 1, 0, 0);
  assert.equal(r.flag('t_cleared'), 1);
  r.frame();
  G.Story.start('t.spawn', game);
  assert.equal(game.enemies.filter(e => e.alive && e.tag === 't.wave').length, 2, 'an empty wave can be raised again');
});

test('a wave survives save and resume: the restored enemies still know which flag to raise', () => {
  const r = runtime(), { G, game } = r;
  G.Story.define([{ id: 't.spawn', once: false, cmds: [{ t: 'spawn', tag: 't.wave', flag: 't_cleared', list: [
    { kind: 'crawler', at: { room: '祭坛', dx: -120 } }, { kind: 'shooter', at: { room: '祭坛', dx: 120 }, hp: 6, r: 1.4 }] }] }]);
  r.enter('ch1.cellar'); G.Story.stop(game);
  game.seedBase = 7; game.elapsed = 12; game.time = 12; game._activeSession = true;
  G.Story.start('t.spawn', game);
  const snapshot = plain(G.SessionSave.capture(game));
  assert.ok(snapshot, 'a scene holding a story wave is a valid snapshot');
  const stored = snapshot.scenes.find(scene => scene.id === 'ch1.cellar').enemies.filter(e => e.tag === 't.wave');
  assert.equal(stored.length, 2); assert.ok(stored.every(e => e.clearFlag === 't_cleared'));
  const prepared = G.SessionSave.prepare(snapshot), restored = prepared.current.enemies.filter(e => e.tag === 't.wave');
  assert.equal(restored.length, 2);
  const leader = restored.find(e => e.type === 'shooter');
  assert.equal(leader.maxHp, G.createEnemy('shooter', 1).maxHp * 6); assert.equal(leader.r, 15);
  // 接着读档后的那批敌人打：最后一只倒下，旗标照样立起来
  game.enemies = prepared.current.enemies; game.world = prepared.current.world; game.player = prepared.player;
  G.Ent.damageEnemy(game, restored[0], 1e6, false, 1, 0, 0);
  assert.equal(r.flag('t_cleared'), undefined);
  G.Ent.damageEnemy(game, restored[1], 1e6, false, 1, 0, 0);
  assert.equal(r.flag('t_cleared'), 1);
});

test('a scene saved before its quest, spawn and heal commands resumes and still runs them', () => {
  const r = runtime(), { G, game } = r;
  G.Story.define([{ id: 't.saved', once: false, cmds: [
    { t: 'say', dialogueType: 'narration', speakerId: null, text: '存档点。' },
    { t: 'quest', id: 'ch1.main.house', action: 'accept' },
    { t: 'spawn', tag: 't.wave', flag: 't_cleared', list: [{ kind: 'slime', at: { room: '祭坛' } }] },
    { t: 'heal', amt: -5 }
  ] }]);
  r.enter('ch1.cellar'); G.Story.stop(game);
  game.seedBase = 7; game.elapsed = 3; game.time = 3; game._activeSession = true;
  G.Story.start('t.saved', game);
  assert.equal(r.ui().kind, 'say');
  const saved = plain(G.Story.captureRuntime());
  assert.equal(G.Story.validRuntime(saved), true, 'the new command types are legal in a saved runtime');
  assert.ok(G.SessionSave.capture(game), 'so the whole session snapshot is accepted while the scene is open');
  G.Story.suspendRuntime();
  assert.equal(G.Story.restoreRuntime(saved, game), true);
  assert.equal(r.ui().text, '存档点。');
  r.play();
  assert.equal(r.status('ch1.main.house'), 'active');
  assert.equal(game.enemies.filter(e => e.tag === 't.wave').length, 1);
  assert.equal(game.player.hp, game.player.maxHp - 5);
  assert.equal(G.Story.validRuntime({ version: 2, active: true, pending: [], event: 't.saved', blocked: null, waitLeft: 0, text: '', who: '',
    shown: 0, boxVisible: false, portraitDefault: true, portrait: null, displayNode: null, choice: null, input: null,
    stack: [{ cmds: [{ t: 'detonate' }], i: 0 }] }), false, 'unknown command types are still refused');
});

test('a dialogue option can hand the scene over to a story event', () => {
  const r = runtime(), { G, game } = r, log = [];
  assert.equal(G.Dialogue.define([{ id: 't.tree', npc: 't.npc', name: '测试人', start: 'root', nodes: { root: { text: '说吧。', choices: [
    { label: '交给剧情', actions: [{ type: 'flag', flag: 't_before', value: 1 }, { type: 'call', event: 't.scene' }] }, { label: '算了。' }] } } }]), true, G.Dialogue.lastError());
  assert.equal(G.Dialogue.define([{ id: 't.double', npc: 't.npc', name: '测试人', start: 'root', nodes: { root: { text: '。', choices: [
    { label: 'x', actions: [{ type: 'call', event: 't.scene' }, { type: 'ending', ending: 'ch1_clear' }] }] } } }]), false);
  assert.equal(G.Dialogue.define([{ id: 't.badcall', npc: 't.npc', name: '测试人', start: 'root', nodes: { root: { text: '。', choices: [
    { label: 'x', actions: [{ type: 'call', event: '' }] }] } } }]), false);
  G.Story.define([{ id: 't.scene', once: false, cmds: [{ t: 'set', flag: 't_after', value: 1 },
    { t: 'say', dialogueType: 'narration', speakerId: null, text: '剧情接手了。' }, { t: 'set', flag: 't_done', value: 1 }] }]);
  G.Dialogue.on('end', payload => log.push(payload.dialogue));
  r.enter('ch1.hall'); G.Story.stop(game);
  assert.equal(G.Dialogue.start('t.tree', game), true);
  // 对话走到一半存档：续播的指令里带着 call，必须仍被认作合法的运行快照
  assert.equal(G.Story.validRuntime(plain(G.Story.captureRuntime())), true);
  const seen = r.play(['交给剧情']);
  assert.deepEqual(log, ['t.tree'], 'the conversation is closed before the scene begins');
  assert.deepEqual(seen, ['说吧。', '交给剧情', '剧情接手了。']);
  assert.equal(r.flag('t_before'), 1); assert.equal(r.flag('t_after'), 1); assert.equal(r.flag('t_done'), 1);
  assert.equal(game.state, 'playing');
});

/* ============================================================
   三、无头全流程
   ============================================================ */
function prologue(r, first = '宅里的人呢？') {
  r.enter('ch1.hall');
  assert.equal(r.G.Story.currentId(), 'hall.awake');
  assert.equal(r.ui().dialogueType, 'thought'); assert.equal(r.ui().speakerId, 'wanderer');
  r.play([first]);
  assert.equal(r.flag('ch1_序章'), 1);
  assert.equal(r.status('ch1.main.house'), 'active'); assert.equal(r.status('ch1.side.traces'), 'active');
  assert.deepEqual(plain(r.G.Quests.tracked()), ['ch1.main.house', 'ch1.side.traces'], 'both are pinned to the HUD tracker');
  assert.deepEqual(r.toasts.splice(0), ['新的委托：主线 · 无人应门']);
}
function unlockCellar(r) {
  // 开锁走的是道具选择窗口（DOM），这里直接记为已解锁，再走正常的过门
  r.G.Story.setFlag('ch1_开门次数', 1);
  r.interact('hall.door_already_open');
  assert.equal(r.game.world.mapId, 'ch1.cellar');
  r.settle();   // cellar.enter
}
/* 从开场直接打到"逆灯已收"：两战、正礼、三次都守住 */
function closeLamp(r) {
  prologue(r); unlockCellar(r);
  r.touch('cellar.altar'); r.interact('cellar.rite', ['开始收灯']); r.slay('ch1.rite.residue');
  r.settle(['我是来收灯的。', '把刀推回去']);
  r.slay('ch1.rite.master');
  r.settle(['先开途，再还名，后熄灯', '咬破舌尖，默念收灯诀', '不答', '用左手抓起提灯，按在自己胸口']);
  assert.equal(r.flag('ch1_附身'), 1);
}

test('the thorough route: every clue, the master talked down, the lamp closed by rite, both truths told', () => {
  const r = runtime(), { G, game } = r;
  prologue(r, '灯署，林砚。奉调令来查栖灯庄园。');

  /* --- 门厅 --- */
  r.interact('hall.duty-log', ['签下「林砚」']);
  assert.equal(r.flag('ch1_留名'), 1); assert.equal(r.flag('ch1_去向'), 1);
  assert.match(r.interact('hall.duty-log').join(''), /值夜簿停在七天前/, 'the second look is short and asks nothing');
  r.interact('hall.ledger'); r.interact('hall.oil-trail'); r.interact('hall.oil-trail-back');
  r.interact('hall.crest'); r.interact('hall.stairs');
  r.interact('hall.desk');
  assert.equal(r.flag('ch1_钥匙'), 1);
  const dark = r.interact('hall.diary').join('');
  assert.match(dark, /太暗/); assert.equal(r.flag('ch1_知收灯法'), undefined);
  G.Story.setFlag('ch1_书房灯已点亮', 1);
  assert.match(r.interact('hall.diary').join(''), /先开途，再还名，后熄灯/);
  assert.equal(r.flag('ch1_知收灯法'), 1); assert.equal(r.flag('ch1_知拾遗斋'), 1);
  assert.equal(r.flag('ch1_线索'), 6, '值夜簿 工钱簿 灯油 信纸 手记 收灯法');
  r.interact('hall.ledger'); r.interact('hall.oil-trail'); r.interact('hall.desk'); r.interact('hall.diary');
  assert.equal(r.flag('ch1_线索'), 6, 'looking again never counts a clue twice');
  assert.equal(r.status('ch1.main.house'), 'active', 'the whereabouts are known, the cellar is still shut');
  assert.deepEqual(plain(G.Quests.get('ch1.main.house').progress), { whereabouts: 1, cellar: 0 });

  /* --- 庭院与林路 --- */
  r.enter('ch1.courtyard');
  r.interact('courtyard.well'); r.interact('courtyard.flowerbed'); r.interact('courtyard.oldtree');
  assert.match(r.talk('gardener', ['打听庭院的事', '你最后一次见到宅里的人，是什么时候？']).join(''), /不同檐，不相干/);
  assert.equal(r.choice('雨停了').labels.includes('（告诉她宅里的事）'), false, 'there is nothing to tell her yet');
  assert.match(r.talk('gardener', ['打听庭院的事', '花圃里的第十三个坑', '谢谢。']).join(''), /等人回来，让她自己栽/);
  r.enter('ch1.forest');
  r.interact('forest.traces');
  assert.match(r.interact('forest.north').join(''), /这条路不认你/);
  assert.equal(game.world.mapId, 'ch1.forest', 'the road stays shut until the lamp is closed');
  assert.equal(r.flag('ch1_线索'), 11);
  assert.equal(r.status('ch1.side.traces'), 'ready');

  /* --- 地窖 --- */
  r.enter('ch1.hall');
  unlockCellar(r);
  assert.equal(r.status('ch1.main.house'), 'completed'); assert.equal(r.status('ch1.main.rite'), 'active');
  assert.equal(game.stats.coins, 10);
  r.interact('cellar.cell');
  assert.match(r.interact('cellar.stele', ['对照工钱簿上的名字']).join(''), /一字不差/);
  assert.deepEqual(r.choice('十二行名字').tags, ['线索解锁', '', '']);
  assert.equal(r.flag('ch1_线索'), 13);
  assert.match(r.touch('cellar.altar').join(''), /「林砚。」/, 'the house learned the name from its own guest book');
  r.interact('cellar.rite', ['再准备一下']);
  assert.equal(game.enemies.some(e => e.tag), false);
  r.interact('cellar.rite', ['开始收灯']);
  assert.equal(game.enemies.filter(e => e.tag === 'ch1.rite.residue').length, 3);
  r.interact('cellar.rite.residue');
  assert.equal(game.enemies.filter(e => e.tag === 'ch1.rite.residue').length, 3, 'pressing E again does not double the wave');
  assert.equal(r.slay('ch1.rite.residue'), 3);
  assert.equal(r.flag('ch1_守影已清'), 1);

  /* --- 陆廷舟：问完三句，点破那句"明天见" --- */
  const master = r.settle(['十二个人在哪里？', '你女儿回来了吗？', '老树上的身高线，只刻到九岁。', '我是来收灯的。',
    '绾绾说的是「明天见」。不是「叫我回来」。', '先开途，再还名，后熄灯',
    '咬破舌尖，默念收灯诀', '用左手抓起提灯，按在自己胸口']).join('\n');
  assert.equal(G.Story.hasSeen('cellar.master'), true);
  assert.match(master, /三百六十五个明天/); assert.match(master, /鲁石头/); assert.match(master, /你在楼上的簿子里写过/);
  assert.deepEqual(r.choice('刻刀的柄是温的').tags, ['守灯人的规矩', '线索解锁', '不可挽回']);
  assert.deepEqual(r.choice('按什么次序收').tags.slice(0, 2), ['手记所载', ''], 'the diary marks the right order');
  assert.equal(r.choice('按什么次序收').labels.filter(label => label === '先开途，再还名，后熄灯').length, 1, 'the right order is listed once');
  assert.equal(r.choice('规矩既然能送人走').labels.length, 2, 'asked questions drop out of the list');
  assert.equal(game.enemies.some(e => e.alive && e.tag === 'ch1.rite.master'), false, 'no second fight on this route');
  assert.equal(r.flag('ch1_收灯方式'), '正礼'); assert.equal(r.flag('ch1_灯主让路'), 1);
  assert.equal(r.flag('ch1_附身'), 1); assert.equal(r.flag('ch1_逆灯已收'), 1); assert.equal(r.flag('ch1_拓片'), 1);
  assert.equal(r.flag('残魂_抗拒'), 2); assert.equal(r.flag('残魂_侵蚀'), 1, 'only the signed name gave ground');
  assert.equal(game.player.hp, game.player.maxHp, 'it patches up its new lodgings');
  assert.equal(r.status('ch1.main.rite'), 'completed'); assert.equal(r.status('ch1.main.report'), 'active');
  assert.equal(G.Quests.reputation(), 1);
  assert.equal(G.Story.hasSeen('cellar.master.fall'), false);
  r.quiet();
  assert.match(r.interact('cellar.rite.done').join(''), /祭坛空了/);
  assert.match(r.interact('cellar.stele').join(''), /最后一行，不再是空的/);

  /* --- 上楼：阿衡、青禾 --- */
  r.interact('cellar.return-hall');
  assert.equal(game.world.mapId, 'ch1.hall');
  assert.match(r.settle().join(''), /借你一双眼/);
  assert.equal(G.Story.hasSeen('hall.after-cellar'), true);
  assert.match(r.interact('hall.stairs').join(''), /墙是空的/, 'the remnant now comments on what it knows');
  const flames = Number(r.flag('ch1_瓶装火焰')) || 0;
  assert.match(r.talk('keeper', ['（说说地窖里的事）', '两个。']).join(''), /只对都长一个人说/);
  assert.equal(r.flag('ch1_对阿衡'), '坦白'); assert.equal(r.flag('ch1_瓶装火焰'), flames + 1);
  r.talk('keeper', ['再会。']);
  assert.equal(r.choice('灯还亮着').labels.includes('（说说地窖里的事）'), false, 'told once, the option is gone');
  r.enter('ch1.courtyard');
  assert.match(r.talk('gardener', ['（告诉她宅里的事）']).join(''), /她是被好好送走的/);
  assert.equal(r.status('ch1.side.mother'), 'active');
  assert.match(r.interact('courtyard.flowerbed').join(''), /十三株白菊栽齐了/);

  /* --- 林路：不借手，自己打 --- */
  r.enter('ch1.forest');
  r.touch('forest.ambush', ['不借。我自己有剑']);
  assert.equal(game.enemies.filter(e => e.tag === 'ch1.forest.residue').length, 4);
  r.slay('ch1.forest.residue');
  assert.match(r.settle().join(''), /就是慢/);
  assert.equal(r.flag('残魂_抗拒'), 3);
  r.interact('forest.north', ['回白汀城']);
  assert.equal(game.world.mapId, 'ch1.town');
  assert.deepEqual([Math.round(game.player.dirX), Math.round(game.player.dirY)], [0, -1]);
  r.settle();
  assert.equal(r.flag('ch1_到城'), 1);

  /* --- 白汀城 --- */
  assert.match(r.interact('town.north-gate').join(''), /先去都署/);
  assert.match(r.interact('town.notice').join(''), /隔年的灯油价目/);
  r.interact('town.oldtree'); r.interact('town.streetlamp');
  r.talk('gatekeeper', ['城里有什么动静？', '不是。', '告辞。']);
  r.interact('town.to-antique'); assert.equal(game.world.mapId, 'ch1.antique');
  assert.match(r.talk('antiquarian', ['我有一样东西，想请你认一认。', '告辞。']).join(''), /先把你的差事交了/);
  r.interact('antique.to-town'); assert.equal(game.world.mapId, 'ch1.town');

  r.interact('town.to-office'); assert.equal(game.world.mapId, 'ch1.office');
  r.interact('office.checklamp');
  const coins = game.stats.coins;
  const report = r.talk('chief', ['复命：栖灯庄园的案子', '十二个名字，不该是一句「迁居」', '地窖里有东西跟我上来了。在我身上']).join('\n');
  assert.match(report, /许伯安，顾谨言/); assert.match(report, /第三个人/);
  assert.match(report, /是阿衡教你只对我一个人说的吧/); assert.match(report, /他卖出去的，到底是什么/);
  assert.equal(r.flag('ch1_告示'), '照实'); assert.equal(r.flag('ch1_对都长'), '坦白');
  assert.equal(r.status('ch1.main.report'), 'completed'); assert.equal(r.status('ch1.side.traces'), 'completed');
  assert.equal(r.status('ch1.main.origin'), 'active');
  assert.equal(game.stats.coins, coins + 40 + 30);
  assert.match(r.talk('chief', ['请教：封灯的章程', '告辞。']).join(''), /自己的儿子就在静室里/);
  assert.equal(r.choice('条子在你怀里').labels.includes('补呈卷宗：庄园里的痕迹'), false, 'the file was already complete');
  r.interact('office.to-town');
  assert.match(r.interact('town.notice').join(''), /亡十二人，名录附后/);

  const mother = r.talk('mother', ['（回答她）', '她不在了。七天前的夜里，和宅里其他人一起']).join('');
  assert.match(mother, /名录上的第十个名字/); assert.match(mother, /有人送就好/);
  assert.equal(r.status('ch1.side.mother'), 'completed'); assert.equal(r.flag('ch1_违令'), undefined);
  assert.match(r.talk('mother', ['（收下）']).join(''), /桂花糕/);

  r.interact('town.to-antique');
  const fireflies = Number(r.flag('ch1_瓶装萤火虫')) || 0;
  const appraisal = r.talk('antiquarian', ['请他看拓片', '那三页残卷，我不是来问罪的。我要知道它是哪来的']).join('\n');
  assert.match(appraisal, /「司　烛」/); assert.match(appraisal, /苇渡镇的邬柏年/);
  assert.equal(r.flag('ch1_对岑'), '体谅'); assert.equal(r.flag('ch1_瓶装萤火虫'), fireflies + 2);
  assert.equal(r.status('ch1.main.origin'), 'completed'); assert.equal(r.status('ch1.main.north'), 'active');
  r.interact('antique.lamprack');
  r.talk('antiquarian', ['那三页残卷，寄卖的是什么人？', '告辞。']);
  r.interact('antique.to-town');
  r.talk('gatekeeper', ['多谢。']);

  /* --- 出发 --- */
  r.interact('town.north-gate', ['再留一会儿']);
  assert.equal(game.state, 'playing');
  r.interact('town.north-gate', ['出发']);
  assert.equal(game.state, 'ending');
  assert.equal(G.Endings.isUnlocked('ch1_clear'), true);
  assert.match(G.Endings.activeEnding().result.ending.epilogue.join(''), /都长没有摇那只铃/);
  for (const id of ['ch1.main.house', 'ch1.main.rite', 'ch1.main.report', 'ch1.main.origin', 'ch1.main.north']) assert.equal(r.status(id), 'completed', id);
  const recorded = G.Story.choices().map(choice => choice.id);
  for (const id of ['ch1_sign', 'ch1_blank_line', 'ch1_rite_method', 'ch1_possess_first', 'ch1_possess_last', 'ch1_keeper_truth',
    'ch1_borrow_hand', 'ch1_seal', 'ch1_chief_truth', 'ch1_mother', 'ch1_dealer']) assert.ok(recorded.includes(id), 'recorded ' + id);
  assert.equal(recorded.includes('ch1_possess_name'), false, 'it already had the name, so it never asked');
  assert.deepEqual(plain(G.Story.errors()), []); assert.deepEqual(r.warnings, []);
});

test('the blunt route: no clues, two fights, a wrong guess, a smashed lamp and two lies', () => {
  const r = runtime(), { G, game } = r;
  prologue(r);
  unlockCellar(r);
  assert.equal(r.status('ch1.main.house'), 'completed', 'the footprints on the stairs answer the first question');
  assert.match(r.touch('cellar.altar').join(''), /不是你的，你却差一点答应/);
  r.interact('cellar.rite', ['开始收灯']);
  r.slay('ch1.rite.residue');
  r.settle(['（先退开）']);
  assert.equal(r.flag('ch1_灯主已见'), 1); assert.equal(game.state, 'playing');
  const waiting = G.Story.markers(game).find(marker => marker.id === 'cellar.rite.master');
  assert.equal(waiting.interacted, false, 'each phase of the altar starts with a fresh, undimmed marker');
  assert.equal(waiting.hintStatus, '他在等你答话');
  // 没去过庭院：身高线那一句问不出口，也就没有免战的路
  assert.deepEqual(r.choice('规矩既然能送人走').labels, ['十二个人在哪里？', '你女儿回来了吗？', '我是来收灯的。', '（先退开）']);
  r.interact('cellar.rite.master', ['我是来收灯的。', '把刀推回去']);
  assert.deepEqual(r.choice('刻刀的柄是温的').labels, ['把刀推回去', '在空行上刻下自己的名字']);
  assert.equal(r.flag('ch1_灯主在场'), 1);
  const wave = game.enemies.filter(e => e.tag === 'ch1.rite.master');
  assert.deepEqual(plain(wave.map(e => e.type)).sort(), ['crawler', 'crawler', 'shooter']);
  assert.ok(wave.find(e => e.type === 'shooter').maxHp > 100, 'the lamp-shade is a real fight');
  r.interact('cellar.rite.shade');
  assert.equal(game.enemies.filter(e => e.tag === 'ch1.rite.master').length, 3);
  r.slay('ch1.rite.master');
  const scene = r.settle(['先熄灯，再还名，后开途', '不讲次序了。砸了它', '先听听它要什么', '林砚。', '用左手抓起提灯，按在自己胸口']).join('\n');
  assert.equal(G.Story.hasSeen('cellar.master.fall'), true);
  assert.match(scene, /次序错了/); assert.match(scene, /十二声极轻的裂响/); assert.match(scene, /碑从正中裂开/);
  assert.deepEqual(r.choice('按什么次序收').tags, ['', '', '', '名字会一并毁掉', ''], 'without the diary nothing marks the right order');
  assert.deepEqual(r.choice('按什么次序收').labels.slice(0, 3), ['先还名，再开途，后熄灯', '先开途，再还名，后熄灯', '先熄灯，再还名，后开途'],
    'and the right order is not simply the first one offered');
  assert.equal(r.flag('ch1_收灯失误'), 1);
  assert.equal(game.player.hp, game.player.maxHp);
  assert.equal(r.flag('ch1_收灯方式'), '砸灯'); assert.equal(r.flag('残魂_侵蚀'), 2); assert.equal(r.flag('残魂_抗拒'), 1);
  assert.equal(r.flag('ch1_知名录'), undefined, 'he never read the names before they were destroyed');
  assert.equal(r.status('ch1.main.rite'), 'completed', 'the stele is seen in the aftermath even if it was skipped before');

  r.interact('cellar.return-hall'); r.settle();
  r.talk('keeper', ['（说说地窖里的事）', '一个。火苗是让逆灯熏的。']);
  assert.equal(r.flag('ch1_对阿衡'), '隐瞒');
  r.enter('ch1.forest');
  const before = game.enemies.length;
  assert.match(r.touch('forest.ambush', ['……只这一次']).join(''), /长了一个指节/);
  assert.equal(game.enemies.length, before, 'the borrowed hand leaves nothing to fight');
  assert.equal(r.flag('残魂_侵蚀'), 3);
  r.quiet();
  r.interact('forest.north', ['回白汀城']); r.settle();

  r.interact('town.to-office');
  const report = r.talk('chief', ['复命：栖灯庄园的案子', '听都长的', '逆灯熏的。歇两天就好']).join('\n');
  assert.match(report, /碑毁了/); assert.match(report, /烧在自己的灯里了/); assert.doesNotMatch(report, /第三个人/);
  assert.equal(r.flag('ch1_告示'), '封卷'); assert.equal(r.flag('ch1_对都长'), '隐瞒');
  assert.equal(r.flag('残魂_侵蚀'), 3, 'lying to the chief is a choice about people, not ground given to the remnant');
  assert.equal(r.status('ch1.side.traces'), 'active', 'a thin file earns no bonus');
  r.talk('chief', ['拾遗斋怎么走？', '告辞。']);
  r.interact('office.to-town');
  assert.match(r.interact('town.notice').join(''), /走水，阖宅迁居/);
  const lie = r.talk('mother', ['（回答她）', '没见着她。兴许是主家迁居，走得急']).join('\n');
  assert.match(lie, /十二个人里的一个/); assert.match(lie, /娘，明天见/);
  assert.equal(r.status('ch1.side.mother'), 'available', 'nobody asked him to carry word, so there is nothing to settle');
  r.interact('town.to-antique');
  const appraisal = r.talk('antiquarian', ['请他看拓片']).join('\n');
  assert.doesNotMatch(appraisal, /志怪/, 'without the diary there is nothing to confront him with');
  assert.match(appraisal, /北驿道夜里起雾/); assert.doesNotMatch(appraisal, /陆家的债/);
  r.talk('antiquarian', ['告辞。']);
  assert.equal(r.choice('信揣好了').labels.includes('那三页残卷，寄卖的是什么人？'), false, 'the pages never came up, so there is nothing to ask about');
  r.interact('antique.to-town');
  r.interact('town.north-gate', ['出发']);
  assert.equal(G.Endings.isUnlocked('ch1_clear'), true);
  assert.match(G.Endings.activeEnding().result.ending.epilogue.join(''), /销假。你没有去/);
  assert.equal(r.status('ch1.main.north'), 'completed');
  assert.deepEqual(plain(G.Story.errors()), []);
});

test('both bad endings can be reached, and the altar lets a returning player choose again', () => {
  const r = runtime(), { G, game } = r;
  prologue(r); unlockCellar(r);
  r.touch('cellar.altar'); r.interact('cellar.rite', ['开始收灯']); r.slay('ch1.rite.residue');
  r.settle(['我是来收灯的。', '在空行上刻下自己的名字']);
  assert.equal(game.state, 'ending');
  assert.equal(G.Endings.isUnlocked('ch1_end_thirteenth'), true); assert.equal(G.Endings.get('ch1_end_thirteenth').category, 'bad');
  assert.equal(r.flag('ch1_逆灯已收'), undefined); assert.equal(r.flag('ch1_附身'), undefined);
  assert.equal(game.save.sessions.story, null);

  // 回到主菜单再进来：旗标还在，场景重建。祭坛认得出"人已经见过了"
  G.Endings.hideEnding(); game.clearSceneStates();
  r.enter('ch1.cellar');
  r.quiet();
  r.interact('cellar.rite.master', ['我是来收灯的。', '把刀推回去']);
  r.slay('ch1.rite.master');
  r.settle(['先开途，再还名，后熄灯', '先听听它要什么', '不答', '……太累了。让它来吧']);
  assert.equal(game.state, 'ending');
  assert.equal(G.Endings.isUnlocked('ch1_end_vessel'), true);
  assert.equal(r.flag('ch1_附身'), undefined, 'the body was given away before the chapter could go on');

  // 再来一次：灯主已清、逆灯未收 —— 祭坛直接回到"怎么收"
  G.Endings.hideEnding(); game.clearSceneStates();
  r.enter('ch1.cellar');
  r.interact('cellar.rite.close', ['（再想想）']);
  assert.equal(game.state, 'playing');
  r.interact('cellar.rite.close', ['先开途，再还名，后熄灯', '咬破舌尖，默念收灯诀', '不答', '用左手抓起提灯，按在自己胸口']);
  assert.equal(r.flag('ch1_附身'), 1); assert.equal(r.status('ch1.main.rite'), 'completed');
  assert.equal(G.Endings.progress().unlocked, 2);
  assert.deepEqual(plain(G.Story.errors()), []);
});

test('dying in either fight never strands the story: the altar raises the missing wave again', () => {
  const r = runtime(), { G, game } = r;
  prologue(r); unlockCellar(r);
  r.touch('cellar.altar'); r.interact('cellar.rite', ['开始收灯']);
  // 死亡重来 = 旗标保留、场景重建
  game.clearSceneStates(); r.enter('ch1.cellar');
  assert.equal(game.enemies.some(e => e.tag), false);
  assert.equal(r.flag('ch1_守影在场'), 1);
  r.interact('cellar.rite.residue');
  assert.equal(game.enemies.filter(e => e.tag === 'ch1.rite.residue').length, 3);
  r.slay('ch1.rite.residue');
  r.settle(['我是来收灯的。', '把刀推回去']);
  game.clearSceneStates(); r.enter('ch1.cellar');
  assert.equal(game.enemies.some(e => e.tag), false);
  r.interact('cellar.rite.shade');
  assert.equal(game.enemies.filter(e => e.tag === 'ch1.rite.master').length, 3);
  r.slay('ch1.rite.master');
  r.settle(['（再想想）']);
  assert.equal(G.Story.hasSeen('cellar.master.fall'), true);
  r.interact('cellar.rite.close', ['不讲次序了。砸了它', '咬破舌尖，默念收灯诀', '不答', '用左手抓起提灯，按在自己胸口']);
  assert.equal(r.flag('ch1_逆灯已收'), 1);
});

test('loose ends close themselves: a late file for the chief, and a gardener told after the mother', () => {
  const r = runtime(), { G, game } = r;
  closeLamp(r);
  r.interact('cellar.return-hall'); r.settle();
  r.enter('ch1.forest');
  // 贴着林路边走，绕不开伏击圈
  const ambush = G.Story.find('forest.ambush'), centre = G.Story.anchor(ambush.at, game.world), reach = reachability(game.world);
  const row = reach.cells.filter(cell => Math.abs(cell.y - centre.y) < 5);
  assert.ok(row.length > 20 && row.every(cell => Math.hypot(cell.x - centre.x, cell.y - centre.y) <= ambush.radius),
    'the whole width of the path lies inside the ambush zone');
  r.touch('forest.ambush', ['不借。我自己有剑']);
  r.interact('forest.north', ['回白汀城']); r.settle();
  assert.equal(game.enemies.length, 0, 'the residue stays behind in the forest');

  r.interact('town.to-office');
  r.talk('chief', ['复命：栖灯庄园的案子', '听都长的', '地窖里有东西跟我上来了。在我身上']);
  assert.equal(r.status('ch1.side.traces'), 'active');
  assert.equal(r.flag('ch1_线索'), undefined, 'this run closed the lamp without stopping to look at anything');
  r.interact('office.to-town');
  assert.match(r.talk('gatekeeper', ['告辞。']).join(''), /只差东头那一趟/, 'the watchman keeps up with where the errand stands');
  // 封卷之后还对杜婶说实话：记一笔违令
  r.talk('mother', ['（回答她）', '她不在了。七天前的夜里，和宅里其他人一起']);
  assert.equal(r.flag('ch1_违令'), 1); assert.equal(r.status('ch1.side.mother'), 'available');

  // 回庄园把痕迹补齐
  r.interact('town.south-gate', ['回栖灯庄园']);
  assert.equal(game.world.mapId, 'ch1.forest');
  assert.deepEqual([Math.round(game.player.dirX), Math.round(game.player.dirY)], [0, 1]);
  r.quiet();
  r.interact('forest.traces');
  r.enter('ch1.courtyard');
  r.interact('courtyard.well'); r.interact('courtyard.flowerbed'); r.interact('courtyard.oldtree');
  r.talk('gardener', ['打听庭院的事', '你最后一次见到宅里的人，是什么时候？']);
  const told = r.talk('gardener', ['（告诉她宅里的事）']).join('');
  assert.match(told, /见过了。/);
  assert.equal(r.status('ch1.side.mother'), 'available', 'no errand is handed out for a conversation that already happened');
  r.enter('ch1.hall');
  r.interact('hall.duty-log', ['不留名']); r.interact('hall.ledger'); r.interact('hall.oil-trail'); r.interact('hall.desk');
  assert.ok(r.flag('ch1_线索') >= 8);
  assert.equal(r.status('ch1.side.traces'), 'ready');

  r.enter('ch1.office');
  const coins = game.stats.coins;
  assert.match(r.talk('chief', ['补呈卷宗：庄园里的痕迹', '告辞。']).join(''), /卷宗写得住人了/);
  assert.equal(r.status('ch1.side.traces'), 'completed'); assert.equal(game.stats.coins, coins + 30);
  r.talk('chief', ['告辞。']);
  assert.equal(r.choice('条子在你怀里').labels.includes('补呈卷宗：庄园里的痕迹'), false);
  assert.deepEqual(plain(G.Story.errors()), []);
});

test('skipping the prologue leaves the manor exactly as quiet as it was before this chapter existed', () => {
  const r = runtime(), { G, game } = r;
  r.enter('ch1.hall'); G.Story.stop(game);      // 别的测试就是这样跳过开场的
  assert.equal(r.flag('ch1_序章'), undefined);
  const visible = () => plain(G.Story.markers(game).map(marker => marker.id)).sort();
  assert.deepEqual(visible(), ['hall.desk', 'hall.door_open', 'hall.fire-supplies', 'hall.fireflies', 'hall.lamp',
    'hall.to-courtyard', 'hall.tools', 'npc.keeper']);
  r.interact('hall.desk');
  assert.equal(r.flag('ch1_钥匙'), 1); assert.equal(r.flag('ch1_线索'), 1);
  r.talk('keeper', ['再会。']);
  const offered = r.choice('灯还亮着');
  assert.deepEqual(offered.labels.filter((label, index) => offered.enabled[index]),
    ['我能做什么？', '聊聊这座宅子', '这宅子出了什么事？', '再会。'],
    'quests and topics stay inside their menus; the unplayed briefing remains directly available');
  G.Story.setFlag('ch1_开门次数', 1);
  r.interact('hall.door_already_open'); r.settle();
  assert.equal(r.status('ch1.main.rite'), 'available', 'no quest is handed out behind the player\'s back');
  assert.equal(r.interact('cellar.stele').length, 2, 'the stele reads as it always did: an inscription and one remark');
  assert.equal(r.flag('读过石碑'), 1);
  r.touch('cellar.altar');
  assert.equal(r.flag('ch1_祭坛触发'), 1);
  assert.deepEqual(visible().filter(id => id.startsWith('cellar.rite')), [], 'the rite waits for a real playthrough');
  r.enter('ch1.forest');
  r.interact('forest.north');
  assert.equal(r.flag('ch1_北侧密林'), 1); assert.equal(game.world.mapId, 'ch1.forest');
  r.quiet();
  assert.deepEqual(r.toasts, []); assert.deepEqual(plain(G.Story.errors()), []);
});

test('a save from before this chapter picks the story up from the keeper instead of a replayed opening', () => {
  const r = runtime(), { G, game } = r;
  // 旧存档的样子：旧开场、地窖开场、祭坛都经历过了，钥匙拿了，石碑读了三遍
  G.Story.load({ story: { flags: { ch1_钥匙: 1, ch1_开门次数: 1, ch1_祭坛触发: 1, 读过石碑: 3 },
    seen: { 'hall.awake': 1, 'cellar.enter': 1, 'cellar.altar': 1 }, interactions: {} } });
  r.enter('ch1.hall'); r.quiet();
  assert.equal(r.flag('ch1_序章'), undefined);
  assert.match(r.talk('keeper', ['这宅子出了什么事？']).join(''), /连主带仆十三口/);
  assert.equal(r.flag('ch1_序章'), 1);
  assert.equal(r.status('ch1.main.house'), 'active'); assert.equal(r.status('ch1.side.traces'), 'active');
  r.talk('keeper', ['再会。']);
  assert.equal(r.choice('灯还亮着').labels.includes('这宅子出了什么事？'), false, 'heard once, never offered again');

  // 钥匙早就拿走了，信照样读得到，而且只记一次
  const desk = r.interact('hall.desk').join('');
  assert.match(desk, /钥匙已经不在了/); assert.match(desk, /绾绾说，明天见/);
  assert.equal(r.flag('ch1_线索_信纸'), 1); assert.equal(r.flag('ch1_线索'), 1);
  assert.doesNotMatch(r.interact('hall.desk').join(''), /绾绾说/);

  // 地窖的开场不会重播，主线照样在台阶下交割
  r.interact('hall.door_already_open');
  const arrive = r.settle().join('');
  assert.match(arrive, /每一双都朝下走/); assert.doesNotMatch(arrive, /比楼上冷得多/);
  assert.equal(r.status('ch1.main.house'), 'completed'); assert.equal(r.status('ch1.main.rite'), 'active');
  assert.deepEqual(plain(G.Quests.get('ch1.main.rite').progress), { stele: 1, altar: 1, close: 0 }, 'what the old save already saw still counts');

  // 祭坛早先看过了：不用再走一遍，直接可以动手
  r.interact('cellar.rite', ['开始收灯']);
  assert.equal(game.enemies.filter(e => e.tag === 'ch1.rite.residue').length, 3);
  assert.deepEqual(plain(G.Story.errors()), []);
});
