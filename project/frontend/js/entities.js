/* ============================================================
   entities.js —— 实体行为与渲染
   玩家 / 敌人 / 子弹 / 拾取物，全部手绘，无精灵图
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  var T = G.TILE;

  /* ---------------- 通用移动：先移动再解碰撞 ----------------
     physics.js 在场时委托给它：那条路径除了墙体，还会挡住其他单位，
     并对高速位移拆子步防穿透。这里保留原实现作为降级路径 ——
     测试页可能只加载 entities.js 而不加载 physics.js。 */
  function moveWithCollision(e, dx, dy, world, g, impactSpeed) {
    if (g && G.Physics) { G.Physics.moveUnit(e, dx, dy, g, impactSpeed); return; }
    if (g && impactSpeed && G.Breakables) G.Breakables.collide(g, e, dx, dy, impactSpeed);
    // 降级路径也拆小步，避免击退一步跨到薄门板的另一侧。
    var steps = Math.max(1, Math.ceil(G.len(dx, dy) / 6));
    var sx = dx / steps, sy = dy / steps, p;
    for (var i = 0; i < steps; i++) {
      if (sx) {
        var oldX = e.x;
        p = world.resolveCircle(e.x + sx, e.y, e.r);
        // 求解后仍处于墙内则丢弃这一轴的位移（极窄缝隙下的保险）
        if (world.isSolidAt(p.x, p.y)) p.x = oldX;
        e.x = p.x;
        if (p.y !== e.y && !world.isSolidAt(p.x, p.y)) e.y = p.y;
      }
      if (sy) {
        var oldY = e.y;
        p = world.resolveCircle(e.x, e.y + sy, e.r);
        if (world.isSolidAt(p.x, p.y)) p.y = oldY;
        e.x = p.x;
        e.y = p.y;
      }
    }
  }

  var PLAYER_ATK = G.PlayerAttack.config;
  var bladePose = {}, impact = { x:0, y:0, z:0 };

  /* ============================================================
     玩家
     ============================================================ */
  function recoverStamina(p, dt) {
    var recovering = Math.max(0, dt - p.staminaDelay);
    p.staminaDelay = Math.max(0, p.staminaDelay - dt);
    p.stamina = Math.min(p.maxStamina, p.stamina + G.Movement.recoverPerSecond * recovering);
  }

  function movePlayerSegment(g, dir, dt, run) {
    var p = g.player, config = G.Movement, beforeX = p.x, beforeY = p.y;
    var target = run ? 1 : 0, before = p.runBlend;
    var changeTime = Math.min(dt, Math.abs(target - before) / config.blendPerSecond);
    var after = before + Math.sign(target - before) * config.blendPerSecond * changeTime;
    // 对切换区间积分，30/60/120 FPS 下的总位移一致；没有瞬时加速或向前弹射。
    var average = ((before + after) * .5 * changeTime + after * (dt - changeTime)) / dt;
    p.runBlend = after;
    var speed = p.speed * (1 + (config.runMultiplier - 1) * average);
    var attack = G.PlayerAttack.peek(p);
    if (attack && attack.active) speed *= G.PlayerAttack.movement((attack.previous + attack.time) * .5);
    moveWithCollision(p, dir.x * speed * dt, dir.y * speed * dt, g.world, g, run ? speed : 0);
    var distance = G.dist(beforeX, beforeY, p.x, p.y);
    p.running = run && distance > .000001;
    if (distance <= .000001) p.runBlend = 0;
    if (p.running) {
      p.stamina = Math.max(0, p.stamina - config.drainPerSecond * dt);
      p.staminaDelay = config.recoveryDelay;
      if (p.stamina < .0000001) { p.stamina = 0; p.runExhausted = true; p.running = false; }
    } else recoverStamina(p, dt);
  }

  function applyPlayerKnockback(p, dmg, dx, dy) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    var n = G.norm(dx, dy);
    if (!n.x && !n.y) return;
    var config = G.PlayerKnockback;
    var strength = G.clamp(dmg * config.speedPerDamage, config.minSpeed, config.maxSpeed);
    // 同帧只取最强冲量；同强度保留先命中的方向，避免夹击相消或速度暴涨。
    if (strength <= (p.knockHitStrength || 0)) return;
    p.knockHitStrength = strength;
    p.knockX = n.x * strength;
    p.knockY = n.y * strength;
  }

  function updatePlayerKnockback(g, dt) {
    var p = g.player;
    if (!p.knockX && !p.knockY) return;
    var config = G.PlayerKnockback, speed = G.len(p.knockX, p.knockY);
    if (speed <= config.stopSpeed) { p.knockX = p.knockY = 0; return; }
    // 对指数速度积分，并精确截到停止阈值，长短帧的总退让距离一致。
    var time = Math.min(dt, Math.log(speed / config.stopSpeed) / config.decayPerSecond);
    var decay = Math.exp(-config.decayPerSecond * time);
    var travel = (1 - decay) / config.decayPerSecond;
    var dx = p.knockX * travel, dy = p.knockY * travel;
    var oldX = p.x, oldY = p.y;
    moveWithCollision(p, dx, dy, g.world, g);
    p.knockX *= decay;
    p.knockY *= decay;
    // 完全受阻的轴停止施力，切向保留，仍可沿墙面或单位边缘滑动。
    if (dx && (p.x - oldX) * dx <= 0) p.knockX = 0;
    if (dy && (p.y - oldY) * dy <= 0) p.knockY = 0;
    if (G.len(p.knockX, p.knockY) <= config.stopSpeed + .0000001) p.knockX = p.knockY = 0;
  }

  function updatePlayer(g, dt) {
    if (!(dt>0) || !isFinite(dt) || (g.state && g.state!=='playing') || !g.player || g.player.hp<=0) return;
    dt=Math.min(dt,.05);
    var p=g.player, input=g.input, pressed=input.pressed('attack'), jump=input.pressed('jump');
    var state=G.PlayerAttack.peek(p), steps=pressed||state&&(state.active||state.buffer>0)?Math.ceil(dt*120):1;
    var frame=dt/steps, vx=0,vy=0,landed=false,impact=0;
    for(var i=0;i<steps;i++) {
      updatePlayerStep(g,frame,i===0&&pressed,i===0&&jump);
      vx+=p.vx/steps;vy+=p.vy/steps;landed=landed||p.justLanded;impact=Math.max(impact,p.landImpact);
    }
    p.vx=vx;p.vy=vy;p.justLanded=landed;p.landImpact=impact;
  }

  function updatePlayerStep(g, dt, attackPressed, jumpPressed) {
    var p = g.player;
    var input = g.input;
    if (!(dt > 0) || !isFinite(dt) || (g.state && g.state !== 'playing') || p.hp <= 0) return;
    dt = Math.min(dt, .05);
    p.knockHitStrength = 0;
    p.knockHitPending = false;
    var oldX = p.x, oldY = p.y;
    var config = G.Movement, runHeld = !!(input.down && input.down('run'));
    p.justLanded = false;
    p.landImpact = 0;

    p.attackCd = Math.max(0, p.attackCd - dt);
    p.invuln = Math.max(0, p.invuln - dt);
    p.hurtFlash = Math.max(0, p.hurtFlash - dt);
    var ax = input.axis(), dir = G.norm(ax.x, ax.y), isMoving = !!(ax.x || ax.y);
    var attack = G.PlayerAttack.state(p, g.world), oldZ = p.z || 0;
    var epoch = input.epoch ? input.epoch() : 0;
    if (attack.inputEpoch !== epoch) { attack.buffer = 0; attack.inputEpoch = epoch; }
    attack.buffer = Math.max(0, attack.buffer - dt);
    if (attackPressed) attack.buffer = PLAYER_ATK.buffer;
    if (!attack.active && p.attackCd <= 0 && attack.buffer > 0) {
      attack.active = true; attack.time = 0; attack.pause = 0; attack.contacts.length = 0;
      attack.confirmed = false; attack.serial++; attack.buffer = 0;
      attack.aim = isMoving ? Math.atan2(dir.y,dir.x) : p.facing;
      p.dirX = Math.cos(attack.aim); p.dirY = Math.sin(attack.aim); p.facing = attack.aim;
      p.attackCd = PLAYER_ATK.cd;
      G.Audio.blip(300, .06, 'sine', .03, 240);
    }
    attack.previous = attack.time;
    if (attack.active) {
      var hold = Math.min(dt, attack.pause);
      attack.pause -= hold;
      attack.time = Math.min(PLAYER_ATK.duration, attack.time + dt - hold);
      p.attacking = Math.max(0, PLAYER_ATK.duration - attack.time);
      p.swing = attack.time;
    } else p.attacking = 0;
    if (p.stamina < .0000001) { p.stamina = 0; p.runExhausted = true; }
    // 耗尽锁存：恢复到阈值且松开 Shift 才解锁，持续按住不会周期性跑停。
    if (p.runExhausted && !runHeld && p.stamina >= config.resumeStamina) p.runExhausted = false;
    if (isMoving) {
      if (!attack.active || attack.previous >= PLAYER_ATK.activeEnd) {
        p.dirX = dir.x; p.dirY = dir.y; p.facing = Math.atan2(dir.y, dir.x);
      }
      var runTime = runHeld && !p.runExhausted ? Math.min(dt, p.stamina / config.drainPerSecond) : 0;
      if (runTime > 0 && dt - runTime < .000000001) runTime = dt;
      if (runTime > 0) movePlayerSegment(g, dir, runTime, true);
      if (dt > runTime) movePlayerSegment(g, dir, dt - runTime, false);
    } else {
      p.running = false; p.runBlend = 0;
      recoverStamina(p, dt);
    }
    if (p.runExhausted && !runHeld && p.stamina >= config.resumeStamina) p.runExhausted = false;

    // 实际受控位移而非按键意图：顶墙不扬尘，被敌人挤开也不算脚步。
    p.vx = (p.x - oldX) / dt;
    p.vy = (p.y - oldY) / dt;
    var distance = G.dist(oldX, oldY, p.x, p.y);
    var moving = distance > 0.01;
    p.movementState = moving ? (p.running ? 'run' : 'walk') : 'idle';
    if (p.grounded !== false && jumpPressed) {
      p.grounded = false;
      p.vz = 180;
    }
    // 短跳只增加视觉高度，水平碰撞照旧，不可跳过墙、桌子或单位。
    if (p.grounded === false) {
      p.z += p.vz * dt - 360 * dt * dt;
      p.vz -= 720 * dt;
      p.movementState = p.vz > 0 ? 'jump' : 'fall';
      if (p.z <= 0 && p.vz < 0) {
        p.z = 0;
        p.landImpact = -p.vz;
        p.vz = 0;
        p.grounded = true;
        p.justLanded = true;
        p.movementState = 'land';
      }
    }
    if (p.grounded !== false && moving) p.walkPhase += distance * config.phasePerDistance(p, distance / dt);

    // 外力独立于受控速度、步态与体力；空中也走同一套水平碰撞。
    updatePlayerKnockback(g, dt);

    if (attack.active) {
      resolveAttack(g, p, attack, oldX, oldY, oldZ);
      if (attack.time >= PLAYER_ATK.duration) { attack.active = false; p.attacking = 0; }
    }

    p.anim += dt;

    // 拾取
    for (var i = g.pickups.length - 1; i >= 0; i--) {
      var it = g.pickups[i];
      var d = G.dist(p.x, p.y, it.x, it.y);
      if (d < 46) {
        // 吸附
        var n = G.norm(p.x - it.x, p.y - it.y);
        it.x += n.x * 220 * dt;
        it.y += n.y * 220 * dt;
      }
      if (d < 18) {
        g.pickups.splice(i, 1);
        if (it.type === 'coin') {
          g.stats.coins += it.value;
          G.Audio.play('coin');
        } else if (it.type === 'heart') {
          p.hp = Math.min(p.maxHp, p.hp + 22);
          G.Audio.play('heal');
          G.FX.num(p.x, p.y - 18, '+22', '#7ee6a8');
        }
      }
    }
  }

  function segmentBox(x0,y0,x1,y1,b,pad) {
    var enter=0,leave=1;
    for (var axis=0;axis<2;axis++) {
      var origin=axis?y0:x0, delta=axis?y1-y0:x1-x0;
      var lo=(axis?b.y0:b.x0)-pad, hi=(axis?b.y1:b.x1)+pad;
      if (Math.abs(delta)<1e-9) { if(origin<lo||origin>hi)return false; }
      else { var a=(lo-origin)/delta,c=(hi-origin)/delta;if(a>c){var swap=a;a=c;c=swap;}
        enter=Math.max(enter,a);leave=Math.min(leave,c);if(enter>leave)return false; }
    }
    return true;
  }
  function attackPath(world,x0,y0,x1,y1,target) {
    if (world.isWall) {
      var minX=Math.floor(Math.min(x0,x1)/T),maxX=Math.floor(Math.max(x0,x1)/T);
      var minY=Math.floor(Math.min(y0,y1)/T),maxY=Math.floor(Math.max(y0,y1)/T);
      for(var y=minY;y<=maxY;y++)for(var x=minX;x<=maxX;x++)if(world.isWall(x,y)&&
        segmentBox(x0,y0,x1,y1,{x0:x*T,y0:y*T,x1:(x+1)*T,y1:(y+1)*T},0))return false;
    } else if (world.hasLineOfSight && !world.hasLineOfSight(x0,y0,x1,y1)) return false;
    var blocks=world.blocks||[];
    for(var i=0;i<blocks.length;i++)if(blocks[i].prop!==target&&segmentBox(x0,y0,x1,y1,blocks[i],0))return false;
    return true;
  }
  function bladeHits(target, box) {
    var b=bladePose,dx=b.tipX-b.baseX,dy=b.tipY-b.baseY;
    var t=G.clamp(((target.x-b.baseX)*dx+(target.y-b.baseY)*dy)/(dx*dx+dy*dy||1),0,1);
    impact.x=b.baseX+dx*t;impact.y=b.baseY+dy*t;impact.z=b.baseZ+(b.tipZ-b.baseZ)*t;
    var top=box?(target.h||22):target.type==='slime'?24:target.type==='crawler'?18:40;
    if(impact.z < -PLAYER_ATK.padding || impact.z>top+PLAYER_ATK.padding)return false;
    return box ? segmentBox(b.baseX,b.baseY,b.tipX,b.tipY,box,PLAYER_ATK.padding) :
      Math.hypot(target.x-impact.x,target.y-impact.y)<=target.r+PLAYER_ATK.padding;
  }
  function resolveAttack(g,p,s,oldX,oldY,oldZ) {
    var lo=Math.max(s.previous,PLAYER_ATK.windup),hi=Math.min(s.time,PLAYER_ATK.activeEnd);
    if(hi<=lo||s.time<=s.previous)return;
    // Subsample the SAME blade path used by the rig; even a 50 ms frame cannot
    // skip the strike. Contacts survive across frames but never into a new swing.
    var count=Math.max(1,Math.ceil((hi-lo)*240)),hitAny=false,props=g.world.props||[];
    for(var step=0;step<=count;step++) {
      var time=lo+(hi-lo)*step/count,u=(time-s.previous)/(s.time-s.previous);
      var ox=G.lerp(oldX,p.x,u),oy=G.lerp(oldY,p.y,u),oz=G.lerp(oldZ,p.z||0,u);
      G.PlayerAttack.pose(p,bladePose,time,ox,oy,oz);
      for(var i=0;i<g.enemies.length;i++) {
        var e=g.enemies[i];
        if(!e.alive||s.contacts.indexOf(e)>=0||Math.hypot(e.x-ox,e.y-oy)>PLAYER_ATK.range+e.r)continue;
        if(!bladeHits(e,null)||!attackPath(g.world,ox,oy,impact.x,impact.y,e))continue;
        s.contacts.push(e);
        var crit=Math.random()<PLAYER_ATK.critChance;
        var dmg=Math.round(PLAYER_ATK.damage*(crit?PLAYER_ATK.critMul:1)*(.9+Math.random()*.2));
        damageEnemy(g,e,dmg,crit,e.x-ox,e.y-oy,PLAYER_ATK.knockback);hitAny=true;
      }
      if(G.Breakables)for(var j=0;j<props.length;j++) {
        var prop=props[j];
        if(prop.kind!=='barrel'||prop.breakable===false||prop.broken||s.contacts.indexOf(prop)>=0||
          Math.hypot(prop.x-ox,prop.y-oy)>PLAYER_ATK.range+T)continue;
        var hw=Math.max(2,(prop.tw||1)*T/2-(prop.pad===undefined?1.5:prop.pad));
        var hh=Math.max(2,(prop.th||1)*T/2-(prop.pad===undefined?1.5:prop.pad));
        var box={x0:prop.x-hw,x1:prop.x+hw,y0:prop.y-hh,y1:prop.y+hh};
        if(!bladeHits(prop,box)||!attackPath(g.world,ox,oy,impact.x,impact.y,prop))continue;
        s.contacts.push(prop);
        if(G.Breakables.damage(g,prop,PLAYER_ATK.damage,prop.x-ox,prop.y-oy))hitAny=true;
      }
      if(hitAny&&!s.confirmed) {
        s.pause=Math.max(0,PLAYER_ATK.hitPause-(s.time-time));
        s.time=time;p.attacking=PLAYER_ATK.duration-time;p.swing=time;
        break;
      }
    }
    if(hitAny&&!s.confirmed) {
      s.confirmed=true;
      G.Camera.kick(5.5);G.Audio.play('hit');
    }
  }

  function damageEnemy(g, e, dmg, crit, dx, dy, knock) {
    if (!e.alive || !(dmg > 0) || !Number.isFinite(dmg)) return;
    e.hp -= dmg;
    if (G.Blood) G.Blood.impact(g, e, dx, dy, dmg);
    e.hurtFlash = 0.16;
    g.stats.dealt += dmg;

    var n = G.norm(dx, dy);
    var kb = knock / (e.type === 'slime' ? 1.6 : 1);
    e.knockX = n.x * kb;
    e.knockY = n.y * kb;

    G.FX.num(e.x, e.y - e.r - 6, dmg, crit ? '#ffd98a' : '#ffffff');
    G.FX.burst(e.x, e.y, crit ? 12 : 7, crit ? '#ffcf7a' : '#e9d6b0', crit ? 200 : 140, 2.6);

    if (crit) G.Audio.play('crit');

    if (e.hp <= 0) killEnemy(g, e);
  }

  function killEnemy(g, e) {
    if (!e.alive) return;
    e.alive = false;
    g.stats.kills++;
    G.Audio.play('kill');
    G.FX.burst(e.x, e.y, 18, e.color, 210, 3.4);
    G.Camera.kick(4);

    var coins = e.coins;
    for (var i = 0; i < coins; i++) {
      g.pickups.push({
        type: 'coin',
        x: e.x + (Math.random() - 0.5) * 14,
        y: e.y + (Math.random() - 0.5) * 14,
        value: 1 + Math.floor(Math.random() * 2),
        bob: Math.random() * 6.28,
        life: 22
      });
    }
    if (Math.random() < 0.16) {
      g.pickups.push({ type: 'heart', x: e.x, y: e.y, bob: Math.random() * 6.28, life: 20 });
    }
    if (G.Quests) G.Quests.notify('kill', e.type, 1, g);
    /* 剧情刷出的一波敌人（Game.spawnWave）共用一个 tag。最后一只倒下时把这一波的旗子立起来，
       剧情那边用 trigger:'when' 接着往下播。旗子名记在敌人自己身上，所以读档续玩后照样作数。 */
    if (e.tag && e.clearFlag && G.Story && G.Story.setFlag &&
        !g.enemies.some(function (other) { return other !== e && other.alive && other.tag === e.tag; })) {
      G.Story.setFlag(e.clearFlag, 1);
    }
  }

  /* ============================================================
     敌人 AI
     ============================================================ */
  function updateEnemy(g, e, dt) {
    var p = g.player;
    var world = g.world;

    e.hurtFlash = Math.max(0, e.hurtFlash - dt);
    e.attackCd = Math.max(0, e.attackCd - dt);
    e.anim += dt;
    e.wobble += dt * 3;

    // 击退位移衰减
    if (e.knockX || e.knockY) {
      moveWithCollision(e, e.knockX * dt, e.knockY * dt, world, g);
      var decay = Math.exp(-9 * dt);
      e.knockX *= decay;
      e.knockY *= decay;
      if (Math.abs(e.knockX) < 2) e.knockX = 0;
      if (Math.abs(e.knockY) < 2) e.knockY = 0;
    }

    var dx = p.x - e.x, dy = p.y - e.y;
    var d = Math.sqrt(dx * dx + dy * dy) || 1;
    var n = { x: dx / d, y: dy / d };
    var sees = world.hasLineOfSight(e.x, e.y, p.x, p.y);

    // 3D 渲染需要朝向：追猎时面向玩家，待机时缓慢游走
    if (d < e.aggro && sees) {
      e.faceYaw = Math.atan2(dy, dx);
    } else {
      e.faceYaw = (e.faceYaw === undefined ? e.wobble : e.faceYaw) + Math.sin(e.wobble * 0.6) * dt * 1.2;
    }

    e.state = (d < e.aggro && sees) ? 'chase' : 'idle';

    if (e.state === 'chase') {
      if (e.type === 'shooter') {
        // 保持距离，输出投射物
        var want = 210;
        var mv = d > want + 24 ? 1 : (d < want - 40 ? -1 : 0);
        moveWithCollision(e, n.x * e.speed * mv * dt, n.y * e.speed * mv * dt, world, g);

        if (e.attackCd <= 0 && sees) {
          e.attackCd = 1.7;
          g.bullets.push({
            x: e.x, y: e.y,
            vx: n.x * 205, vy: n.y * 205,
            r: 5, dmg: e.dmg, life: 3.2,
            color: '#c2b0ff'
          });
          G.Audio.play('shoot');
        }
        // 侧向漂移，避免站桩
        var strafe = e.wobble * 0.4;
        moveWithCollision(e, -n.y * Math.cos(strafe) * 26 * dt, n.x * Math.cos(strafe) * 26 * dt, world, g);
      } else {
        var sp = e.speed * (e.type === 'crawler' ? 1 : 1);
        if (e.type === 'crawler') {
          // 起伏突进
          sp *= 0.75 + Math.abs(Math.sin(e.wobble * 1.6)) * 0.75;
        }
        moveWithCollision(e, n.x * sp * dt, n.y * sp * dt, world, g);
      }

      // 接触伤害
      if (d < e.r + p.r + 2 && e.attackCd <= 0) {
        e.attackCd = 0.85;
        hurtPlayer(g, e.dmg, dx, dy);
      }
    } else {
      // 待机漂移
      moveWithCollision(e, Math.sin(e.wobble * 0.7) * 16 * dt, Math.cos(e.wobble * 0.9) * 12 * dt, world, g);
    }

    /* 单位之间的分离统一交给 G.Physics.step，在 game.js 里所有单位
       移动完之后跑一次。原先这里有个"每个敌人遍历一遍其他敌人"的
       互推循环，三个问题：
         · 推完不检查墙，能把同伴顶进墙里；
         · 谁先 update 谁先推，同一对单位一帧被处理两次，力道翻倍；
         · 只管敌人之间，玩家照样能被怪物整个盖住。
       physics.js 不在场时（只加载 entities.js 的测试页）退回旧行为。 */
    if (!G.Physics) {
      for (var i = 0; i < g.enemies.length; i++) {
        var o = g.enemies[i];
        if (o === e || !o.alive) continue;
        var ox = o.x - e.x, oy = o.y - e.y;
        var od = Math.sqrt(ox * ox + oy * oy);
        var minD = e.r + o.r;
        if (od > 0.001 && od < minD) {
          var push = (minD - od) * 0.5;
          var on = { x: ox / od, y: oy / od };
          e.x -= on.x * push;
          e.y -= on.y * push;
          o.x += on.x * push;
          o.y += on.y * push;
        }
      }
    }
  }

  function hurtPlayer(g, dmg, fromDx, fromDy) {
    var p = g.player;
    if ((g.state && g.state !== 'playing') || p.hp <= 0 || !(dmg > 0) || !Number.isFinite(dmg)) return;
    if (p.invuln > 0) {
      // 本帧夹击可更新最强击退，但不重复扣血、闪白、音效或延长无敌。
      if (p.knockHitPending) applyPlayerKnockback(p, dmg, fromDx, fromDy);
      return;
    }
    p.hp -= dmg;
    if (G.Blood) G.Blood.impact(g, p, -fromDx, -fromDy, dmg);
    p.invuln = 0.62;
    p.hurtFlash = 0.3;
    g.stats.taken += dmg;
    G.Audio.play('hurt');
    G.Camera.kick(9);
    G.FX.num(p.x, p.y - 20, '-' + dmg, '#ff8a80');
    G.FX.burst(p.x, p.y, 10, '#ff7d72', 160, 2.6);

    // 近战传入怪物指向玩家的向量，投射物传入飞行速度，正向才是远离攻击者。
    p.knockHitPending = true;
    applyPlayerKnockback(p, dmg, fromDx, fromDy);

    if (p.hp <= 0) {
      p.hp = 0;
      G.PlayerAttack.reset(p);
      p.knockX = p.knockY = 0;
      p.knockHitStrength = 0;
      p.knockHitPending = false;
      g.onPlayerDeath();
    }
  }

  /* ============================================================
     子弹
     ============================================================ */
  function updateBullets(g, dt) {
    var world = g.world;
    for (var i = g.bullets.length - 1; i >= 0; i--) {
      var b = g.bullets[i];
      b.life -= dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;

      if (b.life <= 0 || world.isSolidAt(b.x, b.y)) {
        G.FX.burst(b.x, b.y, 5, b.color, 90, 2);
        g.bullets.splice(i, 1);
        continue;
      }

      var p = g.player;
      if (G.dist(b.x, b.y, p.x, p.y) < b.r + p.r) {
        hurtPlayer(g, b.dmg, b.vx, b.vy);
        g.bullets.splice(i, 1);
      }
    }

    for (var k = g.pickups.length - 1; k >= 0; k--) {
      var it = g.pickups[k];
      it.life -= dt;
      it.bob += dt * 4;
      if (it.life <= 0) g.pickups.splice(k, 1);
    }
  }

  /* ============================================================
     渲染
     ============================================================ */
  function drawShadow(ctx, x, y, rx, ry) {
    ctx.save();
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawPlayer(ctx, p, time) {
    drawShadow(ctx, p.x, p.y + p.r + 1, p.r * 1.05, p.r * 0.42);

    // 挥砍弧光
    var motion=G.PlayerAttack.pose(p,bladePose);
    if (p.attacking > 0 && motion.phase === 'strike') {
      var t = (G.PlayerAttack.elapsed(p)-PLAYER_ATK.windup)/(PLAYER_ATK.activeEnd-PLAYER_ATK.windup);
      var a0 = motion.angle - 0.35;
      var a1 = motion.angle + 0.12;
      ctx.save();
      ctx.globalAlpha = 0.55 * (1 - t * 0.7);
      ctx.strokeStyle = '#fff2d2';
      ctx.lineWidth = 5 - t * 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(p.x, p.y, G.dist(p.x,p.y,motion.tipX,motion.tipY), a0, a1);
      ctx.stroke();
      ctx.globalAlpha = 0.22 * (1 - t);
      ctx.lineWidth = 12;
      ctx.strokeStyle = '#f0c987';
      ctx.stroke();
      ctx.restore();
    }

    var bob = Math.sin(p.walkPhase) * 1.6;
    var blink = p.invuln > 0 && Math.floor(time * 22) % 2 === 0;

    ctx.save();
    ctx.translate(p.x, p.y + bob);
    if (blink) ctx.globalAlpha = 0.45;

    // 身体
    var bodyGrad = ctx.createLinearGradient(0, -p.r, 0, p.r);
    if (p.hurtFlash > 0) {
      bodyGrad.addColorStop(0, '#ffdcd7');
      bodyGrad.addColorStop(1, '#e08079');
    } else {
      bodyGrad.addColorStop(0, '#dfe9f8');
      bodyGrad.addColorStop(1, '#93a9c8');
    }
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.arc(0, 0, p.r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // 披风
    ctx.fillStyle = 'rgba(200, 90, 70, 0.85)';
    ctx.beginPath();
    ctx.moveTo(-p.dirX * 5, -p.dirY * 5 - 4);
    ctx.lineTo(-p.dirX * (p.r + 7), -p.dirY * (p.r + 3));
    ctx.lineTo(-p.dirX * 5, -p.dirY * 5 + 5);
    ctx.closePath();
    ctx.fill();

    // 朝向眼睛
    var ex = p.dirX * 4.2, ey = p.dirY * 4.2;
    ctx.fillStyle = '#1b2432';
    ctx.beginPath();
    ctx.arc(ex - p.dirY * 3.4, ey + p.dirX * 3.4, 1.8, 0, Math.PI * 2);
    ctx.arc(ex + p.dirY * 3.4, ey - p.dirX * 3.4, 1.8, 0, Math.PI * 2);
    ctx.fill();

    // 剑
    var swordA = p.attacking > 0 ? motion.angle : p.facing + .5;
    ctx.save();
    ctx.rotate(swordA);
    ctx.strokeStyle = '#f3ecd9';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.r - 1, 0);
    ctx.lineTo(p.r + 15, 0);
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  function drawEnemy(ctx, e, time) {
    var wob = e.state === 'chase' ? Math.abs(Math.sin(e.wobble * 2.2)) : Math.sin(e.wobble) * 0.4;
    var squash = 1 + wob * 0.1;
    drawShadow(ctx, e.x, e.y + e.r * 0.85, e.r * 1.0, e.r * 0.36);

    ctx.save();
    ctx.translate(e.x, e.y + Math.sin(e.wobble * 2) * 1.4);

    if (e.hurtFlash > 0) {
      ctx.globalAlpha = 0.9;
      ctx.filter = 'brightness(2.2)';
    }

    if (e.type === 'slime') {
      var gd = ctx.createRadialGradient(-e.r * 0.3, -e.r * 0.4, 1, 0, 0, e.r * 1.3);
      gd.addColorStop(0, '#b6f2be');
      gd.addColorStop(1, e.color);
      ctx.fillStyle = gd;
      ctx.beginPath();
      ctx.ellipse(0, 0, e.r * squash, e.r / squash, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(20, 50, 30, 0.5)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.fillStyle = 'rgba(20, 40, 28, 0.85)';
      ctx.beginPath();
      ctx.arc(-3.6, -1.6, 1.7, 0, Math.PI * 2);
      ctx.arc(3.6, -1.6, 1.7, 0, Math.PI * 2);
      ctx.fill();
    } else if (e.type === 'crawler') {
      ctx.fillStyle = e.color;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(-e.r, -e.r * 0.75, e.r * 2, e.r * 1.5, 3) : ctx.rect(-e.r, -e.r * 0.75, e.r * 2, e.r * 1.5);
      ctx.fill();
      // 腿
      ctx.strokeStyle = 'rgba(40, 26, 8, 0.8)';
      ctx.lineWidth = 2;
      for (var i = -1; i <= 1; i += 2) {
        for (var j = -1; j <= 1; j++) {
          var ph = Math.sin(e.wobble * 6 + j * 1.7) * 3;
          ctx.beginPath();
          ctx.moveTo(i * e.r * 0.4, j * e.r * 0.45);
          ctx.lineTo(i * e.r * 0.4 + ph, j * e.r * 0.95);
          ctx.stroke();
        }
      }
      ctx.fillStyle = '#3a2308';
      ctx.beginPath();
      ctx.arc(-3, -2, 1.6, 0, Math.PI * 2);
      ctx.arc(3, -2, 1.6, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // shooter：菱形浮空
      var lift = -3 + Math.sin(e.wobble * 1.7) * 2.2;
      ctx.fillStyle = e.color;
      ctx.beginPath();
      ctx.moveTo(0, -e.r * 1.25 + lift);
      ctx.lineTo(e.r * 0.95, lift);
      ctx.lineTo(0, e.r * 1.25 + lift);
      ctx.lineTo(-e.r * 0.95, lift);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(240, 235, 255, 0.7)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(0, lift, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.filter = 'none';
    ctx.restore();

  }

  function drawBullet(ctx, b) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var gd = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r * 3);
    gd.addColorStop(0, '#ffffff');
    gd.addColorStop(0.35, b.color);
    gd.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gd;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r * 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawPickup(ctx, it, time) {
    var bob = Math.sin(it.bob) * 2.2;
    var fade = it.life < 3 ? (Math.floor(time * 8) % 2 === 0 ? 0.35 : 1) : 1;
    ctx.save();
    ctx.globalAlpha = fade;

    if (it.type === 'coin') {
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath();
      ctx.ellipse(it.x, it.y + 7, 4.5, 1.8, 0, 0, Math.PI * 2);
      ctx.fill();

      var gd = ctx.createLinearGradient(it.x - 5, it.y - 5 + bob, it.x + 5, it.y + 5 + bob);
      gd.addColorStop(0, '#ffeab4');
      gd.addColorStop(1, '#c9963f');
      ctx.fillStyle = gd;
      ctx.beginPath();
      ctx.arc(it.x, it.y + bob, 4.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillStyle = '#ff6b6b';
      heartPath(ctx, it.x, it.y + bob, 6);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 200, 200, 0.8)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  function heartPath(ctx, x, y, s) {
    ctx.beginPath();
    ctx.moveTo(x, y + s * 0.75);
    ctx.bezierCurveTo(x - s * 1.4, y - s * 0.2, x - s * 0.5, y - s * 1.1, x, y - s * 0.35);
    ctx.bezierCurveTo(x + s * 0.5, y - s * 1.1, x + s * 1.4, y - s * 0.2, x, y + s * 0.75);
    ctx.closePath();
  }

  function drawPortal(ctx, world, time, active) {
    var p = world.portal;
    var pulse = Math.sin(time * 2.4) * 0.5 + 0.5;

    ctx.save();
    ctx.translate(p.x, p.y);

    ctx.globalCompositeOperation = 'lighter';
    var gd = ctx.createRadialGradient(0, 0, 2, 0, 0, 52 + pulse * 8);
    gd.addColorStop(0, active ? 'rgba(150, 235, 220, 0.55)' : 'rgba(140, 160, 200, 0.22)');
    gd.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gd;
    ctx.beginPath();
    ctx.arc(0, 0, 56 + pulse * 8, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalCompositeOperation = 'source-over';
    for (var i = 0; i < 3; i++) {
      var rr = 15 + i * 6 + pulse * 2;
      ctx.strokeStyle = active
        ? 'rgba(' + (120 + i * 30) + ', 235, ' + (215 - i * 30) + ', ' + (0.75 - i * 0.18) + ')'
        : 'rgba(140, 155, 180, ' + (0.35 - i * 0.08) + ')';
      ctx.lineWidth = 2.4 - i * 0.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, rr, rr * 0.62, time * 0.6 + i, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    if (!active) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = '600 11px "GamePixel", "Segoe UI", sans-serif';
      ctx.fillStyle = 'rgba(210, 220, 240, 0.72)';
      ctx.fillText('清理全部敌人', p.x, p.y + 40);
      ctx.restore();
    } else {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = '700 11px "GamePixel", "Segoe UI", sans-serif';
      ctx.globalAlpha = 0.65 + pulse * 0.35;
      ctx.fillStyle = '#9ef0e0';
      ctx.fillText('E 进入下一层', p.x, p.y + 40);
      ctx.restore();
    }
  }

  G.Ent = {
    PLAYER_ATK: PLAYER_ATK,
    moveWithCollision: moveWithCollision,
    updatePlayer: updatePlayer,
    updateEnemy: updateEnemy,
    updateBullets: updateBullets,
    hurtPlayer: hurtPlayer,
    damageEnemy: damageEnemy,
    drawPlayer: drawPlayer,
    drawEnemy: drawEnemy,
    drawBullet: drawBullet,
    drawPickup: drawPickup,
    drawPortal: drawPortal
  };
})(window);
