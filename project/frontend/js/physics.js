/* ============================================================
   physics.js —— 单位间实体碰撞（玩家、怪物与固定 NPC）
   ------------------------------------------------------------
   为什么单独一层，而不是塞进 entities.js：
     墙体碰撞是"实体 vs 静态几何"，world.resolveCircle 已经解决；
     单位碰撞是"实体 vs 实体"，还要区分可移动单位和固定的 NPC。
     混在一起写，就会出现 entities.js 里那种"移动时顺手推一下别人"
     的代码 —— 谁先更新谁占便宜，而且推完不检查墙。

   ------------------------------------------------------------
   一、判定规则
     · 碰撞体是圆（与渲染用的 r 一致），两两做圆-圆相交。
     · 判据：dist(a,b) < a.r + b.r - SLOP。
       SLOP 是一条容差带：贴着（pen 在 0~SLOP 之间）不算碰撞。
       不留容差的话，两个静止接触的单位会因为浮点误差每帧互相
       推 0.0001px，表现为持续抖动。
     · 处理存活的玩家、怪物及当前地图的 NPC。子弹、拾取物、道具不参与
       （子弹要能打到人，拾取物要能被吸附）。

   二、触发时机（两处，各司其职）
     1) moveUnit —— 移动瞬间。替代原来的裸 moveWithCollision。
        负责"不走进别人身体里"，并对高速位移做扫掠防穿透。
     2) G.Physics.step —— 一帧内所有单位移动完之后，统一求解一次。
        负责把"移动之后仍然存在的重叠"分开，包括被击退、被剧情
        传送造成的重叠。
        放在 game.js 的敌人循环之后、子弹更新之前。

     为什么不能只留其中一处：
       只有 (1)：A 先移动时 B 还没动，A 让开了；B 随后移动又贴上来，
                 这一帧结束时仍然重叠。
       只有 (2)：高速单位在两帧之间可以整个跨过对方（隧穿），
                 帧末看到的已经是"穿过去之后"的合法位置。

   三、响应行为
     · 位置：最小平移分离（MTV），沿两心连线把双方各推 pen/2。
       NPC 固定在剧情锚点，全部分离距离由撞上它的可移动单位承担。
     · 速度：只清零"朝向对方的法向分量"，切向分量保留。
       全部归零会让人贴着怪物走时寸步难行；保留切向才能沿着
       怪物边缘滑过去，这也是墙体碰撞已有的手感。
     · 击退：法向分量同样清零，避免击退把单位重新顶进对方体内。
     · 不做弹性反弹 —— 这是动作游戏不是台球，撞上去应该"停住"。

   四、边界情况
     · 同心（d ≈ 0）：两心连线不存在，方向无从定义。用单位序号
       生成一个确定性的方向，保证同样输入必然同样输出（可复现）。
     · 多单位同时接触：迭代求解，每轮取"穿透最深的一对"先解，
       与 world.resolveCircle 的判据一致。顺序推会让先处理的
       把后处理的挤进墙里，最深优先能让收敛稳定。
     · 推挤进墙：每次平移后立刻过一遍 world.resolveCircle。
       若该位置无解（被夹死），回滚这次平移，宁可留一点重叠，
       也不能把单位塞进墙里。
     · 高速穿透：位移超过 STEP_MAX 时拆成多个子步，每子步都
       做一次单位阻挡。高速击退或较长帧可能一步跨过单位直径，
       不拆步就会直接穿过去。
     · 玩家死亡：state 不再是 playing 时不跑 step，避免尸体
       继续推挤敌人。
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G) return;

  /* ---------------- 参数 ---------------- */
  var SLOP = 0.35;        // 接触容差（px）：小于此深度的重叠不处理，消除静止抖动
  var EPS = 0.01;         // 分离时多推一点点，避免下一帧刚好卡在判据边界
  var ITER = 6;           // 每帧最大求解轮数。单位数不多，6 轮足够收敛
  var STEP_MAX = 6;       // 单个子步的最大位移（px）。小于最小单位半径(10)，保证扫掠不漏
  var MAX_SUB = 12;       // 子步上限：极端 dt 下不至于卡死主循环
  var PAIR_CAP = 4096;    // 每轮扫描的配对上限，防御性截断

  /* ------------------------------------------------------------
     收集本帧参与碰撞的单位。
     每次重新收集而不是缓存：敌人会死亡、会被 filter 掉、
     换层时整个数组都会重建，缓存必然读到悬空引用。
     ------------------------------------------------------------ */
  function collect(g, out) {
    out.length = 0;
    if (!g) return out;
    var p = g.player;
    if (p && p.hp > 0) out.push(p);
    var list = g.enemies;
    if (list) {
      for (var i = 0; i < list.length; i++) {
        var e = list[i];
        if (e && e.alive) out.push(e);
      }
    }
    // NPC 列表与渲染共用当前地图的锚点；换图后不留下旧地图的阻挡。
    if (G.NPCs) {
      var npcs = G.NPCs.list(g);
      for (var j = 0; j < npcs.length; j++) out.push(npcs[j]);
    }
    return out;
  }

  /* 同心时的兜底方向：由序号决定，不用 Math.random —— 随机方向会让
     "同样的输入产生同样的结果"这条性质失效，回放和自检就没法断言。 */
  function fallbackDir(a, b) {
    var h = ((a._pid || 0) * 73856093) ^ ((b._pid || 0) * 19349663);
    var ang = ((h >>> 0) % 3600) * (Math.PI / 1800);
    return { x: Math.cos(ang), y: Math.sin(ang) };
  }

  /* ------------------------------------------------------------
     把单位挪到 (nx, ny)，并保证结果仍在墙外。
     返回是否真的挪动了 —— 夹死在墙里时返回 false，调用方据此回滚。
     ------------------------------------------------------------ */
  function place(e, nx, ny, world) {
    if (e.immovable) return false;
    var ox = e.x, oy = e.y;
    if (world && world.resolveCircle) {
      var r = world.resolveCircle(nx, ny, e.r);
      nx = r.x; ny = r.y;
      if (world.isSolidAt(nx, ny)) return false;
    }
    e.x = nx; e.y = ny;
    return (nx !== ox || ny !== oy);
  }

  /* 清掉朝向对方的速度分量。切向保留，这样贴着走还能滑。
     vx/vy 是玩家移动意图的镜像（渲染要用），knockX/Y 是击退残余，
     两者都得清，否则下一帧击退会把人重新顶回去。 */
  function clipVelocity(e, nx, ny) {
    if (e.immovable) return;
    if (e.vx || e.vy) {
      var vn = e.vx * nx + e.vy * ny;
      if (vn > 0) { e.vx -= vn * nx; e.vy -= vn * ny; }
    }
    if (e.knockX || e.knockY) {
      var kn = e.knockX * nx + e.knockY * ny;
      if (kn > 0) { e.knockX -= kn * nx; e.knockY -= kn * ny; }
    }
  }

  /* ------------------------------------------------------------
     解一对重叠。n 是"a 指向 b"的单位法线。
     可移动单位各承担一半；固定 NPC 不挪动，另一方承担全部距离。
     若可移动单位被墙挡住，把它的份额转给另一方。
     ------------------------------------------------------------ */
  function separate(a, b, nx, ny, pen, world) {
    var correction = pen + EPS;
    var shareA = a.immovable ? 0 : b.immovable ? correction : correction * 0.5;
    var shareB = b.immovable ? 0 : a.immovable ? correction : correction * 0.5;

    var movedA = shareA > 0 && place(a, a.x - nx * shareA, a.y - ny * shareA, world);
    var movedB = shareB > 0 && place(b, b.x + nx * shareB, b.y + ny * shareB, world);

    // 一方没挪成，让另一方补上剩下的份额
    if (!movedA && movedB && shareA > 0) {
      place(b, b.x + nx * shareA, b.y + ny * shareA, world);
    } else if (movedA && !movedB && shareB > 0) {
      place(a, a.x - nx * shareB, a.y - ny * shareB, world);
    }

    /* 传入的是"指向对方"的方向：a 看 b 是 +n，b 看 a 是 -n。
       只削掉朝向对方的分量，背离对方的（正在分开）不该动。 */
    clipVelocity(a, nx, ny);
    clipVelocity(b, -nx, -ny);
    return movedA || movedB;
  }

  /* ------------------------------------------------------------
     帧末统一求解：把残留重叠分开。
     每轮只处理穿透最深的一对，处理完重新扫描 —— 与墙体求解同一判据。
     ------------------------------------------------------------ */
  function step(g, dt) {
    if (!g || !g.world) return 0;
    if (g.state && g.state !== 'playing') return 0;

    var units = collect(g, []);
    var n = units.length;
    if (n < 2) return 0;

    // 序号只用于同心兜底方向，按收集顺序赋值即可保证确定性
    for (var s = 0; s < n; s++) units[s]._pid = s;

    var world = g.world;
    var resolved = 0;

    for (var it = 0; it < ITER; it++) {
      var bestPen = 0, bi = -1, bj = -1, bnx = 0, bny = 0;
      var pairs = 0;

      for (var i = 0; i < n; i++) {
        var a = units[i];
        for (var j = i + 1; j < n; j++) {
          var b = units[j];
          if (a.immovable && b.immovable) continue;
          if (++pairs > PAIR_CAP) break;
          var dx = b.x - a.x, dy = b.y - a.y;
          var minD = a.r + b.r;
          var d2 = dx * dx + dy * dy;
          if (d2 >= minD * minD) continue;

          var d = Math.sqrt(d2);
          var pen = minD - d;
          if (pen <= SLOP) continue;

          if (pen > bestPen) {
            bestPen = pen; bi = i; bj = j;
            if (d > 1e-4) { bnx = dx / d; bny = dy / d; }
            else { var f = fallbackDir(a, b); bnx = f.x; bny = f.y; }
          }
        }
      }

      if (bi < 0) break;   // 已无需要处理的重叠
      if (separate(units[bi], units[bj], bnx, bny, bestPen, world)) resolved++;
      else break;          // 这一对被夹死，再迭代也是同样结果
    }

    return resolved;
  }

  /* ------------------------------------------------------------
     移动瞬间的单位阻挡：把候选位置从所有其他单位体内推出来。
     只推"自己"，不动别人 —— 移动方是主动方，被撞的一方不该
     因为别人走过来就凭空位移（那会让待机敌人集体漂移）。
     ------------------------------------------------------------ */
  function blockAt(e, x, y, g) {
    if (e.immovable) return { x: e.x, y: e.y };
    var units = collect(g, []);
    for (var k = 0; k < 4; k++) {
      var worst = 0, wnx = 0, wny = 0, hit = false;
      for (var i = 0; i < units.length; i++) {
        var o = units[i];
        if (o === e) continue;
        var dx = x - o.x, dy = y - o.y;
        var minD = e.r + o.r;
        var d2 = dx * dx + dy * dy;
        if (d2 >= minD * minD) continue;
        var d = Math.sqrt(d2);
        var pen = minD - d;
        if (pen <= SLOP) continue;
        if (pen > worst) {
          worst = pen; hit = true;
          if (d > 1e-4) { wnx = dx / d; wny = dy / d; }
          else { var f = fallbackDir(e, o); wnx = f.x; wny = f.y; }
        }
      }
      if (!hit) break;
      x += wnx * (worst + EPS);
      y += wny * (worst + EPS);
    }
    return { x: x, y: y };
  }

  /* ------------------------------------------------------------
     带单位碰撞的移动。替代 entities.js 里的裸 moveWithCollision。

     仍然沿用原有的"逐轴求解"：先 X 后 Y，每轴独立过墙体求解。
     这不是偷懒 —— 逐轴才能产生"贴着墙滑行"的手感，一次性解
     二维位移会在墙角把斜向输入整个吃掉。

     高速位移拆子步：每个子步都做一次单位阻挡，于是"跨过对方"
     这件事在子步粒度上不可能发生。
     ------------------------------------------------------------ */
  function moveUnit(e, dx, dy, g, impactSpeed) {
    var world = g && g.world;
    if (!world || e.immovable) return;

    var dist = Math.sqrt(dx * dx + dy * dy);
    var subs = dist > STEP_MAX ? Math.min(MAX_SUB, Math.ceil(dist / STEP_MAX)) : 1;
    var sx = dx / subs, sy = dy / subs;

    for (var s = 0; s < subs; s++) {
      if (impactSpeed && G.Breakables) G.Breakables.collide(g, e, sx, sy, impactSpeed);
      if (sx) {
        var oldX = e.x;
        var p = world.resolveCircle(e.x + sx, e.y, e.r);
        if (world.isSolidAt(p.x, p.y)) p.x = oldX;
        var bx = blockAt(e, p.x, p.y, g);
        // 单位阻挡可能把人推进墙，所以再过一次墙体求解
        var rx = world.resolveCircle(bx.x, bx.y, e.r);
        if (!world.isSolidAt(rx.x, rx.y)) {
          e.x = rx.x;
          if (rx.y !== e.y && !world.isSolidAt(rx.x, rx.y)) e.y = rx.y;
        }
      }
      if (sy) {
        var oldY = e.y;
        var q = world.resolveCircle(e.x, e.y + sy, e.r);
        if (world.isSolidAt(q.x, q.y)) q.y = oldY;
        var by = blockAt(e, q.x, q.y, g);
        var ry = world.resolveCircle(by.x, by.y, e.r);
        if (!world.isSolidAt(ry.x, ry.y)) {
          e.x = ry.x;
          e.y = ry.y;
        }
      }
    }
  }

  /* ------------------------------------------------------------
     自检：无 DOM、无渲染，纯逻辑断言
     ------------------------------------------------------------ */
  function selfTest() {
    var out = [];
    function ok(name, cond, detail) {
      out.push({ name: name, pass: !!cond, detail: detail || '' });
    }

    // 一张全空的假地图：只测单位碰撞，把墙体因素排除掉
    function openWorld() {
      return {
        W: 40, H: 40,
        resolveCircle: function (x, y) { return { x: x, y: y }; },
        isSolidAt: function () { return false; }
      };
    }
    function mk(x, y, r) {
      return { x: x, y: y, r: r, vx: 0, vy: 0, hp: 100, alive: true, kind: 'enemy' };
    }
    function mkGame(list, world) {
      var p = list[0]; p.kind = 'player';
      return { world: world || openWorld(), player: p, enemies: list.slice(1), state: 'playing' };
    }

    /* 1. 基本分离 */
    var a = mk(100, 100, 11), b = mk(110, 100, 12);
    var g1 = mkGame([a, b]);
    step(g1, 1 / 60);
    var d1 = G.dist(a.x, a.y, b.x, b.y);
    ok('[单位] 重叠被分开到接触距离', d1 >= a.r + b.r - SLOP, 'd=' + d1.toFixed(2));
    ok('[单位] 分离沿两心连线（y 不变）', Math.abs(a.y - 100) < 0.01 && Math.abs(b.y - 100) < 0.01);
    ok('[单位] 双方各承担一半', Math.abs((100 - a.x) - (b.x - 110)) < 0.6,
      'a移=' + (100 - a.x).toFixed(2) + ' b移=' + (b.x - 110).toFixed(2));

    /* 2. 接触容差：刚好贴着不该被推 */
    var c = mk(100, 100, 11), e2 = mk(123, 100, 12);
    var g2 = mkGame([c, e2]);
    step(g2, 1 / 60);
    ok('[单位] 恰好接触不产生位移', c.x === 100 && e2.x === 123, 'dx=' + (e2.x - c.x));

    /* 3. 同心兜底：方向确定且可复现 */
    function concentric() {
      var u = mk(200, 200, 11), v = mk(200, 200, 12);
      step(mkGame([u, v]), 1 / 60);
      return { d: G.dist(u.x, u.y, v.x, v.y), ux: u.x, uy: u.y };
    }
    var r1 = concentric(), r2 = concentric();
    ok('[单位] 同心时被分开', r1.d >= 23 - SLOP, 'd=' + r1.d.toFixed(2));
    ok('[单位] 同心分离方向可复现', r1.ux === r2.ux && r1.uy === r2.uy);

    /* 4. 速度裁剪：法向清零、切向保留 */
    var m = mk(100, 100, 11), t = mk(112, 100, 12);
    m.vx = 50; m.vy = 80;      // 法向 +x，切向 +y
    step(mkGame([m, t]), 1 / 60);
    ok('[单位] 朝向对方的速度分量被清零', m.vx <= 0.001, 'vx=' + m.vx.toFixed(3));
    ok('[单位] 切向速度保留（可沿边缘滑行）', Math.abs(m.vy - 80) < 0.001, 'vy=' + m.vy.toFixed(3));

    /* 5. 击退也会被裁剪，不会把人顶回对方体内 */
    var kb1 = mk(100, 100, 11), kb2 = mk(112, 100, 12);
    kb1.knockX = 200; kb1.knockY = 0;
    step(mkGame([kb1, kb2]), 1 / 60);
    ok('[单位] 朝向对方的击退分量被清零', kb1.knockX <= 0.001, 'knockX=' + kb1.knockX.toFixed(3));

    /* 6. 多单位同时接触：一圈单位挤在玩家身上，全部要被分开 */
    var hub = mk(300, 300, 11);
    var ring = [hub];
    for (var i = 0; i < 6; i++) {
      var ang = i * Math.PI / 3;
      ring.push(mk(300 + Math.cos(ang) * 8, 300 + Math.sin(ang) * 8, 10));
    }
    var g6 = mkGame(ring);
    for (var pass = 0; pass < 8; pass++) step(g6, 1 / 60);
    var worst = 0;
    for (var i2 = 0; i2 < ring.length; i2++) {
      for (var j2 = i2 + 1; j2 < ring.length; j2++) {
        var pen = ring[i2].r + ring[j2].r - G.dist(ring[i2].x, ring[i2].y, ring[j2].x, ring[j2].y);
        if (pen > worst) worst = pen;
      }
    }
    ok('[单位] 六单位夹击后无残留重叠', worst <= SLOP + 0.5, 'maxPen=' + worst.toFixed(2));

    /* 7. 高速穿透：外部位移一步跨过对方，必须被挡下 */
    var runner = mk(100, 100, 11);
    var wall = mk(160, 100, 12);
    var g7 = mkGame([runner, wall]);
    moveUnit(runner, 90, 0, g7);     // 一步 90px，远超两者直径
    var d7 = G.dist(runner.x, runner.y, wall.x, wall.y);
    ok('[单位] 高速位移不穿透对方', d7 >= runner.r + wall.r - SLOP,
      'd=' + d7.toFixed(2) + ' x=' + runner.x.toFixed(1));
    ok('[单位] 高速位移确实前进了（没被整个吃掉）', runner.x > 105, 'x=' + runner.x.toFixed(1));

    /* 8. 墙体优先：被夹在墙与单位之间时，宁可留重叠也不进墙 */
    var wallWorld = {
      W: 40, H: 40,
      resolveCircle: function (x, y, r) { return { x: Math.max(x, 50 + r), y: y }; },
      isSolidAt: function (x) { return x < 50; }
    };
    var pa = mk(61, 100, 11), pb = mk(70, 100, 12);
    var g8 = mkGame([pa, pb], wallWorld);
    for (var w = 0; w < 6; w++) step(g8, 1 / 60);
    ok('[单位] 贴墙挤压不会把单位推进墙里',
      pa.x >= 50 + pa.r - 0.01 && pb.x >= 50 + pb.r - 0.01,
      'a.x=' + pa.x.toFixed(1) + ' b.x=' + pb.x.toFixed(1));

    /* 9. 死亡单位不参与 */
    var dead = mk(100, 100, 12); dead.alive = false;
    var alive = mk(105, 100, 11); alive.kind = 'player';
    step({ world: openWorld(), player: alive, enemies: [dead], state: 'playing' }, 1 / 60);
    ok('[单位] 死亡单位不参与碰撞', alive.x === 105 && dead.x === 100);

    /* 10. 非 playing 状态不求解 */
    var s1 = mk(100, 100, 11), s2 = mk(105, 100, 12);
    var gs = mkGame([s1, s2]); gs.state = 'paused';
    step(gs, 1 / 60);
    ok('[单位] 暂停时不做分离', s1.x === 100 && s2.x === 105);

    /* 11. 真实地图上的长时间模拟：既不重叠也不穿墙 */
    var W = G.World.generate(20261117, 1);
    var pl = G.createPlayer(W.spawn.x, W.spawn.y);
    var es = [];
    var rnd = G.mulberry32(4242);
    for (var k = 0; k < 8; k++) {
      var room = W.rooms[(k + 1) % W.rooms.length];
      var pos = W.randomFloorInRoom(room, rnd);
      var en = G.createEnemy(k % 2 ? 'crawler' : 'slime', 1);
      en.x = pos.x; en.y = pos.y; en.knockX = 0; en.knockY = 0;
      es.push(en);
    }
    var simG = { world: W, player: pl, enemies: es, state: 'playing' };
    var overlapFrames = 0, inWall = 0, nanSeen = false;
    for (var f = 0; f < 600; f++) {
      // 玩家朝最近的敌人冲，制造持续接触
      var tgt = null, bd = 1e9;
      for (var q = 0; q < es.length; q++) {
        var dd = G.dist(pl.x, pl.y, es[q].x, es[q].y);
        if (dd < bd) { bd = dd; tgt = es[q]; }
      }
      if (tgt) {
        var nn = G.norm(tgt.x - pl.x, tgt.y - pl.y);
        moveUnit(pl, nn.x * 190 / 60, nn.y * 190 / 60, simG);
      }
      for (var m2 = 0; m2 < es.length; m2++) {
        var n2 = G.norm(pl.x - es[m2].x, pl.y - es[m2].y);
        moveUnit(es[m2], n2.x * es[m2].speed / 60, n2.y * es[m2].speed / 60, simG);
      }
      step(simG, 1 / 60);

      var all = [pl].concat(es);
      for (var u1 = 0; u1 < all.length; u1++) {
        if (!isFinite(all[u1].x) || !isFinite(all[u1].y)) nanSeen = true;
        if (W.isSolidAt(all[u1].x, all[u1].y)) inWall++;
        for (var u2 = u1 + 1; u2 < all.length; u2++) {
          if (G.dist(all[u1].x, all[u1].y, all[u2].x, all[u2].y) < all[u1].r + all[u2].r - 1.0) {
            overlapFrames++;
          }
        }
      }
    }
    ok('[单位] 600 帧模拟无残留重叠', overlapFrames === 0, 'violations=' + overlapFrames);
    ok('[单位] 600 帧模拟无单位穿墙', inWall === 0, 'violations=' + inWall);
    ok('[单位] 模拟中坐标无 NaN', !nanSeen);

    return { cases: out };
  }

  G.Physics = {
    SLOP: SLOP,
    step: step,
    moveUnit: moveUnit,
    blockAt: blockAt,
    collect: collect,
    selfTest: selfTest
  };
})(window);
