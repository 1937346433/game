/* Configured NPC dialogue trees, executed by the existing Story interpreter.
   Definitions and in-flight choices are JSON data; callbacks stay in this module. */
(function (window) {
  'use strict';
  var G = window.G;
  if (!G || !G.Story) return;
  var trees = Object.create(null), listeners = Object.create(null), error = '';
  var own = function (value, key) { return Object.prototype.hasOwnProperty.call(value, key); };
  var copy = function (value) { return JSON.parse(JSON.stringify(value)); };
  var idOK = function (value) { return typeof value === 'string' && /^[A-Za-z0-9_\u4e00-\u9fff][A-Za-z0-9_.:\-\u4e00-\u9fff]{0,119}$/.test(value); };
  function fail(message) { error = message; return false; }
  function emit(name, payload, game) {
    (listeners[name] || []).slice().forEach(function (fn) {
      try { fn(copy(payload || {}), game); }
      catch (e) { if (window.console) window.console.warn('[dialogue callback]', name, e); }
    });
  }
  function on(name, fn) {
    if (typeof name !== 'string' || typeof fn !== 'function') return function () {};
    var list = listeners[name] || (listeners[name] = []);
    if (list.indexOf(fn) < 0) list.push(fn);
    return function () { off(name, fn); };
  }
  function off(name, fn) {
    var list = listeners[name];
    if (!list) return;
    var index = list.indexOf(fn); if (index >= 0) list.splice(index, 1);
  }
  function test(condition) {
    return G.Quests ? G.Quests.test(condition) : G.Story.test(condition);
  }
  function validCondition(condition) {
    if (G.Quests && G.Quests.validateCondition) return G.Quests.validateCondition(condition);
    return condition === undefined || condition === null || typeof condition === 'boolean' || typeof condition === 'string';
  }
  function json(value, depth) {
    if (depth > 32) return false;
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
    if (typeof value === 'number') return Number.isFinite(value);
    if (!value || typeof value !== 'object') return false;
    return Object.keys(value).every(function (key) {
      return key !== '__proto__' && key !== 'constructor' && key !== 'prototype' && json(value[key], depth + 1);
    });
  }
  function validAction(action) {
    if (!action || typeof action !== 'object') return false;
    if (['accept', 'abandon', 'complete'].indexOf(action.type) >= 0) return idOK(action.quest);
    if (action.type === 'reputation') return Number.isSafeInteger(action.amount) && Math.abs(action.amount) <= 1000000;
    if (action.type === 'item') return idOK(action.item) && Number.isSafeInteger(action.amount) && action.amount !== 0 && Math.abs(action.amount) <= 1000000;
    if (action.type === 'flag') return idOK(action.flag) && (action.value === undefined || typeof action.value === 'boolean' || typeof action.value === 'string' || (typeof action.value === 'number' && Number.isFinite(action.value)));
    if (action.type === 'ending') return idOK(action.ending);
    // Closes the conversation, then runs a Story event: a scene that needs several
    // state changes lives in the event interpreter instead of one-action options.
    if (action.type === 'call') return idOK(action.event);
    if (action.type === 'emit') return idOK(action.event);
    return false;
  }
  function validate(tree) {
    if (!tree || !json(tree, 0) || !idOK(tree.id) || !idOK(tree.npc) || typeof tree.name !== 'string' ||
        !tree.nodes || typeof tree.nodes !== 'object' || Array.isArray(tree.nodes) || !idOK(tree.start) || !own(tree.nodes, tree.start)) return '对话树缺少合法的 id / npc / name / start / nodes。';
    var keys = Object.keys(tree.nodes);
    if (!validCondition(tree.condition)) return '对话树条件配置无效。';
    if (G.PortraitRules && (!G.PortraitRules.validNode(tree, { npcId: tree.npc, name: tree.name, sessionType: 'npc' }) ||
        tree.portrait && typeof tree.portrait === 'object' && !validCondition(tree.portrait.visibleWhen)))
      return '对话树的文本类型、人物身份或立绘配置无效。';
    if (!keys.length || keys.length > 256) return '每棵对话树应包含 1 至 256 个节点。';
    if (tree.entries && (!Array.isArray(tree.entries) || tree.entries.length > 128 || !tree.entries.every(function (entry) {
      return entry && typeof entry === 'object' && own(tree.nodes, entry.node) && validCondition(entry.condition);
    }))) return '条件入口指向了不存在的节点。';
    for (var n = 0; n < keys.length; n++) {
      var node = tree.nodes[keys[n]];
      if (!idOK(keys[n]) || !node || typeof node.text !== 'string' || node.text.length > 10000) return '对话节点必须有合法的 id 和 text。';
      if (G.PortraitRules && (!G.PortraitRules.validNode(node, { npcId: tree.npc, name: tree.name, portrait: tree.portrait, sessionType: 'npc' }) ||
          node.portrait && typeof node.portrait === 'object' && !validCondition(node.portrait.visibleWhen)))
        return '对话节点的文本类型、人物身份或立绘配置无效。';
      if (node.next && !own(tree.nodes, node.next)) return '节点 next 指向了不存在的节点。';
      if (node.ending !== undefined && !idOK(node.ending)) return '节点 ending 指向了非法的结局 id。';
      if (node.choices !== undefined && (!Array.isArray(node.choices) || node.choices.length > 64)) return '每个节点最多配置 64 个选项。';
      var choices = node.choices || [];
      for (var i = 0; i < choices.length; i++) {
        var option = choices[i];
        if (!option || typeof option.label !== 'string' || !option.label || option.label.length > 400 ||
            (option.next && !own(tree.nodes, option.next))) return '选项缺少 label，或 next 指向了不存在的节点。';
        if (!validCondition(option.condition)) return '选项条件配置无效。';
        if (!validCondition(option.clueCond)) return '选项线索条件配置无效。';
        if (option.actions !== undefined && (!Array.isArray(option.actions) || option.actions.length > 32 || !option.actions.every(validAction))) return '选项包含非法的动作配置。';
        // A choice has one state-changing operation; callbacks and terminal ending transition may follow it.
        // This prevents an unsuccessful quest turn-in from consuming a second cost.
        if ((option.actions || []).filter(function (a) { return a.type !== 'emit' && a.type !== 'ending' && a.type !== 'call'; }).length > 1) return '每个选项最多配置一个状态动作；后续步骤请使用独立节点。';
        if ((option.actions || []).filter(function (a) { return a.type === 'ending' || a.type === 'call'; }).length > 1) return '每个选项只能以一个结局或一段剧情事件收尾。';
      }
    }
    return '';
  }
  function define(list) {
    error = '';
    if (!Array.isArray(list) || list.length > 256) return fail('对话树定义必须是数组。');
    var ids = Object.create(null), staged = [];
    for (var i = 0; i < list.length; i++) {
      var problem = validate(list[i]);
      if (problem) return fail(problem);
      if (trees[list[i].id] || ids[list[i].id]) return fail('对话树 id 重复：' + list[i].id);
      ids[list[i].id] = true; staged.push(copy(list[i]));
    }
    staged.forEach(function (tree) {
      trees[tree.id] = tree;
      if (G.PortraitRules) {
        var aliases = {}; aliases[tree.name] = tree.npc;
        G.PortraitRules.defineSpeakers(aliases);
      }
      G.Story.define([{ id: 'npc-dialogue:' + tree.id, once: false, sessionType: 'npc', npcId: tree.npc,
        name: tree.name, portrait: tree.portrait, cmds: [{ t: 'dialogue', id: tree.id }] }]);
    });
    return true;
  }
  function nextCommand(tree, node) {
    return node ? { t: 'dialogue-node', id: tree.id, node: node } : { t: 'dialogue-end', id: tree.id };
  }
  function nodeCommands(tree, key, game) {
    var node = tree.nodes[key];
    if (!node) return [{ t: 'dialogue-end', id: tree.id }];
    emit('node', { dialogue: tree.id, npc: tree.npc, node: key }, game);
    var portrait = node.portrait === undefined ? tree.portrait : node.portrait;
    var display = G.PortraitRules ? G.PortraitRules.normalizeNode(Object.assign({}, node, {
      t: node.choices && node.choices.length ? 'choice' : 'say'
    }), { npcId: tree.npc, name: tree.name, portrait: portrait, sessionType: 'npc' }) : {
      t: node.choices && node.choices.length ? 'choice' : 'say',
      who: node.who === undefined ? tree.name : node.who, text: node.text,
      dialogueType: node.dialogueType, speakerId: node.speakerId, sessionType: 'npc'
    };
    // Keep undefined until Story resolves the current event's default. A node
    // overrides the whole policy; a previous node never becomes a default.
    if (portrait === undefined) delete display.portrait;
    else display.portrait = portrait;
    if (!node.choices || !node.choices.length) {
      var tail = node.ending
        ? [{ t: 'dialogue-end', id: tree.id }, { t: 'ending', id: node.ending }]
        : [nextCommand(tree, node.next)];
      return [display].concat(tail);
    }
    var options = node.choices.map(function (option, index) {
      var result = { label: option.label, cmds: [{ t: 'dialogue-select', id: tree.id, node: key, option: index }] };
      if (option.condition !== undefined) result.enabled = copy(option.condition);
      if (option.hideWhenLocked) result.cond = option.condition;
      if (option.clueCond !== undefined) result.clueCond = copy(option.clueCond);
      if (option.revealWhenLocked) result.revealWhenLocked = true;
      if (option.tag) result.tag = option.tag;
      if (option.tone) result.tone = option.tone;
      if (option.hint) result.hint = option.hint;
      if (option.lockedHint) result.lockedHint = option.lockedHint;
      if (option.record !== undefined) result.record = option.record;
      if (option.choiceId) result.choiceId = option.choiceId;
      if (option.branchId) result.branchId = option.branchId;
      if (option.disabledText) result.disabledText = option.disabledText;
      else if (option.condition !== undefined && !option.lockedHint) result.disabledText = '条件尚未满足';
      return result;
    });
    // A permanently available exit prevents a list of locked or hidden options
    // from trapping the player. Explicit unconditional exits are reused.
    if (!node.choices.some(function (option) {
      return !option.next && (option.condition === undefined || option.condition === true) &&
        (option.clueCond === undefined || option.clueCond === true) && !(option.actions && option.actions.length);
    })) options.push({ label: '结束对话', cmds: [{ t: 'dialogue-end', id: tree.id }] });
    var choiceCmd = Object.assign({}, display, { options: options });
    if (node.record) choiceCmd.record = true;
    if (node.branchId) choiceCmd.branchId = node.branchId;
    return [choiceCmd];
  }
  function action(action, game) {
    if (['accept', 'abandon', 'complete'].indexOf(action.type) >= 0) {
      if (!G.Quests || !G.Quests[action.type](action.quest, game)) return fail(G.Quests ? G.Quests.lastError() : '任务系统尚未加载。');
    } else if (action.type === 'reputation') {
      var reputation = Number(G.Story.flag('npc_reputation')) || 0;
      if (!Number.isSafeInteger(reputation + action.amount)) return fail('声望数值超出范围。');
      G.Story.setFlag('npc_reputation', reputation + action.amount);
    } else if (action.type === 'item') {
      var item = G.Inventory && G.Inventory.byId && G.Inventory.byId(action.item);
      if (!item) return fail('物品配置不存在：' + action.item);
      var before = Math.max(0, Math.floor(Number(G.Story.flag(item.flag)) || 0)), after = before + action.amount;
      if (after < 0) return fail('所需物品数量不足。');
      if (!Number.isSafeInteger(after) || item.maxStack && after > item.maxStack) return fail('该物品已经达到携带上限。');
      if (!before && after > 0 && G.Inventory.all && G.Inventory.capacity) {
        var occupied = G.Inventory.all().filter(function (candidate) { return Number(G.Story.flag(candidate.flag)) > 0; }).length;
        if (occupied >= G.Inventory.capacity()) return fail('背包空间不足。');
      }
      G.Story.setFlag(item.flag, after);
      if (action.amount > 0 && game && game.showItemGet) game.showItemGet(item);
    } else if (action.type === 'flag') {
      G.Story.setFlag(action.flag, action.value === undefined ? 1 : action.value);
    }
    return true;
  }
  function validCommand(cmd) {
    if (!cmd || !trees[cmd.id]) return false;
    if (cmd.t === 'dialogue' || cmd.t === 'dialogue-end') return true;
    var node = trees[cmd.id].nodes[cmd.node];
    if (!node) return false;
    return cmd.t === 'dialogue-node' || cmd.t === 'dialogue-select' && Number.isInteger(cmd.option) &&
      Array.isArray(node.choices) && cmd.option >= 0 && cmd.option < node.choices.length;
  }
  function commands(cmd, game) {
    error = '';
    if (!validCommand(cmd)) { fail('对话引用已失效。'); return []; }
    var tree = trees[cmd.id];
    if (cmd.t === 'dialogue') {
      if (!test(tree.condition)) { if (game && game.toast) game.toast('暂时无法与这位 NPC 交谈。'); return []; }
      if (G.Quests) G.Quests.notify('talk', tree.npc, 1, game);
      emit('start', { dialogue: tree.id, npc: tree.npc }, game);
      var entry = tree.start;
      (tree.entries || []).some(function (candidate) { if (test(candidate.condition)) { entry = candidate.node; return true; } return false; });
      G.Story.changed();
      return [nextCommand(tree, entry)];
    }
    if (cmd.t === 'dialogue-node') return nodeCommands(tree, cmd.node, game);
    if (cmd.t === 'dialogue-end') {
      emit('end', { dialogue: tree.id, npc: tree.npc }, game); G.Story.changed(); return [];
    }
    var option = tree.nodes[cmd.node].choices[cmd.option];
    if (!test(option.condition) || (option.clueCond !== undefined && !test(option.clueCond))) {
      if (game && game.toast) game.toast(option.lockedHint || option.disabledText || '当前条件不满足。');
      return nodeCommands(tree, cmd.node, game);
    }
    var actions = option.actions || [];
    var endingAction = null, callAction = null;
    for (var i = 0; i < actions.length; i++) {
      if (actions[i].type === 'ending') { endingAction = actions[i]; continue; }
      if (actions[i].type === 'call') { callAction = actions[i]; continue; }
      if (actions[i].type !== 'emit' && !action(actions[i], game)) {
        if (game && game.toast) game.toast(error || '操作失败。');
        return nodeCommands(tree, cmd.node, game);
      }
    }
    // Observer failures do not undo accepted quests or replay awarded rewards.
    actions.forEach(function (a) { if (a.type === 'emit') emit(a.event, a.payload || { dialogue: tree.id, npc: tree.npc }, game); });
    emit('choice', { dialogue: tree.id, npc: tree.npc, node: cmd.node, option: cmd.option, label: option.label }, game);
    G.Story.changed();
    if (endingAction) return [{ t: 'dialogue-end', id: tree.id }, { t: 'ending', id: endingAction.ending }];
    if (callAction) return [{ t: 'dialogue-end', id: tree.id }, { t: 'call', id: callAction.event }];
    return [nextCommand(tree, option.next)];
  }
  function start(id, game) {
    error = '';
    if (!trees[id]) return fail('找不到对话树：' + id);
    if (!game || game.state !== 'playing' || G.Story.isRunning()) return fail('当前无法开始对话。');
    if (!test(trees[id].condition)) return fail('对话条件尚未满足。');
    return G.Story.start('npc-dialogue:' + id, game);
  }
  G.Dialogue = {
    define: define, start: start, on: on, off: off, commands: commands, validCommand: validCommand,
    get: function (id) { return trees[id] ? copy(trees[id]) : null; },
    list: function () { return Object.keys(trees).map(function (id) { return copy(trees[id]); }); },
    lastError: function () { return error; }
  };
})(window);
