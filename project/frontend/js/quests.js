/* Data-driven quests. Definitions are immutable JSON; only progress is saved.
   Inventory remains owned by Story flags. No eval, timers or DOM dependencies. */
(function (window) {
  'use strict';
  var G = window.G;
  if (!G) return;
  var definitions = Object.create(null), order = [], records = Object.create(null);
  var history = { kill: Object.create(null), talk: Object.create(null) };
  var evaluatingStatus = Object.create(null);
  var listeners = Object.create(null), trackedIds = [], error = '', revision = 0, busy = false;
  var own = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  var copy = function (o) { return JSON.parse(JSON.stringify(o)); };
  function object(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function id(v) { return typeof v === 'string' && v.length > 0 && v.length <= 160; }
  function count(v) { return Number.isSafeInteger(v) && v > 0; }
  function nonnegative(v) { return Number.isSafeInteger(v) && v >= 0; }
  function fail(message) { error = message; return false; }
  function gameOf(game) { return game || G.Game; }
  function itemOf(itemId) {
    if (!G.Inventory) return null;
    if (G.Inventory.byId) return G.Inventory.byId(itemId);
    var list = G.Inventory.all ? G.Inventory.all() : G.Inventory.owned ? G.Inventory.owned() : [];
    return list.filter(function (item) { return item.id === itemId; })[0] || null;
  }
  function quantity(itemId) {
    var item = itemOf(itemId);
    if (!item || !G.Story) return 0;
    var value = Number(G.Story.flag(item.flag));
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  }
  function reputation() {
    var value = Number(G.Story && G.Story.flag('npc_reputation'));
    return Number.isFinite(value) ? value : 0;
  }
  // 'flag' objectives read story progress live, the way 'collect' reads stock:
  // the journal tracks "found the ledger" without keeping a second counter.
  function flagProgress(name) {
    var value = G.Story && G.Story.flag ? G.Story.flag(name) : 0;
    if (value === true) return 1;
    if (typeof value === 'string') return value.length && !Number.isFinite(Number(value)) ? 1 : Math.max(0, Math.floor(Number(value) || 0));
    value = Number(value);
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  }
  function validCondition(c, depth) {
    depth = depth || 0;
    if (depth > 32) return false;
    if (c === undefined || c === null || typeof c === 'boolean' || typeof c === 'string') return true;
    if (!object(c)) return false;
    var keys = Object.keys(c);
    if (own(c, 'all') || own(c, 'any')) {
      var list = own(c, 'all') ? c.all : c.any;
      return keys.length === 1 && Array.isArray(list) && list.length <= 128 && list.every(function (x) { return validCondition(x, depth + 1); });
    }
    if (own(c, 'not')) return keys.length === 1 && validCondition(c.not, depth + 1);
    if (own(c, 'item')) return keys.every(function (k) { return ['item', 'count'].indexOf(k) >= 0; }) && id(c.item) && (c.count === undefined || nonnegative(c.count));
    if (own(c, 'reputation')) return keys.length === 1 && Number.isFinite(c.reputation);
    if (own(c, 'quest')) return keys.every(function (k) { return ['quest', 'status'].indexOf(k) >= 0; }) && id(c.quest) &&
      (c.status === undefined || ['available', 'locked', 'active', 'ready', 'completed', 'abandoned'].indexOf(c.status) >= 0);
    if (own(c, 'flag')) return keys.every(function (k) { return ['flag', 'op', 'value'].indexOf(k) >= 0; }) && id(c.flag) &&
      (c.op === undefined || ['==', '!=', '>', '>=', '<', '<='].indexOf(c.op) >= 0) &&
      (c.value === undefined || typeof c.value === 'boolean' || typeof c.value === 'string' || Number.isFinite(c.value));
    return false;
  }
  function test(c, depth) {
    depth = depth || 0;
    if (depth > 32 || !validCondition(c)) return false;
    if (c === undefined || c === null || c === true || c === '') return true;
    if (c === false) return false;
    if (typeof c === 'string') return !!(G.Story && G.Story.test(c));
    if (own(c, 'all')) return c.all.every(function (v) { return test(v, depth + 1); });
    if (own(c, 'any')) return c.any.some(function (v) { return test(v, depth + 1); });
    if (own(c, 'not')) return !test(c.not, depth + 1);
    if (own(c, 'item')) return !!itemOf(c.item) && quantity(c.item) >= (c.count === undefined ? 1 : c.count);
    if (own(c, 'reputation')) return reputation() >= c.reputation;
    if (own(c, 'quest')) return !!definitions[c.quest] && status(c.quest, depth + 1) === (c.status || 'completed');
    var value = G.Story && G.Story.flag(c.flag), expected = c.value === undefined ? true : c.value;
    if (value === undefined) value = 0;
    if (!c.op || c.op === '==') return value === expected || typeof expected === 'boolean' && !!value === expected;
    if (c.op === '!=') return !(value === expected || typeof expected === 'boolean' && !!value === expected);
    if (!Number.isFinite(Number(value)) || !Number.isFinite(Number(expected))) return false;
    if (c.op === '>') return Number(value) > Number(expected);
    if (c.op === '>=') return Number(value) >= Number(expected);
    if (c.op === '<') return Number(value) < Number(expected);
    return Number(value) <= Number(expected);
  }
  function validate(def) {
    if (!object(def) || !id(def.id) || !id(def.title) || !Array.isArray(def.objectives) || !def.objectives.length || def.objectives.length > 128) return false;
    if (def.description !== undefined && typeof def.description !== 'string') return false;
    // Scripted quests are handed over and settled by Story commands: never abandonable, and the
    // journal keeps them out of sight until the plot hands them over.
    if (def.scripted !== undefined && typeof def.scripted !== 'boolean') return false;
    if (!validCondition(def.condition) || !validCondition(def.completionCondition)) return false;
    if (def.prerequisites !== undefined && (!Array.isArray(def.prerequisites) || !def.prerequisites.every(id))) return false;
    var ids = Object.create(null);
    if (!def.objectives.every(function (goal) {
      if (!object(goal) || !id(goal.id) || ids[goal.id] || !id(goal.target) || !count(goal.count) ||
          ['collect', 'kill', 'talk', 'flag'].indexOf(goal.type) < 0 || goal.consume !== undefined && typeof goal.consume !== 'boolean' ||
          goal.consume && goal.type !== 'collect' || goal.label !== undefined && typeof goal.label !== 'string' ||
          goal.retroactive !== undefined && (typeof goal.retroactive !== 'boolean' || goal.type === 'collect' || goal.type === 'flag')) return false;
      ids[goal.id] = true; return true;
    })) return false;
    var rewards = def.rewards;
    if (rewards === undefined) return true;
    return object(rewards) && (rewards.coins === undefined || nonnegative(rewards.coins)) &&
      (rewards.reputation === undefined || nonnegative(rewards.reputation)) &&
      (rewards.items === undefined || Array.isArray(rewards.items) && rewards.items.length <= 128 && rewards.items.every(function (item) {
        return object(item) && id(item.id) && count(item.count);
      }));
  }
  function define(list) {
    error = '';
    if (!Array.isArray(list) || list.length > 1024) return fail('任务配置必须是数组。');
    var proposed = Object.create(null), staged = [];
    Object.keys(definitions).forEach(function (key) { proposed[key] = definitions[key]; });
    for (var i = 0; i < list.length; i++) {
      if (!validate(list[i])) return fail('任务配置无效：' + (list[i] && list[i].id || i));
      if (proposed[list[i].id]) return fail('任务编号重复：' + list[i].id);
      var def;
      try { def = copy(list[i]); } catch (e) { return fail('任务配置必须可以保存为 JSON。'); }
      proposed[def.id] = def; staged.push(def);
    }
    var visiting = Object.create(null), visited = Object.create(null);
    function visit(key) {
      if (visited[key]) return true;
      if (!proposed[key] || visiting[key]) return false;
      visiting[key] = true;
      if (!(proposed[key].prerequisites || []).every(visit)) return false;
      visiting[key] = false; visited[key] = true; return true;
    }
    if (!Object.keys(proposed).every(visit)) return fail('前置任务不存在或形成循环。');
    staged.forEach(function (def) { definitions[def.id] = def; order.push(def.id); });
    return true;
  }
  function allowed(def, depth) {
    return (def.prerequisites || []).every(function (key) { return records[key] && records[key].status === 'completed'; }) && test(def.condition, (depth || 0) + 1);
  }
  function progressFor(def, rec) {
    var result = Object.create(null), remaining = Object.create(null);
    def.objectives.forEach(function (goal) {
      var held = 0, live = goal.type === 'collect' || goal.type === 'flag';
      if (goal.type === 'collect') {
        held = own(remaining, goal.target) ? remaining[goal.target] : quantity(goal.target);
        if (goal.consume) remaining[goal.target] = Math.max(0, held - goal.count);
      } else if (goal.type === 'flag') held = flagProgress(goal.target);
      result[goal.id] = rec && rec.status === 'completed' ? goal.count :
        !rec || rec.status === 'abandoned' ? 0 :
        Math.min(goal.count, live ? held : rec.progress[goal.id] || 0);
    });
    return result;
  }
  function status(key, depth) {
    var def = definitions[key], rec = records[key];
    if (!def || depth > 32) return 'locked';
    // A condition can inspect another quest's availability. Detect cycles by id,
    // rather than letting wide any/all branches expand exponentially to depth 32.
    if (evaluatingStatus[key]) return null;
    if (!rec) {
      evaluatingStatus[key] = true;
      try { return allowed(def, depth) ? 'available' : 'locked'; }
      finally { delete evaluatingStatus[key]; }
    }
    if (rec.status === 'completed' || rec.status === 'abandoned') return rec.status;
    var progress = progressFor(def, rec);
    return def.objectives.every(function (goal) { return progress[goal.id] >= goal.count; }) ? 'ready' : 'active';
  }
  function get(key) {
    var def = definitions[key];
    if (!def) return null;
    var current = status(key);
    return { id: key, definition: copy(def), status: current, progress: copy(progressFor(def, records[key])),
      canAccept: (current === 'available' || current === 'abandoned') && allowed(def),
      canComplete: current === 'ready' && test(def.completionCondition) };
  }
  function emit(name, payload) {
    (listeners[name] || []).slice().forEach(function (fn) {
      try { fn(copy(payload)); }
      catch (e) { if (window.console && console.warn) console.warn('[quests] callback failed', e); }
    });
  }
  function changed(name, key, game, persist) {
    revision++;
    var payload = { type: name, id: key || null, quest: key ? get(key) : null, revision: revision };
    emit(name, payload);
    if (name !== 'change') emit('change', payload);
    if (persist === false) return;
    game = gameOf(game);
    if (!busy && G.Story && G.Story.changed) G.Story.changed();
    else if (game && game.persist && !busy) game.persist();
  }
  function refresh() {
    var updates = [];
    order.forEach(function (key) {
      var rec = records[key];
      if (!rec || rec.status === 'completed' || rec.status === 'abandoned') return;
      var progress = progressFor(definitions[key], rec), next = status(key), modified = rec.status !== next;
      Object.keys(progress).forEach(function (goal) { if (rec.progress[goal] !== progress[goal]) modified = true; });
      if (modified) { updates.push({ id: key, ready: next === 'ready' && rec.status !== 'ready' }); rec.progress = progress; rec.status = next; }
    });
    return updates;
  }
  function sync(game) {
    if (busy) return false;
    var updates = refresh();
    // Stock is already saved by Story. Sending another Story.changed from its
    // onChange hook would recursively invoke that hook and write the save twice.
    updates.forEach(function (change) { changed(change.ready ? 'ready' : 'progress', change.id, game, false); });
    return updates.length > 0;
  }
  function accept(key, game) {
    error = '';
    var def = definitions[key], current = status(key);
    if (busy || !def) return fail('任务不存在或正在结算。');
    if (current !== 'available' && current !== 'abandoned') return fail(current === 'locked' ? '尚未满足接取条件。' : '任务已经接取或完成。');
    if (!allowed(def)) return fail('尚未满足接取条件。');
    records[key] = { status: 'active', progress: Object.create(null) };
    def.objectives.forEach(function (goal) {
      if (goal.retroactive) records[key].progress[goal.id] = Math.min(goal.count, history[goal.type][goal.target] || 0);
    });
    refresh();
    if (trackedIds.length < 3 && trackedIds.indexOf(key) < 0) trackedIds.push(key);
    changed('accepted', key, game); return true;
  }
  function abandon(key, game) {
    error = '';
    var current = status(key);
    if (definitions[key] && definitions[key].scripted) return fail('这份委托随剧情推进，不能放弃。');
    if (busy || current !== 'active' && current !== 'ready') return fail('只有进行中的任务可以放弃。');
    records[key] = { status: 'abandoned', progress: Object.create(null) };
    trackedIds = trackedIds.filter(function (tracked) { return tracked !== key; });
    changed('abandoned', key, game); return true;
  }
  function notify(type, target, amount, game) {
    error = '';
    if (busy || ['kill', 'talk', 'collect'].indexOf(type) < 0 || !id(target) || !count(amount === undefined ? 1 : amount)) return fail('目标事件无效。');
    if (type === 'collect') return sync(game);
    amount = amount === undefined ? 1 : amount;
    history[type][target] = Math.min(Number.MAX_SAFE_INTEGER, (history[type][target] || 0) + amount);
    if (target !== '*') history[type]['*'] = Math.min(Number.MAX_SAFE_INTEGER, (history[type]['*'] || 0) + amount);
    var affected = [];
    order.forEach(function (key) {
      var rec = records[key], modified = false;
      if (!rec || rec.status === 'completed' || rec.status === 'abandoned') return;
      definitions[key].objectives.forEach(function (goal) {
        if (goal.type !== type || goal.target !== target && goal.target !== '*') return;
        var before = rec.progress[goal.id] || 0, after = Math.min(goal.count, before + amount);
        if (after !== before) { rec.progress[goal.id] = after; modified = true; }
      });
      if (modified) affected.push(key);
    });
    var updates = refresh();
    affected.forEach(function (key) {
      var update = updates.filter(function (v) { return v.id === key; })[0];
      changed(update && update.ready ? 'ready' : 'progress', key, game);
    });
    updates.forEach(function (v) { if (affected.indexOf(v.id) < 0) changed(v.ready ? 'ready' : 'progress', v.id, game); });
    if (!affected.length && !updates.length) changed('history', null, game);
    return affected.length > 0 || updates.length > 0;
  }
  function rewardPlan(def, game) {
    var result = Object.create(null), rewards = def.rewards || {}, items = G.Inventory && G.Inventory.all ? G.Inventory.all() : [];
    function delta(itemId, n) {
      var item = itemOf(itemId);
      if (!item || !G.Story) return fail('任务物品不存在：' + itemId);
      if (!own(result, itemId)) result[itemId] = { item: item, before: quantity(itemId), after: quantity(itemId) };
      result[itemId].after += n; return true;
    }
    for (var i = 0; i < def.objectives.length; i++) {
      var goal = def.objectives[i];
      if (goal.type === 'collect' && goal.consume && !delta(goal.target, -goal.count)) return null;
    }
    // Validate total consumption before adding same-item rewards.
    if (Object.keys(result).some(function (key) { return result[key].after < 0; })) { fail('提交所需物品数量不足。'); return null; }
    for (var j = 0; j < (rewards.items || []).length; j++) {
      if (!delta(rewards.items[j].id, rewards.items[j].count)) return null;
    }
    var invalid = Object.keys(result).some(function (key) {
      var plan = result[key], limit = plan.item.maxStack || Number.MAX_SAFE_INTEGER;
      return !nonnegative(plan.after) || plan.after > limit;
    });
    if (invalid) { fail('奖励物品超过堆叠上限，请先腾出空间。'); return null; }
    var occupied = items.filter(function (item) { return own(result, item.id) ? result[item.id].after > 0 : quantity(item.id) > 0; }).length;
    var capacity = G.Inventory && G.Inventory.capacity ? G.Inventory.capacity() : Infinity;
    if (occupied > capacity) { fail('背包空间不足，暂时不能领取奖励。'); return null; }
    if (rewards.coins && (!game || !game.stats || !nonnegative(game.stats.coins) || !nonnegative(game.stats.coins + rewards.coins))) {
      fail('当前无法领取金币奖励。'); return null;
    }
    if (rewards.reputation && (!G.Story || !Number.isFinite(reputation() + rewards.reputation))) { fail('当前无法增加声望。'); return null; }
    return result;
  }
  function complete(key, game) {
    error = ''; game = gameOf(game);
    if (busy || !definitions[key] || status(key) !== 'ready') return fail('任务目标尚未完成，或奖励已经领取。');
    var def = definitions[key];
    if (!test(def.completionCondition)) return fail('尚未满足任务提交条件。');
    var plan = rewardPlan(def, game);
    if (!plan) return false;
    var previousSuppression = game && game._saveSuppressed, rewards = def.rewards || {};
    busy = true;
    if (game) game._saveSuppressed = true;
    // Set the receipt before flags trigger callbacks, preventing reentrant claims.
    records[key] = { status: 'completed', progress: progressFor(def, records[key]) };
    trackedIds = trackedIds.filter(function (tracked) { return tracked !== key; });
    function commit() {
      Object.keys(plan).forEach(function (itemId) { G.Story.setFlag(plan[itemId].item.flag, plan[itemId].after); });
      if (rewards.coins) game.stats.coins += rewards.coins;
      if (rewards.reputation) G.Story.setFlag('npc_reputation', reputation() + rewards.reputation);
    }
    try { if (G.Story && G.Story.transaction) G.Story.transaction(commit); else commit(); }
    finally { busy = false; if (game) game._saveSuppressed = previousSuppression; }
    var updates = refresh();
    Object.keys(plan).forEach(function (itemId) {
      if (plan[itemId].after > plan[itemId].before && game && game.showItemGet) game.showItemGet(plan[itemId].item);
    });
    updates.forEach(function (update) { changed(update.ready ? 'ready' : 'progress', update.id, game, false); });
    changed('completed', key, game); return true;
  }
  function track(key, enabled, game) {
    error = '';
    var at = trackedIds.indexOf(key);
    if (enabled === undefined) enabled = at < 0;
    if (!enabled) {
      if (at < 0) return true;
      trackedIds.splice(at, 1); changed('tracked', key, game); return true;
    }
    if (status(key) !== 'active' && status(key) !== 'ready') return fail('只能追踪进行中的任务。');
    if (at >= 0) return true;
    if (trackedIds.length >= 3) return fail('最多同时追踪三个任务。');
    trackedIds.push(key); changed('tracked', key, game); return true;
  }
  function exportState() { return { version: 1, records: copy(records), tracked: trackedIds.slice(), history: copy(history) }; }
  function loadState(saved) {
    records = Object.create(null); trackedIds = []; error = '';
    history = { kill: Object.create(null), talk: Object.create(null) };
    if (object(saved) && saved.version === 1 && object(saved.records)) {
      ['kill', 'talk'].forEach(function (type) {
        var raw = saved.history && saved.history[type];
        if (object(raw)) Object.keys(raw).slice(0, 2048).forEach(function (target) {
          if (id(target) && nonnegative(raw[target])) history[type][target] = raw[target];
        });
      });
      order.forEach(function (key) {
        var raw = own(saved.records, key) ? saved.records[key] : null, def = definitions[key];
        if (!object(raw) || ['active', 'ready', 'completed', 'abandoned'].indexOf(raw.status) < 0) return;
        // Completion is the reward receipt. Damaged counters must never erase it
        // and make an already paid quest available again.
        var savedProgress = object(raw.progress) ? raw.progress : Object.create(null);
        var progress = Object.create(null);
        def.objectives.forEach(function (goal) {
          var value = savedProgress[goal.id];
          progress[goal.id] = raw.status === 'completed' ? goal.count : raw.status === 'abandoned' ? 0 :
            nonnegative(value) ? Math.min(value, goal.count) : 0;
        });
        records[key] = { status: raw.status, progress: progress };
      });
      (Array.isArray(saved.tracked) ? saved.tracked.slice(0, 2048) : []).forEach(function (key) {
        if (trackedIds.length < 3 && trackedIds.indexOf(key) < 0 && records[key] && ['active', 'ready'].indexOf(records[key].status) >= 0) trackedIds.push(key);
      });
    }
    refresh(); revision++; emit('change', { type: 'loaded', id: null, quest: null, revision: revision });
    return true;
  }
  G.Quests = {
    define: define, get: get, list: function () { return order.map(get); }, status: status,
    accept: accept, abandon: abandon, complete: complete, notify: notify, sync: sync, test: test,
    validateCondition: validCondition, quantity: quantity, reputation: reputation,
    // Import an older save's existing statistics without replaying objective events.
    seedHistory: function (type, target, amount) {
      if (['kill', 'talk'].indexOf(type) < 0 || !id(target) || !nonnegative(amount)) return false;
      history[type][target] = Math.max(history[type][target] || 0, amount); return true;
    },
    track: track, tracked: function () { return trackedIds.slice(); },
    exportState: exportState, loadState: loadState, reset: function () { return loadState(null); },
    lastError: function () { return error; }, revision: function () { return revision; },
    on: function (name, fn) {
      if (typeof fn !== 'function') return function () {};
      if (!listeners[name]) listeners[name] = [];
      if (listeners[name].indexOf(fn) < 0) listeners[name].push(fn);
      return function () { G.Quests.off(name, fn); };
    },
    off: function (name, fn) { if (listeners[name]) listeners[name] = listeners[name].filter(function (f) { return f !== fn; }); }
  };
})(window);
