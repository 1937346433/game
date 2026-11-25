/* ============================================================
   core.js —— 引擎无关的基础设施层
   数学 / 随机 / 输入 / 相机 / 音效 / 粒子 / 存档 / 测试
   全部手写，不依赖任何引擎或第三方库
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G || (window.G = {});

  G.VERSION = '0.1.0';
  G.TILE = 32;
  G.VIEW_W = 960;
  G.VIEW_H = 540;

  /* ------------------------------------------------------------
     数学
     ------------------------------------------------------------ */
  G.clamp = function (v, a, b) { return v < a ? a : (v > b ? b : v); };
  G.lerp = function (a, b, t) { return a + (b - a) * t; };
  G.len = function (x, y) { return Math.sqrt(x * x + y * y); };
  G.dist = function (ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay;
    return Math.sqrt(dx * dx + dy * dy);
  };
  G.norm = function (x, y) {
    var l = G.len(x, y);
    if (l < 0.00001) return { x: 0, y: 0 };
    return { x: x / l, y: y / l };
  };
  G.angleDiff = function (a, b) {
    var d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  };

  // 挥剑的动画与命中判定共用同一条轨迹：时间（秒）、朝向、手位与剑身端点。
  // 三段：前摇 0–80 ms（剑从肩侧落到身后蓄势，不产生命中）、挥砍 80–170 ms
  // （命中窗口，剑身水平扫过 ±1.15 rad）、后摇 170–330 ms（顺势带过后提剑回肩，不产生命中）。
  // 运行期的接触表与输入缓冲只存于 WeakMap，不进存档。
  var attackStates = new WeakMap();
  var attackTiming = { duration: .33, windup: .08, activeEnd: .17, settle: .24 };
  // 关键姿态：手位 x/y/z（角色局部，x 向前、y 向左）、剑身偏航/俯仰、躯干扭转。
  var SWORD_REST = [1,-10,14,-.5,-1.1,0];        // 剑斜立在右肩侧：出现与消失时的朝向
  var SWORD_COCK = [3.4,-10.6,17.6,-1.15,0,-.15]; // 前摇终点：剑平举在右后方
  var SWORD_END = [5.8,-5.8,16.6,1.15,.2,.17];    // 挥砍终点：剑尖略低，扫到左前方
  var SWORD_FOLLOW = [4.4,-6,16,1.5,.3,.11];      // 顺势带过后停住
  var STRIKE_EXIT = .6; // 挥砍结束时保留的角速度（相对平均速度），交给后摇减速
  var FOLLOW_POWER = STRIKE_EXIT*(SWORD_END[3]-SWORD_COCK[3])/(attackTiming.activeEnd-attackTiming.windup)*
    (attackTiming.settle-attackTiming.activeEnd)/(SWORD_FOLLOW[3]-SWORD_END[3]);
  var BLADE_BASE = 6.8, BLADE_TIP = 27, BLADE_DROP = .1; // 手 → 武器骨 [2,0,-.1]，剑刃在网格里占 [4.8..25]
  var swordLocal = new Float64Array(6);
  function attackSmooth(t) { t = G.clamp(t,0,1); return t*t*(3-2*t); }
  function swordMix(a, b, u) { for (var i=0;i<6;i++) swordLocal[i]=a[i]+(b[i]-a[i])*u; }
  // 角色局部空间里的剑：只依赖时间，动画、判定与范围推导都从这里取值。
  function swordAt(t) {
    var c=attackTiming, u;
    if (t<=c.windup) swordMix(SWORD_REST,SWORD_COCK,attackSmooth(t/c.windup));
    else if (t<=c.activeEnd) {
      // 起步速度为零、越挥越快，末端带着余速离开命中窗口。
      u=(t-c.windup)/(c.activeEnd-c.windup);
      swordMix(SWORD_COCK,SWORD_END,(3-STRIKE_EXIT)*u*u+(STRIKE_EXIT-2)*u*u*u);
    } else if (t<=c.settle) {
      // 接住挥砍末速度并减到零，偏航角速度在 170 ms 处连续。
      u=(t-c.activeEnd)/(c.settle-c.activeEnd);
      swordMix(SWORD_END,SWORD_FOLLOW,1-Math.pow(1-u,FOLLOW_POWER));
    } else {
      // 收剑：先把剑提起来，再转回肩侧 —— 剑经过身前时已接近竖直，不会读成第二次横扫。
      u=G.clamp((t-c.settle)/(c.duration-c.settle),0,1);
      swordMix(SWORD_FOLLOW,SWORD_REST,attackSmooth(u));
      swordLocal[3]=G.lerp(SWORD_FOLLOW[3],SWORD_REST[3],attackSmooth((u-.25)/.75));
      swordLocal[4]=G.lerp(SWORD_FOLLOW[4],SWORD_REST[4],attackSmooth(u/.6));
    }
    return swordLocal;
  }
  // 由挥砍阶段的剑身轨迹推出判定范围（角色局部、水平面内，角色站立不动时）。
  var attackSweep = (function () {
    var c=attackTiming, reach=0, inner=Infinity, low=Infinity, high=-Infinity;
    for (var i=0;i<=180;i++) {
      var k=swordAt(c.windup+(c.activeEnd-c.windup)*i/180), cp=Math.cos(k[4]), sp=Math.sin(k[4]);
      for (var end=0;end<2;end++) {
        var along=(end?BLADE_TIP:BLADE_BASE)*cp-BLADE_DROP*sp;
        var d=Math.hypot(k[0]+along*Math.cos(k[3]),k[1]+along*Math.sin(k[3]));
        var z=k[2]-(end?BLADE_TIP:BLADE_BASE)*sp-BLADE_DROP*cp;
        if(end)reach=Math.max(reach,d);else inner=Math.min(inner,d);
        low=Math.min(low,z);high=Math.max(high,z);
      }
    }
    return Object.freeze({ reach: reach, inner: inner, low: low, high: high,
      from: SWORD_COCK[3], to: SWORD_END[3], blade: BLADE_TIP-BLADE_BASE });
  })();
  // range 只用于候选目标粗筛：剑尖最远距离 + 容差；真正的命中仍是剑身线段与目标体积相交。
  var attackConfig = Object.freeze({ duration: attackTiming.duration, windup: attackTiming.windup,
    activeEnd: attackTiming.activeEnd, settle: attackTiming.settle, buffer: .11, hitPause: .024,
    range: Math.ceil(attackSweep.reach+4), padding: 4, arc: SWORD_END[3], damage: 19, cd: .33,
    critChance: .18, critMul: 1.9, knockback: 130 });
  G.PlayerAttack = {
    config: attackConfig,
    sweep: attackSweep,
    state: function (p, world) {
      var s = attackStates.get(p);
      if (!s || s.world !== world) {
        s = {world:world,active:false,time:0,previous:0,aim:0,buffer:0,pause:0,
          contacts:[],confirmed:false,serial:0};
        attackStates.set(p,s);
        p.attacking = 0; p.swing = 0;
      }
      return s;
    },
    peek: function (p) { return attackStates.get(p); },
    clearBuffer: function (p) { var s = p && attackStates.get(p); if (s) s.buffer = 0; },
    reset: function (p) { if (!p) return; attackStates.delete(p); p.attacking = 0; p.swing = 0; },
    elapsed: function (p) {
      var s = attackStates.get(p);
      return s && s.active ? s.time : G.clamp(attackConfig.duration - (p.attacking || 0),0,attackConfig.duration);
    },
    movement: function (time) {
      var load = time < attackConfig.windup ? attackSmooth(time/attackConfig.windup) :
        time <= attackConfig.activeEnd ? 1 : 1-attackSmooth((time-attackConfig.activeEnd)/(attackConfig.duration-attackConfig.activeEnd));
      return 1-.42*load;
    },
    pose: function (p, out, time, x, y, z) {
      var s = attackStates.get(p), t = time === undefined ? this.elapsed(p) : time;
      var k = swordAt(t);
      var facing = Number.isFinite(p.facing) ? p.facing : Math.atan2(p.dirY||0,p.dirX===undefined?1:p.dirX);
      var aim = s && s.active ? s.aim : facing;
      var release=attackSmooth((t-attackConfig.activeEnd)/(attackConfig.duration-attackConfig.activeEnd));
      aim += G.angleDiff(aim,facing)*release;
      var c=Math.cos(aim), sn=Math.sin(aim), hx=k[0], hy=k[1];
      out.yaw=aim; out.swing=k[3]; out.pitch=k[4];
      out.body=k[5]; out.angle=aim+out.swing;
      // weight 只管手臂与躯干从移动姿态过渡到出剑姿态；剑身朝向始终取 angle/pitch。
      out.weight=attackSmooth(t/.035)*(1-attackSmooth((t-attackConfig.settle)/(attackConfig.duration-attackConfig.settle)));
      out.phase=t<attackConfig.windup?'windup':t<attackConfig.activeEnd?'strike':t<attackConfig.duration?'recover':'idle';
      out.x=(x===undefined?p.x:x)+hx*c-hy*sn;
      out.y=(y===undefined?p.y:y)+hx*sn+hy*c;
      out.z=(z===undefined?(p.z||0):z)+k[2];
      var ca=Math.cos(out.angle),sa=Math.sin(out.angle),cp=Math.cos(out.pitch),sp=Math.sin(out.pitch);
      // weight 为 1 时（35 ms 起至 settle，覆盖整个挥砍阶段）这两个端点与网格剑刃重合。
      out.baseX=out.x+BLADE_BASE*ca*cp-BLADE_DROP*ca*sp; out.baseY=out.y+BLADE_BASE*sa*cp-BLADE_DROP*sa*sp; out.baseZ=out.z-BLADE_BASE*sp-BLADE_DROP*cp;
      out.tipX=out.x+BLADE_TIP*ca*cp-BLADE_DROP*ca*sp; out.tipY=out.y+BLADE_TIP*sa*cp-BLADE_DROP*sa*sp; out.tipZ=out.z-BLADE_TIP*sp-BLADE_DROP*cp;
      return out;
    }
  };

  // 随身光源只允许出现在玩家可达的一侧；精确线段检测不会跳过薄门板。
  // out 由调用方复用；padding 给有体积的小火球留出安全间隙。
  G.clampLightOffset = function (world, player, dx, dy, out, padding) {
    var pad = padding || 0, px = player.x, py = player.y;
    function crosses(x, y, x0, y0, x1, y1) {
      x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
      if (Math.max(px, x) < x0 || Math.min(px, x) > x1 ||
          Math.max(py, y) < y0 || Math.min(py, y) > y1) return false;
      var vx = x - px, vy = y - py, enter = 0, exit = 1, a, b;
      if (vx) { a = (x0 - px) / vx; b = (x1 - px) / vx;
        enter = Math.max(enter, Math.min(a, b)); exit = Math.min(exit, Math.max(a, b)); }
      if (vy) { a = (y0 - py) / vy; b = (y1 - py) / vy;
        enter = Math.max(enter, Math.min(a, b)); exit = Math.min(exit, Math.max(a, b)); }
      return enter <= exit;
    }
    function clear(x, y) {
      if (world.isSolidAt && world.isSolidAt(x, y) || world.blocksIn && world.blocksIn(x, y, pad)) return false;
      var blocks = world.blocks || [];
      for (var i = 0; i < blocks.length; i++) {
        var b = blocks[i];
        if (crosses(x, y, b.x0, b.y0, b.x1, b.y1)) return false;
      }
      if (world.isWall) {
        var T = G.TILE, x0 = Math.floor((Math.min(px, x) - pad) / T), x1 = Math.floor((Math.max(px, x) + pad) / T);
        var y0 = Math.floor((Math.min(py, y) - pad) / T), y1 = Math.floor((Math.max(py, y) + pad) / T);
        for (var ty = y0; ty <= y1; ty++) for (var tx = x0; tx <= x1; tx++) {
          if (world.isWall(tx, ty) && crosses(x, y, tx * T, ty * T, (tx + 1) * T, (ty + 1) * T)) return false;
        }
      }
      return !world.hasLineOfSight || world.hasLineOfSight(px, py, x, y);
    }
    var fraction = 1;
    while (fraction > .06 && !clear(px + dx * fraction, py + dy * fraction)) fraction *= .5;
    if (!clear(px + dx * fraction, py + dy * fraction)) fraction = 0;
    out.x = px + dx * fraction; out.y = py + dy * fraction;
  };

  // 随身光源的世界空间弹簧。单位质量：刚度 response²，阻尼 2*response（临界阻尼）。
  // 对一帧内线性移动的目标精确积分，保留独立速度，避免固定 lerp 系数随帧率改变手感。
  var lightTarget = {}, lightPrevious = {};
  function lightSpringAxis(f, axis, velocity, previousTarget, target, dt, response, decay) {
    var speed = (target - f[previousTarget]) / dt;
    var offset = f[axis] - f[previousTarget] + 2 * speed / response;
    var relativeVelocity = f[velocity] - speed, impulse = relativeVelocity + response * offset;
    f[axis] = target - 2 * speed / response + (offset + impulse * dt) * decay;
    f[velocity] = speed + (relativeVelocity - response * impulse * dt) * decay;
    f[previousTarget] = target;
  }
  G.LightFollow = {
    needsSnap: function (f, player, config, frozen) {
      var dx = player.x - f.playerX, dy = player.y - f.playerY, dz = (player.z || 0) - f.playerZ;
      return (frozen && (dx !== 0 || dy !== 0 || dz !== 0)) ||
        dx * dx + dy * dy + dz * dz > config.teleportDistance * config.teleportDistance;
    },
    step: function (f, world, player, dx, dy, z, dt, config, snap) {
      G.clampLightOffset(world, player, dx, dy, lightTarget, config.padding);
      lightPrevious.x = f.x; lightPrevious.y = f.y;
      if (snap) {
        f.x = f.targetX = lightTarget.x; f.y = f.targetY = lightTarget.y; f.z = f.targetZ = z;
        f.vx = f.vy = f.vz = 0;
      } else if (dt > 0) {
        var decay = Math.exp(-config.response * dt);
        lightSpringAxis(f, 'x', 'vx', 'targetX', lightTarget.x, dt, config.response, decay);
        lightSpringAxis(f, 'y', 'vy', 'targetY', lightTarget.y, dt, config.response, decay);
        lightSpringAxis(f, 'z', 'vz', 'targetZ', z, dt, config.response, decay);
      }
      if (snap || dt > 0) {
        f.playerX = player.x; f.playerY = player.y; f.playerZ = player.z || 0;
      }
      var nx = f.x, ny = f.y;
      if (!snap) G.clampLightOffset(world, lightPrevious, f.x - lightPrevious.x, f.y - lightPrevious.y, f, config.padding);
      dx = f.x - player.x; dy = f.y - player.y;
      var distance = Math.sqrt(dx * dx + dy * dy);
      // 正常走跑不会触及此上限；异常外力也不能把照明遗留在远处。
      if (distance > config.maxDistance) {
        f.x = player.x + dx * config.maxDistance / distance;
        f.y = player.y + dy * config.maxDistance / distance;
      }
      // 同时检查飞行线段与玩家到光源的线段，转过墙角后仍留在玩家可照到的一侧。
      G.clampLightOffset(world, player, f.x - player.x, f.y - player.y, f, config.padding);
      var cx = f.x - nx, cy = f.y - ny, correction = cx * cx + cy * cy;
      var intoWall = f.vx * cx + f.vy * cy;
      if (correction > 1e-12 && intoWall < 0) {
        f.vx -= cx * intoWall / correction; f.vy -= cy * intoWall / correction;
      }
    }
  };

  /* mulberry32：小而稳定的确定性伪随机，用于地图生成与掉落重放 */
  G.mulberry32 = function (seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  /* 二维哈希，用于瓦片装饰的确定性抖动 */
  G.hash2 = function (x, y, seed) {
    var h = (x * 374761393 + y * 668265263 + (seed || 0) * 1442695040888963407) >>> 0;
    h = (h ^ (h >>> 13)) >>> 0;
    h = Math.imul(h, 1274126177) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };

  /* ------------------------------------------------------------
     输入
     ------------------------------------------------------------ */
  var KEYMAP = {
    KeyW: 'up', ArrowUp: 'up',
    KeyS: 'down', ArrowDown: 'down',
    KeyA: 'left', ArrowLeft: 'left',
    KeyD: 'right', ArrowRight: 'right',
    KeyJ: 'attack', KeyK: 'attack', Space: 'attack',
    ShiftLeft: 'run', ShiftRight: 'run',
    KeyL: 'jump',
    KeyE: 'interact', KeyB: 'inventory',
    KeyN: 'journal',
    Enter: 'confirm',
    Escape: 'pause', KeyP: 'pause',
    KeyR: 'restart'
  };
  var PREVENT = { up: 1, down: 1, left: 1, right: 1, attack: 1, run: 1, jump: 1 };

  var held = Object.create(null);
  var fresh = Object.create(null);
  var physical = Object.create(null);
  var inputEpoch = 0;

  G.Input = {
    init: function () {
      window.addEventListener('keydown', function (e) {
        var act = KEYMAP[e.code] || KEYMAP[e.key];
        if (!act) return;
        if (act === 'pause' && e.repeat) return;
        if (PREVENT[act]) e.preventDefault();
        if (!held[act]) fresh[act] = true;
        physical[e.code || e.key] = act;
        held[act] = true;
      }, { passive: false });

      window.addEventListener('keyup', function (e) {
        var act = KEYMAP[e.code] || KEYMAP[e.key];
        if (!act) return;
        delete physical[e.code || e.key];
        held[act] = Object.keys(physical).some(function (code) { return physical[code] === act; });
      });

      window.addEventListener('blur', function () {
        inputEpoch++;
        held = Object.create(null);
        fresh = Object.create(null);
        physical = Object.create(null);
      });
    },
    down: function (a) { return !!held[a]; },
    pressed: function (a) { return !!fresh[a]; },
    epoch: function () { return inputEpoch; },
    /* 消费一次按下：只清掉"本帧新按下"的边沿。
       held 保持不动 —— 否则键盘自动重复（keydown repeat）会把它重新点亮，
       变成按住不放就连续触发。剧情层用它防止同一次按键被两处逻辑各吃一遍。 */
    consume: function (a) { fresh[a] = false; },
    endFrame: function () { fresh = Object.create(null); },
    clear: function () { inputEpoch++; held = Object.create(null); fresh = Object.create(null); physical = Object.create(null); },
    axis: function () {
      return {
        x: (held.right ? 1 : 0) - (held.left ? 1 : 0),
        y: (held.down ? 1 : 0) - (held.up ? 1 : 0)
      };
    }
  };

  /* ------------------------------------------------------------
     音效：WebAudio 现场合成，无音频文件
     ------------------------------------------------------------ */
  G.Audio = {
    ctx: null,
    master: null,
    volume: 0.55,
    ready: false,

    unlock: function () {
      if (this.ready) return;
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume * 0.45;
        this.master.connect(this.ctx.destination);
        this.ready = true;
      } catch (err) {
        this.ready = false;
      }
    },

    setVolume: function (v) {
      this.volume = G.clamp(v, 0, 1);
      if (this.master) this.master.gain.value = this.volume * 0.45;
    },

    blip: function (freq, dur, type, gain, slideTo) {
      if (!this.ready) return;
      try {
        var t = this.ctx.currentTime;
        var osc = this.ctx.createOscillator();
        var env = this.ctx.createGain();
        osc.type = type || 'sine';
        osc.frequency.setValueAtTime(freq, t);
        if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
        env.gain.setValueAtTime(0.0001, t);
        env.gain.exponentialRampToValueAtTime(gain || 0.14, t + Math.min(0.02, dur * 0.3));
        env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        osc.connect(env);
        env.connect(this.master);
        osc.start(t);
        osc.stop(t + dur + 0.02);
      } catch (err) { /* 音频不可用时静默降级 */ }
    },

    play: function (name) {
      switch (name) {
        case 'hit': this.blip(210, 0.1, 'square', 0.12, 90); break;
        case 'crit': this.blip(520, 0.14, 'square', 0.14, 140); break;
        case 'hurt': this.blip(150, 0.22, 'sawtooth', 0.16, 60); break;
        case 'kill': this.blip(300, 0.18, 'triangle', 0.1, 120); break;
        case 'coin': this.blip(880, 0.09, 'triangle', 0.1, 1320); break;
        case 'heal': this.blip(620, 0.22, 'sine', 0.11, 940); break;
        case 'portal': this.blip(240, 0.5, 'sine', 0.12, 720); break;
        case 'shoot': this.blip(340, 0.1, 'sawtooth', 0.07, 220); break;
        case 'start': this.blip(300, 0.3, 'sine', 0.1, 620); break;
        case 'over': this.blip(220, 0.6, 'sawtooth', 0.12, 70); break;
        /* 剧情用音效：不加新素材，还是同一条 blip 合成管线 */
        case 'pickup': this.blip(660, 0.16, 'triangle', 0.09, 990); break;
        case 'door': this.blip(120, 0.42, 'sawtooth', 0.09, 74); break;
        case 'thud': this.blip(90, 0.34, 'square', 0.13, 46); break;
        case 'wood-hit': this.blip(140, 0.09, 'triangle', 0.12, 65); break;
        case 'wood-break':
          this.blip(185, 0.18, 'sawtooth', 0.1, 45);
          this.blip(620, 0.065, 'square', 0.055, 110);
          this.blip(92, 0.26, 'triangle', 0.12, 35);
          break;
        case 'whisper': this.blip(300, 0.5, 'sine', 0.05, 176); break;
        default: break;
      }
    }
  };

  /* ------------------------------------------------------------
     相机：平滑跟随 + 边界钳制 + 屏幕震动
     ------------------------------------------------------------ */
  G.Camera = {
    x: 0, y: 0,
    shake: 0,
    ox: 0, oy: 0,

    follow: function (tx, ty, dt, world) {
      var k = 1 - Math.exp(-9 * dt);
      this.x = G.lerp(this.x, tx - G.VIEW_W / 2, k);
      this.y = G.lerp(this.y, ty - G.VIEW_H / 2, k);
      this.clampTo(world);
    },

    snapTo: function (tx, ty, world) {
      this.x = tx - G.VIEW_W / 2;
      this.y = ty - G.VIEW_H / 2;
      this.clampTo(world);
      if (G.Render3D && G.Render3D.snap) G.Render3D.snap(tx, ty);
    },

    clampTo: function (world) {
      if (!world) return;
      var mw = world.pixelW, mh = world.pixelH;
      this.x = mw > G.VIEW_W ? G.clamp(this.x, 0, mw - G.VIEW_W) : (mw - G.VIEW_W) / 2;
      this.y = mh > G.VIEW_H ? G.clamp(this.y, 0, mh - G.VIEW_H) : (mh - G.VIEW_H) / 2;
    },

    kick: function (amt) { this.shake = Math.min(20, this.shake + amt); },

    update: function (dt) {
      this.shake *= Math.exp(-8 * dt);
      if (this.shake < 0.12) this.shake = 0;
      this.ox = (Math.random() - 0.5) * this.shake * 2;
      this.oy = (Math.random() - 0.5) * this.shake * 2;
    }
  };

  /* ------------------------------------------------------------
     特效：粒子 + 飘字
     ------------------------------------------------------------ */
  var parts = [];
  var floats = [];

  /* 颜色字符串 → 数值分量，供 3D 粒子直接叠加到像素缓冲 */
  function colorRGB(str) {
    var out = { r: 240, g: 201, b: 135 };
    if (!str || typeof str !== 'string') return out;
    var s = str.trim();
    if (s.charAt(0) === '#') {
      var hx = s.slice(1);
      if (hx.length === 3) hx = hx[0] + hx[0] + hx[1] + hx[1] + hx[2] + hx[2];
      if (hx.length >= 6) {
        out.r = parseInt(hx.slice(0, 2), 16) || 0;
        out.g = parseInt(hx.slice(2, 4), 16) || 0;
        out.b = parseInt(hx.slice(4, 6), 16) || 0;
      }
      return out;
    }
    var m = s.match(/(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/);
    if (m) {
      out.r = G.clamp(parseFloat(m[1]) || 0, 0, 255);
      out.g = G.clamp(parseFloat(m[2]) || 0, 0, 255);
      out.b = G.clamp(parseFloat(m[3]) || 0, 0, 255);
    }
    return out;
  }

  G.FX = {
    reset: function (options) {
      parts.length = 0; floats.length = 0;
      if (G.FootDust) G.FootDust.reset();
      // 场景粒子清理可保留随身计时效果；读档先清理，再由续玩快照还原剩余寿命。
      if (!(options && options.keepPlayerEffects)) {
        if (G.Fireflies) G.Fireflies.reset();
        if (G.BottledFlame) G.BottledFlame.reset();
      }
    },

    /* 供 3D 渲染器读取（粒子在世界空间，带独立高度） */
    items: function () { return parts; },
    floating: function () { return floats; },

    burst: function (x, y, count, color, speed, size) {
      var rgb = colorRGB(color);
      for (var i = 0; i < count; i++) {
        var a = Math.random() * Math.PI * 2;
        var s = (speed || 120) * (0.35 + Math.random() * 0.85);
        parts.push({
          x: x, y: y,
          z: 6 + Math.random() * 20,
          vx: Math.cos(a) * s,
          vy: Math.sin(a) * s,
          vz: 14 + Math.random() * 26,
          life: 0.35 + Math.random() * 0.45,
          max: 0.8,
          size: (size || 3) * (0.6 + Math.random() * 0.9),
          color: color || '#f0c987',
          r: rgb.r, g: rgb.g, b: rgb.b,
          drag: 3.2
        });
      }
    },

    num: function (x, y, text, color) {
      floats.push({
        x: x + (Math.random() - 0.5) * 8,
        y: y - 6,
        text: String(text),
        color: color || '#ffffff',
        life: 0.75,
        max: 0.75,
        vy: -52
      });
    },

    update: function (dt) {
      var i, p;
      for (i = parts.length - 1; i >= 0; i--) {
        p = parts[i];
        p.life -= dt;
        if (p.life <= 0) { parts.splice(i, 1); continue; }
        var d = Math.exp(-p.drag * dt);
        p.vx *= d;
        p.vy *= d;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vz *= Math.exp(-2.2 * dt);
        p.z += p.vz * dt;
        if (p.z < 1) { p.z = 1; p.vz = 0; }
      }
      for (i = floats.length - 1; i >= 0; i--) {
        var f = floats[i];
        f.life -= dt;
        if (f.life <= 0) { floats.splice(i, 1); continue; }
        f.y += f.vy * dt;
        f.vy *= Math.exp(-2.4 * dt);
      }
    },

    draw: function (ctx) {
      var i, p;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (i = 0; i < parts.length; i++) {
        p = parts[i];
        ctx.globalAlpha = G.clamp(p.life / p.max, 0, 1) * 0.9;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (i = 0; i < floats.length; i++) {
        var f = floats[i];
        var t = G.clamp(f.life / f.max, 0, 1);
        ctx.globalAlpha = t;
        ctx.font = '700 14px "GamePixel", "Segoe UI", sans-serif';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(6,9,14,0.85)';
        ctx.strokeText(f.text, f.x, f.y);
        ctx.fillStyle = f.color;
        ctx.fillText(f.text, f.x, f.y);
      }
      ctx.restore();
    },

    count: function () { return parts.length + floats.length; }
  };

  /* ------------------------------------------------------------
     存档：localStorage，带降级
     ------------------------------------------------------------ */
  G.Save = {
    KEY: 'crow5.dungeon.save.v1',

    defaults: function () {
      return {
        best: 0, coins: 0, runs: 0, volume: 0.55, difficulty: 'normal',
        story: { flags: {}, seen: {}, interactions: {} },
        // 跨周目结局图鉴记录：重置单周目剧情进度时不清空。
        endings: {},
        // 两种玩法各有一个续玩位置；旧存档没有快照时仍保留原有剧情与设置。
        sessions: { story: null, endless: null }, resumeSlot: null
      };
    },

    read: function () {
      var base = this.defaults();
      try {
        var raw = window.localStorage.getItem(this.KEY);
        if (!raw) return base;
        var o = JSON.parse(raw);
        for (var k in base) {
          if (Object.prototype.hasOwnProperty.call(base, k) && o && o[k] !== undefined && o[k] !== null) {
            base[k] = o[k];
          }
        }
      } catch (err) { /* 无 localStorage（file:// 或隐私模式）时退回默认值 */ }
      return base;
    },

    write: function (data) {
      try {
        window.localStorage.setItem(this.KEY, JSON.stringify(data));
        return true;
      } catch (err) {
        return false;
      }
    }
  };

  /* ------------------------------------------------------------
     自检：纯逻辑断言，可在 test/selftest.html 中独立运行
     ------------------------------------------------------------ */
  G.Test = {
    run: function () {
      var out = [];
      function ok(name, cond, detail) {
        out.push({ name: name, pass: !!cond, detail: detail || '' });
      }

      ok('clamp 边界', G.clamp(-5, 0, 10) === 0 && G.clamp(50, 0, 10) === 10 && G.clamp(5, 0, 10) === 5);
      ok('lerp 中点', Math.abs(G.lerp(0, 100, 0.25) - 25) < 1e-9);
      ok('dist 3-4-5', Math.abs(G.dist(0, 0, 3, 4) - 5) < 1e-9);
      ok('angleDiff 环绕', Math.abs(G.angleDiff(Math.PI * 0.95, -Math.PI * 0.95) - 0.1 * Math.PI) < 1e-6);

      var r1 = G.mulberry32(12345), r2 = G.mulberry32(12345);
      var same = true;
      for (var i = 0; i < 50; i++) if (r1() !== r2()) { same = false; break; }
      ok('随机数可复现', same);

      var rr = G.mulberry32(999);
      var inRange = true;
      for (var j = 0; j < 500; j++) {
        var v = rr();
        if (!(v >= 0 && v < 1)) { inRange = false; break; }
      }
      ok('随机数落在 [0,1)', inRange);

      // 世界生成
      var W = G.World;
      W.generate(20261116, 1);
      var floors = 0;
      for (var t = 0; t < W.grid.length; t++) if (W.grid[t] === 0) floors++;
      ok('地图生成出可行走区域', floors > 500, 'floor tiles=' + floors);
      ok('地图边界为墙', W.isWall(0, 0) && W.isWall(W.W - 1, W.H - 1) && W.isWall(-1, 5));
      ok('房间数量合理', W.rooms.length >= 5, 'rooms=' + W.rooms.length);

      // 碰撞求解：把圆心塞进墙里，应被推出
      var r = W.rooms[0];
      var wx = (r.x - 1) * G.TILE + G.TILE / 2;
      var wy = (r.y + 1) * G.TILE + G.TILE / 2;
      var res = W.resolveCircle(wx, wy, 11);
      ok('碰撞求解把实体推出墙体', !W.isWall(Math.floor(res.x / G.TILE), Math.floor(res.y / G.TILE)),
        'res=' + Math.round(res.x) + ',' + Math.round(res.y));

      // 数值公式
      var e1 = G.createEnemy('slime', 1);
      var e2 = G.createEnemy('slime', 10);
      ok('敌人属性随层数成长', e2.maxHp > e1.maxHp, e1.maxHp + ' -> ' + e2.maxHp);
      ok('敌人半径为正', e1.r > 0 && e2.r > 0);

      var p = G.createPlayer(100, 100);
      ok('玩家初始血量', p.hp === p.maxHp && p.maxHp > 0, 'hp=' + p.hp);

      // 存档序列化
      var d = G.Save.defaults();
      var round = JSON.parse(JSON.stringify(d));
      ok('存档结构可序列化', round.best === 0 && round.difficulty === 'normal');

      var pass = 0;
      for (var k = 0; k < out.length; k++) if (out[k].pass) pass++;
      return { total: out.length, pass: pass, cases: out };
    }
  };
})(window);
