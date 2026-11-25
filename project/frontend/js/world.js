/* ============================================================
   world.js —— 程序化地牢：生成 / 碰撞 / 绘制
   完全手写，无引擎、无瓦片编辑器、无素材文件
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  var T = G.TILE;

  var World = {
    W: 48,
    H: 34,
    grid: null,
    seed: 1,
    floor: 1,
    rooms: [],
    spawn: { x: 0, y: 0 },
    portal: { x: 0, y: 0 },
    pixelW: 0,
    pixelH: 0,
    decor: [],

    /* 手工地图（map.js）用到的附加字段，程序化地图留空即可。
       blocks 是像素空间的矩形障碍（桌子、书架、关着的门……）：
       它们不属于瓦片格，所以走不进 grid，只能单独一张表。

       mapId 是"这张图是谁"，剧情事件靠它绑图；程序化地牢也有个固定名字，
       这样 demo 剧本可以明确地只绑在无尽回廊上，不会跑到手工地图里去。
       handmade 是"这张图是怎么来的"，引擎靠它决定走去哪、要不要重开。 */
    mapId: '__procedural',
    mapName: '无尽回廊',
    handmade: false,
    blocks: [],
    props: null,

    /* ---------------- 生成 ---------------- */
    generate: function (seed, floor) {
      this.seed = seed >>> 0;
      this.floor = floor || 1;
      var rnd = G.mulberry32(this.seed);
      var W = this.W, H = this.H;

      this.grid = new Uint8Array(W * H);
      for (var i = 0; i < this.grid.length; i++) this.grid[i] = 1; // 1 = 墙

      this.rooms = [];
      var want = 13;
      var tries = 0;

      while (this.rooms.length < want && tries < 520) {
        tries++;
        var rw = 6 + Math.floor(rnd() * 6);
        var rh = 5 + Math.floor(rnd() * 4);
        var rx = 1 + Math.floor(rnd() * (W - rw - 2));
        var ry = 1 + Math.floor(rnd() * (H - rh - 2));

        var cand = { x: rx, y: ry, w: rw, h: rh, cx: rx + rw / 2, cy: ry + rh / 2 };
        var bad = false;
        for (var k = 0; k < this.rooms.length; k++) {
          var o = this.rooms[k];
          if (rx - 2 < o.x + o.w && rx + rw + 2 > o.x &&
              ry - 2 < o.y + o.h && ry + rh + 2 > o.y) { bad = true; break; }
        }
        if (bad) continue;

        this.rooms.push(cand);
        this.carveRect(rx, ry, rw, rh);
      }

      // 按 x 排序后串成链，保证连通；再补两条捷径形成环状路线
      var ordered = this.rooms.slice().sort(function (a, b) { return a.cx - b.cx; });
      for (var n = 1; n < ordered.length; n++) {
        this.corridor(ordered[n - 1], ordered[n], rnd);
      }
      for (var e = 0; e < 2 && ordered.length > 4; e++) {
        var a = ordered[Math.floor(rnd() * ordered.length)];
        var b = ordered[Math.floor(rnd() * ordered.length)];
        if (a !== b) this.corridor(a, b, rnd);
      }

      this.spawn = {
        x: ordered[0].cx * T,
        y: ordered[0].cy * T
      };

      // 传送门放在距出生点最远的房间
      var far = ordered[0], farD = -1;
      for (var f = 1; f < ordered.length; f++) {
        var d = G.dist(ordered[0].cx, ordered[0].cy, ordered[f].cx, ordered[f].cy);
        if (d > farD) { farD = d; far = ordered[f]; }
      }
      this.portal = { x: far.cx * T, y: far.cy * T };

      this.pixelW = W * T;
      this.pixelH = H * T;

      this.buildDecor(rnd);
      this.buildProps();
      return this;
    },

    // Keep decoration out of combat's RNG stream. Up to two small objects per
    // room occupy the north corners only when both supporting walls exist.
    buildProps: function () {
      this.props = []; this.blocks = [];
      for (var i = 0; i < this.rooms.length; i++) {
        var room = this.rooms[i];
        for (var side = 0; side < 2; side++) {
          var tx = side ? room.x + room.w - 1 : room.x, ty = room.y;
          if (!this.isWall(tx, ty - 1) || !this.isWall(tx + (side ? 1 : -1), ty)) continue;
          var x = tx * T + T * .5, y = ty * T + T * .5;
          if (G.dist(x, y, this.spawn.x, this.spawn.y) < T * 2 || G.dist(x, y, this.portal.x, this.portal.y) < T * 2) continue;
          var n = G.hash2(tx, ty, this.seed ^ 619);
          var kind = n < .42 ? 'urn' : n < .82 ? 'sack' : 'books';
          var solid = kind !== 'books';
          var p = { kind: kind, x: x, y: y, tw: .7, th: .7, rot: n * .8 - .4,
            solid: solid, solidNow: solid, pad: 5, lit: false, breakable: false };
          this.props.push(p);
          if (solid) this.blocks.push({ x0: x - 6.2, y0: y - 6.2, x1: x + 6.2, y1: y + 6.2, prop: p });
        }
      }
      this.blockCount = this.blocks.length;
    },

    carveRect: function (x, y, w, h) {
      for (var yy = y; yy < y + h; yy++) {
        for (var xx = x; xx < x + w; xx++) {
          if (xx > 0 && yy > 0 && xx < this.W - 1 && yy < this.H - 1) {
            this.grid[yy * this.W + xx] = 0;
          }
        }
      }
    },

    corridor: function (a, b, rnd) {
      var ax = Math.floor(a.cx), ay = Math.floor(a.cy);
      var bx = Math.floor(b.cx), by = Math.floor(b.cy);
      var wide = rnd() < 0.4 ? 2 : 1;

      var x0 = Math.min(ax, bx), x1 = Math.max(ax, bx);
      var y0 = Math.min(ay, by), y1 = Math.max(ay, by);

      for (var x = x0; x <= x1; x++) {
        for (var w = 0; w < wide; w++) this.setFloor(x, ay + w);
      }
      for (var y = y0; y <= y1; y++) {
        for (var v = 0; v < wide; v++) this.setFloor(bx + v, y);
      }
    },

    setFloor: function (x, y) {
      if (x > 0 && y > 0 && x < this.W - 1 && y < this.H - 1) {
        this.grid[y * this.W + x] = 0;
      }
    },

    buildDecor: function (rnd) {
      this.decor.length = 0;
      for (var i = 0; i < 90; i++) {
        var tx = 1 + Math.floor(rnd() * (this.W - 2));
        var ty = 1 + Math.floor(rnd() * (this.H - 2));
        if (this.grid[ty * this.W + tx] !== 0) continue;
        this.decor.push({
          x: tx * T + rnd() * T,
          y: ty * T + rnd() * T,
          r: 1.4 + rnd() * 3.4,
          a: 0.05 + rnd() * 0.12,
          kind: rnd() < 0.72 ? 'moss' : 'crack'
        });
      }
    },

    /* ---------------- 查询 ----------------
       两个概念必须分开：
         isWall    画不画成"墙"（有高度、有侧面）。渲染器只看这个。
         isBlocked 走不走得过去。碰撞只看这个。
       程序化地图里两者重合（grid 只有 0/1），手工地图多出一个"虚空"格
       （grid = 2）：它挡路，但不画出来 —— 这样不规则轮廓才不会有
       一圈突兀的墙把场景框住。
       -------------------------------------------------- */
    isWall: function (tx, ty) {
      if (!this.grid) return true;
      if (tx < 0 || ty < 0 || tx >= this.W || ty >= this.H) return true;
      return this.grid[ty * this.W + tx] === 1;
    },

    isBlocked: function (tx, ty) {
      if (!this.grid) return true;
      if (tx < 0 || ty < 0 || tx >= this.W || ty >= this.H) return true;
      return this.grid[ty * this.W + tx] !== 0;
    },

    isSolidAt: function (px, py) {
      return this.isBlocked(Math.floor(px / T), Math.floor(py / T));
    },

    centerOf: function (tx, ty) {
      return { x: tx * T + T / 2, y: ty * T + T / 2 };
    },

    randomFloorInRoom: function (room, rnd) {
      var tx = room.x + Math.floor(rnd() * (room.w - 2)) + 1;
      var ty = room.y + Math.floor(rnd() * (room.h - 2)) + 1;
      return { x: tx * T + T / 2, y: ty * T + T / 2 };
    },

    /* ---------------- 碰撞：圆 vs 瓦片 + 矩形障碍 ----------------
       策略：每轮只解决"穿透最深"的那一块，做最小平移，然后重新采样。
       逐块顺序推出会互相打架，在内角处累积过冲，这是穿墙的根因。

       瓦片和手工地图的道具（桌子/书架/关着的门）在这里合并成同一轮求解：
         · 分成两轮的话，桌子会把玩家推进墙里，墙再把他推回来，来回抖
         · 道具在像素空间，瓦片在格空间，但"最深穿透"这个判据对两者是一样的
       -------------------------------------------------- */
    resolveCircle: function (x, y, r) {
      var r2 = r * r;
      var blocks = this.blocks;

      for (var iter = 0; iter < 8; iter++) {
        var minTx = Math.floor((x - r) / T);
        var maxTx = Math.floor((x + r) / T);
        var minTy = Math.floor((y - r) / T);
        var maxTy = Math.floor((y + r) / T);

        var best = false;   // 本轮是否存在穿透
        var bestDepth = 0;
        var bx = 0, by = 0;

        /* 记录一次候选穿透：只有更深的那次才替换方向 */
        var probe = function (left, top, right, bottom) {
          var nx = G.clamp(x, left, right);
          var ny = G.clamp(y, top, bottom);
          var dx = x - nx, dy = y - ny;
          var d2 = dx * dx + dy * dy;
          if (d2 >= r2) return;

          var depth, ux, uy;
          if (d2 > 1e-6) {
            var d = Math.sqrt(d2);
            depth = r - d;
            ux = dx / d;
            uy = dy / d;
          } else {
            // 圆心已在矩形内部：沿最近的一条边推出（深度带有 r 的惩罚）
            var toL = x - left, toR = right - x;
            var toT = y - top, toB = bottom - y;
            var m = Math.min(toL, toR, toT, toB);
            depth = r + m;
            if (m === toL) { ux = -1; uy = 0; }
            else if (m === toR) { ux = 1; uy = 0; }
            else if (m === toT) { ux = 0; uy = -1; }
            else { ux = 0; uy = 1; }
          }

          if (depth > bestDepth) {
            bestDepth = depth;
            best = true;
            bx = ux; by = uy;
          }
        };

        for (var ty = minTy; ty <= maxTy; ty++) {
          for (var tx = minTx; tx <= maxTx; tx++) {
            if (!this.isBlocked(tx, ty)) continue;
            probe(tx * T, ty * T, tx * T + T, ty * T + T);
          }
        }

        if (blocks && blocks.length) {
          for (var b = 0; b < blocks.length; b++) {
            var k = blocks[b];
            // 粗筛：圆心到矩形的最近点距离都超过半径，就不必细算
            if (x + r < k.x0 || x - r > k.x1 || y + r < k.y0 || y - r > k.y1) continue;
            probe(k.x0, k.y0, k.x1, k.y1);
          }
        }

        if (!best) break; // 已无重叠
        x += bx * (bestDepth + 0.01);
        y += by * (bestDepth + 0.01);
      }

      // 兜底：仍然埋在实心格里（例如被强推到厚墙中心），吸附到最近的可行走瓦片
      if (this.isBlocked(Math.floor(x / T), Math.floor(y / T))) {
        var snapped = this.nearestFreeCenter(x, y, 8);
        if (snapped) { x = snapped.x; y = snapped.y; }
      }

      return { x: x, y: y };
    },

    /* 环形向外搜索最近的可行走瓦片中心 */
    nearestFreeCenter: function (x, y, maxRing) {
      var cx = Math.floor(x / T), cy = Math.floor(y / T);
      for (var ring = 0; ring <= (maxRing || 6); ring++) {
        var best = null, bestD = Infinity;
        for (var oy = -ring; oy <= ring; oy++) {
          for (var ox = -ring; ox <= ring; ox++) {
            if (Math.max(Math.abs(ox), Math.abs(oy)) !== ring) continue;
            var tx = cx + ox, ty = cy + oy;
            if (this.isBlocked(tx, ty)) continue;
            var px = tx * T + T / 2, py = ty * T + T / 2;
            if (this.blocksIn && this.blocksIn(px, py)) continue;  // 别把人塞进桌子里
            var d = G.dist(x, y, px, py);
            if (d < bestD) { bestD = d; best = { x: px, y: py }; }
          }
        }
        if (best) return best;
      }
      return null;
    },

    /* 某个像素点是否落在道具障碍里（膨胀一点点，避免"刚好贴着"）。
       resolveCircle 走的是"最深穿透"，这里只要一个是非判断。 */
    blocksIn: function (x, y, slack) {
      var blocks = this.blocks;
      if (!blocks || !blocks.length) return false;
      var s = slack || 0;
      for (var i = 0; i < blocks.length; i++) {
        var b = blocks[i];
        if (x >= b.x0 - s && x <= b.x1 + s && y >= b.y0 - s && y <= b.y1 + s) return true;
      }
      return false;
    },

    /* 视线检测：粗粒度步进采样，供远程敌人判断是否开火。
       书架、祭坛这类道具也算遮挡 —— 不然"躲在柜子后面"就是不成立的战术。 */
    hasLineOfSight: function (x0, y0, x1, y1) {
      var d = G.dist(x0, y0, x1, y1);
      var steps = Math.ceil(d / (T * 0.45));
      if (steps <= 1) return true;
      for (var i = 1; i < steps; i++) {
        var t = i / steps;
        var sx = x0 + (x1 - x0) * t, sy = y0 + (y1 - y0) * t;
        if (this.isSolidAt(sx, sy)) return false;
        if (this.blocksIn(sx, sy)) return false;
      }
      return true;
    },

    /* ---------------- 绘制 ----------------
       3D 像素管线存在时直接委托给 render3d.js；
       下方 2D 实现保留为无 WebGL/无离屏缓冲环境下的降级路径。
       -------------------------------------------------- */
    draw: function (ctx, cam) {
      if (G.Render3D && G.Render3D.drawWorld) {
        G.Render3D.drawWorld(this);
        return;
      }
      this.draw2D(ctx, cam);
    },

    draw2D: function (ctx, cam) {
      var tx0 = Math.max(0, Math.floor(cam.x / T) - 1);
      var ty0 = Math.max(0, Math.floor(cam.y / T) - 1);
      var tx1 = Math.min(this.W - 1, Math.ceil((cam.x + G.VIEW_W) / T) + 1);
      var ty1 = Math.min(this.H - 1, Math.ceil((cam.y + G.VIEW_H) / T) + 1);

      var seed = this.floor * 77;

      // 地面
      for (var ty = ty0; ty <= ty1; ty++) {
        for (var tx = tx0; tx <= tx1; tx++) {
          if (this.isWall(tx, ty)) continue;
          // 4x4 分块 + 单格细节，避免整屏均匀噪点，形成石板分区
          var block = G.hash2(tx >> 2, ty >> 2, seed + 5);
          var h = G.hash2(tx, ty, seed) * 0.45 + block * 0.55;
          var x = tx * T, y = ty * T;
          var shade = 0.16 + h * 0.10;
          var lv = 26 + shade * 210;
          ctx.fillStyle = 'rgb(' + Math.round(lv - 4) + ',' +
                                    Math.round(lv + 1) + ',' +
                                    Math.round(lv + 14) + ')';
          ctx.fillRect(x, y, T, T);

          if (h > 0.62) {
            ctx.fillStyle = 'rgba(150, 190, 230, 0.06)';
            ctx.fillRect(x + 6, y + 7, T - 12, 1);
          }
          if (h < 0.28) {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.10)';
            ctx.fillRect(x + 3, y + 3, T - 6, T - 6);
          }
          // 石板缝
          ctx.fillStyle = 'rgba(0, 0, 0, 0.10)';
          ctx.fillRect(x, y, T, 1);
          ctx.fillRect(x, y, 1, T);
        }
      }

      // 墙脚环境光遮蔽：靠墙一侧压暗，建立空间纵深
      for (ty = ty0; ty <= ty1; ty++) {
        for (tx = tx0; tx <= tx1; tx++) {
          if (this.isWall(tx, ty)) continue;
          var fx = tx * T, fy = ty * T;
          if (this.isWall(tx, ty - 1)) grad(ctx, fx, fy, fx, fy + 9, 'rgba(0,0,0,0.42)', 'rgba(0,0,0,0)');
          if (this.isWall(tx, ty + 1)) grad(ctx, fx, fy + T, fx, fy + T - 9, 'rgba(0,0,0,0.42)', 'rgba(0,0,0,0)');
          if (this.isWall(tx - 1, ty)) grad(ctx, fx, fy, fx + 9, fy, 'rgba(0,0,0,0.34)', 'rgba(0,0,0,0)');
          if (this.isWall(tx + 1, ty)) grad(ctx, fx + T, fy, fx + T - 9, fy, 'rgba(0,0,0,0.34)', 'rgba(0,0,0,0)');
        }
      }

      // 装饰
      for (var i = 0; i < this.decor.length; i++) {
        var dc = this.decor[i];
        if (dc.x < cam.x - 40 || dc.x > cam.x + G.VIEW_W + 40) continue;
        if (dc.y < cam.y - 40 || dc.y > cam.y + G.VIEW_H + 40) continue;
        ctx.fillStyle = dc.kind === 'moss'
          ? 'rgba(86, 170, 130, ' + dc.a + ')'
          : 'rgba(0, 0, 0, ' + (dc.a * 1.6) + ')';
        ctx.beginPath();
        ctx.arc(dc.x, dc.y, dc.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 墙体：先画侧面阴影，再画墙顶，形成伪立体
      for (ty = ty0; ty <= ty1; ty++) {
        for (tx = tx0; tx <= tx1; tx++) {
          if (!this.isWall(tx, ty)) continue;
          var wx = tx * T, wy = ty * T;
          var wh = G.hash2(tx, ty, seed + 13);

          var openBelow = !this.isWall(tx, ty + 1);
          var openAbove = !this.isWall(tx, ty - 1);

          if (openBelow) {
            grad(ctx, wx, wy + T, wx, wy + T + 16, 'rgba(0,0,0,0.55)', 'rgba(0,0,0,0)');
          }

          var top = Math.round(15 + wh * 10);
          var wg = ctx.createLinearGradient(wx, wy, wx, wy + T);
          wg.addColorStop(0, 'rgb(' + (top + 7) + ',' + (top + 13) + ',' + (top + 27) + ')');
          wg.addColorStop(1, 'rgb(' + (top - 4) + ',' + (top + 1) + ',' + (top + 12) + ')');
          ctx.fillStyle = wg;
          ctx.fillRect(wx, wy, T, T);

          if (openAbove) {
            ctx.fillStyle = 'rgba(165, 200, 240, 0.34)';
            ctx.fillRect(wx, wy, T, 2);
          }
          if (openBelow) {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
            ctx.fillRect(wx, wy + T - 3, T, 3);
          }
          if (!this.isWall(tx - 1, ty)) {
            ctx.fillStyle = 'rgba(150, 185, 225, 0.10)';
            ctx.fillRect(wx, wy, 1, T);
          }
          if (!this.isWall(tx + 1, ty)) {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
            ctx.fillRect(wx + T - 1, wy, 1, T);
          }
          if (wh > 0.82) {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
            ctx.fillRect(wx + 4, wy + 5, T - 8, T - 10);
          }
        }
      }
    }
  };

  function grad(ctx, x0, y0, x1, y1, c0, c1) {
    var g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, c0);
    g.addColorStop(1, c1);
    ctx.fillStyle = g;
    ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0) || 1, Math.abs(y1 - y0) || 1);
  }

  G.World = World;

  /* 基础移动与体力的唯一参数源；地图切换/检查点只保存资源状态，不保存按键或速度。 */
  G.Movement = Object.freeze({
    walkSpeed: 140,
    runSpeed: 200,
    get runMultiplier() { return this.runSpeed / this.walkSpeed; },
    maxStamina: 100,
    drainPerSecond: 20,
    recoverPerSecond: 25,
    recoveryDelay: 1,
    resumeStamina: 20,
    blendPerSecond: 6,
    // 两种步态共用距离驱动的相位；跑步每步长 20%，步频仍随实际速度提高。
    runStrideScale: 1.2,
    runWeight: function (p, speed) {
      return G.clamp((speed / Math.max(1, p.speed) - 1) / (this.runMultiplier - 1), 0, 1);
    },
    phasePerDistance: function (p, speed) {
      return 11 / Math.max(1, p.speed) / (1 + (this.runStrideScale - 1) * this.runWeight(p, speed));
    },
    capture: function (p) {
      return p ? { stamina: p.stamina, recoveryDelay: p.staminaDelay, exhausted: p.runExhausted } : null;
    },
    restore: function (p, saved) {
      p.stamina = saved && Number.isFinite(saved.stamina) ? G.clamp(saved.stamina, 0, p.maxStamina) : p.maxStamina;
      p.staminaDelay = saved && Number.isFinite(saved.recoveryDelay) ? G.clamp(saved.recoveryDelay, 0, this.recoveryDelay) : 0;
      p.runExhausted = p.stamina === 0 || !!(saved && saved.exhausted);
      p.runBlend = 0;
      p.running = false;
      p.knockX = p.knockY = 0;
      p.knockHitStrength = 0;
      p.knockHitPending = false;
    }
  });

  G.PlayerKnockback = Object.freeze({
    speedPerDamage: 35,
    minSpeed: 180,
    maxSpeed: 360,
    decayPerSecond: 10,
    stopSpeed: 2
  });

  /* ------------------------------------------------------------
     实体工厂（放在 world.js，供测试与游戏共用）
     ------------------------------------------------------------ */
  G.createPlayer = function (x, y) {
    return {
      kind: 'player',
      x: x, y: y,
      vx: 0, vy: 0,
      knockX: 0, knockY: 0,
      knockHitStrength: 0, knockHitPending: false,
      z: 0, vz: 0, grounded: true,
      justLanded: false, landImpact: 0, movementState: 'idle',
      r: 11,
      hp: 100, maxHp: 100,
      speed: G.Movement.walkSpeed,
      stamina: G.Movement.maxStamina, maxStamina: G.Movement.maxStamina,
      staminaDelay: 0, runExhausted: false, running: false, runBlend: 0,
      facing: 0,
      dirX: 1, dirY: 0,
      attackCd: 0,
      attacking: 0,
      swing: 0,
      invuln: 0,
      anim: 0,
      hurtFlash: 0,
      walkPhase: 0
    };
  };

  G.ENEMY_TYPES = {
    slime: { hp: 34, speed: 62, dmg: 9, r: 12, aggro: 260, color: '#7ad08a', score: 10, coins: 2 },
    crawler: { hp: 26, speed: 92, dmg: 7, r: 10, aggro: 320, color: '#d8a24f', score: 12, coins: 2 },
    shooter: { hp: 22, speed: 54, dmg: 6, r: 11, aggro: 420, color: '#9d8ce8', score: 16, coins: 3 }
  };

  G.createEnemy = function (type, floor) {
    var base = G.ENEMY_TYPES[type] || G.ENEMY_TYPES.slime;
    var growth = 1 + (floor - 1) * 0.22;
    return {
      kind: 'enemy',
      type: type,
      x: 0, y: 0,
      vx: 0, vy: 0,
      r: base.r,
      maxHp: Math.round(base.hp * growth),
      hp: Math.round(base.hp * growth),
      speed: base.speed * (1 + (floor - 1) * 0.04),
      dmg: Math.round(base.dmg * (1 + (floor - 1) * 0.16)),
      aggro: base.aggro,
      coins: base.coins,
      score: base.score,
      color: base.color,
      state: 'idle',
      faceYaw: Math.random() * 6.28,
      attackCd: 0,
      hurtFlash: 0,
      anim: Math.random() * 6.28,
      wobble: Math.random() * 6.28,
      alive: true
    };
  };
})(window);
