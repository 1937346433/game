/* ============================================================
   map.js —— 手工地图数据层

   为什么要有这一层：
     程序化地牢每局都不一样，适合"无尽回廊"这种玩法，但剧情游戏要的是
     "这个房间里有张桌子，桌子上有封信"—— 位置必须是确定的，否则剧本没法写。

   所以地图改成手画。手画的载体就是 ASCII：地图在源码里长什么样，
   玩起来就长什么样，不需要瓦片编辑器，也不需要美术资源。
   这是"不依赖引擎"这条路线能拿到的最划算的东西。

     ################
     #AAAA#.........#
     #AAAA#...CCCC..#
     #....=...CCCC..#
     ################

     '#' 墙   '.' 地   ' ' 虚空（挡住路但不画出来，用来切不规则轮廓）
     'A'-'Z' 地面，并且属于同名区域 —— 区域就是房间锚点

   房间不另外写坐标表：字母在哪些格子上出现，房间就是这些格子的包围盒。
   于是"房间在哪"这件事，看地图一眼就知道，也不会和地图画错位。

   产物是一个 world 对象，接口与 world.js 的程序化地图完全一致
   （isWall / isBlocked / resolveCircle / rooms / spawn / portal / decor），
   所以渲染器、碰撞、剧情锚点都不需要知道这张图是画出来的还是生成的。
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  var T = G.TILE;

  /* ---------------- 图例 ----------------
     键是单个字符。value：
       solid  挡住移动
       wall   画成墙体（有高度、有侧面）
       name   报告里用的中文名
     -------------------------------------------------- */
  var DEFAULT_LEGEND = {
    '#': { solid: true,  wall: true,  name: '墙' },
    '.': { solid: false, wall: false, name: '地面' },
    ' ': { solid: true,  wall: false, name: '虚空' },
    // 与 ' ' 等价。行尾的空白容易被编辑器吃掉，用 '_' 写"这里确实是空的"
    '_': { solid: true,  wall: false, name: '虚空' }
  };

  var defs = {};      // id → 解析结果
  var sources = {};   // 未解析的工程源数据，与运行时实例分离
  var order = [];     // 定义顺序，用于 all()
  var errors = [];
  var cfg = { entry: null, density: 0.9 };

  function report(msg) { errors.push(String(msg)); }

  /* ============================================================
     定义与解析
     ============================================================ */

  function define(id, def, replaceExisting) {
    if (!id || typeof id !== 'string') { report('地图缺少 id'); return null; }
    if (!def || typeof def !== 'object') { report(id + '：缺少定义对象'); return null; }

    var tileRows = normalizeRows(def.tiles);
    if (!tileRows.length) { report(id + '：tiles 为空'); return null; }

    var H = tileRows.length;
    var W = 0, i;
    for (i = 0; i < H; i++) W = Math.max(W, tileRows[i].length);
    if (W < 3 || H < 3) { report(id + '：地图太小（至少 3x3），W=' + W + ' H=' + H); return null; }

    /* 参差不齐的行几乎总是"少敲/多敲了一个字符"，而补空格的后果是
       地图边上悄悄出现一条看不见的墙 —— 恰好是最难查的那类 bug。
       所以这里明确报出来，并指出是哪几行。 */
    var ragged = [];
    for (i = 0; i < H; i++) {
      if (tileRows[i].length !== W) ragged.push((i + 1) + '行(' + tileRows[i].length + ')');
    }
    if (ragged.length) {
      report(id + '：有 ' + ragged.length + ' 行长度不等于 ' + W + '（' + ragged.slice(0, 6).join(' ') +
        (ragged.length > 6 ? ' …' : '') + '），短的那部分会被当成虚空填上');
    }

    var legend = buildLegend(def.legend);
    var parsed = {
      id: id,
      name: def.name || id,
      floor: def.floor === undefined ? 1 : def.floor,
      seed: (def.seed === undefined ? hashId(id) : def.seed) >>> 0,
      W: W, H: H, rows: tileRows,
      // tint：[r,g,b] 乘性色调，用来给整张图定情绪（地窖偏冷、祭殿偏红）
      tint: def.tint || null,
      // light：环境光倍率。0.6 = 明显更暗，0.8 = 略暗。
      // 恐怖游戏里"让玩家看不清"是最便宜的紧张感来源。
      light: def.light === undefined ? null : def.light,
      outdoors: def.outdoors === true,
      weather: def.weather === 'after-rain' ? 'after-rain' : null,
      gate: def.gate === true,
      next: def.next || null,
      label: def.label || null,
      showExit: def.showExit === true,
      legend: legend,
      grid: null, regionGrid: null, terrainGrid: null, rooms: [], roomByName: {},
      markers: {}, props: [], spawns: [],
      spawn: null, portal: null, enter: null
    };

    // ---- 逐格解析 ----
    var grid = new Uint8Array(W * H);
    var regionGrid = new Uint8Array(W * H);   // 0 = 不属于任何区域，否则是区域序号+1
    var terrainGrid = new Uint8Array(W * H); // 0 石路 / 1 草地 / 2 泥土 / 3 浅积水，均沿用平地碰撞。
    var box = {};                              // 字母 → {key, minTx, minTy, maxTx, maxTy}
    var letters = [];

    for (var ty = 0; ty < H; ty++) {
      var row = tileRows[ty];
      for (var tx = 0; tx < W; tx++) {
        var ch = tx < row.length ? row.charAt(tx) : ' ';
        var g = legend[ch];
        if (!g) {
          // 未登记的字符：报出来并当作虚空。比默认当成地面安全 ——
          // 少一块地只是走不过去，多一块地会直接开到地图外面。
          report(id + '：第 ' + (ty + 1) + ' 行第 ' + (tx + 1) + ' 列有未定义的字符 "' + ch + '"');
          g = DEFAULT_LEGEND[' '];
        }
        var idx = ty * W + tx;
        grid[idx] = g.solid ? (g.wall ? 1 : 2) : 0;
        terrainGrid[idx] = g.surface === 'grass' ? 1 : g.surface === 'soil' ? 2 : g.surface === 'puddle' ? 3 : 0;

        if (g.region) {
          if (!box[g.region]) {
            box[g.region] = { key: g.region, minTx: tx, minTy: ty, maxTx: tx, maxTy: ty };
            letters.push(g.region);
          } else {
            var b = box[g.region];
            if (tx < b.minTx) b.minTx = tx;
            if (ty < b.minTy) b.minTy = ty;
            if (tx > b.maxTx) b.maxTx = tx;
            if (ty > b.maxTy) b.maxTy = ty;
          }
        }
      }
    }

    // ---- 区域 → 房间（按字母排序，顺序稳定，剧本里的房间号才可复现）----
    letters.sort();
    var roomNames = def.rooms || {};
    for (i = 0; i < letters.length; i++) {
      var key = letters[i];
      var bb = box[key];
      var w = bb.maxTx - bb.minTx + 1;
      var h = bb.maxTy - bb.minTy + 1;
      var room = {
        key: key,
        name: roomNames[key] || key,
        x: bb.minTx, y: bb.minTy, w: w, h: h,
        // 与 world.js 的程序化房间同一套约定：cx/cy 是"格"为单位的中心，
        // 锚点解析时再乘 T。包围盒跨 tx..maxTx 共 w 格，中心在 x0 + w/2。
        cx: bb.minTx + w / 2,
        cy: bb.minTy + h / 2,
        index: i
      };
      parsed.rooms.push(room);
      if (parsed.roomByName[room.name]) {
        report(id + '：房间名 "' + room.name + '" 重复（字母 ' + key + ' 与 ' + parsed.roomByName[room.name].key + '）');
      }
      parsed.roomByName[room.name] = room;
      if (roomNames[key] && roomNames[key] !== key) parsed.roomByName[room.key] = room;

      // 回填 regionGrid，供以后做"每个房间一套配色"之类的效果
      for (var yy = bb.minTy; yy <= bb.maxTy; yy++) {
        for (var xx = bb.minTx; xx <= bb.maxTx; xx++) {
          var gi = yy * W + xx;
          if (grid[gi] === 0 && isLetterAt(tileRows, yy, xx)) regionGrid[gi] = i + 1;
        }
      }
    }
    if (!parsed.rooms.length) {
      report(id + '：一个区域字母都没有。房间锚点会全部失效，请用 A-Z 标出至少一间房');
    }

    parsed.grid = grid;
    parsed.regionGrid = regionGrid;
    parsed.terrainGrid = terrainGrid;

    /* ---- 标记点 ---- */
    var markers = def.markers || {};
    for (var mk in markers) {
      if (!Object.prototype.hasOwnProperty.call(markers, mk)) continue;
      var p = resolvePoint(markers[mk], parsed, id, '标记 ' + mk);
      if (p) parsed.markers[mk] = p;
    }

    /* ---- 道具 ---- */
    var props = def.props || [];
    for (i = 0; i < props.length; i++) {
      var pr = props[i];
      var pp = resolvePoint(pr.at, parsed, id, '道具 ' + (pr.kind || i));
      if (!pp) continue;
      var tw = pr.tw === undefined ? 1 : pr.tw;
      var th = pr.th === undefined ? 1 : pr.th;
      parsed.props.push({
        kind: pr.kind || 'crate',
        x: pp.x + (pr.dx || 0),
        y: pp.y + (pr.dy || 0),
        tw: tw, th: th,
        rot: pr.rot || 0,
        h: pr.h == null ? undefined : pr.h, // 高度覆盖（像素），不给就用 kind 的默认
        color: pr.color || null,
        solid: pr.solid !== false,     // 默认挡路
        solidIf: pr.solidIf || null,   // 条件挡路：复用剧情层的条件表达式
        doorway: pr.kind === 'door' && pr.doorway === true, // 嵌墙场景门：通行由门事件控制
        doorStyle: pr.kind === 'door' && pr.doorStyle === 'iron-double' ? 'iron-double' : null,
        doorSwing: pr.doorSwing === -1 ? -1 : 1,
        houseStyle: ['office', 'antique'].indexOf(pr.houseStyle) >= 0 ? pr.houseStyle : 'home',
        houseEntrance: pr.kind === 'house' && pr.houseEntrance === true,
        label: pr.label || null,
        chestStyle: pr.chestStyle || 'oak',
        emptyIf: pr.emptyIf || null,
        chestEmpty: pr.chestEmpty === true,
        open: pr.open === true,
        lit: pr.lit === true,          // 自带光源（渲染成加法光晕）
        litIf: pr.litIf || null,
        breakable: pr.kind === 'barrel' && pr.breakable !== false,
        // 碰撞盒按格算，再往内收 1.5px：贴着道具滑动时不会被卡住
        pad: pr.pad === undefined ? 1.5 : pr.pad
      });
    }

    /* ---- 敌人 / 掉落物的出生点 ---- */
    var spawns = def.spawns || [];
    for (i = 0; i < spawns.length; i++) {
      var sp = spawns[i];
      var spp = resolvePoint(sp.at, parsed, id, '出生点 ' + (sp.kind || i));
      if (!spp) continue;
      parsed.spawns.push({
        kind: sp.kind || 'slime',
        x: spp.x, y: spp.y,
        // 剧情可以按条件决定这个出生点要不要生效（例如"第一次来有敌人，第二次没有"）
        cond: sp.cond || null,
        faceX: sp.faceX, faceY: sp.faceY
      });
    }

    /* ---- 三个特殊锚点 ---- */
    /* 出生点与出口都有约定名：地图里放了叫"出生点"/"出口"的标记，
       就不用再写 spawn / exit 字段。少一处要同步的坐标。 */
    parsed.spawn = resolvePoint(
      def.spawn,
      parsed, id, 'spawn',
      parsed.markers['出生点'] || (parsed.rooms.length ? roomCenter(parsed.rooms[0]) : tileCenter(1, 1))
    );

    parsed.portal = resolvePoint(
      def.exit,
      parsed, id, 'exit',
      parsed.markers['出口'] || (parsed.rooms.length ? roomCenter(parsed.rooms[parsed.rooms.length - 1]) : tileCenter(W - 2, H - 2))
    );

    parsed.enter = resolvePoint(def.entry, parsed, id, 'entry', parsed.spawn);

    // 出生点落在实心里 = 一开局就卡住，必须当场报出来
    if (parsed.spawn && isSolidPx(parsed, parsed.spawn.x, parsed.spawn.y)) {
      report(id + '：出生点 ' + px(parsed.spawn) + ' 在实心格里，玩家一开局就会卡住');
    }
    if (parsed.portal && isSolidPx(parsed, parsed.portal.x, parsed.portal.y)) {
      report(id + '：出口 ' + px(parsed.portal) + ' 在实心格里');
    }

    if (defs[id]) {
      if (!replaceExisting) report(id + '：被重复定义，后一次覆盖前一次');
    } else order.push(id);
    sources[id] = JSON.parse(JSON.stringify(def));
    defs[id] = parsed;
    return parsed;
  }

  function px(p) { return '(' + Math.round(p.x / T) + ',' + Math.round(p.y / T) + ')'; }

  function hashId(id) {
    var h = 2166136261;
    for (var i = 0; i < id.length; i++) {
      h ^= id.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function normalizeRows(tiles) {
    if (typeof tiles === 'string') tiles = tiles.split('\n');
    if (!tiles || !tiles.length) return [];
    var out = [];
    for (var i = 0; i < tiles.length; i++) {
      var r = String(tiles[i]);
      // 头尾各允许一行/一列的留白：源码里写地图时会为了对齐缩进
      if (!r.length && (i === 0 || i === tiles.length - 1)) continue;
      out.push(r);
    }
    return out;
  }

  function isLetterAt(rows, ty, tx) {
    var r = rows[ty];
    if (!r || tx >= r.length) return false;
    var c = r.charAt(tx);
    return c >= 'A' && c <= 'Z';
  }

  function buildLegend(extra) {
    var out = {};
    var k;
    for (k in DEFAULT_LEGEND) out[k] = DEFAULT_LEGEND[k];
    for (var a = 0; a < 26; a++) {
      var L = String.fromCharCode(65 + a);
      out[L] = { solid: false, wall: false, region: L, name: '区域' + L };
    }
    if (extra) {
      for (k in extra) {
        if (!Object.prototype.hasOwnProperty.call(extra, k)) continue;
        var v = extra[k];
        out[k] = {
          solid: v.solid === true,
          wall: v.wall === true,
          region: v.region || (k >= 'A' && k <= 'Z' ? k : null),
          surface: v.surface || null,
          name: v.name || k
        };
      }
    }
    return out;
  }

  function roomCenter(room) { return { x: room.cx * T, y: room.cy * T }; }
  function tileCenter(tx, ty) { return { x: tx * T + T / 2, y: ty * T + T / 2 }; }

  /* at 的三种写法：
       [tx, ty]                    格坐标
       '标记名' / 'marker:标记名'    markers 里定义过的点
       { room: '门厅', dx, dy }      房间中心的像素偏移
     写错了返回 null 并报告 —— 道具悄悄消失比报错难查得多。

     'marker:' 这个前缀本来只属于剧情层（story.js 的 anchorOf），
     这里也认，是为了让剧本和地图数据能用同一种写法指向同一个点：
     剧本写 at:'marker:书桌'，地图写 at:'书桌'，指的是同一格。 */
  function resolvePoint(at, parsed, id, what, fallback) {
    if (at === undefined || at === null) {
      if (fallback) return { x: fallback.x, y: fallback.y };
      return null;
    }
    if (typeof at === 'string') {
      var name = at.indexOf('marker:') === 0 ? at.slice(7) : at;
      if (parsed.markers[name]) return { x: parsed.markers[name].x, y: parsed.markers[name].y };
      report(id + '：' + what + ' 引用了不存在的标记 "' + name + '"');
      return null;
    }
    // Array.isArray also accepts arrays crossing a VM/iframe realm boundary.
    if (Array.isArray(at)) {
      if (at.length < 2) { report(id + '：' + what + ' 的坐标要写成 [x, y]'); return null; }
      return tileCenter(at[0], at[1]);
    }
    if (typeof at === 'object') {
      if (at.room !== undefined) {
        var room = parsed.roomByName[at.room];
        if (!room && typeof at.room === 'number') room = parsed.rooms[at.room];
        if (!room) { report(id + '：' + what + ' 引用了不存在的房间 "' + at.room + '"'); return null; }
        return { x: room.cx * T + (at.dx || 0), y: room.cy * T + (at.dy || 0) };
      }
      if (at.x !== undefined) return { x: at.x, y: at.y || 0 };
    }
    report(id + '：' + what + ' 的写法无法识别（支持 [格x,格y] / "标记名" / {room,dx,dy}）');
    return null;
  }

  /* ============================================================
     实例化：解析结果 → 可游玩的 world 对象

     用 Object.create(World) 而不是复制一份代码：碰撞、视线、最近空格
     这些算法与"图是画的还是生成的"无关，只有数据不同。
     ============================================================ */
  function build(id) {
    var d = defs[id];
    if (!d) { report('build：没有名为 "' + id + '" 的地图'); return null; }

    var w = Object.create(G.World);
    w._mapDefinition = d; // 编辑器替换定义后，旧场景缓存不能覆盖新地图。
    w.mapId = id;
    w.mapName = d.name;
    w.handmade = true;
    w.floor = d.floor;
    w.seed = d.seed;
    w.W = d.W;
    w.H = d.H;
    w.pixelW = d.W * T;
    w.pixelH = d.H * T;
    w.gate = d.gate;
    w.next = d.next;
    w.label = d.label;
    w.showPortal = d.showExit;
    w.tint = d.tint;
    w.light = d.light;
    w.outdoors = d.outdoors;
    w.weather = d.weather;

    // 拷贝而不是共享：save/restore 之类的操作不该改到定义本身
    w.grid = new Uint8Array(d.grid);
    w.regionGrid = new Uint8Array(d.regionGrid);
    w.terrainGrid = new Uint8Array(d.terrainGrid);
    w.rooms = [];
    for (var i = 0; i < d.rooms.length; i++) {
      var r = d.rooms[i];
      w.rooms.push({ key: r.key, name: r.name, x: r.x, y: r.y, w: r.w, h: r.h, cx: r.cx, cy: r.cy, index: r.index });
    }
    w.markers = {};
    for (var mk in d.markers) {
      if (Object.prototype.hasOwnProperty.call(d.markers, mk)) {
        w.markers[mk] = { x: d.markers[mk].x, y: d.markers[mk].y };
      }
    }

    // 道具要按实例持有（渲染层会写 open/lit 这类瞬时状态）
    w.props = [];
    for (i = 0; i < d.props.length; i++) {
      var p = d.props[i];
      w.props.push({
        kind: p.kind, x: p.x, y: p.y, tw: p.tw, th: p.th, rot: p.rot,
        h: p.h, color: p.color, solid: p.solid, solidIf: p.solidIf, doorway: p.doorway,
        doorStyle: p.doorStyle, doorSwing: p.doorSwing,
        houseStyle: p.houseStyle, houseEntrance: p.houseEntrance,
        label: p.label, lit: p.lit, litIf: p.litIf, pad: p.pad, breakable: p.breakable,
        chestStyle: p.chestStyle, emptyIf: p.emptyIf, chestEmpty: p.chestEmpty,
        open: p.open
      });
    }
    w.spawnDefs = d.spawns.slice();
    w.spawn = { x: d.spawn.x, y: d.spawn.y };
    w.portal = { x: d.portal.x, y: d.portal.y };
    w.enter = { x: d.enter.x, y: d.enter.y };

    w.blocks = [];
    refreshBlocks(w);

    w.decor = [];
    scatter(w, d);
    return w;
  }

  /* 道具的挡路状态由剧情变量决定，所以不能只在 build 时算一次。
     refreshBlocks 会被 game.js 在 flags 变化后调用（G.Story.onChange）。 */
  function refreshBlocks(w) {
    if (!w || !w.props) return w;
    w.blocks.length = 0;
    var t = 0;
    for (var i = 0; i < w.props.length; i++) {
      var p = w.props[i];
      if (G.Chests) G.Chests.sync(p);
      if (p.litIf && G.Story) p.lit = G.Story.test(p.litIf);
      p.solidNow = propSolid(p);
      if (!p.solidNow) continue;
      var hw = p.tw * T / 2 - p.pad;
      var hh = p.th * T / 2 - p.pad;
      if (hw < 2) hw = 2;
      if (hh < 2) hh = 2;
      w.blocks.push({ x0: p.x - hw, y0: p.y - hh, x1: p.x + hw, y1: p.y + hh, prop: p });
      t++;
    }
    w.blockCount = t;
    return w;
  }

  function propSolid(p) {
    if (p.broken) return false;
    if (!p.solid) return false;
    if (!p.solidIf) return true;
    // 条件挡路复用剧情层的表达式求值器：不引入第二套迷你语言
    if (G.Story && G.Story.test) return !!G.Story.test(p.solidIf);
    return true;
  }

  /* 地面装饰：按格确定性地撒，同一张图每次进来位置一样 */
  function scatter(w, d) {
    var rnd = G.mulberry32((d.seed ^ 0x9e3779b9) >>> 0);
    var want = Math.round(w.W * w.H * 0.055 * cfg.density);
    var guard = want * 12;
    var placed = 0;
    while (placed < want && guard-- > 0) {
      var tx = Math.floor(rnd() * w.W);
      var ty = Math.floor(rnd() * w.H);
      if (w.isBlocked(tx, ty)) continue;
      w.decor.push({
        x: tx * T + rnd() * T,
        y: ty * T + rnd() * T,
        r: 1.4 + rnd() * 3.4,
        a: 0.05 + rnd() * 0.12,
        kind: rnd() < 0.7 ? 'moss' : 'crack'
      });
      placed++;
    }
  }

  /* 定义期（build 之前）用的实心判断：这时还没有 world 对象，
     只有解析结果里的 grid，所以不能借用 World.prototype.isBlocked。 */
  function isSolidPx(d, x, y) {
    var tx = Math.floor(x / T), ty = Math.floor(y / T);
    if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return true;
    return d.grid[ty * d.W + tx] !== 0;
  }

  /* ============================================================
     对外
     ============================================================ */
  var Map = {
    define: define,
    source: function (id) { return sources[id] ? JSON.parse(JSON.stringify(sources[id])) : null; },
    validate: function (id, def) {
      var saved = [defs, sources, order, errors];
      defs = {}; sources = {}; order = []; errors = [];
      try { define(id, def); return errors.slice(); }
      finally { defs = saved[0]; sources = saved[1]; order = saved[2]; errors = saved[3]; }
    },
    replace: function (id, def) {
      var issues = Map.validate(id, def);
      if (issues.length) throw new Error(issues.join('；'));
      return define(id, def, true);
    },
    build: build,
    get: function (id) { return defs[id] || null; },
    has: function (id) { return !!defs[id]; },
    all: function () { var o = []; for (var i = 0; i < order.length; i++) o.push(defs[order[i]]); return o; },
    ids: function () { return order.slice(); },
    clear: function () { defs = {}; sources = {}; order = []; errors.length = 0; },
    errors: function () { return errors.slice(); },
    clearErrors: function () { errors.length = 0; },
    refreshBlocks: refreshBlocks,
    entry: function () { return cfg.entry; },
    config: function (o) {
      if (!o) return { entry: cfg.entry, density: cfg.density };
      if (o.entry !== undefined) cfg.entry = o.entry;
      if (o.density !== undefined) cfg.density = o.density;
      return { entry: cfg.entry, density: cfg.density };
    },
    TILE: T,

    /* ============================================================
       自检：不依赖 DOM、不依赖窗口，可在任何环境里跑（selftest 页、控制台）。
       用一张 9x7 的小图覆盖：解析 / 区域包围盒 / 标记 / 道具 / 条件障碍 /
       命名锚点 / 越界容错。跑完把定义表还原，不污染真实地图。
       ============================================================ */
    selfTest: function () {
      var out = [];
      function ok(name, pass, detail) { out.push({ name: name, pass: !!pass, detail: detail || '' }); }

      var keepDefs = defs, keepOrder = order, keepErrors = errors, keepCfg = cfg, keepSources = sources;
      defs = {}; sources = {}; order = []; errors = []; cfg = { entry: null, density: 0.9 };

      var TILE = T;
      var d = define('t.map', {
        name: '测试图',
        seed: 5,
        light: 0.8,
        tint: [1, 0.9, 0.8],
        tiles: [
          '#########',
          '#AA.#BB.#',
          '#AA.#BB.#',
          '#...#####',
          '#.AA..#.#',
          '#.CC..#.#',
          '#########'
        ],
        rooms: { A: '大厅', B: '侧室', C: '储藏' },
        markers: { 门口: [1, 4] },
        props: [
          { kind: 'crate', at: [2, 1] },
          { kind: 'door', at: '门口', solidIf: '!钥匙' },
          { kind: 'blood', at: [3, 5], solid: false }
        ],
        spawns: [{ kind: 'slime', at: '门口', cond: '有敌人' }],
        next: 't.map2'
      });
      /* d 是"图纸"：房间名表、标记表、道具表这些解析结果都在它上面。
         m 才是"能玩的世界"：isWall / isBlocked / blocks / resolveCircle 只在它上面。
         这两层分开是有意的 —— 图纸只解析一次，世界每次进场重建。 */
      var m = build('t.map');

      ok('能定义并解析地图', !!d, d ? d.W + 'x' + d.H : '解析失败');
      ok('没有报错', errors.length === 0, errors.join(' / '));
      ok('宽高由 tiles 推出', d && d.W === 9 && d.H === 7, d ? d.W + 'x' + d.H : '');

      /* --- 区域 --- */
      /* 这张测试图里 A 是故意断开的（第 3 行没有 A），所以它的包围盒会跨过那道缝隙：
         A 的格子在 (1,1)-(2,2) 和 (2,4)-(3,4)，包围盒是 x1..3 / y1..4。
         这不是 bug，而是"房间 = 包围盒"这条约定的直接后果 —— 自检把它钉住，
         免得以后有人改成"只算连通块"却不知道会动到什么。 */
      var a = d.roomByName['大厅'], b = d.roomByName['侧室'];
      ok('区域字母生成命名房间', !!a && !!b, a ? a.key + '/' + b.key : '');
      ok('区域名字可查', a && a.name === '大厅', a ? a.name : '');
      ok('房间包围盒覆盖该字母出现的所有格', a && a.x === 1 && a.y === 1 && a.w === 3 && a.h === 4,
        a ? [a.x, a.y, a.w, a.h].join(',') : '');
      ok('房间中心 = 包围盒中心（格）', a && a.cx === 2.5 && a.cy === 3, a ? a.cx + ',' + a.cy : '');
      ok('多个区域按字母排序', d.rooms.length === 3 && d.rooms[0].key === 'A' &&
        d.rooms[1].key === 'B' && d.rooms[2].key === 'C',
        d.rooms.map(function (r) { return r.key; }).join(''));

      /* --- 地块 --- */
      ok('"#" 既是墙也是实心', m.isWall(0, 0) && m.isBlocked(0, 0), 'grid=' + m.grid[0]);
      ok('"." 可通行', !m.isWall(1, 1) && !m.isBlocked(1, 1), 'grid=' + m.grid[1 * 9 + 1]);
      // 虚空：挡住路，但不画成墙 —— 手工地图的不规则轮廓靠它
      define('t.void', { tiles: ['#####', '#. .#', '#####'] });
      var vw = build('t.void');
      ok('" " 挡路但不是墙', !!vw && !vw.isWall(2, 1) && vw.isBlocked(2, 1),
        vw ? 'wall=' + vw.isWall(2, 1) + ' blocked=' + vw.isBlocked(2, 1) : '解析失败');

      /* --- 标记 --- */
      var mk = d.markers['门口'];
      ok('格坐标标记落在格中心', mk && mk.x === 1 * TILE + TILE / 2 && mk.y === 4 * TILE + TILE / 2,
        mk ? mk.x + ',' + mk.y : '');
      ok('出生点回落到第一个房间中心', d.spawn && a &&
        Math.abs(d.spawn.x - a.cx * TILE) < 1e-6 && Math.abs(d.spawn.y - a.cy * TILE) < 1e-6,
        d.spawn ? d.spawn.x + ',' + d.spawn.y : '');

      /* --- 道具 --- */
      ok('道具被解析出来', d.props.length === 3, 'props=' + d.props.length);
      var door = null;
      for (var i = 0; i < d.props.length; i++) if (d.props[i].kind === 'door') door = d.props[i];
      ok('道具可以按标记名定位', !!door && door.x === mk.x && door.y === mk.y);
      ok('贴地道具不挡路', d.props[2].solid === false);

      /* --- 条件障碍 --- */
      if (G.Story) G.Story.setFlag('钥匙', 0);   // 先保证是"锁着"的状态，否则下面第一句会随上一次的运行结果飘
      refreshBlocks(m);
      ok('默认挡路的道具进了障碍表', m.blocks.length === 2, 'blocks=' + m.blocks.length);

      var wdoor = null;
      for (i = 0; i < m.props.length; i++) if (m.props[i].kind === 'door') wdoor = m.props[i];
      if (G.Story) {
        G.Story.setFlag('钥匙', 1);
        refreshBlocks(m);
        ok('条件不成立时障碍消失（门开了）', m.blocks.length === 1, 'blocks=' + m.blocks.length);
        ok('门自己知道已经开了', wdoor && wdoor.solidNow === false);
        G.Story.setFlag('钥匙', 0);
        refreshBlocks(m);
        ok('条件恢复后门又关上', m.blocks.length === 2 && wdoor && wdoor.solidNow === true);
      }

      /* --- 与 World 的接口兼容 --- */
      ok('拿到的是 World 的实例（碰撞等接口一致）',
        typeof m.resolveCircle === 'function' && typeof m.hasLineOfSight === 'function' &&
        typeof m.randomFloorInRoom === 'function' && typeof m.draw === 'function');
      // 圆心直接落在木箱中心：推出算法必须把它挪出去，否则玩家会卡死在家具里
      var crateX = 2 * TILE + 16, crateY = 1 * TILE + 16;
      ok('箱子确实挡在那个点上', m.blocksIn(crateX, crateY, 0));
      var res = m.resolveCircle(crateX, crateY, 11);
      ok('推出算法把圆心从箱子里挪了出来', !m.blocksIn(res.x, res.y, 1),
        Math.round(res.x) + ',' + Math.round(res.y));
      ok('挪出去之后也没有跑进墙里', !m.isBlocked(Math.floor(res.x / TILE), Math.floor(res.y / TILE)),
        Math.floor(res.x / TILE) + ',' + Math.floor(res.y / TILE));
      // 从箱子左右两侧对看：视线要被打断（远程敌人因此不能穿柜子射击）。
      // 特意横着打，因为竖着打会撞上北墙，那样测的是墙不是道具。
      ok('视线被道具挡住', m.hasLineOfSight(crateX - 40, crateY, crateX + 40, crateY) === false);
      ok('旁边没有遮挡时视线是通的', m.hasLineOfSight(1 * TILE + 16, 5 * TILE + 16, 4 * TILE + 16, 5 * TILE + 16));

      /* --- 容错 --- */
      var before = errors.length;
      define('t.bad', { tiles: ['##', '#', '###'] });
      ok('参差不齐的行会被报出来', errors.length > before, errors[errors.length - 1] || '');
      var nb = errors.length;
      define('t.bad2', { tiles: ['###', '#?#', '###'] });
      ok('未定义的字符会被报出来', errors.length > nb, errors[errors.length - 1] || '');
      var nb2 = errors.length;
      define('t.bad3', { tiles: ['###', '#.#', '###'], props: [{ kind: 'crate', at: '不存在的标记' }] });
      ok('悬空的标记引用会被报出来', errors.length > nb2, errors[errors.length - 1] || '');
      ok('build 不存在的 id 返回 null 而且不抛异常', build('根本没有这张图') === null);

      /* --- 命名锚点（story.js 那一侧） --- */
      if (G.Story && G.Story.anchor) {
        var an = G.Story.anchor({ room: '大厅' }, m);
        ok('剧情可以按房间名定位', an && a && Math.abs(an.x - a.cx * TILE) < 1e-6, an ? an.x + '' : 'null');
        var am = G.Story.anchor('marker:门口', m);
        ok('剧情可以按标记名定位', am && am.x === mk.x, am ? am.x + '' : 'null');
        ok('邻居不是 marker 的写法会被认出来', G.Story.anchor('marker:不存在', m) === null);
      } else {
        ok('（跳过）剧情层未加载，命名锚点未测', true);
      }

      defs = keepDefs; sources = keepSources; order = keepOrder; errors = keepErrors; cfg = keepCfg;
      var pass = 0;
      for (var q = 0; q < out.length; q++) if (out[q].pass) pass++;
      return { total: out.length, pass: pass, cases: out };
    }
  };

  G.Map = Map;
})(window);
