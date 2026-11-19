/* ============================================================
   lights.js —— 真实光影：点光源 + 遮挡阴影
   ------------------------------------------------------------
   改造前的"光"是画上去的：墙上挂一支火把，就在它周围补几个加法混合的
   广告牌当光晕，再往地上贴一块暖色方片，假装"照到地上了"。看着像有光，
   但地砖自己并不知道自己被照亮了 —— 离火把两格和离火把十格的地砖，
   颜色一模一样；墙也不会因为旁边有火而变暖；背光的那半间房和迎光的
   那半间房一样亮。这些都是"贴上去"的死角。

   这一层把光变成真的：
     · 每个光源有位置、颜色、半径；
     · 每个面按自己的法线和到光源的距离算受光（朗伯 + 距离衰减）；
     · 中间的墙和会走动的实体都会把光挡住，于是地上和墙上出现真正的阴影。

   四条设计取舍：
     1) 逐面着色，不做逐像素光照。内部缓冲只有 320x180，逐像素意味着
        每帧五万多次光照累乘 —— 在 JS 里是十几毫秒的量级，60fps 直接
        就没了。逐面和现有的平面着色是同一个粒度，观感是自洽的。
     2) 遮挡是格与格之间的是非题，不是面的几何题。墙按格存在，格子里
        没有半堵墙，所以"这条线挡没挡住"可以按采样格缓存：同一格里几十
        个面只算一次。这是整套东西能跑进预算的关键。
     3) 静态光源的遮挡在换层时烘焙一次（每层几毫秒），之后每帧只是查表。
        只有跟着玩家走的灯（提灯、子弹、符文）才每帧重算。
     4) 采样点沿法线挪出去两格像素再落格。墙面正好压在两格的缝上，
        拿面心所在的格去查，会问到"墙里面"那一格，于是每一面墙都把自己
        挡得死死的，全场景只剩环境光。
     5) 实体不进格子可见性表。它们每帧都在动，写进表就得把附近所有静态光
        重烘焙一遍；改成着色时按面做"线段 vs 竖直圆柱"测试，静态火把也能
        实时投影，代价只是每个受光面几次乘加，且阴影边缘能落在半格砖上。
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G) return;
  var T = G.TILE;

  /* ---------------- 光照模型 ----------------
     环境光是冷色的：地牢的"暗"不是没有颜色，是偏青蓝。
     点光源（火把、立灯）是暖橙的。一冷一暖，光斑才有"亮起来"的感觉；
     两边都用中性色的话，加多少灯都只是整张画面统一变亮。
     蓝色的那点偏移是照旧例留的：早期没有点光源时，暗面全靠它才不发灰。 */
  /* 环境光压到 0.185：地牢的"亮"必须由灯提供，不能由环境光垫出来。
     底光太高时，火把只是"更亮的一块"，关掉灯画面仍然读得清 —— 那就不恐怖了。
     颜色继续偏青蓝：暗部带冷色，和暖橙的火光形成互补，暗处才不是一片脏灰。 */
  var AMB = 0.185;
  var AMB_R = 0.78, AMB_G = 0.92, AMB_B = 1.42;
  var DIR = 0.16;                                  // 方向光只留一成六，仅用于交代体积
  var DIR_R = 0.98, DIR_G = 1.00, DIR_B = 1.10;

  /* ---------------- 「离玩家越远越黑」----------------
     这是这一版氛围的核心：世界不是整体变暗，而是围绕玩家衰减。
     环境光和远处火把都乘这个系数，于是玩家身边是唯一稳定的亮区，
     往外逐级沉进黑里。

     两段式而不是一条直线：
       内圈 GLOOM_IN 完全不压 —— 玩家和贴身的敌人保持清晰，战斗读得懂；
       外圈用 smoothstep 过渡到 GLOOM_MIN。smoothstep 两端导数为 0，
       所以"开始变暗"和"完全变黑"两个位置都没有可见的折线，
       不会出现一圈生硬的明暗环。
     GLOOM_MIN 不取 0：全黑会让远处的墙和敌人彻底消失，玩家不知道
     前面有没有路。留 5% 只是"这里有东西"的轮廓提示，不再提供可辨识度。
     数值口径（世界单位 = 像素，TILE = 32）：
       · 0…144px（4.5 格）：完全清晰，不施加黑暗系数；
       · 144…208px（4.5…6.5 格）：smoothstep 快速渐隐，边界两端斜率为 0，
         不会在地面上出现一圈硬切；
       · ≥208px：固定 0.05，即只剩 5% 亮度，接近全黑但不是纯黑。
     这是一条"近处清晰、短距离内骤降、之后近零"的曲线：
     它保留 smoothstep 的连续导数，却在观感上接近边界骤降。 */
  var GLOOM_IN = 144;
  var GLOOM_OUT = 208;
  var GLOOM_MIN = 0.05;

  /* 静态火把的亮度系数：光源仍在，但不再像改造前那样一屋子通亮。
     它们是"远处的参照物"，不是照明手段 —— 照明是玩家自己提着的。 */
  var TORCH_SCALE = 0.62;

  var gloomX = 0, gloomY = 0, gloomOn = false;

  /* 玩家提灯的当前状态。影子要按"光从哪来"投影，渲染器读这几个值；
     直接读 active[] 表去找那盏 dyn 光源也行，但那要遍历一遍，
     而它每帧只改一次，存下来更直接。 */
  var playerLampX = 0, playerLampY = 0, playerLampZ = 0, playerLampR = 0;

  var MAX_STATIC = 192;   // 一张图上静态光源的上限：每条都要一张可见性表
  var MAX_ACTIVE = 64;    // 一帧参与着色的上限。超出的丢掉 —— 光照暗处先糊
  var CULL = 620;         // 离镜头注视点这么远的光源不参与（见 frame 的注释）

  /* 光源表。静态的每层重建一次，动态的每帧重建。 */
  var statics = [];
  /* 必须预先开好容量：pushDyn 和 preview 都是拿 active.length 当上限判的，
     空数组一上来就"已经满了"，跟着玩家走的那几盏灯一盏都进不来
     （表现是：提灯、子弹、符文全都不发光，场面看着还挺正常）。 */
  var active = new Array(MAX_ACTIVE + 40);
  var activeN = 0;
  var builtStamp = null;
  var curWorld = null;
  /* 对外那个对象（下面才建）。每帧刷新的几个系数直接写在它身上 ——
     渲染器的 shadeCol 读的就是这些字段（见 render3d.js）：
     写成模块变量、再在对象字面量里列一遍的话，那一遍是**取值快照**，
     之后 frame 里怎么改都传不出去（环境光会一直停在 0.86/0.96/1.32，
     也就是"忘了乘 0.30"的亮度，整张画面泛白）。 */
  var api = null;

  /* 动态光源的可见性表从池子里取：一张图最多同时亮着十几盏，
     池子够大就行，不必每帧 new 一批 Uint8Array 出来喂 GC。 */
  var pool = [];
  var poolUsed = 0;

  /* 格 → 光源索引的桶（链表，头插）。逐面着色时，一个面只关心
     自己那一格附近有几盏灯，通常 0~3 盏；靠它把 O(光源数) 压下来。 */
  var cellHead = null;
  var cellNext = null;
  var cellLight = null;
  var cellN = 0;

  /* accum 的输出。模块级而不是返回值：它在一个面的最内层被调用，
     每帧几千次，返回对象就是每帧几千次分配。 */
  var outR = 0, outG = 0, outB = 0;

  /* 会挡光的实体（玩家 / 敌人）。每帧从 game 里重新收集，
     不写进 world.grid，也不碰静态光的可见性表 —— 实体一走动，
     写进表就要把附近所有光源重烘焙；按面做线段测试没有这个问题。 */
  var blockerPool = [];
  var blockerN = 0;

  /* ---------------- 工具 ---------------- */
  /* 火光抖动。render3d 画火焰时用的是同一条公式 —— 光斑和火苗必须
     同一个相位，否则会看出来"火在跳，地上的光不跳"。 */
  function flicker(ph, time) {
    return Math.sin(time * 7.3 + ph * 12.4) * 0.5 + Math.sin(time * 11.7 + ph * 5.1) * 0.3;
  }

  /* 黑暗系数：1 = 不受影响，GLOOM_MIN = 最暗。
     逐面求值（每个面一次开方），开销和已有的距离衰减同量级；
     返回值直接乘在最终颜色上，所以亮处的差值被一起压掉，
     不会出现"暗部还能靠环境光看清"的破功。 */
  function gloomAt(wx, wy) {
    if (!gloomOn) return 1;
    var dx = wx - gloomX, dy = wy - gloomY;
    var d2 = dx * dx + dy * dy;
    var r2 = GLOOM_IN * GLOOM_IN;
    if (d2 <= r2) return 1;
    var t = (Math.sqrt(d2) - GLOOM_IN) / (GLOOM_OUT - GLOOM_IN);
    if (t >= 1) return GLOOM_MIN;
    // smoothstep：两端斜率为 0，明暗交界处不会出现一圈硬边
    t = t * t * (3 - 2 * t);
    return 1 - (1 - GLOOM_MIN) * t;
  }

  /* ------------------------------------------------------------
     可见性：从 (x0,y0) 到格 (gx,gy) 中心的这条线上有没有实心墙
     ------------------------------------------------------------
     用走格法（沿射线逐格前进），不是按步长采样。采样的步长一旦大于
     障碍物的厚度，射线会从墙角上"擦"过去 —— 墙体阴影上于是出现
     一条条漏光的缝。逐格走是精确的：射线穿过哪些格，就是哪些格。

     起点格和终点格自己不算遮挡：
       · 火把是嵌在墙格里的（离墙面 2.5 单位），起点格是墙；
       · 墙顶面的采样点也在墙格里，终点格是墙。
     两头都不排除的话，火把会把自己挡掉，墙顶永远收不到光。 */
  function rayClear(world, x0, y0, gx, gy) {
    var tx = Math.floor(x0 / T), ty = Math.floor(y0 / T);
    if (tx === gx && ty === gy) return true;

    var cx = gx * T + T * 0.5, cy = gy * T + T * 0.5;
    var dx = cx - x0, dy = cy - y0;
    var adx = dx < 0 ? -dx : dx, ady = dy < 0 ? -dy : dy;
    var sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
    // 走满一格所需的参数增量，以及到第一条格线的参数
    var ddx = adx > 1e-6 ? T / adx : Infinity;
    var ddy = ady > 1e-6 ? T / ady : Infinity;
    var tmx = adx > 1e-6 ? (sx > 0 ? (tx + 1) * T - x0 : x0 - tx * T) / adx : Infinity;
    var tmy = ady > 1e-6 ? (sy > 0 ? (ty + 1) * T - y0 : y0 - ty * T) / ady : Infinity;

    var guard = 0;
    while (guard++ < 512) {
      if (tmx < tmy) { tmx += ddx; tx += sx; }
      else { tmy += ddy; ty += sy; }
      if (tx === gx && ty === gy) return true;   // 到终点了，终点格不判
      if (world.isWall(tx, ty)) return false;
    }
    return true;
  }

  /* 半径内的格逐个求可见性。装的表按格索引，帧内所有面共用。 */
  function bake(world, L, clear) {
    var w = world.W, h = world.H, vis = L.vis, R = L.R;
    if (clear) vis.fill(0);
    var x0 = Math.max(0, Math.floor((L.x - R) / T));
    var x1 = Math.min(w - 1, Math.floor((L.x + R) / T));
    var y0 = Math.max(0, Math.floor((L.y - R) / T));
    var y1 = Math.min(h - 1, Math.floor((L.y + R) / T));
    for (var ty = y0; ty <= y1; ty++) {
      for (var tx = x0; tx <= x1; tx++) {
        var dx = tx * T + T * 0.5 - L.x, dy = ty * T + T * 0.5 - L.y;
        if (dx * dx + dy * dy > R * R) continue;   // 只算射程内的格
        vis[ty * w + tx] = rayClear(world, L.x, L.y, tx, ty) ? 1 : 0;
      }
    }
  }

  function makeLight(e) {
    return {
      x: e.x, y: e.y, z: e.z,
      r: e.r === undefined ? 1 : e.r,
      g: e.g === undefined ? 1 : e.g,
      b: e.b === undefined ? 1 : e.b,
      R: e.R, k: e.k === undefined ? 1 : e.k, kf: e.k === undefined ? 1 : e.k,
      ph: e.ph || 0, dyn: !!e.dyn, vis: null,
      /* 灯的主人。玩家提灯挂在玩家头顶，不能把自己当成遮挡物。 */
      owner: e.owner || null
    };
  }

  function poolArray(n) {
    if (poolUsed >= pool.length) pool.push(new Uint8Array(n));
    var a = pool[poolUsed++];
    if (a.length < n) { a = new Uint8Array(n); pool[poolUsed - 1] = a; }
    return a;
  }

  /* 动态光源（提灯、子弹、符文）每帧重算遮挡：它们的位置在动，
     上帧的表这帧就不成立了。射程内的格只有几百个，一帧几毫秒的分之一。 */
  function commit(world) {
    poolUsed = 0;
    for (var i = 0; i < activeN; i++) {
      var L = active[i];
      if (!L.dyn) continue;
      L.vis = poolArray(world.W * world.H);
      bake(world, L, true);
    }
    buildCells(world);
  }

  /* ------------------------------------------------------------
     格 → 光源桶
     ------------------------------------------------------------
     一个面通常只被脚下那盏灯照到，但"哪几盏灯能照到这一格"要算一次
     才知道。按格建桶之后，逐面着色退化成"取这一格的链表，走两三个"。 */
  function buildCells(world) {
    var n = world.W * world.H;
    if (!cellHead || cellHead.length < n) {
      cellHead = new Int32Array(n);
      cellNext = new Int32Array(MAX_ACTIVE * 320);   // 够放下所有光源的射程格
      cellLight = new Int32Array(MAX_ACTIVE * 320);
    }
    cellHead.fill(-1, 0, n);
    cellN = 0;
    var cap = cellNext.length;

    for (var i = 0; i < activeN; i++) {
      var L = active[i], R = L.R;
      var x0 = Math.max(0, Math.floor((L.x - R) / T));
      var x1 = Math.min(world.W - 1, Math.floor((L.x + R) / T));
      var y0 = Math.max(0, Math.floor((L.y - R) / T));
      var y1 = Math.min(world.H - 1, Math.floor((L.y + R) / T));
      for (var ty = y0; ty <= y1; ty++) {
        for (var tx = x0; tx <= x1; tx++) {
          var dx = tx * T + T * 0.5 - L.x, dy = ty * T + T * 0.5 - L.y;
          if (dx * dx + dy * dy > R * R) continue;
          if (cellN >= cap) continue;               // 桶满了就少几盏，不影响正确性
          var c = ty * world.W + tx;
          cellNext[cellN] = cellHead[c];
          cellLight[cellN] = i;
          cellHead[c] = cellN;
          cellN++;
        }
      }
    }
  }

  /* ------------------------------------------------------------
     实体遮挡
     ------------------------------------------------------------
     把角色近似成一根竖直圆柱：只要光线在圆柱半径内穿过，而且穿过时的
     高度低于圆柱顶，就判定被挡。用最近点而不是入射点算高度，误差不到
     一个像素的投影长度，但省掉一次开方 —— accum 每帧要跑几万次。

     三条跳过规则：
       · 灯的主人：玩家提灯就在玩家头顶，不跳过的话玩家会把自己整个罩黑；
       · 目标面自己所在的实体：否则实体的正面会被自己的圆柱挡住；
       · 实体已经站在光源里：光源被身体包住时直接按高度判断，不再算投影。 */
  function addBlocker(x, y, r, top, owner, max) {
    var b = blockerPool[blockerN];
    if (!b) { b = {}; blockerPool[blockerN] = b; }
    b.x = x; b.y = y; b.r = r;
    b.top = top === undefined ? 30 : top;
    b.owner = owner || null;
    /* 影子最远投这么远。人比火把高的时候，几何上影子会一路铺到光照半径，
       整间屋子都会黑掉；截到五格左右，既读得出方向，也留得住可玩性。 */
    b.max = max === undefined ? 160 : max;
    blockerN++;
  }

  function enemyTop(e) {
    if (e.type === 'slime') return 24;      // 软泥挤压后最高约 24
    if (e.type === 'crawler') return 18;    // 背甲 + 抬起的头
    return 40;                              // shooter 悬浮体
  }

  function collectBlockers(game) {
    blockerN = 0;
    var p = game.player;
    if (p) addBlocker(p.x, p.y, p.r * 0.95, 38, p);
    var list = game.enemies;
    if (list) {
      for (var i = 0; i < list.length; i++) {
        var e = list[i];
        if (e.alive === false) continue;
        addBlocker(e.x, e.y, e.r * 0.92, enemyTop(e), e);
      }
    }
  }

  function blockedByBlocker(L, wx, wy, wz) {
    if (!blockerN) return false;
    var dx = wx - L.x, dy = wy - L.y;
    var len2 = dx * dx + dy * dy;
    if (len2 < 1e-4) return false;
    for (var i = 0; i < blockerN; i++) {
      var b = blockerPool[i];
      if (L.owner && b.owner === L.owner) continue;
      var fx = wx - b.x, fy = wy - b.y;
      if (fx * fx + fy * fy <= b.r * b.r) continue;   // 面就在这个实体上
      var lx = L.x - b.x, ly = L.y - b.y;
      if (lx * lx + ly * ly <= b.r * b.r) {           // 光源被实体包住
        if (L.z <= b.top) return true;
        continue;
      }
      var t = (lx * -dx + ly * -dy) / len2;
      if (t <= 0 || t >= 1) continue;
      var px = L.x + dx * t, py = L.y + dy * t;
      var ex = b.x - px, ey = b.y - py;
      if (ex * ex + ey * ey > b.r * b.r) continue;
      var z = L.z + (wz - L.z) * t;
      if (z > b.top) continue;
      var back = 1 - t;                         // 离实体越远，影子越淡出
      if (back * back * len2 <= b.max * b.max) return true;
    }
    return false;
  }

  /* ------------------------------------------------------------
     逐面累加
     ------------------------------------------------------------ */
  function accum(wx, wy, wz, nx, ny, nz) {
    outR = 0; outG = 0; outB = 0;
    if (!activeN || !curWorld) return;

    // 沿法线挪出去再落格：墙面正好压在两格的缝上（见文件头第 4 条）
    var tx = Math.floor((wx + nx * 2) / T);
    var ty = Math.floor((wy + ny * 2) / T);
    if (tx < 0 || ty < 0 || tx >= curWorld.W || ty >= curWorld.H) return;

    var c = ty * curWorld.W + tx;
    for (var e = cellHead[c]; e >= 0; e = cellNext[e]) {
      var L = active[cellLight[e]];
      if (!L.vis[c]) continue;                     // 被墙挡住

      var dx = L.x - wx, dy = L.y - wy, dz = L.z - wz;
      var d2 = dx * dx + dy * dy + dz * dz;
      var R = L.R;
      if (d2 >= R * R) continue;

      var ndl = nx * dx + ny * dy + nz * dz;
      if (ndl <= 0) continue;                      // 背光的面对这盏灯不感光

      /* 墙的阴影已经由格子表挡掉了；这里补上会走动的实体。
         放在 ndl 之后：背光面本来就不收光，不必再算一次圆柱。 */
      if (blockerN && blockedByBlocker(L, wx, wy, wz)) continue;

      var d = d2 > 1 ? Math.sqrt(d2) : 1;
      /* 衰减：(1-q²)²。q=0.5 时还剩 0.56、q=0.8 时剩 0.13。
         不用 1/d²：那是一条近处过曝、中段陡掉、远处几乎不动的高曲线，
         火把周围会烤成一片白，两格之外又什么都不剩。平方衰减再乘一个
         射程窗口，近处留得住细节，边界也没有硬边。 */
      var q = d / R;
      var att = 1 - q * q;
      att *= att;

      var k = L.kf * att * (ndl / d);
      outR += L.r * k; outG += L.g * k; outB += L.b * k;
    }
  }

  /* ------------------------------------------------------------
     每帧：收集光源 → 筛选 → 烘焙 → 建桶
     ------------------------------------------------------------ */
  /* 换图了就重烘焙。判据不能只看对象身份：程序化地牢是一个只管原地重写的
     单例（World.generate 返回 this），换层之后拿到的还是同一个对象，
     只看身份的话第二层会一直用着第一层的光源表 —— 火把全在上一层的墙上。
     seed + floor + 尺寸 合起来唯一确定一张程序化地图，而手工地图每次 build
     都是新对象，身份这一关就会先判出来。 */
  function stamp(world) {
    return world.seed + ':' + world.floor + ':' + world.W + 'x' + world.H;
  }

  function frame(game, camX, camY) {
    collectBlockers(game);
    var world = game.world;
    if (!world || !world.grid) {
      api.enabled = false; activeN = 0; builtStamp = null;
      gloomOn = false; playerLampR = 0;
      return 0;
    }
    var ss = stamp(world);
    if (world !== curWorld || ss !== builtStamp) build(world);
    api.enabled = true;      // 只在关卡里为 true；菜单场景走渲染器里那条旧的假光
    curWorld = world;

    var mul = (world.light === null || world.light === undefined) ? 1 : world.light;
    api.ambR = AMB * mul * AMB_R;
    api.ambG = AMB * mul * AMB_G;
    api.ambB = AMB * mul * AMB_B;
    api.dirK = DIR; api.dirR = DIR_R; api.dirG = DIR_G; api.dirB = DIR_B;

    var time = game.time || 0;
    var i, L, dx, dy;

    /* 视野里的静态光源。只做粗筛，不按"弹幕里那个梯形"精算 ——
       一帧要判的是几十盏灯，多算的那点距离比不上精算的代码量。
       半径也要算进去：灯本身在视野外、光却照进来的情况是常事。 */
    activeN = 0;
    for (i = 0; i < statics.length; i++) {
      L = statics[i];
      dx = L.x - camX; dy = L.y - camY;
      var reach = CULL + L.R;
      if (dx * dx + dy * dy > reach * reach) continue;
      // 火把每帧的亮度：整体压暗，抖动幅度反而加大 ——
      // 亮度低的时候人眼对闪烁更敏感，这一点抖动就是不安感的来源
      L.kf = L.k * TORCH_SCALE * (1 + 0.24 * flicker(L.ph, time));
      if (activeN < MAX_ACTIVE) active[activeN++] = L;
    }

    // ---- 玩家提灯 ----
    /* 灯吊在头顶而不是抱在怀里：光源落在身体内部的话，角色朝外的面
       法线全都背着它，人会是一团黑；吊高一截，顶面和肩才会亮起来，
       地上也会有一圈跟着人走的圆光斑。 */
    var p = game.player;
    if (p) {
      /* 提灯是这一版唯一的主光源：半径给到 240，正好覆盖 GLOOM_IN 内圈
         再多一点，两者叠起来才有"光在手里、外面全是黑"的层次。
         高度从 34 降到 30 —— 灯越低，敌人投在校色地面上的影子越长，
         玩家能从影子的方向和长度提前读出"有什么东西靠过来了"。
         亮度带一点慢呼吸（0.19Hz），不是火把那种抖动：提灯是提着的，
         随脚步轻轻晃，节奏更慢，反而更让人不安。 */
      var breath = 1 + 0.055 * Math.sin(time * 1.9) + 0.02 * Math.sin(time * 4.7);
      var lampZ = 30 + (p.z || 0);
      pushDyn(p.x, p.y, lampZ, 1.00, 0.72, 0.36, 240, 0.92 * breath, p);

      gloomX = p.x; gloomY = p.y;
      gloomOn = true;
      playerLampX = p.x; playerLampY = p.y; playerLampZ = lampZ;
      playerLampR = 240 * (0.96 + 0.04 * breath);
    } else {
      gloomOn = false;
      playerLampX = playerLampY = playerLampZ = 0;
      playerLampR = 0;
    }

    // ---- 子弹 ----
    var bl = game.bullets;
    if (bl) {
      for (i = 0; i < bl.length; i++) {
        pushDyn(bl[i].x, bl[i].y, 13, 0.72, 0.62, 1.00, 105, 0.55);
      }
    }

    // ---- 拾取物：金币和心在暗处自己发一点光，玩家才看得见地上有东西 ----
    var pk = game.pickups;
    if (pk) {
      for (i = 0; i < pk.length; i++) {
        if (pk[i].type === 'coin') pushDyn(pk[i].x, pk[i].y, 8, 1.00, 0.84, 0.42, 74, 0.30);
        else pushDyn(pk[i].x, pk[i].y, 10, 1.00, 0.36, 0.42, 74, 0.26);
      }
    }

    // ---- 传送门 ----
    var po = world.portal;
    if (po && world.showPortal !== false) {
      var pulse = Math.sin(time * 2.4) * 0.5 + 0.5;
      pushDyn(po.x, po.y, 16, 0.34, 0.98, 0.86, 200,
        (game.portalReady ? 0.85 : 0.45) + pulse * 0.12);
    }

    // ---- 剧情符文 ----
    if (G.Story && G.Story.markers) {
      var marks = G.Story.markers(game);
      for (i = 0; i < marks.length; i++) {
        pushDyn(marks[i].x, marks[i].y, 28, 0.64, 0.50, 1.00, 130, marks[i].near ? 0.62 : 0.42);
      }
    }

    commit(world);
    return activeN;
  }

  function pushDyn(x, y, z, r, g, b, R, k, owner) {
    if (activeN >= active.length) return;
    active[activeN++] = makeLight({
      x: x, y: y, z: z, r: r, g: g, b: b, R: R, k: k, dyn: true, owner: owner
    });
  }

  /* ------------------------------------------------------------
     静态光源：每层收集一次
     ------------------------------------------------------------ */
  function build(world) {
    statics.length = 0;
    poolUsed = 0;
    var src = (G.Render3D && G.Render3D.emitters) ? G.Render3D.emitters(world) : [];
    var n = world.W * world.H;
    for (var i = 0; i < src.length && statics.length < MAX_STATIC; i++) {
      var L = makeLight(src[i]);
      L.vis = new Uint8Array(n);
      bake(world, L, false);
      statics.push(L);
    }
    builtStamp = stamp(world);
    curWorld = world;
    return statics.length;
  }

  /* 工具 / 测试入口：不经过世界收集，直接指定一组光源装进着色管线。
     和 frame() 共用 commit()，所以量到的就是运行时那一套。 */
  function preview(world, list, blockList) {
    curWorld = world;
    api.enabled = !!world;
    /* 预览/单测没有"玩家"，黑暗梯度必须关掉：
       否则所有用例都会额外乘一个位置未知的系数，测出来的
       是两件事的乘积，出问题也定位不到是哪一件。 */
    gloomOn = false;
    /* 预览默认从"没有实体"开始；测试要验实体阴影时再显式传第三段。
       不这样做的话，上一次 frame() 留下的玩家/敌人会污染后续的 preview。 */
    blockerN = 0;
    if (blockList) {
      for (var bi = 0; bi < blockList.length; bi++) {
        var bb = blockList[bi];
        addBlocker(bb.x, bb.y, bb.r, bb.top, bb.owner, bb.max);
      }
    }
    var mul = (world && world.light !== null && world.light !== undefined) ? world.light : 1;
    api.ambR = AMB * mul * AMB_R;
    api.ambG = AMB * mul * AMB_G;
    api.ambB = AMB * mul * AMB_B;
    api.dirK = DIR; api.dirR = DIR_R; api.dirG = DIR_G; api.dirB = DIR_B;
    activeN = 0;
    var n = world ? world.W * world.H : 1;
    for (var i = 0; i < list.length && activeN < active.length; i++) {
      var L = makeLight(list[i]);
      L.dyn = false;
      L.vis = new Uint8Array(n);
      if (world) bake(world, L, false);
      active[activeN++] = L;
    }
    if (world) commit(world);
    return activeN;
  }

  function reset() {
    api.enabled = false;
    activeN = 0;
    curWorld = null;
    builtStamp = null;
    statics.length = 0;
    blockerN = 0;
    outR = outG = outB = 0;
    gloomOn = false;
    playerLampR = 0;
  }

  /* ---------------- 对外 ----------------
     这张对象就是着色器的取数口：enabled / amb* / dir* / r,g,b 由每帧刷新，
     渲染器的 shadeCol 直接读字段（不是每次调一个函数）。 */
  api = G.Lights = {
    enabled: false,
    ambR: AMB_R, ambG: AMB_G, ambB: AMB_B,
    dirK: DIR, dirR: DIR_R, dirG: DIR_G, dirB: DIR_B,
    r: 0, g: 0, b: 0,

    frame: frame,
    build: build,
    preview: preview,
    reset: reset,
    flicker: flicker,
    rayClear: rayClear,

    /* 黑暗梯度：着色器逐面调用，测试也直接调这个函数验单调性 */
    gloomAt: gloomAt,
    gloomOn: function () { return gloomOn; },
    /* 调试/测试入口：手动设定黑暗梯度的中心（frame 每帧会自己设） */
    setGloom: function (x, y) { gloomX = x; gloomY = y; gloomOn = true; },
    /* 调试/测试入口：手动指定提灯位置，供影子几何的单测使用 */
    setPlayerLight: function (x, y, z, R) {
      playerLampX = x; playerLampY = y; playerLampZ = z;
      playerLampR = R === undefined ? 240 : R;
    },
    gloomConfig: { inner: GLOOM_IN, outer: GLOOM_OUT, min: GLOOM_MIN },
    /* 玩家提灯，渲染器按它决定影子往哪边倒下、能倒多长 */
    playerLight: function () {
      if (!playerLampR) return null;
      return { x: playerLampX, y: playerLampY, z: playerLampZ, R: playerLampR };
    },
    count: function () { return statics.length; },
    activeCount: function () { return activeN; },
    list: function () { return statics; },

    /* 着色用：把点光的 RGB 累加写进 r/g/b。r/g/b 是取数时的快照 ——
       accum 不返回对象（见文件头的取舍），所以调用方必须先 accum 再取。 */
    accum: function (wx, wy, wz, nx, ny, nz) {
      accum(wx, wy, wz, nx, ny, nz);
      api.r = outR; api.g = outG; api.b = outB;
    },

    selfTest: function () {
      var out = [];
      function ok(name, cond, detail) { out.push({ name: name, pass: !!cond, detail: detail || '' }); }

      /* ---- 1. 走格法遮挡：用一张手搭的 8x8 假图，不看程序化地牢的脸色 ---- */
      var g = [];
      for (var y = 0; y < 8; y++) {
        g.push([]);
        for (var x = 0; x < 8; x++) g[y].push(x === 4 ? 1 : 0);   // 第 4 列是一堵墙
      }
      var fake = {
        W: 8, H: 8,
        isWall: function (tx, ty) {
          if (tx < 0 || ty < 0 || tx >= 8 || ty >= 8) return true;
          return g[ty][tx] === 1;
        }
      };
      var mid = function (i) { return i * T + T / 2; };

      ok('[光影] 无遮挡时视线通畅', G.Lights.rayClear(fake, mid(1), mid(3), 3, 3),
        '1,3 -> 3,3');
      ok('[光影] 同一格内不自我遮挡', G.Lights.rayClear(fake, mid(1) + 3, mid(3), 1, 3),
        '光源与采样点同格');
      ok('[光影] 起点格是墙也不算遮挡（火把嵌在墙里）',
        G.Lights.rayClear(fake, mid(4), mid(3), 5, 3), '起点在墙上，射向空地');
      ok('[光影] 终点格是墙也不算遮挡（墙顶自己）',
        G.Lights.rayClear(fake, mid(1), mid(3), 4, 3), '射向墙格本身');
      ok('[光影] 隔着墙被挡住', !G.Lights.rayClear(fake, mid(1), mid(3), 6, 3),
        '1,3 -> 6,3 中间隔着第 4 列');
      /* 第 4 列的墙只占中间几行；斜向走到墙外的空行，射线应能绕过墙头。 */
      for (y = 0; y < 8; y++) g[y][4] = (y >= 2 && y <= 5) ? 1 : 0;
      ok('[光影] 绕过墙头就通了', G.Lights.rayClear(fake, mid(1), mid(3), 6, 0),
        '斜向绕行');

      /* ---- 2. 着色：衰减单调、背光为零、墙后为零 ---- */
      var grid2 = [];
      for (y = 0; y < 10; y++) {
        grid2.push([]);
        for (x = 0; x < 10; x++) grid2[y].push(x === 5 ? 1 : 0);
      }
      var w2 = {
        W: 10, H: 10, light: null,
        isWall: function (tx, ty) {
          if (tx < 0 || ty < 0 || tx >= 10 || ty >= 10) return true;
          return grid2[ty][tx] === 1;
        }
      };
      var near = G.Lights.preview(w2, [{ x: mid(1), y: mid(1), z: 20, R: 400, k: 1 }]);
      G.Lights.accum(mid(1), mid(1), 0, 0, 0, 1);
      var vNear = G.Lights.r + G.Lights.g + G.Lights.b;
      G.Lights.accum(mid(3), mid(1), 0, 0, 0, 1);
      var vFar = G.Lights.r + G.Lights.g + G.Lights.b;
      ok('[光影] 一盏灯装进了管线', near === 1, 'active=' + near);
      ok('[光影] 离光源越远越暗', vNear > vFar && vFar > 0,
        'near=' + vNear.toFixed(3) + ' far=' + vFar.toFixed(3));

      G.Lights.accum(mid(1), mid(1) + 40, 0, 0, 0, 1);
      var backLit = G.Lights.r + G.Lights.g + G.Lights.b;
      G.Lights.accum(mid(1), mid(1), 0, 0, -1, 0);
      var away = G.Lights.r + G.Lights.g + G.Lights.b;
      ok('[光影] 背对光源的面不感光', away === 0, 'ndl<0 → ' + away.toFixed(3));
      ok('[光影] 侧面比背面亮（法线参与计算）', backLit > 0, 'side=' + backLit.toFixed(3));

      // 墙那边：右边那半间屋子和灯隔着第 5 列
      var lit = G.Lights.preview(w2, [{ x: mid(4), y: mid(4), z: 20, R: 800, k: 1 }]);
      G.Lights.accum(mid(3), mid(4), 0, 0, 0, 1);
      var front = G.Lights.r + G.Lights.g + G.Lights.b;
      G.Lights.accum(mid(7), mid(4), 0, 0, 0, 1);
      var behind = G.Lights.r + G.Lights.g + G.Lights.b;
      ok('[光影] 墙前有光', lit === 1 && front > 0, 'front=' + front.toFixed(3));
      ok('[光影] 墙后无光（阴影）', behind === 0, 'behind=' + behind.toFixed(3));

      /* 没有墙的话同一个点应该是有光的 —— 证明上面的 0 来自遮挡，
         不是因为"那一格本来就照不到"。 */
      var open = [];
      for (y = 0; y < 10; y++) { open.push([]); for (x = 0; x < 10; x++) open[y].push(0); }
      var w3 = {
        W: 10, H: 10, light: null,
        isWall: function (tx, ty) {
          if (tx < 0 || ty < 0 || tx >= 10 || ty >= 10) return true;
          return open[ty][tx] === 1;
        }
      };
      G.Lights.preview(w3, [{ x: mid(4), y: mid(4), z: 20, R: 800, k: 1 }]);
      G.Lights.accum(mid(7), mid(4), 0, 0, 0, 1);
      var noWall = G.Lights.r + G.Lights.g + G.Lights.b;
      ok('[光影] 同一位置拆掉墙就有光', noWall > 0, 'open=' + noWall.toFixed(3));

      /* ---- 2b. 实体阴影：可见性表只认墙，角色是在着色时按面挡光的 ----
         光源在 (2,4) 高 40，地面采样点在 (7,4)，实体圆柱在 (4,4) 半径 16。
         光线穿过圆柱时高度约 24：低于 30 的顶 → 地面变暗；
         圆柱只有 10 高时 → 光线从头顶越过，地面仍然亮。 */
      var shadowLamp = { x: mid(2), y: mid(4), z: 40, R: 800, k: 1 };
      G.Lights.preview(w3, [shadowLamp]);
      G.Lights.accum(mid(7), mid(4), 0, 0, 0, 1);
      var shadowFree = G.Lights.r + G.Lights.g + G.Lights.b;

      G.Lights.preview(w3, [shadowLamp], [{ x: mid(4), y: mid(4), r: 16, top: 30, owner: null }]);
      G.Lights.accum(mid(7), mid(4), 0, 0, 0, 1);
      var shadowed = G.Lights.r + G.Lights.g + G.Lights.b;
      ok('[光影] 实体挡住灯光，地面出现实时阴影',
        shadowFree > 0 && shadowed === 0,
        'free=' + shadowFree.toFixed(3) + ' shadow=' + shadowed.toFixed(3));

      /* 影子不能一路铺到光照半径：人比火把高时，几何阴影是无限的，
         整间屋子会黑掉。超过 max 的远点应该重新亮起来。 */
      G.Lights.preview(w3, [shadowLamp], [{ x: mid(4), y: mid(4), r: 16, top: 30, owner: null, max: 20 }]);
      G.Lights.accum(mid(7), mid(4), 0, 0, 0, 1);
      var capped = G.Lights.r + G.Lights.g + G.Lights.b;
      ok('[光影] 实体阴影长度有上限，不会铺满整间屋', capped > 0,
        'capped=' + capped.toFixed(3));

      G.Lights.preview(w3, [shadowLamp], [{ x: mid(4), y: mid(4), r: 16, top: 10, owner: null }]);
      G.Lights.accum(mid(7), mid(4), 0, 0, 0, 1);
      var overHead = G.Lights.r + G.Lights.g + G.Lights.b;
      ok('[光影] 光线从实体头顶越过时不投影', overHead > 0,
        'overhead=' + overHead.toFixed(3));

      /* 玩家提灯就在玩家头顶：灯的主人不该被自己的圆柱挡住。 */
      var lampOwner = {};
      G.Lights.preview(w3,
        [{ x: mid(2), y: mid(4), z: 20, R: 800, k: 1, owner: lampOwner }],
        [{ x: mid(2), y: mid(4), r: 16, top: 40, owner: lampOwner }]);
      G.Lights.accum(mid(7), mid(4), 0, 0, 0, 1);
      var ownLight = G.Lights.r + G.Lights.g + G.Lights.b;
      ok('[光影] 提灯不把主人自己罩进阴影', ownLight > 0,
        'own=' + ownLight.toFixed(3));

      /* ---- 3. 程序化地牢上的静态光源 ---- */
      var W = G.World.generate(20261116, 1);
      var n = G.Lights.build(W);
      ok('[光影] 程序化地牢上有静态光源', n > 0, 'lights=' + n);
      var list = G.Lights.list();
      var anchored = 0, exposed = 0;
      for (var i = 0; i < list.length; i++) {
        var L = list[i];
        var tx = Math.floor(L.x / T), ty = Math.floor(L.y / T);
        if (W.isWall(tx, ty)) anchored++;
        if (!W.isWall(tx, ty + 1)) exposed++;
      }
      // 程序化地牢里每一盏静态灯都是墙上的火把（这张图没有手工道具），
      // 所以两条都应该全中；锚点飘到空地或者朝向墙里，都是穿帮。
      ok('[光影] 静态光源全部嵌在实心墙格里', anchored === list.length,
        anchored + '/' + list.length);
      ok('[光影] 静态光源全部朝向空地那一面', exposed === list.length,
        exposed + '/' + list.length);

      /* 每盏灯都有自己的可见性表，且至少照到自己那一格 ——
         全 0 的表说明烘焙根本没跑（法线挪偏了、或者被自己的墙挡住）。 */
      var blank = 0, anyLit = 0;
      for (i = 0; i < list.length; i++) {
        var s = 0;
        for (var k2 = 0; k2 < list[i].vis.length; k2++) s += list[i].vis[k2];
        if (s === 0) blank++;
        anyLit += s;
      }
      ok('[光影] 没有一盏灯是全黑的', blank === 0, 'blank=' + blank + '/' + list.length);
      ok('[光影] 遮挡真的筛掉了一部分格', anyLit > 0 && anyLit < list.length * 400,
        'litCells=' + anyLit);

      /* ---- 4. 确定性：同一张图重建两次，光源表逐字段一致 ---- */
      var snap = function () {
        var a = [], l2 = G.Lights.list();
        for (var j = 0; j < l2.length; j++) {
          a.push([l2[j].x, l2[j].y, l2[j].z, l2[j].R, l2[j].ph].join(','));
        }
        return a.join('|');
      };
      var once = snap();
      G.Lights.build(G.World.generate(20261116, 1));
      ok('[光影] 同一张图重建光源表结果一致', once === snap(),
        'lights=' + G.Lights.count());

      /* ---- 5. 黑暗梯度：近处不压、远处压到下限、中间单调且无硬边 ---- */
      var gc = G.Lights.gloomConfig;
      ok('[光影] 黑暗梯度参数合理（内圈小于外圈，下限大于 0）',
        gc.inner > 0 && gc.outer > gc.inner && gc.min > 0 && gc.min < 0.2,
        'inner=' + gc.inner + ' outer=' + gc.outer + ' min=' + gc.min);

      /* 用调试锚点把梯度打开。frame() 里做的是同一件事：
         记下玩家坐标、把开关置位，然后 shadeCol 逐面调 gloomAt。
         真正的"局内确实打开了"由 selftest 的战斗模拟去验，
         这里只验函数本身的形状。 */
      G.Lights.setGloom(mid(4), mid(4));
      ok('[光影] 设置玩家锚点后黑暗梯度生效', G.Lights.gloomOn() === true, '');

      var gNear = G.Lights.gloomAt(mid(4), mid(4));
      var gEdge = G.Lights.gloomAt(mid(4) + gc.inner, mid(4));
      var gMid = G.Lights.gloomAt(mid(4) + (gc.inner + gc.outer) / 2, mid(4));
      var gFar = G.Lights.gloomAt(mid(4) + gc.outer * 2, mid(4));
      ok('[光影] 玩家脚下不被压暗', gNear === 1, 'near=' + gNear.toFixed(3));
      ok('[光影] 内圈边界处仍然全亮', Math.abs(gEdge - 1) < 0.001, 'edge=' + gEdge.toFixed(3));
      ok('[光影] 距离越远越暗', gNear > gMid && gMid > gFar,
        'mid=' + gMid.toFixed(3) + ' far=' + gFar.toFixed(3));
      ok('[光影] 最远处保留微弱底光，不是纯黑', gFar === gc.min, 'far=' + gFar.toFixed(3));

      /* 新增口径：边界外只有 5%，但过渡段不能在中途突然黑掉或回亮。
         208px 外固定 0.05；176px 正好落在 144→208 的中点，应为 0.525。 */
      var gEdgeOut = G.Lights.gloomAt(mid(4) + gc.outer, mid(4));
      var gHalfBand = G.Lights.gloomAt(mid(4) + (gc.inner + gc.outer) / 2, mid(4));
      ok('[光影] 边界外可见度降到 5%（近零但不纯黑）',
        Math.abs(gEdgeOut - 0.05) < 0.001, 'edgeOut=' + gEdgeOut.toFixed(3));
      ok('[光影] 过渡中点仍保留约一半可见度',
        Math.abs(gHalfBand - 0.525) < 0.03, 'half=' + gHalfBand.toFixed(3));
      ok('[光影] 漆黑边界足够窄（不超过 8 格）',
        gc.outer - gc.inner <= 8 * G.TILE, 'band=' + (gc.outer - gc.inner));

      /* 单调采样：任意相邻两点都不能出现"变亮了"的跳变，
         否则会在画面上留下可见的一圈明暗环。 */
      var prev = 2, mono = true, worstJump = 0;
      for (var s = 0; s <= 60; s++) {
        var v = G.Lights.gloomAt(mid(4) + s * 16, mid(4));
        if (v > prev + 1e-6) { mono = false; break; }
        var jump = prev - v;
        if (jump > worstJump) worstJump = jump;
        prev = v;
      }
      ok('[光影] 黑暗梯度单调递减，没有回亮的环', mono, 'worstStep=' + worstJump.toFixed(4));

      G.Lights.reset();
      ok('[光影] reset 之后不再参与着色', G.Lights.enabled === false && G.Lights.activeCount() === 0, '');
      ok('[光影] reset 之后黑暗梯度关闭', G.Lights.gloomOn() === false && G.Lights.playerLight() === null, '');
      return { cases: out };
    }
  };
})(window);
