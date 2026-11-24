/* ============================================================
   views/effects.js —— 交互标记 / 粒子 / 菜单背景
   ------------------------------------------------------------
   这三样都不是世界内容，而是"叠在世界上的东西"：
     · 剧情标记读 G.Story.markers(game)，但只决定画不画、画在哪；
     · 粒子是唯一需要写屏幕像素的视图，通过 prim.pixelAdd / softPixelAdd 完成，
       它拿不到 pxBuf 本身；
     · 菜单背景在没有 world 时顶上，用的是同一套几何原语。
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G) return;

  var P = null;

  /* 微光作为环境效果保留；清晰层的菱形/按键负责传达交互状态。
     按事件 id 保存相位与节点，不依赖候选列表顺序，每组最多 5 点、32 组。 */
  var MARKER_LIMIT = 32;
  var markerEntries = [], markerById = Object.create(null);
  var markerGame = null, markerWorld = null, markerTime = 0, markerClock = 0, markerPoints = 0;
  var markerRevision = -1;
  var reducedMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var hintRoot = null, hintNodes = Object.create(null);

  function resetMarkers() {
    markerEntries.length = 0;
    markerById = Object.create(null);
    markerGame = markerWorld = null;
    markerTime = markerClock = markerPoints = 0;
    markerRevision = -1;
    if (hintRoot) hintRoot.textContent = '';
    hintNodes = Object.create(null);
  }
  function markerKey(m) {
    return m.stateKey || m.id || (m.kind + ':' + m.x + ':' + m.y + ':' + (m.label || ''));
  }
  function markerEntry(m) {
    var key = markerKey(m), entry = markerById[key];
    if (entry) return entry;
    if (markerEntries.length < MARKER_LIMIT) {
      entry = {};
      markerEntries.push(entry);
    } else {
      // 饱和时优先显示靠近点：先回收已退场的记录，再让最淡的远处装饰让位。
      if (!m.near && !m.focused) return null;
      for (var i = 0; i < markerEntries.length; i++) {
        var candidate = markerEntries[i];
        if (!candidate.focused && (m.focused || !candidate.nearTarget) && (!entry || candidate.visibility + (candidate.target ? 1 : 0) <
            entry.visibility + (entry.target ? 1 : 0))) entry = candidate;
      }
      if (!entry) return null;
      delete markerById[entry.key];
    }
    var hash = 0, text = String(key);
    for (var j = 0; j < text.length; j++) hash = (hash * 31 + text.charCodeAt(j)) | 0;
    entry.key = key;
    entry.phase = (hash >>> 0) / 4294967296 * Math.PI * 2;
    entry.x = entry.targetX = m.x;
    entry.y = entry.targetY = m.y;
    entry.kind = m.kind;
    // Restored/re-entered locations start at their saved brightness. Newly
    // accepted interactions ease from the existing entry's current value.
    entry.interacted = m.interacted === true;
    entry.dim = entry.dimTarget = entry.interacted ? 1 : 0;
    entry.focused = false;
    entry.near = entry.nearTarget = entry.visibility = 0;
    entry.target = false;
    markerById[key] = entry;
    return entry;
  }
  function markerPoint(x, y, z, r, g, b, alpha, radius) {
    if (alpha < .002) return;
    markerPoints++;
    if (P.softPixelAdd) P.softPixelAdd(x, y, z, r, g, b, alpha, radius);
    else if (P.pixelAdd) P.pixelAdd(x, y, z, r * alpha, g * alpha, b * alpha);
  }
  function drawStoryMarkers(game) {
    markerPoints = 0;
    if (!P || !game || !isFinite(game.time)) return;
    var revision = G.Story && G.Story.interactionRevision ? G.Story.interactionRevision() : 0;
    if (markerGame !== game || markerWorld !== game.world || game.time < markerTime || markerRevision !== revision) {
      resetMarkers();
      markerGame = game;
      markerWorld = game.world;
      markerTime = game.time;
      markerRevision = revision;
    }
    // 不追赶后台积压时间，也不补发粒子；低帧率下每帧的视觉位移有界。
    var dt = Math.min(.05, Math.max(0, game.time - markerTime));
    markerTime = game.time;
    markerClock += dt;
    var list = P.storyMarkers(game).filter(function (m) { return discoverable(game, m); }), i, entry;
    for (i = 0; i < markerEntries.length; i++) {
      markerEntries[i].target = false;
      markerEntries[i].nearTarget = 0;
      markerEntries[i].focused = false;
    }
    // 先认领已存在的记录，避免列表重排或预算饱和时错误回收仍在用的相位。
    for (i = 0; i < list.length; i++) {
      entry = markerById[markerKey(list[i])];
      if (entry) {
        entry.target = true;
        entry.nearTarget = list[i].near ? 1 : 0;
        entry.focused = !!list[i].focused;
      }
    }
    for (var pass = 0; pass < 3; pass++) {
      for (i = 0; i < list.length; i++) {
        var m = list[i];
        if ((m.focused ? 0 : m.near ? 1 : 2) !== pass) continue;
        entry = markerEntry(m);
        if (!entry) continue;
        entry.target = true;
        entry.kind = m.kind;
        entry.npcId = m.npcId || null;
        entry.npcState = m.npcState || 'talk';
        entry.npcCount = m.npcCount || 0;
        entry.id = m.id || entry.key;
        entry.interacted = m.interacted === true;
        entry.dimTarget = entry.interacted && !entry.npcId ? 1 : 0;
        entry.focused = !!m.focused;
        entry.label = m.label || '交互';
        entry.hintZ = isFinite(m.hintZ) ? m.hintZ : 34;
        entry.hintStatus = m.hintStatus || '';
        entry.nearTarget = m.near ? 1 : 0;
        entry.targetX = m.x;
        entry.targetY = m.y;
      }
    }
    var follow = 1 - Math.exp(-10 * dt), response = 1 - Math.exp(-12 * dt);
    for (i = markerEntries.length - 1; i >= 0; i--) {
      entry = markerEntries[i];
      entry.visibility += ((entry.target ? 1 : 0) - entry.visibility) *
        (1 - Math.exp(-(entry.target ? 12 : 18) * dt));
      entry.near += (entry.nearTarget - entry.near) * response;
      entry.dim += (entry.dimTarget - entry.dim) * (reducedMotion && reducedMotion.matches ? 1 : 1 - Math.exp(-7.5 * dt));
      entry.x += (entry.targetX - entry.x) * follow;
      entry.y += (entry.targetY - entry.y) * follow;
      if (!entry.target && entry.visibility < .005) {
        delete markerById[entry.key];
        markerEntries[i] = markerEntries[markerEntries.length - 1];
        markerEntries.pop();
        continue;
      }
      if (entry.npcId) continue; // NPC不再使用普通物件的五点微光。
      var phase = entry.phase, time = markerClock;
      var z = 30 + Math.sin(time * 1.35 + phase) * 2.5;
      var count = entry.kind === 'touch' ? 3 : 5;
      for (var j = 0; j < count; j++) {
        var ph = phase + j * 1.9, a = time * .45 + ph;
        var px, py, pz, envelope = 1;
        if (j === 0) {
          px = entry.x + Math.sin(a * .7 + ph);
          py = entry.y + Math.cos(a * .6 + ph);
          pz = z + Math.sin(a * .8 + ph) * 1.6;
        } else {
          var life = 2.8 + (phase * .3 + j * .53) % 1.6;
          var age = (time / life + ph / (Math.PI * 2)) % 1;
          var wave = Math.sin(Math.PI * age);
          envelope = wave * wave; // 周期两端透明度/大小的一阶导数均为零
          var radius = (3 + (j - 1) * 1.6) * (1 + entry.near * .28);
          px = entry.x + Math.cos(a) * radius * .8 + Math.sin(a * .5 + ph) * 1.2;
          py = entry.y + Math.sin(a) * radius * .7 + Math.cos(a * .4 + ph) * 1.8;
          pz = z + Math.sin(a * 1.1 + ph) * 2.6;
        }
        var breath = .9 + Math.sin(time * 1.1 + ph) * .1;
        var alpha = entry.visibility * envelope * breath * (j === 0 ? .78 : .52) * (1 + entry.near * .25) * (1 - .55 * entry.dim);
        // 低饱和冷白缓慢回到中性白，不新增抢眼的色相或瞬时白闪。
        var tone = envelope * (.7 + entry.near * .3);
        markerPoint(px, py, pz, 216 + 30 * tone, 224 + 22 * tone, 232 + 12 * tone,
          alpha, 1 + .15 * envelope + .10 * entry.near);
      }
    }
  }

  // 提示只覆盖附近可见的物件，不把隔壁房间的解谜点提前显示出来。
  // 射线留出物件自身的占地，让桌面/箱子中心的锚点不会被自身遮住。
  function discoverable(game, m) {
    if (!isFinite(m.x) || !isFinite(m.y)) return false;
    if (!game.player) return true;
    var p = game.player, dx = m.x - p.x, dy = m.y - p.y;
    var distance = Math.sqrt(dx * dx + dy * dy);
    if (m.focused) return true; // 按键指示必须与真实操作目标一致。
    if (distance > 224) return false;
    if (!game.world || !game.world.hasLineOfSight || distance <= 20) return true;
    var ratio = (distance - 20) / distance;
    return game.world.hasLineOfSight(p.x, p.y, p.x + dx * ratio, p.y + dy * ratio);
  }

  /* 物件位置由同一帧相机投影；DOM 的按键/线条保持屏幕像素尺寸，
     不经过内部像素缩放与暗角，低照明和高 DPI 下仍然可读。 */
  function drawInteractionHints(game) {
    var doc = window.document;
    if (!doc || !doc.getElementById) return;
    if (!hintRoot) hintRoot = doc.getElementById('interaction-hints');
    if (!hintRoot) return;
    var hidden = !game || game.state !== 'playing' || !!game.doorTransition || !game.world || !G.Render3D;
    hintRoot.classList.toggle('hidden', hidden);
    // 暂停/背包可能发生在 Story.update 之后，同一帧就清掉操作卡片。
    if (hidden) {
      if (G.Story) G.Story.setPrompt('');
      return;
    }
    var width = hintRoot.clientWidth, height = hintRoot.clientHeight;
    if (!width || !height) return;
    var alive = Object.create(null), placed = [];
    // 先放实际操作目标；其余标记太接近时收起，避免密集物件遮住 E 键。
    var ordered = markerEntries.slice().sort(function (a, b) { return Number(b.focused) - Number(a.focused); });
    for (var i = 0; i < ordered.length; i++) {
      var entry = ordered[i];
      if (entry.kind !== 'interact' || entry.visibility < .02) continue;
      // 近处操作目标保持可读；未聚焦标记随世界一起隐去，避免暴露远处物件。
      var visibility = entry.focused || !G.Lights || !G.Lights.enabled ? 1 : G.Lights.visibilityAt(entry.x, entry.y, entry.hintZ);
      if (visibility < .02) continue;
      var point = G.Render3D.project(entry.x, entry.y, entry.hintZ);
      var x = point.x / G.Render3D.SW * width, y = point.y / G.Render3D.SH * height;
      // 不贴边追踪离屏目标，也不让标记侵入顶部 HUD 或底部操作卡片。
      var npcMarker = !!entry.npcId && !!G.NPCMarkers;
      var edge = npcMarker ? 42 : 26, top = npcMarker && height < 280 ? 64 : 86, bottom = npcMarker && height < 280 ? 66 : 100;
      if (point.depth <= 1 || !isFinite(x) || !isFinite(y) || x < edge || x > width - edge ||
          y < top || y > height - bottom) continue;
      var crowded = false;
      for (var j = 0; j < placed.length; j++) {
        if (Math.abs(x - placed[j].x) < (npcMarker || placed[j].npc ? 58 : 38) && Math.abs(y - placed[j].y) < 48) { crowded = true; break; }
      }
      if (crowded) continue;
      placed.push({ x: x, y: y, npc: npcMarker });
      alive[entry.key] = true;
      var node = hintNodes[entry.key];
      if (!node) {
        node = doc.createElement('div');
        node.innerHTML = npcMarker ? '<span class="npc-marker-emblem"></span><kbd class="npc-marker-key">E</kbd><span class="npc-marker-count" hidden></span>' :
          '<span class="interaction-pin"><span class="interaction-key"></span></span><i class="interaction-stem"></i>';
        hintRoot.appendChild(node);
        hintNodes[entry.key] = node;
      }
      var focused = entry.focused && entry.target;
      var done = entry.interacted;
      var className = (npcMarker ? 'npc-interaction-marker' : 'interaction-marker') + (focused ? ' is-focused' : '') + (!npcMarker && done ? ' is-complete' : '');
      if (node.className !== className) node.className = className;
      if (npcMarker) {
        if (node.getAttribute('data-npc-state') !== entry.npcState) {
          node.firstChild.textContent = ''; node.firstChild.appendChild(G.NPCMarkers.create(entry.npcState));
          node.setAttribute('data-npc-state', entry.npcState);
        }
        var countNode = node.lastChild;
        countNode.hidden = entry.npcCount < 2;
        countNode.textContent = entry.npcCount > 1 ? String(entry.npcCount) : '';
      } else {
        var key = focused ? 'E' : done ? '✓' : '';
        if (node.firstChild.firstChild.textContent !== key) node.firstChild.firstChild.textContent = key;
      }
      node.setAttribute('data-label', entry.label);
      node.setAttribute('data-marker-id', entry.id);
      node.setAttribute('data-interacted', done ? 'true' : 'false');
      node.setAttribute('aria-label', entry.label + (npcMarker ? '，' + entry.hintStatus : done ? '，已交互' : '，未交互'));
      node.style.transform = 'translate3d(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px,0)';
      node.style.opacity = (entry.visibility * (focused ? 1 : .9) * visibility).toFixed(3);
      node.style.filter = npcMarker ? '' : 'brightness(' + (1 - .45 * entry.dim).toFixed(4) + ')';
    }
    Object.keys(hintNodes).forEach(function (key) {
      if (!alive[key]) { hintNodes[key].remove(); delete hintNodes[key]; }
    });
  }

  function drawParticles(items) {
    for (var i = 0; i < items.length; i++) {
      var p = items[i];
      var z = p.z === undefined ? 12 : p.z;
      var a = G.clamp(p.life / p.max, 0, 1);
      if (a <= 0.02) continue;
      // 加法叠色，做出像素光点；投影与混合由渲染器的端口完成
      P.pixelAdd(p.x, p.y, z, p.r * a, p.g * a, p.b * a);
    }
  }

  function drawOutdoorWeather(game, dt) {
    var world = game && game.world;
    if (!P || !world || !world.outdoors || world.weather !== 'after-rain') return;
    // 每个场景实例持有自己的天气时钟，离开、暂停、对白或过门期间冻结。
    var time = world._weatherTime || 0;
    if (game.state === 'playing' && !game.doorTransition) time += Math.max(0, Math.min(dt || 0, .05));
    world._weatherTime = time;
    if (reducedMotion && reducedMotion.matches) return;
    var cam = P.camera();
    // 雨已停，仅少量风中落叶；世界空间绘制，遵循深度遮挡，不盖住 UI。
    for (var i = 0; i < 12; i++) {
      var seed = G.hash2(i, world.seed, 1307), life = (time * .10 + seed) % 1;
      var x = (2 + G.hash2(i, world.seed, 1319) * (world.W - 4)) * G.TILE + Math.sin(time * .55 + i) * 9;
      var y = (2 + G.hash2(i, world.seed, 1327) * (world.H - 5)) * G.TILE + life * 20;
      if (Math.abs(x - cam.x) > 480 || y < cam.y - 450 || y > cam.y + 300) continue;
      if (world.isWall(Math.floor(x / G.TILE), Math.floor(y / G.TILE))) continue;
      var z = 3 + (1 - life) * 43, turn = time * .7 + seed * 6.28;
      var dx = Math.cos(turn) * 2.1, dy = Math.sin(turn) * 1.4;
      P.face(0, 0, 1, 136, 128, 76,
        x - dx, y - dy, z, x - dy * .5, y + dx * .5, z + .3,
        x + dx, y + dy, z, x + dy * .5, y - dx * .5, z - .3,
        Math.min(1, life * 8, (1 - life) * 8), 4);
    }
  }

  function drawDust(items) {
    for (var i = 0; i < items.length; i++) {
      var p = items[i];
      var t = G.clamp(p.life / p.max, 0, 1);
      var age = p.max - p.life;
      var alpha = p.opacity * t * t * Math.min(1, age / 0.035);
      if (alpha < 0.008) continue;
      var radius = p.size + (1 - t) * p.growth;
      // 普通受光 alpha，而非发光加法；测试深度但不写 z，后画的尘不会
      // 被前一粒透明边缘切掉。两层小方片保留像素风的软边，不加新纹理。
      P.billboardQuad(p.x, p.y, p.z, radius, p.r, p.g, p.b, alpha * 0.36, 4);
      P.billboardQuad(p.x, p.y, p.z, radius * 0.58, p.r, p.g, p.b, alpha * 0.64, 4);
    }
  }

  function drawFireflies(items) {
    for (var i = 0; i < items.length; i++) {
      var f = items[i];
      // 细小黄绿发光体使用深度测试，掩体后的虫体不能穿透显示。
      P.billboardQuad(f.x, f.y, f.z, .65, 210, 235, 105, f.alpha * .85, 2);
      if (P.lightHalo) P.lightHalo(f.x, f.y, f.z, 5, 176, 213, 83, f.alpha * .12, .6);
    }
  }

  function drawBottledFlame(items) {
    for (var i = 0; i < items.length; i++) {
      var f = items[i], a = f.alpha, r = 4.4 * f.pulse;
      // 以逐行像素片构成圆形火核和跳动火舌；深度测试，不生成有独立寿命的尾迹。
      for (var row = -3; row <= 3; row++) {
        var half = Math.sqrt(Math.max(0, r * r - row * row * 1.44));
        for (var col = -3; col <= 3; col++) {
          var dx = col * 1.2;
          if (Math.abs(dx) > half) continue;
          var hot = Math.abs(col) <= 1 && Math.abs(row) <= 1;
          P.billboardQuad(f.x + dx, f.y, f.z + row * 1.2, .65,
            250, hot ? 218 : 108 + (row + 3) * 10, hot ? 126 : 30, a * .9, 2);
        }
      }
      for (var tip = 0; tip < 3; tip++) {
        var rise = 4 + tip * 1.8 + Math.sin(f.age * 8 + tip) * .8;
        P.billboardQuad(f.x + Math.sin(f.age * 5 + tip) * 1.2, f.y, f.z + rise,
          1.6 - tip * .4, 255, 158 + tip * 26, 52 + tip * 20, a * (.7 - tip * .16), 2);
      }
      if (P.lightHalo) P.lightHalo(f.x, f.y, f.z, 26, 250, 147, 51, a * .30, 5, 1.12);
    }
  }

  function drawMenuScene(time) {
    var i, a;
    // 地砖网格
    for (var gy = -6; gy <= 6; gy++) {
      for (var gx = -7; gx <= 7; gx++) {
        var v = 30 + G.hash2(gx, gy, 7) * 16;
        var x = gx * 64, y = gy * 64;
        P.flatQuad(x + 3, y + 3, x + 61, y + 61, 0, v * 0.8, v * 0.9, v * 1.2);
      }
    }
    // 漂浮方块
    for (i = 0; i < 5; i++) {
      a = time * 0.5 + i * 1.7;
      var px2 = Math.cos(a) * (150 + i * 34);
      var py2 = Math.sin(a * 1.3) * (110 + i * 22) - 40;
      var pz = 40 + Math.sin(a * 2) * 22;
      var s = 22 + i * 6;
      var yaw = a * 1.4;
      P.box(px2, py2, pz, s, s, s, yaw, 88 + i * 12, 116 + i * 10, 168 + i * 8, 1.16);
    }
  }

  G.Views.effects = {
    init: function (prim) { P = prim; resetMarkers(); },
    ready: function () { return !!P; },
    markerStats: function () {
      return { active: markerEntries.length, capacity: MARKER_LIMIT, points: markerPoints, maxPoints: MARKER_LIMIT * 5 };
    },
    drawStoryMarkers: drawStoryMarkers,
    drawInteractionHints: drawInteractionHints,
    drawParticles: drawParticles,
    drawOutdoorWeather: drawOutdoorWeather,
    drawDust: drawDust,
    drawFireflies: drawFireflies,
    drawBottledFlame: drawBottledFlame,
    drawMenuScene: drawMenuScene
  };
})(window);
