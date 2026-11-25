/* ============================================================
   story.js —— 剧情层：数据驱动的事件系统
   ------------------------------------------------------------
   目的：让"剧情与谜题"活在数据里，而不是硬编码进 game.js。
   三个部件，全部手写、无第三方库：

   1) 条件求值器（词法 + 递归下降）
      不用 eval / new Function —— 剧本数据将来可能来自外部文件，
      一个能执行任意代码的求值器等于给自己留后门。
   2) 事件解释器（显式栈，非生成器）
      事件 = 一串指令。用栈保存"执行到哪"，所以能随时暂停去等玩家按键，
      再原样续播。ES5 下没有 generator，这也比 generator 更好调。
   3) 触发器（auto / touch / interact / when）
      与 3D 世界用世界坐标锚点绑定：房间中心 / 传送门 / 出生点 / 绝对坐标。
      手写地图接进来时，只要让新地图也提供 rooms / spawn / portal 即可。
      when 不看位置只看条件：状态一成立就播，用来接"清场之后"这类桥段。

   状态随存档持久化（跨局推进的剧情进度）：
     flags —— 剧情变量。物品就是计数 flag（拿到钥匙 = flags.钥匙 = 1）
     seen  —— 一次性事件的触发记录
     interactions —— 按地图与地点保存的交互记录，独立于事件能否再次触发
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G) return;

  var T = G.TILE;

  /* ============================================================
     状态
     ============================================================ */
  var flags = {};   // 剧情变量 / 物品计数
  var seen = {};    // 一次性事件的触发记录
  var interactions = Object.create(null);
  var choiceLog = []; // 本周目关键分支选择记录（供结局结算与图鉴展示）
  var interactionRevision = 0; // lets visual caches distinguish loading/resetting from a new interaction
  var events = [];  // 已注册事件，保持注册顺序（同层同触发时按此顺序判定）
  var byId = {};    // id -> event
  var pending = []; // 等状态切回 playing 后再触发的 auto 事件 id

  var MAX_CHOICE_LOG = 64;

  function sanitizeChoiceEntry(entry) {
    if (!entry || typeof entry !== 'object') return null;
    var label = entry.label === undefined || entry.label === null ? '' : String(entry.label).trim();
    if (!label) return null;
    return {
      id: entry.id ? String(entry.id) : null,
      eventId: entry.eventId ? String(entry.eventId) : null,
      branchId: entry.branchId ? String(entry.branchId) : null,
      label: label,
      tag: entry.tag ? String(entry.tag) : '',
      tone: entry.tone ? String(entry.tone) : '',
      mapId: entry.mapId ? String(entry.mapId) : null
    };
  }

  function recordChoice(entry) {
    var clean = sanitizeChoiceEntry(entry);
    if (!clean) return null;
    if (clean.id) {
      for (var i = 0; i < choiceLog.length; i++) {
        if (choiceLog[i].id === clean.id) {
          choiceLog[i] = clean;
          return clean;
        }
      }
    }
    choiceLog.push(clean);
    if (choiceLog.length > MAX_CHOICE_LOG) choiceLog.splice(0, choiceLog.length - MAX_CHOICE_LOG);
    return clean;
  }

  var MAX_ERRORS = 20;
  var errors = [];
  var reported = {};  // 同类错误只记一次，避免每帧刷屏

  var condCache = {}; // 条件源码 -> AST（或 null 表示解析失败）

  function report(msg) {
    if (reported[msg]) return;
    reported[msg] = 1;
    if (errors.length < MAX_ERRORS) errors.push(msg);
    if (window.console && window.console.warn) window.console.warn('[story] ' + msg);
  }

  /* ============================================================
     数值/真值工具
     ============================================================ */
  function numOf(v) {
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v === undefined || v === null) return 0;
    var n = parseFloat(v);
    return isNaN(n) ? 0 : n;
  }

  /* 剧情指令实际增加持有数量时提示，包括已有道具再次获得。
     数量已按堆叠上限规整；重复赋值、消耗、读档与外部同步不算获得。 */
  function itemGained(flag, before, after) {
    var previous = Math.max(0, Math.floor(numOf(before) || 0));
    var current = Math.max(0, Math.floor(numOf(after) || 0));
    if (!isFinite(current) || current <= previous) return;
    if (!G.Inventory || !G.Inventory.byFlag || !G.Game || !G.Game.showItemGet) return;
    var item = G.Inventory.byFlag(flag);
    if (item) G.Game.showItemGet(item);
  }

  function truthy(v) {
    if (v === undefined || v === null || v === false) return false;
    if (v === true) return true;
    if (typeof v === 'number') return v !== 0;
    if (typeof v === 'string') return v.length > 0;
    return true;
  }

  /* 能不能当数字比：数字本身、空值（按 0），以及"长得像数字"的字符串。 */
  function numeric(v) {
    if (v === undefined || v === null || typeof v === 'number') return true;
    return typeof v === 'string' && v.trim() !== '' && isFinite(Number(v));
  }

  function eqOf(a, b) {
    if (typeof a === 'boolean' || typeof b === 'boolean') return truthy(a) === truthy(b);
    if (typeof a === 'number' || typeof b === 'number') {
      /* 数字只和数字相等。没设过的 flag 读出来是 0 —— 它不该等于任何一段文字，
         否则 "收灯方式 == '正礼'" 在还没收灯的时候就已经为真了。 */
      if (!numeric(a) || !numeric(b)) return false;
      return numOf(a) === numOf(b);
    }
    if (a === undefined || a === null || b === undefined || b === null) return a === b;
    return String(a) === String(b);
  }

  /* ============================================================
     条件表达式
     ------------------------------------------------------------
     文法（优先级从低到高）：
       or    := and ('||' and)*
       and   := not ('&&' not)*
       not   := '!' not | cmp
       cmp   := atom (('>='|'<='|'=='|'!='|'>'|'<') atom)?
       atom  := 数字 | 字符串 | 标识符 | '(' or ')'
     标识符就是 flag 名，未定义时取 0（"没用过"和"是 0"对剧本是同一件事）。
     中文标识符可用：'读过碑文 >= 3' 是合法条件。
     ============================================================ */
  var CMP = { '>': 1, '<': 1, '>=': 1, '<=': 1, '==': 1, '!=': 1 };
  var ID_HEAD = /[A-Za-z_一-龥]/;
  var ID_BODY = /[A-Za-z0-9_.一-龥]/;
  var DIGIT = /[0-9.]/;

  function tokenize(src) {
    var toks = [], i = 0, n = src.length, c, two, j, buf;

    while (i < n) {
      c = src.charAt(i);

      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }

      // 双字符运算符必须先于单字符判断，否则 "!=" 会被切成 "!" + "="
      two = src.substr(i, 2);
      if (two === '&&' || two === '||' || two === '>=' || two === '<=' || two === '==' || two === '!=') {
        toks.push({ k: 'op', v: two }); i += 2; continue;
      }
      if (c === '!' || c === '>' || c === '<') {
        toks.push({ k: 'op', v: c }); i++; continue;
      }
      if (c === '(' || c === ')') { toks.push({ k: c, v: c }); i++; continue; }

      if (c === "'" || c === '"') {
        j = i + 1; buf = '';
        while (j < n && src.charAt(j) !== c) { buf += src.charAt(j); j++; }
        if (j >= n) throw new Error('字符串缺少收尾引号');
        toks.push({ k: 'str', v: buf }); i = j + 1; continue;
      }

      if (DIGIT.test(c)) {
        j = i; buf = '';
        while (j < n && DIGIT.test(src.charAt(j))) { buf += src.charAt(j); j++; }
        toks.push({ k: 'num', v: parseFloat(buf) }); i = j; continue;
      }

      if (ID_HEAD.test(c)) {
        j = i; buf = '';
        while (j < n && ID_BODY.test(src.charAt(j))) { buf += src.charAt(j); j++; }
        toks.push({ k: 'id', v: buf }); i = j; continue;
      }

      throw new Error('无法识别的字符 "' + c + '"');
    }
    return toks;
  }

  function parse(toks) {
    var pos = 0;

    function peek() { return toks[pos]; }
    function isOp(v) { var t = toks[pos]; return !!t && t.k === 'op' && t.v === v; }

    function parseOr() {
      var left = parseAnd();
      while (isOp('||')) { pos++; left = { t: 'bin', op: '||', a: left, b: parseAnd() }; }
      return left;
    }

    function parseAnd() {
      var left = parseNot();
      while (isOp('&&')) { pos++; left = { t: 'bin', op: '&&', a: left, b: parseNot() }; }
      return left;
    }

    function parseNot() {
      if (isOp('!')) { pos++; return { t: 'not', a: parseNot() }; }
      return parseCmp();
    }

    function parseCmp() {
      var left = parseAtom();
      var t = toks[pos];
      if (t && t.k === 'op' && CMP[t.v]) { pos++; return { t: 'bin', op: t.v, a: left, b: parseAtom() }; }
      return left;
    }

    function parseAtom() {
      var t = toks[pos];
      if (!t) throw new Error('表达式意外结束');
      if (t.k === '(') {
        pos++;
        var inner = parseOr();
        var close = toks[pos];
        if (!close || close.k !== ')') throw new Error('缺少 ")"');
        pos++;
        return inner;
      }
      if (t.k === 'num' || t.k === 'str' || t.k === 'id') { pos++; return { t: t.k, v: t.v }; }
      throw new Error('意外的记号 "' + t.v + '"');
    }

    if (!toks.length) throw new Error('空表达式');

    var ast = parseOr();
    if (pos < toks.length) throw new Error('多余的记号 "' + toks[pos].v + '"');
    return ast;
  }

  function evalNode(n, f) {
    if (n.t === 'num' || n.t === 'str') return n.v;
    if (n.t === 'id') {
      if (n.v === 'true') return true;
      if (n.v === 'false') return false;
      if (n.v === 'null') return null;
      var v = f[n.v];
      return v === undefined ? 0 : v;
    }
    if (n.t === 'not') return !truthy(evalNode(n.a, f));

    var op = n.op;
    // 短路：右边有副作用的话（比如条件函数）不该被无条件求值
    if (op === '&&') return truthy(evalNode(n.a, f)) ? truthy(evalNode(n.b, f)) : false;
    if (op === '||') return truthy(evalNode(n.a, f)) ? true : truthy(evalNode(n.b, f));

    var l = evalNode(n.a, f), r = evalNode(n.b, f);
    if (op === '==') return eqOf(l, r);
    if (op === '!=') return !eqOf(l, r);

    var ln = numOf(l), rn = numOf(r);
    if (op === '>') return ln > rn;
    if (op === '<') return ln < rn;
    if (op === '>=') return ln >= rn;
    return ln <= rn;
  }

  function compile(src) {
    if (Object.prototype.hasOwnProperty.call(condCache, src)) return condCache[src];
    var ast = null;
    try {
      ast = parse(tokenize(src));
    } catch (err) {
      report('条件表达式解析失败："' + src + '" —— ' + err.message);
    }
    condCache[src] = ast;
    return ast;
  }

  /* cond 支持：字符串表达式 / 布尔 / 数字 / 函数 / 空（视为真） */
  function testCond(cond, f) {
    if (cond === undefined || cond === null || cond === '' || cond === true) return true;
    if (cond === false) return false;
    if (typeof cond === 'number') return cond !== 0;
    if (typeof cond === 'function') {
      try { return !!cond(f); } catch (err) { report('条件函数抛错：' + err.message); return false; }
    }
    if (typeof cond === 'object') return !!(G.Quests && G.Quests.test && G.Quests.test(cond));

    var ast = compile(String(cond));
    if (!ast) return false;
    try { return truthy(evalNode(ast, f)); }
    catch (err) { report('条件求值失败："' + cond + '" —— ' + err.message); return false; }
  }

  /* ============================================================
     锚点：把 at 描述解析成世界坐标
     at 可以是：
       'spawn' / 'portal'            —— 命名锚点
       { room: 2, dx: 10, dy: -6 }   —— 第 3 个房间的中心（生成顺序，非空间顺序）
       { x: 320, y: 448 }            —— 绝对坐标
     ============================================================ */
  var anchorWarned = {};

  function anchorOf(at, world) {
    if (!at || !world) return null;

    if (at === 'spawn' && world.spawn) return { x: world.spawn.x, y: world.spawn.y };
    if (at === 'portal' && world.portal) return { x: world.portal.x, y: world.portal.y };

    if (typeof at === 'string') {
      var m = /^room:(\d+)$/.exec(at);
      var mm = /^marker:(.+)$/.exec(at);
      var nn = /^room:(.+)$/.exec(at);
      if (m) at = { room: Number(m[1]) };
      else if (mm) at = { marker: mm[1] };
      else if (nn) at = { room: nn[1] };
      else { report('无法识别的锚点 "' + at + '"'); return null; }
    }

    /* 手工地图上的命名标记点。程序化地图没有 markers，这条自然落空。 */
    if (at.marker !== undefined) {
      var mk = world.markers && world.markers[at.marker];
      if (!mk) {
        var mkey = 'marker:' + at.marker;
        if (!anchorWarned[mkey]) {
          anchorWarned[mkey] = 1;
          report('锚点引用了不存在的标记 "' + at.marker + '"');
        }
        return null;
      }
      return { x: mk.x + (at.dx || 0), y: mk.y + (at.dy || 0) };
    }

    if (at.room !== undefined) {
      if (!world.rooms || !world.rooms.length) return null;
      var room = null;

      // 房间可以按序号或按名字引用。名字是手工地图才有的东西，
      // 但程序化地图也补了 "房间N" 的别名，两套地图用同一套剧本写法。
      if (typeof at.room === 'number') {
        var idx = at.room;
        if (idx < 0 || idx >= world.rooms.length) {
          var key = 'room:' + idx;
          if (!anchorWarned[key]) {
            anchorWarned[key] = 1;
            report('锚点引用了不存在的房间 ' + idx + '（本层只有 ' + world.rooms.length + ' 间），已退回最后一间');
          }
          idx = world.rooms.length - 1;
        }
        room = world.rooms[idx];
      } else {
        for (var i = 0; i < world.rooms.length; i++) {
          var r = world.rooms[i];
          if (r.name === at.room || r.key === at.room) { room = r; break; }
        }
        if (!room) {
          var nkey = 'room名:' + at.room;
          if (!anchorWarned[nkey]) {
            anchorWarned[nkey] = 1;
            report('锚点引用了不存在的房间 "' + at.room + '"（本层有：' + roomNames(world) + '）');
          }
          return null;
        }
      }
      return { x: room.cx * T + (at.dx || 0), y: room.cy * T + (at.dy || 0) };
    }

    if (at.x !== undefined) return { x: at.x, y: at.y || 0 };
    return null;
  }

  /* 报错里列出可用房间名，省得作者去翻地图数据 */
  function roomNames(world) {
    if (!world.rooms) return '';
    var out = [];
    for (var i = 0; i < world.rooms.length; i++) {
      out.push(world.rooms[i].name || world.rooms[i].key || String(i));
      if (out.length >= 8) { out.push('…'); break; }
    }
    return out.join(' / ');
  }

  /* ============================================================
     事件注册
     ============================================================ */
  function normalize(def, i) {
    var e = {};
    for (var k in def) if (Object.prototype.hasOwnProperty.call(def, k)) e[k] = def[k];
    if (!e.id) e.id = 'event#' + i;
    if (!e.cmds) e.cmds = [];
    validateDisplayCommands(e.cmds, eventDisplayDefaults(e), 0, e.id);
    if (e.trigger !== undefined && e.trigger !== 'auto' && e.trigger !== 'touch' && e.trigger !== 'interact' && e.trigger !== 'when') {
      report('事件 "' + e.id + '" 的 trigger 非法："' + e.trigger + '"（应为 auto / touch / interact / when）');
      e.trigger = undefined;
    }
    return e;
  }

  function validateDisplayCommands(cmds, defaults, depth, id) {
    if (!G.PortraitRules || !Array.isArray(cmds) || depth > 32) return;
    cmds.forEach(function (cmd) {
      if (!cmd || typeof cmd !== 'object') return;
      if (['say', 'choice'].includes(cmd.t) && !G.PortraitRules.validNode(cmd, defaults))
        report('事件 "' + id + '" 的文本类型、人物身份或立绘配置无效');
      if (cmd.t === 'if') {
        validateDisplayCommands(cmd.then, defaults, depth + 1, id);
        validateDisplayCommands(cmd.else, defaults, depth + 1, id);
      }
      if (cmd.t === 'choice' && Array.isArray(cmd.options)) cmd.options.forEach(function (option) {
        if (option) validateDisplayCommands(option.cmds, defaults, depth + 1, id);
      });
    });
  }

  function define(list) {
    if (!list) return;
    for (var i = 0; i < list.length; i++) {
      var e = normalize(list[i], events.length);
      if (byId[e.id]) report('事件 id 重复："' + e.id + '"，后者会覆盖前者');
      byId[e.id] = e;
      events.push(e);
    }
    return events.length;
  }

  function clear() {
    if (G.ItemChoice) G.ItemChoice.dismiss();
    events.length = 0;
    byId = {};
    pending.length = 0;
    anchorWarned = {};
  }

  /* ============================================================
     解释器
     ------------------------------------------------------------
     vm.stack 是"帧"的栈：一帧 = 一份指令数组 + 执行到第几条。
     if / call 靠 push 一帧实现，执行完自动弹回父帧继续 —— 不需要生成器，
     也天然支持任意深度嵌套。
     ============================================================ */
  var vm = {
    active: false,
    event: null,
    stack: [],
    blocked: null,     // { kind: 'say' | 'choice' | 'wait' }
    waitLeft: 0,
    text: '',
    shown: 0,
    who: '',
    portrait: null,
    portraitDefault: true,
    displayNode: null,
    inputSpec: null,
    choice: null,      // { options: [], index: 0, clicked: false, record: false, branchId: null }
    pendingEnding: null,
    clickAdvance: false,
    flashA: 0,
    flashDur: 0.32,
    flashColor: '255,255,255',
    speed: 32         // 打字机速度：字/秒
  };

  var MAX_STEPS = 20000;   // 单帧指令上限：goto 成环时用来兜底，而不是让页面卡死

  function step(game) {
    return transaction(function () { return stepCommands(game); });
  }

  function stepCommands(game) {
    var guard = 0;
    while (vm.stack.length) {
      if (++guard > MAX_STEPS) {
        report('单帧执行了超过 ' + MAX_STEPS + ' 条指令（多半是 goto 成环），已中止该事件');
        vm.stack.length = 0;
        break;
      }
      var frame = vm.stack[vm.stack.length - 1];
      if (frame.i >= frame.cmds.length) { vm.stack.pop(); continue; }
      var cmd = frame.cmds[frame.i++];
      if (!cmd) continue;
      if (exec(cmd, game)) return;   // 进入等待，把控制权交回主循环
    }
    finish(game);
  }

  function pushFrame(cmds, game) {
    var defaults = displayDefaults();
    trimFrames();
    vm.stack.push({ cmds: cmds || [], i: 0, displayDefaults: defaults });
    step(game);
  }

  function eventDisplayDefaults(ev, parent) {
    return {
      portrait: ev.portrait,
      sessionType: parent && parent.sessionType === 'npc' ? 'npc' : ev.sessionType || 'story',
      npcId: ev.npcId,
      name: ev.name || ev.label
    };
  }

  function displayDefaults() {
    var frame = vm.stack[vm.stack.length - 1];
    return frame && frame.displayDefaults || eventDisplayDefaults(vm.event || {});
  }

  function trimFrames() {
    while (vm.stack.length && vm.stack[vm.stack.length - 1].i >= vm.stack[vm.stack.length - 1].cmds.length) vm.stack.pop();
  }

  function hasClueCond(option) {
    return !!(option && option.clueCond !== undefined && option.clueCond !== null && option.clueCond !== '');
  }

  function choiceLockedHintOf(option) {
    if (!option) return '';
    return option.lockedHint || option.disabledText || '';
  }

  function choiceVisible(option) {
    if (!option || !testCond(option.cond, flags)) return false;
    if (hasClueCond(option)) {
      var revealLocked = option.revealWhenLocked === true || !!choiceLockedHintOf(option);
      if (!revealLocked && !testCond(option.clueCond, flags)) return false;
    }
    return true;
  }

  function choiceEnabled(option) {
    if (!option || option.disabled === true || !testCond(option.enabled, flags)) return false;
    if (hasClueCond(option) && !testCond(option.clueCond, flags)) return false;
    return true;
  }

  function choiceTagOf(option, enabled) {
    if (!option) return '';
    if (option.tag !== undefined && option.tag !== null && String(option.tag).trim()) return String(option.tag).trim();
    if (hasClueCond(option)) return enabled ? '线索解锁' : '需线索';
    return '';
  }

  function choiceToneOf(option) {
    if (!option) return '';
    if (option.tone) return String(option.tone);
    if (hasClueCond(option)) return 'clue';
    return '';
  }

  function moveChoice(direction) {
    var c = vm.choice;
    for (var n = 1; n <= c.options.length; n++) {
      var index = (c.index + direction * n + c.options.length * n) % c.options.length;
      if (choiceEnabled(c.options[index])) { c.index = index; return; }
    }
  }

  function exec(cmd, game) {
    switch (cmd.t) {
      /* ---------- 阻塞类 ---------- */
      case 'say': {
        showBox(cmd, game);
        vm.shown = 0;                 // 逐字显示
        renderText();
        vm.blocked = { kind: 'say' };
        if (G.Audio && G.Audio.blip) G.Audio.blip(430, 0.05, 'triangle', 0.026, 540);
        return true;
      }

      case 'choice': {
        var src = cmd.options || [];
        var opts = [], n;
        for (n = 0; n < src.length; n++) {
          if (choiceVisible(src[n])) opts.push(src[n]);
        }
        // 条件全不满足：跳过这个选择，不要让玩家对着空气做决定
        if (!opts.length) { report('事件 "' + (vm.event ? vm.event.id : '?') + '" 的 choice 没有任何可用分支'); return false; }
        showBox(cmd, game);
        vm.choice = {
          options: opts, index: 0, clicked: false,
          record: !!cmd.record, branchId: cmd.branchId || null
        };
        if (!choiceEnabled(opts[0])) moveChoice(1);
        vm.blocked = { kind: 'choice' };
        fillChoices();
        if (cmd.input) showInput(cmd.input);
        return true;
      }

      case 'wait':
        vm.waitLeft = numOf(cmd.sec);
        if (vm.waitLeft <= 0) return false;
        vm.blocked = { kind: 'wait' };
        return true;

      // Dialogue trees compile to JSON commands, so session saves can resume a
      // choice without rerunning acceptance, talk progress, or reward callbacks.
      case 'dialogue':
      case 'dialogue-node':
      case 'dialogue-select':
      case 'dialogue-end': {
        if (!G.Dialogue || !G.Dialogue.commands) { report('NPC 对话系统尚未加载'); return false; }
        var dialogueCommands = G.Dialogue.commands(cmd, game);
        var dialogueDefaults = displayDefaults();
        trimFrames();
        if (dialogueCommands && dialogueCommands.length) vm.stack.push({ cmds: dialogueCommands, i: 0, displayDefaults: dialogueDefaults });
        return false;
      }

      /* ---------- 状态类 ---------- */
      case 'set': {
        var beforeSet = flags[cmd.flag];
        flags[cmd.flag] = normalizeItemQuantity(cmd.flag, cmd.value);
        if (G.Inventory && G.Inventory.quantityChanged) G.Inventory.quantityChanged(cmd.flag, beforeSet, flags[cmd.flag]);
        if (flags[cmd.flag] !== beforeSet) flagRevision++;
        itemGained(cmd.flag, beforeSet, flags[cmd.flag]);
        return false;
      }
      case 'add': {
        var beforeAdd = flags[cmd.flag];
        flags[cmd.flag] = normalizeItemQuantity(cmd.flag, numOf(beforeAdd) + numOf(cmd.value));
        if (G.Inventory && G.Inventory.quantityChanged) G.Inventory.quantityChanged(cmd.flag, beforeAdd, flags[cmd.flag]);
        if (flags[cmd.flag] !== beforeAdd) flagRevision++;
        itemGained(cmd.flag, beforeAdd, flags[cmd.flag]);
        return false;
      }

      case 'if': {
        var branch = testCond(cmd.cond, flags) ? cmd.then : cmd.else;
        vm.stack.push({ cmds: branch || [], i: 0, displayDefaults: displayDefaults() });
        return false;
      }

      /* ---------- 演出类 ---------- */
      case 'play': if (G.Audio && G.Audio.play) G.Audio.play(cmd.sfx); return false;
      case 'shake': if (G.Camera && G.Camera.kick) G.Camera.kick(numOf(cmd.amt) || 8); return false;

      case 'flash':
        vm.flashA = 1;
        vm.flashDur = numOf(cmd.dur) || 0.32;
        vm.flashColor = cmd.color || '255,255,255';
        return false;

      /* ---------- 跳转类 ---------- */
      case 'call': {
        var callee = byId[cmd.id];
        if (!callee) { report('call 指向不存在的事件："' + cmd.id + '"'); return false; }
        if (Array.isArray(callee.itemChoices)) { report('call 不能绕过道具选择："' + cmd.id + '"'); return false; }
        vm.stack.push({ cmds: callee.cmds, i: 0, displayDefaults: eventDisplayDefaults(callee, displayDefaults()) });
        return false;
      }

      case 'goto': {
        var target = byId[cmd.id];
        if (!target) { report('goto 指向不存在的事件："' + cmd.id + '"'); vm.stack.length = 0; return false; }
        if (Array.isArray(target.itemChoices)) { report('goto 不能绕过道具选择："' + cmd.id + '"'); return false; }
        // goto 是尾调用：丢掉当前栈，包括调用自己的那一帧
        var targetDefaults = eventDisplayDefaults(target, displayDefaults());
        vm.stack.length = 0;
        vm.stack.push({ cmds: target.cmds, i: 0, displayDefaults: targetDefaults });
        if (target.once !== false) seen[target.id] = 1;
        return false;
      }

      case 'end':
        vm.stack.length = 0;
        return false;

      case 'ending':
        vm.pendingEnding = {
          id: cmd.id || cmd.ending || '',
          title: cmd.title,
          subtitle: cmd.subtitle,
          epilogue: cmd.epilogue,
          category: cmd.category
        };
        vm.stack.length = 0;
        return false;

      /* ---------- 世界类 ---------- */
      case 'door':
        if (game && game.travelDoor) game.travelDoor(cmd.map,
          { at: cmd.to, face: cmd.face, from: cmd.from, entryDoor: cmd.entryDoor });
        else report('door 指令需要游戏场景切换接口');
        return false;

      case 'tp': {
        if (!game || !game.player) return false;

        /* 先换地图再解析 to：锚点必须在目标图上找。
           tp 用于剧情即时传送；带淡出的门间往返使用上面的 door 指令。 */
        if (cmd.map) {
          if (!game.loadMap) { report('tp 指定了 map，但 game 没有 loadMap'); return false; }
          if (!game.loadMap(cmd.map, { via: 'story' })) return false;
        }

        var dest = null;
        if (cmd.to) dest = anchorOf(cmd.to, game.world);
        if (!dest && cmd.x !== undefined) dest = { x: numOf(cmd.x), y: numOf(cmd.y) };
        if (!dest) { report('tp 指令没有可用的目标'); return false; }
        game.player.x = dest.x;
        game.player.y = dest.y;
        if (G.Camera && G.Camera.snapTo) G.Camera.snapTo(dest.x, dest.y, game.world);
        return false;
      }

      /* ---------- 任务 / 战斗类 ---------- */
      /* 主线任务由剧情推进，不经过 NPC 的"接取/交付"选项。
         状态不对（已接过、目标没齐、任务系统没加载）时什么也不做：
         任务日志只是进度的记账方式，剧情不能因为记账失败而卡住。 */
      case 'quest': {
        var questAction = cmd.action || 'accept';
        if (!G.Quests || (questAction !== 'accept' && questAction !== 'complete') ||
            typeof G.Quests[questAction] !== 'function') return false;
        if (G.Quests[questAction](cmd.id, game) && cmd.silent !== true && game && game.toast) {
          var questInfo = G.Quests.get ? G.Quests.get(cmd.id) : null;
          game.toast((questAction === 'accept' ? '新的委托：' : '委托完成：') +
            (questInfo && questInfo.definition && questInfo.definition.title || cmd.id));
        }
        return false;
      }

      /* 刷出一波带 tag 的敌人。同一 tag 还有活口时不会重复刷，
         最后一只倒下时 cmd.flag 置 1 —— 用 trigger:'when' 的事件接着往下播。 */
      case 'spawn':
        if (game && game.spawnWave) game.spawnWave(cmd);
        else report('spawn 指令需要游戏的敌人生成接口');
        return false;

      case 'heal':
        if (game && game.player && game.player.hp > 0) {
          var healMax = numOf(game.player.maxHp) || numOf(game.player.hp);
          game.player.hp = cmd.full ? healMax
            : Math.max(1, Math.min(healMax, numOf(game.player.hp) + numOf(cmd.amt)));
        }
        return false;

      case 'log':
        if (window.console && window.console.log) window.console.log('[story]', cmd.text);
        return false;

      default:
        report('未知指令类型："' + cmd.t + '"（事件 ' + (vm.event ? vm.event.id : '?') + '）');
        return false;
    }
  }

  /* ============================================================
     运行控制
     ============================================================ */
  var onChange = null;   // 事件结束时回调（game.js 用来落盘）
  var flagRevision = 0;  // 重复调查后终于满足领取条件，也必须在对白出现时保存奖励。
  var transactionDepth = 0, changePending = false;
  function refreshPortrait() {
    if (G.Portrait && G.Portrait.refresh) G.Portrait.refresh();
  }
  function changed() {
    if (transactionDepth) { changePending = true; return; }
    refreshPortrait();
    if (onChange) onChange();
  }
  function transaction(fn) {
    transactionDepth++;
    try { return fn(); }
    finally {
      transactionDepth--;
      if (!transactionDepth) {
        refreshPortrait();
        if (changePending) { changePending = false; if (onChange) onChange(); }
      }
    }
  }

  // Stable identity follows a place, not its translated label, list order, or
  // open/closed event variant. Procedural floors also include their map seed.
  function interactionKey(ev, game) {
    var world = game && game.world;
    var map = world && world.mapId || ev.map || '__global';
    var at = ev.at, anchor;
    if (ev.interactionId) anchor = ['id', ev.interactionId];
    else if (typeof at === 'string') {
      anchor = at;
      if (at.indexOf('room:') === 0) anchor = ['room', /^room:\d+$/.test(at) ? Number(at.slice(5)) : at.slice(5), 0, 0];
    }
    else if (at && at.marker !== undefined) anchor = at.dx || at.dy ? ['marker:' + at.marker, at.dx || 0, at.dy || 0] : 'marker:' + at.marker;
    else if (at && at.room !== undefined) anchor = ['room', at.room, at.dx || 0, at.dy || 0];
    else if (at && at.x !== undefined) anchor = ['point', at.x, at.y || 0];
    else anchor = ['event', ev.id];
    return JSON.stringify([map, map === '__procedural' && world ? [world.seed, world.floor] : null, anchor]);
  }

  function hasInteracted(idOrEvent, game) {
    var ev = typeof idOrEvent === 'string' ? byId[idOrEvent] : idOrEvent;
    return !!(ev && interactions[interactionKey(ev, game)]);
  }

  function start(idOrEvent, game, committedItem) {
    var ev = typeof idOrEvent === 'string' ? byId[idOrEvent] : idOrEvent;
    if (!ev) { report('start 找不到事件："' + idOrEvent + '"'); return false; }
    if (Array.isArray(ev.itemChoices)) {
      // Opening a selector is not starting the event: no seen flags, commands or costs yet.
      if (vm.active || !game || !G.ItemChoice || !G.ItemChoice.open) return false;
      var world = game.world;
      function validInteraction() {
        if (game.world !== world || !testCond(ev.cond, flags) || (ev.once !== false && seen[ev.id])) return false;
        var anchor = ev.at && anchorOf(ev.at, world);
        return !ev.at || !!(anchor && game.player && G.dist(game.player.x, game.player.y, anchor.x, anchor.y) <= (ev.radius || 62) + 1);
      }
      return G.ItemChoice.open(game, {
        eventId: ev.id, label: ev.label || '当前物件', items: ev.itemChoices, validate: validInteraction,
        onConfirm: function (option, item) {
          var cost = Math.max(0, Math.floor(Number(option.consume) || 0));
          if (!validInteraction() || (cost && (!item.flag || numOf(flags[item.flag]) < cost))) return false;
          var chosen = {};
          for (var key in ev) if (Object.prototype.hasOwnProperty.call(ev, key)) chosen[key] = ev[key];
          delete chosen.itemChoices;
          chosen.cmds = (cost ? [{ t: 'add', flag: item.flag, value: -cost }] : []).concat(option.cmds || ev.cmds || []);
          return start(chosen, game, true);
        }
      });
    }
    setPrompt('');
    hideUI(true);
    vm.displayNode = null; vm.text = ''; vm.who = ''; vm.shown = 0;

    vm.active = true;
    vm.event = ev;
    vm.stack = [{ cmds: ev.cmds, i: 0, displayDefaults: eventDisplayDefaults(ev) }];
    vm.blocked = null;
    vm.choice = null;
    vm.pendingEnding = null;
    vm.clickAdvance = false;
    vm.waitLeft = 0;

    // 开跑就记账：否则事件跑到一半被打断（切层/重开）会重复触发
    if (ev.once !== false) seen[ev.id] = 1;
    var interactionChanged = false;
    if (ev.trigger === 'interact') {
      var key = interactionKey(ev, game);
      interactionChanged = !interactions[key];
      interactions[key] = true;
    }
    if (game && game.state === 'playing') game.state = 'story';
    if (G.QuestUI && G.QuestUI.syncDialogue) G.QuestUI.syncDialogue(game);

    var acceptedRevision = flagRevision;
    step(game);
    // Save on acceptance, even while dialogue is open. Closing or refreshing
    // that page must not lose the visit; cancelled item pickers never get here.
    if (vm.active && (interactionChanged || committedItem || flagRevision !== acceptedRevision)) changed();
    return true;
  }

  function finish(game) {
    var endingSpec = vm.pendingEnding;
    vm.pendingEnding = null;
    vm.active = false;
    vm.event = null;
    vm.stack.length = 0;
    vm.blocked = null;
    vm.choice = null;
    vm.clickAdvance = false;
    hideUI(!!endingSpec);
    vm.displayNode = null;
    if (endingSpec && G.Endings && G.Endings.trigger) {
      if (game && game.state === 'story') game.state = 'ending';
      changed();
      G.Endings.trigger(endingSpec, game);
      return;
    }
    if (game && game.state === 'story') game.state = 'playing';
    changed();
  }

  function tickVM(dt, game) {
    if (vm.flashA > 0) {
      vm.flashA -= dt / (vm.flashDur || 0.32);
      if (vm.flashA < 0) vm.flashA = 0;
    }
    if (!vm.blocked) { step(game); return; }

    if (vm.blocked.kind === 'wait') {
      vm.waitLeft -= dt;
      if (vm.waitLeft <= 0) { vm.blocked = null; step(game); }
      return;
    }

    if (vm.blocked.kind === 'say') {
      var clicking = vm.clickAdvance;
      vm.clickAdvance = false;
      var pressed = G.Input.pressed('confirm') || G.Input.pressed('interact') || G.Input.pressed('attack');

      if (vm.shown < vm.text.length) {
        vm.shown += vm.speed * dt;
        if (vm.shown > vm.text.length) vm.shown = vm.text.length;
        renderText();
        // 打字未完时按键 = 快进本行，不推进到下一句（否则一路狂按会读不到字）
        if (clicking || pressed) { vm.shown = vm.text.length; renderText(); consumeAdvance(); }
        return;
      }

      if (clicking || pressed) {
        consumeAdvance();
        vm.blocked = null;
        step(game);
      }
      return;
    }

    if (vm.blocked.kind === 'choice') {
      var c = vm.choice;
      var total = c.options.length;
      if (G.Input.pressed('up')) { moveChoice(-1); fillChoices(); }
      if (G.Input.pressed('down')) { moveChoice(1); fillChoices(); }
      var availability = c.options.map(choiceEnabled).join(',');
      if (availability !== c.availability) { c.availability = availability; fillChoices(); }

      var take = c.clicked;
      c.clicked = false;
      if (!take && (G.Input.pressed('confirm') || G.Input.pressed('interact') || G.Input.pressed('attack'))) take = true;
      if (!take) return;

      consumeAdvance();
      var picked = c.options[c.index];
      // The inventory or quest state may have changed after this choice opened.
      if (!choiceEnabled(picked) || !choiceVisible(picked)) {
        fillChoices();
        if (game && game.toast) game.toast(choiceLockedHintOf(picked) || '当前条件不满足。');
        return;
      }
      if (picked.record || picked.branchId || picked.choiceId || hasClueCond(picked) || c.record) {
        recordChoice({
          id: picked.choiceId || picked.branchId || c.branchId || null,
          eventId: vm.event ? vm.event.id : null,
          branchId: picked.branchId || c.branchId || null,
          label: picked.recordLabel || (typeof picked.record === 'string' ? picked.record : '') || picked.label,
          tag: choiceTagOf(picked, true),
          tone: choiceToneOf(picked),
          mapId: currentMapId(game)
        });
      }
      if (typeof picked.onSelect === 'function') {
        var inputValue = el && el.input ? el.input.value : '';
        finish(game);
        picked.onSelect(inputValue, game);
        return;
      }
      vm.choice = null;
      vm.blocked = null;
      hideChoices();
      pushFrame(picked.cmds, game);
      return;
    }
  }

  function consumeAdvance() {
    G.Input.consume('confirm');
    G.Input.consume('interact');
    G.Input.consume('attack');
  }

  /* ============================================================
     触发器
     ============================================================ */
  /* 事件绑定在哪张地图上：
       e.map   'ch1.hall'        手工地图的 id（推荐）
       e.floor 3                 程序化地牢的层号（无尽回廊那套还在用）
     两个都不写 = 任何地图都算。两个都写 = 先看 map，且不再看 floor。 */
  function candidates(game, trigger, floor) {
    var out = [];
    var mapId = (game && game.world && game.world.mapId) || null;
    for (var i = 0; i < events.length; i++) {
      var e = events[i];
      if (e.trigger !== trigger) continue;              // 无 trigger 的"库事件"只能被 call/goto 调用
      if (e.map !== undefined && e.map !== null) {
        if (e.map !== mapId) continue;
      } else if (e.floor !== undefined && e.floor !== null && e.floor !== floor) {
        continue;
      }
      if (e.once !== false && seen[e.id]) continue;
      if (!testCond(e.cond, flags)) continue;
      out.push(e);
    }
    return out;
  }

  function matchesMap(e, game) {
    if (e.map !== undefined && e.map !== null) return e.map === game.world.mapId;
    return e.floor === undefined || e.floor === null || e.floor === game.floor;
  }

  /* 进层时排队本层的 auto 事件。
     不在这里直接开跑：loadFloor 往往发生在 state 还没切回 playing 的时候
     （startRun / nextFloor），直接触发会被随后的 state 赋值顶掉。 */
  function queueAuto(game) {
    pending.length = 0;
    if (!game) return;
    var list = candidates(game, 'auto', game.floor);
    for (var i = 0; i < list.length; i++) pending.push(list[i].id);
  }

  // 嵌墙门只从室内、门扇正前方交互，避免隔着侧墙或从门背后触发。
  function inInteractRange(event, p, a) {
    var dx = p.x - a.x, dy = p.y - a.y;
    if (Math.hypot(dx, dy) > (event.radius || 62)) return false;
    if (event.interactSide) {
      var side = event.interactSide, length = Math.hypot(side[0], side[1]);
      if (length > 0) {
        var nx = side[0] / length, ny = side[1] / length;
        if (dx * nx + dy * ny <= 0) return false;
        if (event.interactWidth && Math.abs(dx * ny - dy * nx) > event.interactWidth * .5) return false;
      }
    }
    return true;
  }

  function nearestInteract(game, world, p) {
    var list = candidates(game, 'interact', game.floor);
    var best = null, bestD = 1e9;
    for (var i = 0; i < list.length; i++) {
      var a = anchorOf(list[i].at, world);
      if (!a) continue;
      var d = G.dist(p.x, p.y, a.x, a.y);
      if (d < bestD && inInteractRange(list[i], p, a)) { bestD = d; best = list[i]; }
    }
    return best;
  }

  function update(game, dt) {
    dt = dt || 0;

    if (vm.active) { tickVM(dt, game); setPrompt(''); return; }

    // 闪屏衰减要在没有剧情时也继续，否则截断的闪屏会永久糊在屏幕上
    if (vm.flashA > 0) {
      vm.flashA -= dt / (vm.flashDur || 0.32);
      if (vm.flashA < 0) vm.flashA = 0;
    }

    if (!game || !game.world || !game.player) { setPrompt(''); return; }
    if (game.state !== 'playing') { setPrompt(''); return; }
    if (game.mode && game.mode.interactions) { game.mode.interactions(); return; }

    if (pending.length) {
      var id = pending.shift();
      var ev = byId[id];
      if (ev && testCond(ev.cond, flags) && !(ev.once !== false && seen[ev.id])) { start(ev, game); return; }
    }

    var world = game.world, p = game.player;

    /* when：条件一成立就播，不看位置。"清场之后""拿到某物之后"这类由状态驱动的桥段用它，
       省得为了接一段剧情去摆一个覆盖全图的 touch 圈。不写 cond 等于进图就播，那是 auto 的活。 */
    var when = candidates(game, 'when', game.floor);
    if (when.length) { start(when[0], game); return; }

    // touch：走进圆形区域即触发。先于 interact 判定，避免站在两者重叠处时抢按键
    var touch = candidates(game, 'touch', game.floor);
    for (var i = 0; i < touch.length; i++) {
      var ta = anchorOf(touch[i].at, world);
      if (!ta) continue;
      if (G.dist(p.x, p.y, ta.x, ta.y) <= (touch[i].radius || 46)) { start(touch[i], game); return; }
    }

    var best = nearestInteract(game, world, p);
    setPrompt(best ? (best.prompt || '按 E 交互') + (best.label ? '：' + best.label : '') : '', best, game);

    if (best && G.Input.pressed('interact')) {
      // 消费掉这次按下：否则事件在同帧结束时，这个边沿会漏给"进入传送门"那套逻辑
      G.Input.consume('interact');
      start(best, game);
    }
  }

  /* 供渲染层：当前可见的交互/触碰标记 */
  function markers(game) {
    if (vm.active || !game || !game.world || !game.player) return [];
    if (game.state !== 'playing') return [];
    if (game.mode && game.mode.markers) return game.mode.markers();
    var world = game.world, p = game.player;
    var out = [], i, a, places = Object.create(null);

    var inter = candidates(game, 'interact', game.floor);
    for (i = 0; i < inter.length; i++) {
      a = anchorOf(inter[i].at, world);
      if (!a) continue;
      var place = interactionKey(inter[i], game), visited = hasInteracted(inter[i], game);
      if (places[place]) continue;
      places[place] = true;
      var npc = inter[i].npcId && G.NPCs && G.NPCs.marker ? G.NPCs.marker(inter[i].npcId) : null;
      out.push({ id: inter[i].id, x: a.x, y: a.y, kind: 'interact', label: inter[i].label || '',
        npcId: inter[i].npcId || null, npcState: npc && npc.state, npcCount: npc && npc.count,
        stateKey: place, interacted: visited, actionable: true,
        near: inInteractRange(inter[i], p, a),
        focused: promptTarget === inter[i].id, hintZ: inter[i].hintZ, hintStatus: npc ? npc.label : inter[i].hintStatus || (visited ? '已交互' : '') });
    }

    // Keep a subdued location marker after a one-shot action is consumed.
    // It is display-only: candidates()/nearestInteract() still own the E key.
    for (i = 0; i < events.length; i++) {
      var event = events[i];
      if (event.trigger !== 'interact' || !matchesMap(event, game) || !hasInteracted(event, game)) continue;
      var retiredPlace = interactionKey(event, game);
      if (places[retiredPlace]) continue;
      a = anchorOf(event.at, world); if (!a) continue;
      places[retiredPlace] = true;
      out.push({ id: event.id, stateKey: retiredPlace, x: a.x, y: a.y, kind: 'interact', label: event.label || '',
        interacted: true, actionable: false, near: false, focused: false, hintZ: event.hintZ, hintStatus: '已交互' });
    }

    var touch = candidates(game, 'touch', game.floor);
    for (i = 0; i < touch.length; i++) {
      a = anchorOf(touch[i].at, world);
      if (!a) continue;
      out.push({ id: touch[i].id, x: a.x, y: a.y, kind: 'touch', label: touch[i].label || '', near: false });
    }

    return out;
  }

  /* ============================================================
     对话 UI（DOM 层，与项目既有的 HUD/overlay 一致）
     全部做了空值保护：无 DOM 时解释器仍可无头运行（自检页就是这么跑的）
     ============================================================ */
  var el = null;
  var lastPrompt = null;
  var promptTarget = null, promptStatus = '';
  var promptNpcState = '';

  function ensureDom() {
    if (el) return el;
    var d = window.document;
    if (!d || !d.getElementById) { el = {}; return el; }

    el = {
      root: d.getElementById('dialogue'),
      who: d.getElementById('dlg-who'),
      text: d.getElementById('dlg-text'),
      next: d.getElementById('dlg-next'),
      choices: d.getElementById('dlg-choices'),
      prompt: d.getElementById('prompt')
    };
    el.promptAction = d.getElementById('prompt-action');
    el.promptLabel = d.getElementById('prompt-label');
    el.promptStatus = d.getElementById('prompt-status');
    el.promptNpcIcon = d.getElementById('prompt-npc-icon');
    el.hud = d.getElementById('hud');

    el.inputRow = d.getElementById('dlg-input-row');
    el.inputLabel = d.getElementById('dlg-input-label');
    el.input = d.getElementById('dlg-input');
    if (el.input) el.input.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') return;
      event.stopPropagation();
      if (event.key === 'Enter' && vm.choice) { event.preventDefault(); vm.choice.clicked = true; }
    });

    if (el.choices) {
      el.choices.addEventListener('click', function (ev) {
        var t = ev.target;
        var btn = t && t.closest ? t.closest('button[data-idx]') : null;
        if (!btn || btn.disabled || !vm.choice) return;
        vm.choice.index = Number(btn.getAttribute('data-idx')) || 0;
        vm.choice.clicked = true;
        fillChoices();
      });
    }

    // 点对话框 = 按确认。选择阶段不走这条路，避免点击选项时被当成"推进"
    if (el.root) {
      el.root.addEventListener('click', function () {
        if (vm.active && vm.blocked && vm.blocked.kind === 'say') vm.clickAdvance = true;
      });
    }

    return el;
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function currentMapId(game) {
    var current = game || G.Game;
    return current && current.world && current.world.mapId || null;
  }

  function showBox(cmd, game) {
    var defaults = displayDefaults();
    var node = G.PortraitRules ? G.PortraitRules.normalizeNode(cmd, defaults) : Object.assign({}, cmd, {
      who: cmd.who === undefined ? defaults.name || '' : cmd.who,
      text: cmd.text === undefined || cmd.text === null ? '' : String(cmd.text),
      sessionType: cmd.sessionType || defaults.sessionType || 'story'
    });
    vm.displayNode = node;
    vm.who = node.who || '';
    vm.text = node.text;
    vm.shown = vm.text.length;
    vm.portrait = cmd.portrait === undefined ? null : cmd.portrait;
    vm.portraitDefault = cmd.portrait === undefined;
    vm.inputSpec = null;

    var e = ensureDom();
    if (e.inputRow) e.inputRow.classList.add('hidden');
    if (e.input) e.input.value = '';
    if (!e.root) return;
    e.root.scrollTop = 0;
    e.root.classList.remove('hidden');
    if (e.who) {
      e.who.textContent = vm.who;
      if (vm.who) e.who.classList.remove('hidden'); else e.who.classList.add('hidden');
    }
    if (G.QuestUI && G.QuestUI.syncDialogue) G.QuestUI.syncDialogue(game);
    if (G.Portrait && G.Portrait.setNode) G.Portrait.setNode(node, game);
    renderText();
  }

  function renderText() {
    var e = ensureDom();
    if (!e.text) return;
    var n = Math.floor(vm.shown);
    if (n < 0) n = 0;
    e.text.textContent = vm.text.slice(0, n);
    if (e.next) e.next.classList.toggle('hidden', n < vm.text.length);
  }

  function fillChoices() {
    var e = ensureDom();
    if (!e.choices || !vm.choice) return;
    var opts = vm.choice.options;
    var html = '';
    for (var i = 0; i < opts.length; i++) {
      var opt = opts[i];
      var enabled = choiceEnabled(opt);
      var tag = choiceTagOf(opt, enabled);
      var tone = choiceToneOf(opt);
      var lockedHint = choiceLockedHintOf(opt);
      var labelHtml = escapeHtml(opt.label === undefined ? '选项 ' + (i + 1) : opt.label);
      if (tag) {
        labelHtml = '<span class="dlg-choice-head"><span class="dlg-choice-label">' + labelHtml +
          '</span><span class="dlg-choice-tag">' + escapeHtml(tag) + '</span></span>';
      }
      html += '<button type="button" data-idx="' + i + '"' +
        (tone ? ' data-choice-tone="' + escapeHtml(tone) + '"' : '') +
        (enabled ? '' : ' disabled aria-disabled="true"') +
        (i === vm.choice.index ? ' class="active"' : '') + '>' +
        labelHtml +
        (!enabled && lockedHint ? ' <small>（' + escapeHtml(lockedHint) + '）</small>' : '') +
        (enabled && opt.hint ? ' <small class="dlg-choice-note">' + escapeHtml(opt.hint) + '</small>' : '') +
        '</button>';
    }
    e.choices.innerHTML = html;
    e.choices.classList.remove('hidden');
    var selected = e.choices.querySelector('button.active');
    if (selected && e.root && e.root.scrollHeight > e.root.clientHeight) {
      var bounds = selected.getBoundingClientRect(), container = e.root.getBoundingClientRect();
      if (bounds.bottom > container.bottom) e.root.scrollTop += bounds.bottom - container.bottom;
      else if (bounds.top < container.top) e.root.scrollTop -= container.top - bounds.top;
    }
  }

  function hideChoices() {
    var e = ensureDom();
    if (!e.choices) return;
    e.choices.classList.add('hidden');
    e.choices.innerHTML = '';
  }

  function hideUI(immediate) {
    var e = ensureDom();
    if (e.root) e.root.classList.add('hidden');
    if (e.inputRow) e.inputRow.classList.add('hidden');
    if (e.input && document.activeElement === e.input) e.input.blur();
    if (G.Portrait && G.Portrait.clear) G.Portrait.clear(immediate === true);
    hideChoices();
    setPrompt('');
    if (G.QuestUI && G.QuestUI.syncDialogue) G.QuestUI.syncDialogue();
  }

  function setPrompt(text, target, game) {
    var id = target && (target.markerId || target.id) || null;
    var npc = target && target.npcId && G.NPCs && G.NPCs.marker ? G.NPCs.marker(target.npcId) : null;
    var npcState = npc ? npc.state : '';
    var status = npc ? npc.label : target && (target.hintStatus || (target.interacted || target.trigger === 'interact' && hasInteracted(target, game || G.Game) ? '已交互' : '')) || '';
    if (text === lastPrompt && id === promptTarget && status === promptStatus && npcState === promptNpcState) return;
    lastPrompt = text;
    promptTarget = id;
    promptStatus = status;
    promptNpcState = npcState;
    var e = ensureDom();
    if (!e.prompt) return;
    e.prompt.classList.toggle('npc-interaction-prompt', !!npc);
    if (e.hud) e.hud.classList.toggle('npc-target-focused', !!npc && !!text);
    e.prompt.setAttribute('data-npc-state', npcState);
    if (e.promptNpcIcon) {
      e.promptNpcIcon.textContent = '';
      if (npc && G.NPCMarkers) e.promptNpcIcon.appendChild(G.NPCMarkers.create(npc.state));
    }
    if (e.promptAction && e.promptLabel) {
      var parts = /^按\s*([A-Za-z0-9]+)\s*([^：:]*)(?:[：:]\s*(.*))?$/.exec(text);
      e.promptAction.textContent = npc ? npc.state === 'talk' ? 'NPC 交谈' : 'NPC 任务对话' : parts && parts[3] ? parts[2].trim() : '交互';
      e.promptLabel.textContent = parts ? (parts[3] || parts[2].trim()) : text;
      if (e.promptStatus) {
        e.promptStatus.textContent = status;
        e.promptStatus.classList.toggle('hidden', !status);
      }
      e.prompt.setAttribute('data-target', id || '');
      e.prompt.setAttribute('aria-label', text + (status ? '，' + status : ''));
    } else e.prompt.textContent = text;
    if (text) e.prompt.classList.remove('hidden'); else e.prompt.classList.add('hidden');
  }

  function showInput(spec) {
    vm.inputSpec = spec;
    var e = ensureDom();
    if (!e.input || !e.inputRow) return;
    e.inputLabel.textContent = spec.label || '输入';
    e.input.value = spec.value || '';
    e.input.maxLength = spec.maxLength || 64;
    e.input.inputMode = spec.inputMode || 'text';
    e.inputRow.classList.remove('hidden');
    e.input.focus();
  }

  /* ============================================================
     存档
     ============================================================ */
  // 指令索引指向下一条尚未执行的命令；恢复对白不重跑奖励、物品消耗或传送。
  function captureRuntime() {
    var result = { version: G.PortraitRules ? 2 : 1, pending: pending.slice(), active: vm.active };
    if (!vm.active) return result;
    result.event = vm.event && vm.event.id;
    result.stack = vm.stack.map(function (frame) { return { cmds: frame.cmds, i: frame.i, displayDefaults: frame.displayDefaults }; });
    result.blocked = vm.blocked && vm.blocked.kind;
    result.waitLeft = vm.waitLeft;
    result.text = vm.text; result.who = vm.who; result.shown = vm.shown; result.portrait = vm.portrait;
    result.portraitDefault = vm.portraitDefault;
    if (result.version === 2) result.displayNode = vm.displayNode;
    result.boxVisible = !!(el && el.root && !el.root.classList.contains('hidden'));
    result.choice = vm.choice ? {
      options: vm.choice.options, index: vm.choice.index,
      record: !!vm.choice.record, branchId: vm.choice.branchId || null
    } : null;
    result.input = vm.inputSpec ? Object.assign({}, vm.inputSpec, { value: el && el.input ? el.input.value : '' }) : null;
    return JSON.parse(JSON.stringify(result));
  }

  function validRuntime(saved) {
    function defaults(value) {
      return value === undefined || value && typeof value === 'object' && !Array.isArray(value) &&
        (value.sessionType === undefined || ['npc', 'story'].includes(value.sessionType)) &&
        (value.npcId === undefined || typeof value.npcId === 'string' && !!value.npcId.trim()) &&
        (value.name === undefined || typeof value.name === 'string') &&
        (!G.PortraitRules || G.PortraitRules.normalizePolicy(value.portrait).mode !== 'invalid');
    }
    function commands(list, depth, scope) {
      return Array.isArray(list) && list.length <= 20000 && depth <= 32 && list.every(function (cmd) {
        if (!cmd || typeof cmd !== 'object' || typeof cmd.t !== 'string') return false;
        if (saved.version === 2 && G.PortraitRules && ['say', 'choice'].includes(cmd.t) && !G.PortraitRules.validNode(cmd, scope)) return false;
        if (cmd.t === 'if') return commands(cmd.then || [], depth + 1, scope) && commands(cmd.else || [], depth + 1, scope);
        if (cmd.t === 'choice') return options(cmd.options || [], depth + 1, scope);
        if (['dialogue', 'dialogue-node', 'dialogue-select', 'dialogue-end'].includes(cmd.t))
          return !!(G.Dialogue && G.Dialogue.validCommand && G.Dialogue.validCommand(cmd));
        return ['say', 'wait', 'set', 'add', 'play', 'shake', 'flash', 'call', 'goto', 'end', 'ending', 'door', 'tp', 'log',
          'quest', 'spawn', 'heal'].includes(cmd.t);
      });
    }
    function options(list, depth, scope) {
      return Array.isArray(list) && list.length <= 256 && list.every(function (option) {
        return option && typeof option === 'object' && !option.onSelect && commands(option.cmds || [], depth + 1, scope);
      });
    }
    if (!saved || ![1, 2].includes(saved.version) || typeof saved.active !== 'boolean' || !Array.isArray(saved.pending) ||
        saved.pending.length > 2000 || !saved.pending.every(function (id) { return typeof id === 'string'; })) return false;
    if (!saved.active) return true;
    if (saved.version === 2 && (saved.displayNode !== null && (!G.PortraitRules ||
        !G.PortraitRules.validNode(saved.displayNode) || !['say', 'choice'].includes(saved.displayNode.t) ||
        typeof saved.displayNode.dialogueType !== 'string' || saved.displayNode.speakerId === undefined ||
        typeof saved.displayNode.text !== 'string' || typeof saved.displayNode.who !== 'string' ||
        !saved.displayNode.portrait || !['auto', 'show', 'hide'].includes(saved.displayNode.portrait.mode)))) return false;
    if (saved.version === 2 && (saved.boxVisible || ['say', 'choice'].includes(saved.blocked)) && !saved.displayNode) return false;
    if (saved.version === 2 && ['say', 'choice'].includes(saved.blocked) && saved.displayNode.t !== saved.blocked) return false;
    return typeof saved.event === 'string' && !!byId[saved.event] && Array.isArray(saved.stack) && saved.stack.length <= 256 &&
      saved.stack.every(function (frame) { return frame && defaults(frame.displayDefaults) && commands(frame.cmds, 0, frame.displayDefaults || eventDisplayDefaults(byId[saved.event])) && Number.isInteger(frame.i) && frame.i >= 0 && frame.i <= frame.cmds.length; }) &&
      [null, 'say', 'choice', 'wait'].includes(saved.blocked) && Number.isFinite(saved.waitLeft) &&
      typeof saved.text === 'string' && typeof saved.who === 'string' && Number.isFinite(saved.shown) &&
      typeof saved.boxVisible === 'boolean' && typeof saved.portraitDefault === 'boolean' && (saved.portrait === null || typeof saved.portrait === 'boolean' ||
        typeof saved.portrait === 'string' || saved.portrait && typeof saved.portrait === 'object') &&
      (saved.blocked !== 'choice' || saved.choice && options(saved.choice.options, 0,
        (saved.stack[saved.stack.length - 1] || {}).displayDefaults || eventDisplayDefaults(byId[saved.event])) && saved.choice.options.length > 0 &&
        Number.isInteger(saved.choice.index) && saved.choice.index >= 0 && saved.choice.index < saved.choice.options.length) &&
      (saved.input === null || saved.input && typeof saved.input === 'object');
  }

  function suspendRuntime() {
    // 菜单清理不发 onChange，避免已写入的对白续播位置被空解释器覆盖。
    vm.active = false; vm.event = null; vm.stack.length = 0; vm.blocked = null; vm.choice = null; vm.pendingEnding = null;
    vm.clickAdvance = false; vm.flashA = 0; pending.length = 0; hideUI(true); vm.displayNode = null;
    vm.text = ''; vm.who = ''; vm.shown = 0; vm.portrait = null; vm.portraitDefault = true; vm.inputSpec = null; vm.waitLeft = 0;
  }

  function restoreRuntime(saved, game) {
    if (!validRuntime(saved)) return false;
    try { saved = JSON.parse(JSON.stringify(saved)); } catch (e) { return false; }
    suspendRuntime();
    pending = saved.pending.filter(function (id) { return !!byId[id]; });
    if (!saved.active) return true;
    vm.active = true; vm.event = byId[saved.event];
    vm.stack = saved.stack; vm.blocked = saved.blocked ? { kind: saved.blocked } : null; vm.waitLeft = saved.waitLeft;
    vm.choice = saved.choice ? {
      options: saved.choice.options, index: saved.choice.index, clicked: false,
      record: !!saved.choice.record, branchId: saved.choice.branchId || null
    } : null;
    game.state = 'story';
    if (saved.boxVisible || saved.blocked === 'say' || saved.blocked === 'choice') {
      var restoredNode = saved.version === 2 ? saved.displayNode : {
        t: saved.blocked === 'choice' ? 'choice' : 'say', who: saved.who, text: saved.text,
        portrait: saved.portraitDefault ? undefined : saved.portrait
      };
      showBox(restoredNode, game);
      vm.shown = G.clamp(saved.shown, 0, vm.text.length); renderText();
      if (vm.choice) { fillChoices(); if (saved.input) showInput(saved.input); }
    }
    return true;
  }

  function load(save) {
    if (G.ItemChoice) G.ItemChoice.dismiss();
    if (G.Fireflies) G.Fireflies.reset();
    if (G.BottledFlame) G.BottledFlame.reset();
    if (G.Game && G.Game.clearSceneStates) G.Game.clearSceneStates();
    flags = {};
    seen = {};
    interactions = Object.create(null);
    choiceLog = [];
    interactionRevision++;
    if (save && save.story && typeof save.story === 'object') {
      if (save.story.flags && typeof save.story.flags === 'object') {
        Object.keys(save.story.flags).forEach(function (key) { flags[key] = normalizeItemQuantity(key, save.story.flags[key]); });
      }
      if (save.story.seen && typeof save.story.seen === 'object') seen = save.story.seen;
      if (Array.isArray(save.story.choices)) {
        for (var ci = 0; ci < save.story.choices.length; ci++) recordChoice(save.story.choices[ci]);
      }
      var savedInteractions = save.story.interactions;
      if (savedInteractions && typeof savedInteractions === 'object' && !Array.isArray(savedInteractions)) {
        Object.keys(savedInteractions).forEach(function (key) { if (savedInteractions[key] === true) interactions[key] = true; });
      } else if (savedInteractions === undefined) {
        // Older saves cannot reconstruct arbitrary repeatable inspections.
        // Migrate only events with explicit evidence in the saved progress.
        for (var i = 0; i < events.length; i++) {
          var ev = events[i];
          if (ev.trigger !== 'interact' || ev.map === '__procedural') continue;
          if ((Object.prototype.hasOwnProperty.call(seen, ev.id) && seen[ev.id]) ||
              (ev.interactedIf && testCond(ev.interactedIf, flags))) interactions[interactionKey(ev)] = true;
        }
      }
    }
    if (G.Inventory && G.Inventory.restoreLayout) G.Inventory.restoreLayout(save && save.story && save.story.inventoryLayout, 'story');
    if (G.Quests && G.Quests.loadState) G.Quests.loadState(save && save.story && save.story.quests);
    refreshPortrait();
    return { flags: flags, seen: seen, interactions: interactions };
  }

  function flush(save) {
    if (!save) return false;
    save.story = { flags: flags, seen: seen, interactions: interactions };
    if (choiceLog.length) save.story.choices = choiceLog.map(function (entry) { return Object.assign({}, entry); });
    if (G.Inventory && G.Inventory.captureLayout) save.story.inventoryLayout = G.Inventory.captureLayout('story');
    if (G.Quests && G.Quests.exportState) save.story.quests = G.Quests.exportState();
    return true;
  }

  function reset() {
    if (G.ItemChoice) G.ItemChoice.dismiss();
    if (G.Fireflies) G.Fireflies.reset();
    if (G.BottledFlame) G.BottledFlame.reset();
    if (G.Game && G.Game.clearSceneStates) G.Game.clearSceneStates();
    flags = {};
    seen = {};
    interactions = Object.create(null);
    choiceLog = [];
    interactionRevision++;
    pending.length = 0;
    if (G.Inventory && G.Inventory.restoreLayout) G.Inventory.restoreLayout([], 'story');
    if (G.Quests && G.Quests.reset) G.Quests.reset();
    anchorWarned = {};
    if (vm.active) finish(G.Game);
    hideUI(true); vm.displayNode = null;
    changed();
  }

  function progress() {
    var total = 0, done = 0;
    for (var i = 0; i < events.length; i++) {
      var e = events[i];
      if (!e.trigger || e.once === false) continue;
      total++;
      if (seen[e.id]) done++;
    }
    return { done: done, total: total };
  }

  /* ============================================================
     对外接口
     ============================================================ */
  function normalizeItemQuantity(flag, value) {
    return G.Inventory && G.Inventory.normalizeQuantity ? G.Inventory.normalizeQuantity(flag, value) : value;
  }

  G.Story = {
    /* --- 数据 --- */
    define: define,
    clear: clear,
    find: function (id) { return byId[id] || null; },
    all: function () { return events; },
    config: function (opts) {
      if (opts && opts.textSpeed) vm.speed = numOf(opts.textSpeed) || 32;
    },

    /* --- 剧情状态 --- */
    flag: function (k) { return flags[k]; },
    /* setFlag / addFlag 也要走 onChange：手工地图上"按变量决定挡不挡路"的门，
       靠的就是这个回调重建障碍表。外部（调试、测试、道具系统）直接改变量时，
       如果这里不发通知，门的状态就要等到下一个事件播完才更新。 */
    setFlag: function (k, v) {
      var before = flags[k]; flags[k] = normalizeItemQuantity(k, v);
      if (G.Inventory && G.Inventory.quantityChanged) G.Inventory.quantityChanged(k, before, flags[k]);
      changed(); return flags[k];
    },
    addFlag: function (k, n) {
      var before = flags[k];
      flags[k] = normalizeItemQuantity(k, numOf(flags[k]) + numOf(n));
      if (G.Inventory && G.Inventory.quantityChanged) G.Inventory.quantityChanged(k, before, flags[k]);
      changed();
      return flags[k];
    },
    hasSeen: function (id) { return !!seen[id]; },
    hasInteracted: hasInteracted,
    interactionRevision: function () { return interactionRevision; },
    choices: function () { return choiceLog.map(function (entry) { return Object.assign({}, entry); }); },
    recordChoice: recordChoice,
    vars: function () { return flags; },
    progress: progress,
    test: function (cond) { return testCond(cond, flags); },
    anchor: function (at, world) { return anchorOf(at, world); },

    /* --- 运行 --- */
    start: start,
    update: update,
    isRunning: function () { return vm.active; },
    currentId: function () { return vm.event ? vm.event.id : null; },
    stop: function (game) { if (vm.active) finish(game); },
    queueAuto: queueAuto,
    markers: markers,
    setPrompt: setPrompt,
    flashState: function () { return { a: vm.flashA, color: vm.flashColor }; },

    /* --- UI 状态（供测试与调试读取） --- */
    ui: function () {
      return {
        kind: vm.blocked ? vm.blocked.kind : null,
        who: vm.who,
        dialogueType: vm.displayNode ? vm.displayNode.dialogueType : null,
        speakerId: vm.displayNode ? vm.displayNode.speakerId : null,
        sessionType: vm.displayNode ? vm.displayNode.sessionType : vm.event && vm.event.sessionType || 'story',
        text: vm.text,
        shown: vm.shown,
        choiceIndex: vm.choice ? vm.choice.index : -1,
        choiceCount: vm.choice ? vm.choice.options.length : 0,
        labels: vm.choice ? vm.choice.options.map(function (o) { return o.label; }) : [],
        tags: vm.choice ? vm.choice.options.map(function (o) { return choiceTagOf(o, choiceEnabled(o)); }) : [],
        disabled: vm.choice ? vm.choice.options.map(function (o) { return !choiceEnabled(o); }) : [],
        enabled: vm.choice ? vm.choice.options.map(choiceEnabled) : [],
        prompt: lastPrompt
      };
    },

    /* --- 存档 --- */
    load: load,
    flush: flush,
    reset: reset,
    captureRuntime: captureRuntime,
    validRuntime: validRuntime,
    restoreRuntime: restoreRuntime,
    suspendRuntime: suspendRuntime,

    /* --- 错误 --- */
    errors: function () { return errors.slice(); },
    clearErrors: function () { errors.length = 0; reported = {}; },

    /* 事件结束时的回调（game.js 挂落盘） */
    onChange: function (fn) { onChange = fn || null; },
    transaction: transaction,
    changed: changed,

    /* --- 无窗口自检 --- */
    selfTest: function () {
      var out = [];
      function ok(name, cond, detail) { out.push({ name: name, pass: !!cond, detail: detail || '' }); }

      /* 1. 条件求值器 */
      var f = { hp: 3, has_key: 1, name: 'crow', zero: 0, 读过碑文: 2 };

      ok('flag 为真', testCond('has_key', f) === true);
      ok('flag 为零为假', testCond('zero', f) === false);
      ok('逻辑非', testCond('!zero', f) === true && testCond('!has_key', f) === false);
      ok('数值比较', testCond('hp >= 3', f) === true && testCond('hp > 3', f) === false);
      ok('逻辑与', testCond('has_key && hp >= 3', f) === true);
      ok('逻辑或', testCond('zero || hp > 9', f) === false && testCond('zero || has_key', f) === true);
      ok('括号改变优先级', testCond('(zero || has_key) && hp >= 3', f) === true);
      ok('! 只作用于紧邻项', testCond('!has_key || zero', f) === false, '等价 (!has_key) || zero');
      ok('字符串相等', testCond("name == 'crow'", f) === true && testCond('name == "raven"', f) === false);
      ok('未定义的 flag 视为 0', testCond('nope == 0', f) === true && testCond('nope', f) === false);
      ok('未定义的 flag 不等于任何文字', testCond("nope == 'crow'", f) === false && testCond("nope != 'crow'", f) === true &&
        testCond("hp == '3'", f) === true && testCond("hp == '3只'", f) === false);
      ok('中文标识符', testCond('读过碑文 >= 2', f) === true);
      ok('空条件视为真', testCond('', f) === true && testCond(null, f) === true && testCond(undefined, f) === true);

      // 短路：右侧是一个一读就抛错的取值器，被求值就说明没短路
      var sc = { zero: 0, has_key: 1 };
      Object.defineProperty(sc, 'boom', { get: function () { throw new Error('右侧被求值了'); } });
      ok('短路：&& 左侧为假时不求值右侧', testCond('zero && boom', sc) === false);
      ok('短路：|| 左侧为真时不求值右侧', testCond('has_key || boom', sc) === true);

      var before = errors.length;
      ok('非法表达式降级为假且不抛异常', testCond('a ~~ b', f) === false);
      ok('非法表达式被记录', errors.length > before, errors.length ? errors[errors.length - 1] : '');

      /* 2. 解释器（无头） */
      var keepEvents = events, keepById = byId, keepSeen = seen, keepFlags = flags, keepOnChange = onChange;
      var keepInteractions = interactions, keepRevision = interactionRevision;
      var keepLayout = G.Inventory && G.Inventory.captureLayout ? G.Inventory.captureLayout('story') : null;
      var keepQuests = G.Quests && G.Quests.exportState ? G.Quests.exportState() : null;
      events = []; byId = {}; seen = {}; flags = {}; interactions = Object.create(null); onChange = null;

      var stub = { state: 'playing', floor: 1, time: 0, world: null, player: null };

      define([
        { id: 'lib', cmds: [{ t: 'add', flag: 'n', value: 10 }] },
        { id: 't.basic', cmds: [
          { t: 'set', flag: 'n', value: 1 },
          { t: 'call', id: 'lib' },
          { t: 'add', flag: 'n', value: 1 },
          { t: 'if', cond: 'n == 12', then: [{ t: 'set', flag: 'ok', value: 1 }], else: [{ t: 'set', flag: 'ok', value: -1 }] }
        ]},
        { id: 't.loop', cmds: [{ t: 'goto', id: 't.loop' }] },
        { id: 't.choice', cmds: [{ t: 'choice', options: [
          { label: 'A', cmds: [{ t: 'set', flag: 'pick', value: 'A' }] },
          { label: 'B', cmds: [{ t: 'set', flag: 'pick', value: 'B' }] }
        ]}]}
      ]);

      start('t.basic', stub);
      ok('[VM] call 返回后继续父帧', flags.n === 12, 'n=' + flags.n);
      ok('[VM] if/else 走对分支', flags.ok === 1, 'ok=' + flags.ok);
      ok('[VM] 事件结束后状态还原', !vm.active && stub.state === 'playing', 'state=' + stub.state);

      start('t.choice', stub);
      ok('[VM] choice 挂起等待选择', vm.active && vm.blocked && vm.blocked.kind === 'choice' && stub.state === 'story');
      ok('[VM] choice 选项数正确', vm.choice.options.length === 2);
      vm.choice.index = 1;
      vm.blocked = null;
      pushFrame(vm.choice.options[1].cmds, stub);
      ok('[VM] 选择分支被执行', flags.pick === 'B' && !vm.active, 'pick=' + flags.pick);

      start('t.loop', stub);
      ok('[VM] goto 成环被单帧上限拦住', !vm.active, '未卡死');

      /* 3. 存档往返 */
      flags = { 钥匙: 1, 层: 3 };
      seen = { 'e1': 1 };
      var box = {};
      flush(box);
      var round = JSON.parse(JSON.stringify(box));
      flags = {}; seen = {};
      load(round);
      ok('[存] flags 往返', flags.钥匙 === 1 && flags.层 === 3, JSON.stringify(flags));
      ok('[存] seen 往返', seen.e1 === 1);
      ok('[存] 空存档安全降级', (function () { load(undefined); return flags.钥匙 === undefined; })());

      events = keepEvents; byId = keepById; seen = keepSeen; flags = keepFlags; onChange = keepOnChange;
      interactions = keepInteractions; interactionRevision = keepRevision;
      if (keepLayout && G.Inventory.restoreLayout) G.Inventory.restoreLayout(keepLayout, 'story');
      if (keepQuests && G.Quests.loadState) G.Quests.loadState(keepQuests);
      if (vm.active) finish(null);

      return { total: out.length, pass: countPass(out), cases: out };
    }
  };

  function countPass(list) {
    var p = 0;
    for (var i = 0; i < list.length; i++) if (list[i].pass) p++;
    return p;
  }
})(window);
