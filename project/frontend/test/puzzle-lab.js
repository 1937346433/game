/* Test content runs through Game, Story, Inventory and the production effects. */
(function (window) {
  'use strict';
  if (new URLSearchParams(window.location.search).get('mode') !== 'puzzle-lab') return;

  var G = window.G, data = G.PuzzleLabData, rooms = data.rooms, definition = data.definition;
  var game, state, targets = [], active = null, lowLight = false, completed = false;
  var dirty = false, elapsed = 0, wasMoving = false, lastPose = null;
  var interacted = Object.create(null);
  var saves = G.PuzzleSaves.create(function () { return window.localStorage; }, {
    auto: 'abyss.puzzle-lab.v1', manual: 'abyss.puzzle-lab.checkpoint.v1'
  });
  function $(id) { return document.getElementById(id); }
  function capture() {
    var snapshot = state.snapshot(), p = game.player;
    snapshot.room = game.world.mapId;
    snapshot.player = { x: p.x, y: p.y, dirX: p.dirX, dirY: p.dirY };
    snapshot.movement = G.Movement.capture(p);
    snapshot.lowLight = lowLight;
    snapshot.completed = completed;
    snapshot.interacted = Object.keys(interacted);
    snapshot.inventoryLayout = G.Inventory.captureLayout();
    return snapshot;
  }
  function save(message) {
    if (!state || !game.player) return true;
    var result = saves.write('auto', capture());
    dirty = result.status !== 'ok'; elapsed = 0;
    if (dirty) game.toast((message || '') + ' 自动存档未成功，仍可继续游玩。');
    else if (message) game.toast(message);
    return !dirty;
  }
  function item(id) {
    var spec = definition.items[id];
    return { id: id, name: spec.name, description: spec.text, note: spec.note || '',
      type: '任务物品', tier: 'quest', icon: spec.icon || 'key' };
  }
  function syncWorld(immediate) {
    rooms[game.world.mapId].bindings.forEach(function (binding) {
      var prop = game.world.props.find(function (p) { return p.label === binding.prop; });
      if (binding.lock) prop.solid = !state.isSolved(binding.lock);
      if (binding.light) prop.lit = state.isOn(binding.light);
      if (binding.indicator) prop.color = state.isOn(binding.indicator) ? [92, 180, 135] : [160, 79, 67];
      if (binding.item && G.Chests) G.Chests.setEmpty(prop, state.snapshot().items.indexOf(binding.item) !== -1, immediate);
    });
    G.Map.refreshBlocks(game.world);
    G.Lights.reset();
    game.world.light = lowLight ? .18 : rooms[game.world.mapId].light;
  }
  function enterRoom(id, arrival, pose, movement) {
    if (!game.loadMap(id, { at: arrival ? 'marker:' + arrival : null, fullHp: true,
      movement: movement === undefined ? G.Movement.capture(game.player) : movement })) return false;
    syncWorld(true);
    var p = game.player, w = game.world;
    if (pose && pose.x >= p.r && pose.y >= p.r && pose.x <= w.pixelW - p.r && pose.y <= w.pixelH - p.r) {
      var safe = w.resolveCircle(pose.x, pose.y, p.r);
      if (Math.hypot(safe.x - pose.x, safe.y - pose.y) < .1) {
        p.x = pose.x; p.y = pose.y;
        var direction = G.norm(pose.dirX, pose.dirY);
        if (direction.x || direction.y) { p.dirX = direction.x; p.dirY = direction.y; }
      }
    }
    G.FX.reset({ keepPlayerEffects: true }); G.FootDust.reset(); G.PlayerRig.reset(); G.Cape.reset();
    G.Render3D.snap(p.x, p.y); G.Render3D.coverFade.reset();
    G.Camera.snapTo(p.x, p.y, w);
    G.Story.setPrompt(''); active = null;
    targets = rooms[id].targets.map(function (target) {
      var marker = w.markers[target.at];
      return Object.assign({}, target, { markerId: id + ':' + target.at, x: marker.x, y: marker.y + (target.dy || 0) });
    });
    lastPose = { x: p.x, y: p.y, dirX: p.dirX, dirY: p.dirY,
      stamina: p.stamina, delay: p.staminaDelay, exhausted: p.runExhausted };
    game.updateHud();
    return true;
  }
  function setup(snapshot) {
    if (G.Inventory.isOpen()) G.Inventory.close(game);
    if (G.Story.isRunning()) G.Story.stop(null);
    game.hideItemGet();
    G.FX.reset();
    state = G.Puzzles.create(definition, snapshot);
    G.Inventory.restoreLayout(snapshot && snapshot.inventoryLayout);
    interacted = Object.create(null);
    Object.keys(rooms).forEach(function (id) {
      rooms[id].targets.forEach(function (target) {
        var key = id + ':' + target.at;
        var legacy = snapshot && snapshot.interacted === undefined && (hintStatus(target) || target.type === 'switch' && state.isOn(target.id));
        if (legacy || snapshot && Array.isArray(snapshot.interacted) && snapshot.interacted.indexOf(key) !== -1) interacted[key] = true;
      });
    });
    lowLight = !!(snapshot && snapshot.lowLight); completed = !!(snapshot && snapshot.completed);
    dirty = false; elapsed = 0; wasMoving = false;
    G.Input.clear();
    var id = snapshot && snapshot.room, known = typeof id === 'string' && Object.hasOwn(rooms, id);
    game.stats = { kills: 0, coins: 0, dealt: 0, taken: 0 }; game.elapsed = 0;
    enterRoom(known ? id : data.startRoom, null, known ? snapshot.player : null, snapshot && snapshot.movement || null);
    ['menu', 'pause', 'over', 'settings'].forEach(function (id) { $(id).classList.add('hidden'); });
    $('hud').classList.remove('hidden');
    game.state = 'playing';
    game.lastTs = performance.now();
  }
  function start() {
    var saved = saves.read('auto');
    setup(saved.status === 'ok' ? saved.snapshot : null);
    game.toast(saved.status === 'ok' ? '已恢复测试进度' : saved.status === 'invalid' ? '自动存档无法读取，已重新开始' :
      saved.status === 'unavailable' ? '存储暂不可用，仍可进行本次测试' : '调查便签，再去器材间取钥匙并接通电源');
    updateCheckpoint();
  }
  function present(who, text, options, input, dialogueType) {
    G.Input.clear();
    G.Story.setPrompt('');
    G.Story.start({ id: 'puzzle.ui', once: false,
      cmds: [{ t: options ? 'choice' : 'say', who: who, text: text, options: options, input: input,
        dialogueType: dialogueType || 'system', speakerId: null }] }, game);
  }
  function leave() { G.Input.clear(); }
  function showJournal() {
    var ids = state.snapshot().clues;
    if (!ids.length) { present('线索', '还没有记录线索。调查房间里的物件，发现的内容会保存在这里。'); return; }
    present('线索', '选择一条已发现的线索。', ids.map(function (id) {
      return { label: definition.clues[id].name, onSelect: function () { present(definition.clues[id].name, definition.clues[id].text, null, null, 'document'); } };
    }).concat([{ label: '返回探索', onSelect: leave }]));
  }
  function showPassword(id, itemId, message, value) {
    present(definition.locks[id].name, message || '钥匙已插入锁孔。输入三位编号，尝试转动机关。', [
      { label: '尝试开门', onSelect: function (code) {
        var result = state.attempt(id, { item: itemId, code: code });
        if (result !== 'opened' && result !== 'open') {
          showPassword(id, itemId, result === 'condition' ? '电源未接通，机关暂时无法运行。' :
            result === 'item' ? '需要插入合适的钥匙。' : '密码不正确，可以再试一次。', code); return;
        }
        syncWorld(); G.Audio.play('door'); save('机关门已打开，穿过门可抵达测试终点。');
      } },
      { label: '收起钥匙，返回探索', onSelect: leave }
    ], { label: '三位密码', maxLength: 3, inputMode: 'numeric', value: value || '' });
  }
  function showLock(id, target) {
    var lock = definition.locks[id];
    if (state.isSolved(id)) { present(lock.name, '门已打开，可以通过。'); return; }
    if (state.missingSwitches(id).length) { present(lock.name, '电源未接通，请先到器材间操作供电开关。'); return; }
    var owned = state.snapshot().items;
    G.ItemChoice.open(game, {
      label: lock.name,
      items: (lock.item ? [lock.item] : owned).map(function (itemId) { return { item: itemId, use: '将选中的物品插入锁孔，再输入机关编号。' }; }),
      validate: function () { return !state.isSolved(id) && !state.missingSwitches(id).length; },
      onConfirm: function (option) { markInteracted(target); showPassword(id, option.item); return true; }
    });
  }
  function showSwitch(id) {
    present(definition.switches[id].name, (state.isOn(id) ? '供电：已接通。' : '供电：已切断。') +
      '开关连接两个房间的灯和机关门。已经解锁的门会保持开启。', [
      { label: state.isOn(id) ? '切断电源' : '接通电源', onSelect: function () {
        var on = state.toggleSwitch(id); syncWorld(); G.Audio.play('thud');
        save(on ? '电源已接通。' : '电源已切断。'); showSwitch(id);
      } }, { label: '返回探索', onSelect: leave }
    ]);
  }
  function interact(target) {
    G.Input.consume('interact'); G.Audio.unlock();
    // A lock's item picker records the visit on confirmation; information-only
    // messages (no power/already open) are accepted inspections immediately.
    var picker = target.type === 'lock' && !state.isSolved(target.id) && !state.missingSwitches(target.id).length;
    if (!picker) markInteracted(target);
    if (target.to) { enterRoom(target.to, target.arrival); save('已进入' + game.world.mapName + '。'); }
    else if (target.type === 'clue') {
      var clue = definition.clues[target.id];
      if (state.discover(target.id)) save('已记录线索：' + clue.name);
      present(clue.name, clue.text, null, null, 'document');
    } else if (target.type === 'item') {
      if (state.collect(target.id)) {
        syncWorld();
        var gained = item(target.id);
        game.showItemGet(gained); G.Audio.play('pickup'); save(gained.name + '已放入背包。');
      } else present('木箱', '木箱已经空了。', null, null, 'narration');
    } else if (target.type === 'lock') showLock(target.id, target);
    else if (target.type === 'switch') showSwitch(target.id);
  }
  function markInteracted(target) {
    if (!target || interacted[target.markerId]) return;
    interacted[target.markerId] = true;
    save();
  }
  function interactions() {
    if (G.Input.pressed('journal')) { showJournal(); return; }
    active = G.Puzzles.nearby(targets, game.player, function (target) {
      return game.world.hasLineOfSight(game.player.x, game.player.y, target.x, target.y);
    });
    if (active) { active.hintStatus = hintStatus(active); active.interacted = !!interacted[active.markerId]; }
    G.Story.setPrompt(active ? '按 E 交互：' + active.label : '', active);
    if (active && G.Input.pressed('interact')) interact(active);
  }
  function hintStatus(target) {
    var snapshot = state.snapshot();
    if (target.type === 'clue' && snapshot.clues.indexOf(target.id) !== -1) return '已阅读';
    if (target.type === 'item' && snapshot.items.indexOf(target.id) !== -1) return '已取走';
    if (target.type === 'lock' && state.isSolved(target.id)) return '已开启';
    return '';
  }
  function markers() {
    return targets.map(function (target) { return { id: target.markerId, x: target.x, y: target.y,
      kind: 'interact', label: target.label, near: target === active, focused: target === active,
      interacted: !!interacted[target.markerId],
      hintZ: target.type === 'clue' ? 28 : target.type === 'item' ? 24 : target.type === 'switch' ? 24 : 46,
      hintStatus: hintStatus(target) }; });
  }
  function afterUpdate(dt) {
    var p = game.player;
    var moving = p.x !== lastPose.x || p.y !== lastPose.y;
    dirty = dirty || moving || p.dirX !== lastPose.dirX || p.dirY !== lastPose.dirY ||
      p.stamina !== lastPose.stamina || p.staminaDelay !== lastPose.delay || p.runExhausted !== lastPose.exhausted;
    var stopped = wasMoving && !moving;
    lastPose = { x: p.x, y: p.y, dirX: p.dirX, dirY: p.dirY,
      stamina: p.stamina, delay: p.staminaDelay, exhausted: p.runExhausted }; wasMoving = moving;
    if (game.world.mapId === data.startRoom && !completed && state.isSolved('door') &&
      Math.hypot(p.x - game.world.portal.x, p.y - game.world.portal.y) < 16) {
      completed = true; save('已通过机关门并抵达测试终点。');
    }
    elapsed += dt;
    if (dirty && (elapsed >= 1 || stopped)) save();
  }
  function beforeUpdate() {
    if (G.Input.pressed('pause') && game.state === 'story') {
      G.Story.stop(game); G.Input.clear(); return true;
    }
    if (G.Input.pressed('pause') && game.state === 'paused') {
      game.resume(); G.Input.clear(); return true;
    }
    return false;
  }
  function updateCheckpoint() {
    var result = saves.read('manual');
    $('load-checkpoint').disabled = result.status === 'empty';
    var room = result.snapshot && Object.hasOwn(rooms, result.snapshot.room) ? rooms[result.snapshot.room] : rooms[data.startRoom];
    $('checkpoint-info').textContent = result.status === 'ok' ? '检查点：' + room.name + ' · ' + new Date(result.savedAt).toLocaleTimeString() :
      result.status === 'empty' ? '尚未保存检查点。' : result.status === 'invalid' ? '检查点无法读取，可以重新保存。' : '浏览器存储暂不可用。';
  }
  function toolsMenu() {
    game.resume();
    present('测试工具', '在暂停菜单保存检查点后，可反复尝试同一段操作。', [
      { label: '查看线索', onSelect: showJournal },
      { label: lowLight ? '恢复正常照明' : '切换低照明', onSelect: function () { lowLight = !lowLight; syncWorld(); save(); toolsMenu(); } },
      { label: '试听敲击声', onSelect: function () { G.Audio.unlock(); G.Audio.play('thud'); toolsMenu(); } },
      { label: '重置测试房和检查点', onSelect: function () {
        setup(null); var result = saves.clear();
        game.toast(result.status === 'ok' ? '测试房和检查点已重置。' : '本次测试已重置，旧存档未能清除。'); updateCheckpoint();
      } },
      { label: '返回探索', onSelect: leave }
    ]);
  }
  function button(parent, id, label, action) {
    var el = document.createElement('button'); el.id = id; el.type = 'button';
    el.className = 'btn btn-ghost'; el.textContent = label; el.addEventListener('click', action); parent.appendChild(el); return el;
  }
  function init(instance) {
    game = instance;
    Object.keys(rooms).forEach(function (id) { G.Map.define(id, rooms[id]); });
    G.Inventory.setSource(function () { return state ? state.snapshot().items.map(item) : []; });
    document.title = '解谜测试房 · 深渊回响';
    $('btn-story').textContent = '继续测试房'; $('btn-start').textContent = '返回正式游戏';
    $('btn-restart-layer').textContent = '重新进入本房';
    $('hud-hint').textContent += ' · N 线索';
    $('pause').querySelector('.sub').textContent = '保存检查点，再尝试机关。读取检查点会还原保存时的完整状态。';
    var actions = $('pause').querySelector('.actions'), row = document.createElement('div'); row.className = 'btn-row'; actions.appendChild(row);
    button(row, 'save-checkpoint', '保存检查点', function () {
      var result = saves.write('manual', capture());
      game.toast(result.status === 'ok' ? '检查点已保存，可随时读取并重试。' : '检查点保存未成功，仍可继续游玩。'); updateCheckpoint();
      if (result.status !== 'ok') $('checkpoint-info').textContent += ' 检查点保存未成功，原检查点仍保留。';
    });
    button(row, 'load-checkpoint', '读取检查点', function () {
      var result = saves.read('manual');
      if (result.status !== 'ok') { game.toast('检查点无法读取，当前进度已保留。'); updateCheckpoint(); return; }
      setup(result.snapshot); save('已读取检查点，可以重新尝试。');
    });
    var info = document.createElement('p'); info.id = 'checkpoint-info'; info.className = 'field-note'; actions.appendChild(info);
    button(actions, 'lab-tools', '测试工具', toolsMenu);
    window.addEventListener('pagehide', function () { if (dirty) save(); });
    document.addEventListener('visibilitychange', function () { if (document.hidden && dirty) save(); });
    start();
  }
  G.PlayMode = { init: init, start: start, persist: save, beforeUpdate: beforeUpdate, afterUpdate: afterUpdate,
    interactions: interactions, markers: markers, snapshot: capture,
    restart: function () { enterRoom(game.world.mapId); save('已重新进入' + game.world.mapName); },
    exit: function () { window.location.assign('index.html'); }
  };
})(window);
