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

   设计取舍：
     1) 逐面着色，不做逐像素光照。提高内部精度后，逐像素光照意味着
        每帧五万多次光照累乘 —— 在 JS 里是十几毫秒的量级，60fps 直接
        就没了。逐面和现有的平面着色是同一个粒度，观感是自洽的。
     2) 静态墙影使用 16 单位的局部采样表，边缘双线性插值且不跨实心墙混色。
        家具用有高度、旋转和空隙的包围体挡光，静态地面遮挡一起缓存。
     3) 换图、门/家具状态或灯具变化时重建缓存；稳定帧只查表。总缓存上限 8 MiB，
        超限光源回退原粗格路径。子弹等动态光源按原粗格重算，玩家本身不发光。
     4) 采样点沿法线挪出去两格像素再落格。墙面正好压在两格的缝上，
        拿面心所在的格去查，会问到"墙里面"那一格，于是每一面墙都把自己
        挡得死死的，全场景只剩环境光。
     5) 移动实体使用带底部高度的圆柱近似，半影宽度随光源尺寸与距离变化。
        先做包围盒剔除，核心区域保持实影，边缘与远端用连续函数过渡。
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
  /* 微弱冷色底光只让脚边的地形与角色轮廓隐约可辨。
     地图 light 控制底光；远处有实际受光时，按光量驱散黑暗。 */
  var AMB = 0.13;
  var AMB_R = 0.82, AMB_G = 1.00, AMB_B = 1.12;
  var DIR = 0.055;
  var DIR_R = 1.04, DIR_G = 1.02, DIR_B = 0.94;

  /* 无光处一格内保留微光，再用三格宽的连续过渡收至近黑。
     这是最低能见度，灯光可独立照亮范围外的区域。 */
  var GLOOM_IN = T;
  var GLOOM_OUT = T * 4;
  var GLOOM_MIN = 0.003;
  var REVEAL_GAIN = 8; // 实际受光渐进解除遮罩；弱光和半影保留连续过渡。

  /* 暖光仍由场景灯具提供，降低强度以免近处被照成明亮安全区。 */
  var TORCH_SCALE = 0.40;

  var gloomX = 0, gloomY = 0, gloomOn = false;

  /* 仅供旧影子测试手动指定投影光源；运行时不创建玩家提灯。 */
  var playerLampX = 0, playerLampY = 0, playerLampZ = 0, playerLampR = 0;

  var MAX_STATIC = 192;   // 一张图上静态光源的上限：每条都要一张可见性表
  var MAX_ACTIVE = 64;    // 一帧参与着色的上限。超出的丢掉 —— 光照暗处先糊
  var CULL = 620;         // 离镜头注视点这么远的光源不参与（见 frame 的注释）

  /* 光源表。静态的每层重建一次，动态的每帧重建。 */
  var statics = [];
  /* 必须预先开好容量：pushDyn 和 preview 都是拿 active.length 当上限判的，
     空数组一上来就"已经满了"，临时特效的光源一盏都进不来
     （表现是：子弹、符文全都不发光，场面看着还挺正常）。 */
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

  /* 逐面表面状态（由 Render3D 的 surfaceBegin / surface / surfaceEnd 转交，目前只有玩家模型会设）。
     selfTable 是烘焙好的方向遮蔽表，selfAt 是当前面在表里的起点（-1 = 不查表）。
     每盏灯按“模型原点 → 灯”的方向在表里定位一次（结果记在灯上，selfStamp 区分是哪一次绘制），
     之后每个面只做四次查表：被身体其他部位挡住的面不受这盏灯的光。
     selfGloss > 0 时再按视线方向累计一份 Blinn-Phong 高光到 spec*。
     表的布局：4 个仰角环 × 8 个方位，之后是天顶和地底（与 player-rig.js 的烘焙一致）。 */
  var selfTable = null, selfAt = -1, selfCos = 1, selfSin = 0, selfX = 0, selfY = 0, selfZ = 0, selfStamp = 0;
  var selfGloss = 0, selfShine = 1, viewX = 0, viewY = 0, viewZ = 1;
  var specR = 0, specG = 0, specB = 0;
  var OCC_AZIMUTHS = 8, OCC_RINGS = [-35, 10, 40, 70], OCC_STRIDE = 34;
  var OCC_RAD = OCC_RINGS.map(function (degrees) { return degrees * Math.PI / 180; });
  /* 随身光源离身体太近时，灯可能就夹在面和“遮挡体”之间，表里的平行光假设不成立：
     离模型原点 10 单位内不做自阴影，到 24 单位线性恢复。 */
  var SELF_NEAR = 10, SELF_FAR = 24;

  /* 会挡光的实体（玩家 / 敌人）。每帧从 game 里重新收集，
     不写进 world.grid，也不碰静态光的可见性表 —— 实体一走动，
     写进表就要把附近所有光源重烘焙；按面做线段测试没有这个问题。 */
  var blockerPool = [];
  var blockerN = 0;
  var propBlockers = [], chestBlockers = [], shadowBuilds = 0, fineBytes = 0;
  var SHADOW_STEP = T / 2;
  var SHADOW_CACHE_BUDGET = 8 * 1024 * 1024;
  var shadowSources = new WeakMap();

  /* ---------------- 工具 ---------------- */
  /* 火光抖动。render3d 画火焰时用的是同一条公式 —— 光斑和火苗必须
     同一个相位，否则会看出来"火在跳，地上的光不跳"。 */
  function flicker(ph, time) {
    return Math.sin(time * 7.3 + ph * 12.4) * 0.5 + Math.sin(time * 11.7 + ph * 5.1) * 0.3;
  }

  /* 没有灯光时的玩家距离底线。最终能见度由受光和此底线合成，
     不能用这个值直接压掉灯光照亮的远处表面。 */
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

  function litVisibility(wx, wy) {
    var base = gloomAt(wx, wy);
    if (base === 1) return 1;
    var reveal = smooth01(Math.max(outR, outG, outB) * REVEAL_GAIN);
    // 连续并集：既保留脚边微光，也让每盏可达光源独立驱散黑暗。
    return base + (1 - base) * reveal;
  }

  /* 光晕、粒子和提示没有表面法线，以真实高度采样入射光。
     复用同一份墙/家具/实体遮挡；不修改公开的 accum 颜色快照。 */
  function visibilityAt(wx, wy, wz) {
    if (!gloomOn) return 1;
    if (gloomAt(wx, wy) === 1) return 1;
    sampleLight(wx, wy, wz === undefined ? .6 : wz, 0, 0, 0, true);
    return litVisibility(wx, wy);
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
    return rayClearPoint(world, x0, y0, (gx + .5) * T, (gy + .5) * T);
  }
  function rayClearPoint(world, x0, y0, cx, cy) {
    var tx = Math.floor(x0 / T), ty = Math.floor(y0 / T);
    var gx = Math.floor(cx / T), gy = Math.floor(cy / T);
    if (tx === gx && ty === gy) return true;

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
      if (Math.abs(tmx - tmy) < 1e-9) {
        // 同时越过格角：两侧都检查，不能从斜接的实心墙之间漏光。
        if ((tx + sx !== gx || ty !== gy) && (tx !== gx || ty + sy !== gy) &&
            world.isWall(tx + sx, ty) && world.isWall(tx, ty + sy)) return false;
        tmx += ddx; tmy += ddy; tx += sx; ty += sy;
      } else if (tmx < tmy) { tmx += ddx; tx += sx; }
      else { tmy += ddy; ty += sy; }
      if (tx === gx && ty === gy) return true;   // 到终点了，终点格不判
      if (world.isWall(tx, ty)) return false;
    }
    return true;
  }

  function bakeFine(world, L) {
    var step = SHADOW_STEP;
    L.sx = Math.max(0, Math.floor((L.x - L.R) / step) - 1);
    L.sy = Math.max(0, Math.floor((L.y - L.R) / step) - 1);
    L.sw = Math.min(world.W * 2, Math.ceil((L.x + L.R) / step) + 1) - L.sx;
    L.sh = Math.min(world.H * 2, Math.ceil((L.y + L.R) / step) + 1) - L.sy;
    if (L.sw <= 0 || L.sh <= 0) return;
    if (fineBytes + L.sw * L.sh * 2 + world.W * world.H * 4 > SHADOW_CACHE_BUDGET) return;
    L.fine = new Uint8Array(L.sw * L.sh);
    L.floorFine = new Uint8Array(L.sw * L.sh);
    fineBytes += L.fine.byteLength + L.floorFine.byteLength;
    for (var y = 0; y < L.sh; y++) for (var x = 0; x < L.sw; x++) {
      var wx = (L.sx + x + .5) * step, wy = (L.sy + y + .5) * step;
      var index = y * L.sw + x;
      L.fine[index] = rayClearPoint(world, L.x, L.y, wx, wy) ? 1 : 0;
      L.floorFine[index] = L.fine[index] ? Math.round(shapeVisibility(L, wx, wy, .6, propBlockers) * 255) : 0;
    }
    // 完全亮/暗的格直接读取常数，只有真正的边界做四点插值。
    L.uniform = new Int16Array(world.W * world.H); L.floorUniform = new Int16Array(world.W * world.H);
    L.uniform.fill(-1); L.floorUniform.fill(-1);
    fineBytes += L.uniform.byteLength + L.floorUniform.byteLength;
    for (var ty = Math.max(0, Math.floor(L.sy / 2)); ty < Math.min(world.H, Math.ceil((L.sy + L.sh) / 2)); ty++)
      for (var tx = Math.max(0, Math.floor(L.sx / 2)); tx < Math.min(world.W, Math.ceil((L.sx + L.sw) / 2)); tx++) {
      var wallValue = -2, floorValue = -2, valid = true;
      for (var yy = ty * 2 - 1; yy <= ty * 2 + 2; yy++) for (var xx = tx * 2 - 1; xx <= tx * 2 + 2; xx++) {
        var cx = xx - L.sx, cy = yy - L.sy;
        if (cx < 0 || cy < 0 || cx >= L.sw || cy >= L.sh) { valid = false; continue; }
        var sample = cy * L.sw + cx;
        wallValue = wallValue === -2 ? L.fine[sample] : wallValue === L.fine[sample] ? wallValue : -1;
        floorValue = floorValue === -2 ? L.floorFine[sample] : floorValue === L.floorFine[sample] ? floorValue : -1;
      }
      if (valid) { L.uniform[ty * world.W + tx] = wallValue; L.floorUniform[ty * world.W + tx] = floorValue; }
    }
  }

  function wallVisibility(L, x, y, floor) {
    var tx = Math.floor(x / T), ty = Math.floor(y / T);
    if (tx < 0 || ty < 0 || tx >= curWorld.W || ty >= curWorld.H) return 0;
    if (!L.fine) return L.vis[ty * curWorld.W + tx];
    var flat = (floor ? L.floorUniform : L.uniform)[ty * curWorld.W + tx];
    if (flat >= 0) return flat / (floor ? 255 : 1);
    var u = x / SHADOW_STEP - .5, v = y / SHADOW_STEP - .5;
    var ix = Math.floor(u), iy = Math.floor(v), fx = u - ix, fy = v - iy;
    var solid = curWorld.isWall(tx, ty), weight = 0, light = 0;
    var samples = floor ? L.floorFine : L.fine;
    for (var j = 0; j < 2; j++) for (var i = 0; i < 2; i++) {
      var w = (i ? fx : 1 - fx) * (j ? fy : 1 - fy);
      if (w < .000001) continue;
      var px = ix + i, py = iy + j, cx = px - L.sx, cy = py - L.sy;
      if (cx < 0 || cy < 0 || cx >= L.sw || cy >= L.sh) continue;
      // 不跨实心墙/空地混合，防止柔化把另一侧的光抹进封闭房间。
      var gx = Math.floor(px / 2), gy = Math.floor(py / 2);
      if ((gx !== tx || gy !== ty) && curWorld.isWall(gx, gy) !== solid) continue;
      weight += w; light += samples[cy * L.sw + cx] * w;
    }
    return weight > .00001 ? light / weight / (floor ? 255 : 1) : L.vis[ty * curWorld.W + tx];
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
      ph: e.ph || 0, dyn: !!e.dyn, vis: null, fine: null,
      size: e.size === undefined ? 4 : e.size,
      /* 显式光源可指定主人，避免被所属实体的圆柱完全遮住。 */
      owner: e.owner || null,
      /* 角色自阴影在这盏灯方向上的查表位置（见 sampleLight），按绘制批次缓存。 */
      selfStamp: 0, selfWeights: null
    };
  }

  function poolArray(n) {
    if (poolUsed >= pool.length) pool.push(new Uint8Array(n));
    var a = pool[poolUsed++];
    if (a.length < n) { a = new Uint8Array(n); pool[poolUsed - 1] = a; }
    return a;
  }

  /* 动态光源（子弹、拾取物、符文）每帧重算遮挡：它们的位置在动，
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
     一个面通常只被附近几盏灯照到，但"哪几盏灯能照到这一格"要算一次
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
     角色近似为随跳跃升降的竖直圆柱，用线段最近点估计遮挡。
     内核全遮挡、边缘连续过渡；这是低成本近似，不是精确网格阴影。

     三条跳过规则：
       · 灯的主人：显式归属某个实体的光不被该实体完全挡住；
       · 目标面自己所在的实体：否则实体的正面会被自己的圆柱挡住；
       · 实体已经站在光源里：光源被身体包住时直接按高度判断，不再算投影。 */
  function addBlocker(x, y, r, top, owner, max, bottom) {
    var b = blockerPool[blockerN];
    if (!b) { b = {}; blockerPool[blockerN] = b; }
    b.x = x; b.y = y; b.r = r;
    b.top = top === undefined ? 30 : top;
    b.bottom = bottom || 0;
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
    if (p) addBlocker(p.x, p.y, p.r * 0.95, 38 + (p.z || 0), p, undefined, p.z || 0);
    var list = game.enemies;
    if (list) {
      for (var i = 0; i < list.length; i++) {
        var e = list[i];
        if (e.alive === false) continue;
        addBlocker(e.x, e.y, e.r * 0.92, enemyTop(e), e);
      }
    }
  }

  function smooth01(t) { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); }

  function blockerVisibility(L, wx, wy, wz) {
    if (!blockerN) return 1;
    var dx = wx - L.x, dy = wy - L.y;
    var len2 = dx * dx + dy * dy;
    if (len2 < 1e-4) return 1;
    var visibility = 1, length = 0;
    for (var i = 0; i < blockerN; i++) {
      var b = blockerPool[i];
      if (L.owner && b.owner === L.owner) continue;
      var reach = b.r + 6;
      if (b.x < Math.min(L.x, wx) - reach || b.x > Math.max(L.x, wx) + reach ||
          b.y < Math.min(L.y, wy) - reach || b.y > Math.max(L.y, wy) + reach) continue;
      var fx = wx - b.x, fy = wy - b.y;
      if (fx * fx + fy * fy <= b.r * b.r && wz >= b.bottom - 1 && wz <= b.top + 1) continue;
      var lx = L.x - b.x, ly = L.y - b.y;
      if (lx * lx + ly * ly <= b.r * b.r) {           // 光源被实体包住
        if (L.z <= b.top && L.z >= b.bottom) return 0;
        continue;
      }
      var t = (lx * -dx + ly * -dy) / len2;
      if (t <= 0 || t >= 1) continue;
      var px = L.x + dx * t, py = L.y + dy * t;
      var ex = b.x - px, ey = b.y - py;
      if (ex * ex + ey * ey > reach * reach) continue;
      if (!length) length = Math.sqrt(len2);
      var z = L.z + (wz - L.z) * t;
      var distance = (1 - t) * length;
      var soft = Math.min(6, .7 + L.size * (1 - t) / Math.max(.2, t));
      var edge = Math.sqrt(ex * ex + ey * ey) - b.r;
      var side = 1 - smooth01((edge + soft) / (2 * soft));
      var vertical = (1 - smooth01((z - b.top + soft) / (2 * soft))) *
        smooth01((z - b.bottom + soft) / (2 * soft));
      var end = 1 - smooth01((distance - b.max * .82) / Math.max(1, b.max * .18));
      visibility *= 1 - side * vertical * end;
      if (visibility < .001) return 0;
    }
    return visibility;
  }

  function collectProps(world) {
    propBlockers.length = 0;
    if (!G.Render3D || !G.Render3D.propOccluder) return;
    var props = world.props || [];
    for (var i = 0; i < props.length; i++) {
      if (props[i].kind === 'chest' && G.Chests) continue;
      var shape = G.Render3D.propOccluder(props[i]);
      if (shape) propBlockers.push(shape);
    }
  }

  // Animated lids are sampled live, outside the baked furniture shadows.
  // Opening a chest must not rebuild every lamp's floor cache each frame.
  function collectChests(world) {
    chestBlockers.length = 0;
    if (!G.Chests || !world) return;
    var props = world.props || [];
    for (var i = 0; i < props.length; i++) {
      if (props[i].kind === 'chest' && !props[i].broken) chestBlockers.push(G.Chests.bounds(props[i]));
    }
  }

  function propVisibility(L, wx, wy, wz) {
    return shapeVisibility(L, wx, wy, wz, propBlockers) * shapeVisibility(L, wx, wy, wz, chestBlockers);
  }
  function shapeVisibility(L, wx, wy, wz, shapes) {
    var result = 1;
    for (var i = 0; i < shapes.length; i++) {
      var b = shapes[i];
      if (L.owner === b.owner) continue;
      var px = wx - b.x, py = wy - b.y;
      var ex = px * b.c + py * b.s, ey = -px * b.s + py * b.c;
      if (Math.abs(ex) <= b.hw + .8 && Math.abs(ey) <= b.hh + .8 && wz >= b.bottom - .8 && wz <= b.top + .8) continue;
      var lx = L.x - b.x, ly = L.y - b.y;
      var ox = lx * b.c + ly * b.s, oy = -lx * b.s + ly * b.c;
      // 大多数面与此道具根本不相交：先做宽相位剔除，再算半影和三维交点。
      if (Math.min(ox, ex) > b.hw + 5 || Math.max(ox, ex) < -b.hw - 5 ||
          Math.min(oy, ey) > b.hh + 5 || Math.max(oy, ey) < -b.hh - 5 ||
          Math.min(L.z, wz) > b.top + 5 || Math.max(L.z, wz) < b.bottom - 5) continue;
      if (Math.abs(ox) < b.hw && Math.abs(oy) < b.hh && L.z >= b.bottom && L.z <= b.top) continue;
      var dx = ex - ox, dy = ey - oy, dz = wz - L.z;
      var soft = Math.min(5, .6 + L.size * Math.sqrt(px * px + py * py) / Math.max(24, Math.sqrt(lx * lx + ly * ly)));
      var enter = 0, leave = 1, miss = false;
      for (var axis = 0; axis < 3; axis++) {
        var o = axis === 0 ? ox : axis === 1 ? oy : L.z;
        var d = axis === 0 ? dx : axis === 1 ? dy : dz;
        var lo = axis === 0 ? -b.hw - soft : axis === 1 ? -b.hh - soft : b.bottom - soft;
        var hi = axis === 0 ? b.hw + soft : axis === 1 ? b.hh + soft : b.top + soft;
        if (Math.abs(d) < .000001) { if (o < lo || o > hi) { miss = true; break; } }
        else {
          var a = (lo - o) / d, z = (hi - o) / d;
          if (a > z) { var swap = a; a = z; z = swap; }
          enter = Math.max(enter, a); leave = Math.min(leave, z);
          if (enter >= leave) { miss = true; break; }
        }
      }
      if (miss || leave <= 0 || enter >= .995) continue;
      var t = (enter + leave) * .5;
      var edge = Math.max(Math.abs(ox + dx * t) - b.hw, Math.abs(oy + dy * t) - b.hh,
        b.bottom - (L.z + dz * t), L.z + dz * t - b.top);
      result *= smooth01((edge + soft) / (2 * soft));
      if (result < .001) return 0;
    }
    return result;
  }

  /* 方向遮蔽表的查表位置：把模型空间的方向换成 4 个表内偏移（out[0..3]）和
     4 个权重（out[4..7]）。方位、仰角各做一次线性插值，所以灯或角色移动时
     自阴影是连续变化的，不会一格一格地跳。 */
  function occlusionWeights(mx, my, mz, out) {
    var length = Math.sqrt(mx * mx + my * my + mz * mz) || 1;
    var turn = Math.atan2(my, mx) * OCC_AZIMUTHS / (Math.PI * 2);
    if (turn < 0) turn += OCC_AZIMUTHS;
    var a0 = Math.floor(turn), fa = turn - a0;
    if (a0 >= OCC_AZIMUTHS) { a0 = 0; fa = 0; }
    var a1 = a0 + 1 === OCC_AZIMUTHS ? 0 : a0 + 1;
    var sine = mz / length, elevation = Math.asin(sine < -1 ? -1 : sine > 1 ? 1 : sine);
    var last = OCC_RAD.length - 1, t;
    if (elevation >= OCC_RAD[last]) {             // 最高一环与天顶之间
      t = (elevation - OCC_RAD[last]) / (Math.PI / 2 - OCC_RAD[last]);
      out[0] = last * OCC_AZIMUTHS + a0; out[1] = last * OCC_AZIMUTHS + a1; out[2] = out[3] = OCC_STRIDE - 2;
      out[4] = (1 - t) * (1 - fa); out[5] = (1 - t) * fa; out[6] = t; out[7] = 0;
    } else if (elevation <= OCC_RAD[0]) {         // 最低一环与地底之间
      t = (OCC_RAD[0] - elevation) / (OCC_RAD[0] + Math.PI / 2);
      out[0] = a0; out[1] = a1; out[2] = out[3] = OCC_STRIDE - 1;
      out[4] = (1 - t) * (1 - fa); out[5] = (1 - t) * fa; out[6] = t; out[7] = 0;
    } else {
      var ring = 0;
      while (elevation >= OCC_RAD[ring + 1]) ring++;
      t = (elevation - OCC_RAD[ring]) / (OCC_RAD[ring + 1] - OCC_RAD[ring]);
      out[0] = ring * OCC_AZIMUTHS + a0; out[1] = ring * OCC_AZIMUTHS + a1;
      out[2] = out[0] + OCC_AZIMUTHS; out[3] = out[1] + OCC_AZIMUTHS;
      out[4] = (1 - t) * (1 - fa); out[5] = (1 - t) * fa; out[6] = t * (1 - fa); out[7] = t * fa;
    }
    return out;
  }

  /* ------------------------------------------------------------
     逐面累加
     ------------------------------------------------------------ */
  function sampleLight(wx, wy, wz, nx, ny, nz, point) {
    outR = 0; outG = 0; outB = 0;
    specR = 0; specG = 0; specB = 0;
    if (!activeN || !curWorld) return;

    // 沿法线挪出去再落格：墙面正好压在两格的缝上（见文件头第 4 条）
    var tx = Math.floor((wx + nx * 2) / T);
    var ty = Math.floor((wy + ny * 2) / T);
    if (tx < 0 || ty < 0 || tx >= curWorld.W || ty >= curWorld.H) return;

    var c = ty * curWorld.W + tx;
    for (var e = cellHead[c]; e >= 0; e = cellNext[e]) {
      var L = active[cellLight[e]];

      var dx = L.x - wx, dy = L.y - wy, dz = L.z - wz;
      var d2 = dx * dx + dy * dy + dz * dz;
      var R = L.R;
      if (d2 >= R * R) continue;

      var att = 1 - d2 / (R * R);
      att *= att;
      var direct = L.kf * att;
      if (!point) {
        var ndl = nx * dx + ny * dy + nz * dz;
        if (ndl <= 0) continue;                   // 背光的面对这盏灯不感光
        direct *= ndl / Math.sqrt(Math.max(1, d2));
      }
      if (direct < .004) continue; // 贡献不足一个颜色级的远灯不做额外遮挡运算。

      /* 墙的阴影已经由格子表挡掉了；这里补上会走动的实体。
         放在 ndl 之后：背光面本来就不收光，不必再算一次圆柱。 */
      var cachedFloor = !!L.fine && wz <= 1 && (point || nz > .9);
      var visible = wallVisibility(L, wx + nx * 2, wy + ny * 2, cachedFloor);
      if (visible <= .001) continue;
      visible *= blockerVisibility(L, wx, wy, wz);
      visible *= cachedFloor ? shapeVisibility(L, wx, wy, wz, chestBlockers) : propVisibility(L, wx, wy, wz);
      if (visible <= .001) continue;

      if ((selfAt >= 0 || selfGloss > 0) && !point) {
        if (selfAt >= 0) {
          // 角色自阴影：这盏灯的方向上，身体其他部位留下多少光。
          var w = L.selfWeights;
          if (L.selfStamp !== selfStamp) {
            if (!w) w = L.selfWeights = new Float64Array(9);
            var ox = L.x - selfX, oy = L.y - selfY, oz = L.z - selfZ, reach = Math.sqrt(ox * ox + oy * oy + oz * oz);
            occlusionWeights(ox * selfCos + oy * selfSin, oy * selfCos - ox * selfSin, oz, w);
            w[8] = reach <= SELF_NEAR ? 0 : reach >= SELF_FAR ? 1 : (reach - SELF_NEAR) / (SELF_FAR - SELF_NEAR);
            L.selfStamp = selfStamp;
          }
          var open = selfTable[selfAt + w[0]] * w[4] + selfTable[selfAt + w[1]] * w[5] +
            selfTable[selfAt + w[2]] * w[6] + selfTable[selfAt + w[3]] * w[7];
          visible *= 1 - (1 - open) * w[8];
          if (visible <= .001) continue;
        }
        if (selfGloss > 0) {
          // 高光：半程向量与法线越接近越亮；与漫反射共用衰减、墙影和自阴影。
          var range = Math.sqrt(Math.max(1, d2));
          var hx = dx / range + viewX, hy = dy / range + viewY, hz = dz / range + viewZ;
          var facing = (nx * hx + ny * hy + nz * hz) / (Math.sqrt(hx * hx + hy * hy + hz * hz) || 1);
          if (facing > 0) {
            var glint = L.kf * att * visible * selfGloss * Math.pow(facing, selfShine);
            specR += L.r * glint; specG += L.g * glint; specB += L.b * glint;
          }
        }
      }

      /* 衰减：(1-q²)²。q=0.5 时还剩 0.56、q=0.8 时剩 0.13。
         不用 1/d²：那是一条近处过曝、中段陡掉、远处几乎不动的高曲线，
         火把周围会烤成一片白，两格之外又什么都不剩。平方衰减再乘一个
         射程窗口，近处留得住细节，边界也没有硬边。 */
      var k = direct * visible;
      outR += L.r * k; outG += L.g * k; outB += L.b * k;
    }
  }

  function accum(wx, wy, wz, nx, ny, nz) {
    sampleLight(wx, wy, wz, nx, ny, nz, false);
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
    var value = world.seed + ':' + world.floor + ':' + world.W + 'x' + world.H + ':' + (world.lightingRevision || 0) + ':' + !!world.outdoors;
    var props = world.props || [];
    for (var i = 0; i < props.length; i++) {
      var p = props[i];
      value += '|' + [p.kind, p.x, p.y, p.rot, p.tw, p.th, p.h, p.solidNow, p.lit].join(',');
    }
    return value;
  }

  function applyEnvironment(world) {
    var mul = (world && world.light !== null && world.light !== undefined) ? world.light : 1;
    // 阴天的庭院有广域漫射天光；室内继续使用原来的低照度与灯光探索规则。
    var sky = world && world.outdoors, ambient = sky ? .32 : AMB;
    api.ambR = ambient * mul * (sky ? .90 : AMB_R);
    api.ambG = ambient * mul * (sky ? 1.02 : AMB_G);
    api.ambB = ambient * mul * (sky ? 1.10 : AMB_B);
    api.dirK = sky ? .11 : DIR;
    api.dirR = sky ? .90 : DIR_R; api.dirG = DIR_G; api.dirB = sky ? 1.08 : DIR_B;
  }

  function frame(game, camX, camY) {
    collectBlockers(game);
    var world = game.world;
    collectChests(world);
    if (!world || !world.grid) {
      api.enabled = false; activeN = 0; builtStamp = null;
      gloomOn = false; playerLampR = 0; api.visibility = 1;
      return 0;
    }
    var ss = stamp(world);
    if (world !== curWorld || ss !== builtStamp) build(world);
    api.enabled = true;      // 只在关卡里为 true；菜单场景走渲染器里那条旧的假光
    curWorld = world;

    applyEnvironment(world);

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
      L.kf = L.k * TORCH_SCALE * (1 + 0.14 * flicker(L.ph, time));
      if (activeN < MAX_ACTIVE) active[activeN++] = L;
    }

    // 无灯处的微光底线跟随玩家脚下；实际灯光在自己的范围内解除黑暗。
    // 有世界但没有玩家时保留场景预览，清除旧的调试投影灯。
    var player = game.player;
    gloomOn = !world.outdoors && !!player && isFinite(player.x) && isFinite(player.y);
    if (gloomOn) { gloomX = player.x; gloomY = player.y; }
    playerLampX = playerLampY = playerLampZ = playerLampR = 0;

    // ---- 瓶装萤火虫：位置/强度与可见粒子共用同一寿命，过期不再提交光源 ----
    var fireflies = G.Fireflies ? G.Fireflies.items(game) : [];
    for (i = 0; i < fireflies.length; i++) {
      var bug = fireflies[i];
      pushDyn(bug.x, bug.y, bug.z, .80, 1.00, .36, bug.R, bug.k, game.player);
    }

    // ---- 瓶装火焰：单个随身光源，视觉与照明共享位置和消散包络 ----
    var flames = G.BottledFlame ? G.BottledFlame.items(game) : [];
    for (i = 0; i < flames.length; i++) {
      var flame = flames[i];
      pushDyn(flame.x, flame.y, flame.z, 1.00, .57, .20, flame.R, flame.k, game.player);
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
        // 提示微光只补一点暖纸色；紫色泛光会把木桌和石墙染成另一套画风。
        pushDyn(marks[i].x, marks[i].y, 28, 0.92, 0.88, 0.66, 90, marks[i].focused ? 0.20 : 0.10);
      }
    }

    commit(world);
    return activeN;
  }

  /* 长影取物体附近最强的可见固定灯具，与地面受光使用同一份光源表。
     不以玩家/交互目标作为投影中心，也不让墙后的灯跨房间投影。 */
  function shadowLight(x, y, z, owner) {
    if (playerLampR) return { x: playerLampX, y: playerLampY, z: playerLampZ, R: playerLampR };
    if (!api.enabled || !curWorld) return null;
    var tx = Math.floor(x / T), ty = Math.floor(y / T);
    if (tx < 0 || ty < 0 || tx >= curWorld.W || ty >= curWorld.H) return null;
    var best = null, bestStrength = .015, previous = owner && shadowSources.get(owner), previousStrength = 0;
    for (var i = 0; i < activeN; i++) {
      var L = active[i];
      if (L.dyn) continue;
      var dx = L.x - x, dy = L.y - y, dz = L.z - z;
      var d2 = dx * dx + dy * dy + dz * dz;
      if (dz <= 0 || d2 >= L.R * L.R) continue;
      var att = 1 - d2 / (L.R * L.R);
      // 选主光源时忽略火焰的小幅闪烁，并保留 18% 切换余量，避免影子左右跳。
      var visibility = wallVisibility(L, x, y) * propVisibility(L, x, y, z);
      var strength = L.k * att * att * dz / Math.sqrt(Math.max(1, d2)) * visibility;
      if (L === previous) previousStrength = strength;
      if (strength > bestStrength) { best = L; bestStrength = strength; }
    }
    if (previous && previousStrength > .015 && previousStrength * 1.18 >= bestStrength) {
      best = previous; bestStrength = previousStrength;
    }
    if (owner) { if (best) shadowSources.set(owner, best); else shadowSources.delete(owner); }
    if (best) best.shadowGain = Math.min(1, bestStrength * 2.5);
    return best;
  }

  function shadowReach(x, y, ux, uy, length) {
    if (!curWorld) return length;
    for (var d = 4; d < length; d += 4) {
      var wx = x + ux * d, wy = y + uy * d;
      if (curWorld.isWall(Math.floor(wx / T), Math.floor(wy / T))) return Math.max(0, d - 4);
    }
    return length;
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
    fineBytes = 0; shadowBuilds++;
    shadowSources = new WeakMap();
    collectProps(world);
    collectChests(world);
    poolUsed = 0;
    var src = (G.Render3D && G.Render3D.emitters) ? G.Render3D.emitters(world) : [];
    var n = world.W * world.H;
    for (var i = 0; i < src.length && statics.length < MAX_STATIC; i++) {
      var L = makeLight(src[i]);
      L.vis = new Uint8Array(n);
      bake(world, L, false);
      bakeFine(world, L);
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
    /* 预览仅使用传入的灯，清除之前手动测试留下的距离遮罩与投影灯。 */
    gloomOn = false;
    playerLampX = playerLampY = playerLampZ = playerLampR = 0;
    fineBytes = 0; shadowSources = new WeakMap(); propBlockers.length = 0;
    if (world) collectProps(world);
    collectChests(world);
    /* 预览默认从"没有实体"开始；测试要验实体阴影时再显式传第三段。
       不这样做的话，上一次 frame() 留下的玩家/敌人会污染后续的 preview。 */
    blockerN = 0;
    if (blockList) {
      for (var bi = 0; bi < blockList.length; bi++) {
        var bb = blockList[bi];
        addBlocker(bb.x, bb.y, bb.r, bb.top, bb.owner, bb.max, bb.bottom);
      }
    }
    applyEnvironment(world);
    activeN = 0;
    var n = world ? world.W * world.H : 1;
    for (var i = 0; i < list.length && activeN < active.length; i++) {
      var L = makeLight(list[i]);
      L.dyn = false;
      L.vis = new Uint8Array(n);
      if (world) { bake(world, L, false); bakeFine(world, L); }
      active[activeN++] = L;
    }
    if (world) commit(world);
    return activeN;
  }

  function reset() {
    api.enabled = false;
    api.visibility = 1;
    selfTable = null; selfAt = -1; selfGloss = 0;
    activeN = 0;
    curWorld = null;
    builtStamp = null;
    statics.length = 0;
    blockerN = 0;
    outR = outG = outB = 0;
    gloomOn = false;
    playerLampR = 0;
    propBlockers.length = 0; chestBlockers.length = 0; fineBytes = 0; shadowSources = new WeakMap();
  }

  /* ---------------- 对外 ----------------
     这张对象就是着色器的取数口：enabled / amb* / dir* / r,g,b 由每帧刷新，
     渲染器的 shadeCol 直接读字段（不是每次调一个函数）。 */
  api = G.Lights = {
    enabled: false,
    ambR: AMB_R, ambG: AMB_G, ambB: AMB_B,
    dirK: DIR, dirR: DIR_R, dirG: DIR_G, dirB: DIR_B,
    r: 0, g: 0, b: 0, visibility: 1,
    /* 高光累加量：只有声明了 gloss 的表面（见 surface）才会非零。 */
    specR: 0, specG: 0, specB: 0,

    /* 逐面表面状态，三段式：一个模型开画前 surfaceBegin，每个面 accum 之前 surfaceFace
       （渲染器在 accum 之后立刻改回 -1/0），画完 surfaceEnd。其他几何体看到的永远是关闭状态。 */
    surfaceBegin: function (table, x, y, z, cos, sin, vx, vy, vz) {
      selfTable = table || null; selfX = x; selfY = y; selfZ = z; selfCos = cos; selfSin = sin;
      viewX = vx; viewY = vy; viewZ = vz;
      selfAt = -1; selfGloss = 0; selfStamp++;
    },
    surfaceFace: function (at, gloss, shine) {
      selfAt = selfTable ? at : -1; selfGloss = gloss; selfShine = shine;
    },
    surfaceEnd: function () { selfTable = null; selfAt = -1; selfGloss = 0; },
    occlusionWeights: occlusionWeights,
    occlusionLayout: function () { return { azimuths: OCC_AZIMUTHS, rings: OCC_RINGS.slice(), stride: OCC_STRIDE }; },

    frame: frame,
    build: build,
    preview: preview,
    reset: reset,
    flicker: flicker,
    rayClear: rayClear,
    shadowStats: function () { return { step: SHADOW_STEP, staticCacheBytes: fineBytes, cacheBudget: SHADOW_CACHE_BUDGET,
      builds: shadowBuilds, props: propBlockers.length + chestBlockers.length, dynamicBlockers: blockerN, activeLights: activeN }; },

    /* gloomAt 是无灯底线；visibilityAt 是效果层使用的实时有效能见度。 */
    gloomAt: gloomAt,
    visibilityAt: visibilityAt,
    gloomOn: function () { return gloomOn; },
    /* 调试/测试入口：手动设定距离遮罩，下一次 frame 恢复玩家位置。 */
    setGloom: function (x, y) { gloomX = x; gloomY = y; gloomOn = true; },
    /* 调试/测试入口：手动指定提灯位置，供影子几何的单测使用 */
    setPlayerLight: function (x, y, z, R) {
      playerLampX = x; playerLampY = y; playerLampZ = z;
      playerLampR = R === undefined ? 240 : R;
    },
    gloomConfig: { inner: GLOOM_IN, outer: GLOOM_OUT, min: GLOOM_MIN },
    shadowLight: shadowLight,
    shadowReach: shadowReach,
    /* 兼容旧调试 API；正常游戏返回 null。 */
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
      api.specR = specR; api.specG = specG; api.specB = specB;
      api.visibility = litVisibility(wx, wy);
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

      /* 手动验证可见范围的连续性；玩家跟随由运行时自检验证。 */
      G.Lights.setGloom(mid(4), mid(4));
      ok('[光影] 设置玩家锚点后黑暗梯度生效', G.Lights.gloomOn() === true, '');

      var gNear = G.Lights.gloomAt(mid(4), mid(4));
      var gEdge = G.Lights.gloomAt(mid(4) + gc.inner, mid(4));
      var gMid = G.Lights.gloomAt(mid(4) + (gc.inner + gc.outer) / 2, mid(4));
      var gFar = G.Lights.gloomAt(mid(4) + gc.outer * 2, mid(4));
      ok('[光影] 玩家脚下保留局部微光', gNear === 1, 'near=' + gNear.toFixed(3));
      ok('[光影] 内圈边界处不额外压暗', Math.abs(gEdge - 1) < 0.001, 'edge=' + gEdge.toFixed(3));
      ok('[光影] 距离越远越暗', gNear > gMid && gMid > gFar,
        'mid=' + gMid.toFixed(3) + ' far=' + gFar.toFixed(3));
      ok('[光影] 最远处衰减至近零', gFar === gc.min, 'far=' + gFar.toFixed(3));

      /* 四格之外只剩 0.3%，过渡中途不能突然黑掉或回亮。 */
      var gEdgeOut = G.Lights.gloomAt(mid(4) + gc.outer, mid(4));
      var gHalfBand = G.Lights.gloomAt(mid(4) + (gc.inner + gc.outer) / 2, mid(4));
      ok('[光影] 边界外可见度不超过 0.3%',
        gEdgeOut <= 0.003, 'edgeOut=' + gEdgeOut.toFixed(3));
      ok('[光影] 过渡中点仍保留约一半可见度',
        Math.abs(gHalfBand - 0.5) < 0.01, 'half=' + gHalfBand.toFixed(3));
      ok('[光影] 可见范围限制在玩家四格以内',
        gc.inner <= G.TILE && gc.outer <= 4 * G.TILE, 'outer=' + gc.outer);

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
