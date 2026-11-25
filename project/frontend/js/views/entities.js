/* ============================================================
   views/entities.js —— 玩家 / 敌人 / 子弹 / 拾取物的外观
   ------------------------------------------------------------
   和 props.js 同一条规矩：只描述形状、颜色、抖动相位与绘制顺序，
   所有几何原语走渲染器注入的 prim 端口，不碰像素缓冲和 z-buffer。

   这里没有 AI、没有血量逻辑 —— 只有"这个实体长什么样"。
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G) return;

  var P = null;
  var swordNow = {}, swordBefore = {};

  function drawSwordTrail(p) {
    if (!G.PlayerAttack || !(p.attacking>0)) return;
    var attack=G.PlayerAttack, t=attack.elapsed(p),cfg=attack.config;
    if(t<=cfg.windup||t>=cfg.activeEnd)return;
    attack.pose(p,swordNow,t);attack.pose(p,swordBefore,Math.max(cfg.windup,t-.016));
    var a=swordNow,b=swordBefore;
    var x0=a.baseX+(a.tipX-a.baseX)*.6,y0=a.baseY+(a.tipY-a.baseY)*.6,z0=a.baseZ+(a.tipZ-a.baseZ)*.6;
    var ux=a.tipX-x0,uy=a.tipY-y0,uz=a.tipZ-z0,vx=b.tipX-x0,vy=b.tipY-y0,vz=b.tipZ-z0;
    var nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx,len=Math.hypot(nx,ny,nz);
    if(len<.001)return;nx/=len;ny/=len;nz/=len;
    // A short, non-emissive ribbon uses the normal depth/lighting pipeline.
    P.tri(nx,ny,nz,224,216,190,x0,y0,z0,a.tipX,a.tipY,a.tipZ,b.tipX,b.tipY,b.tipZ,.23,4);
    P.tri(-nx,-ny,-nz,224,216,190,b.tipX,b.tipY,b.tipZ,a.tipX,a.tipY,a.tipZ,x0,y0,z0,.23,4);
  }

  /* ---------------- 角色光照参数（只作用于玩家与披风） ----------------
     主光：世界空间的左前上方，方位比场景补光更偏侧（约 57°）、仰角约 43°，
     强度是场景方向光的 1.6 倍，并乘上烘焙的自阴影 —— 帽檐、肩甲、披肩和身体
     自己挡住的面收不到这束光。环境光 = 遮蔽 × 天空/地面半球 × 轮廓光：
       遮蔽    烘焙的环境光可见度，最暗压到 30%（帽檐下、腋下、下摆里、鞋底）；
       半球    朝上的面 1.22、竖直面 1.00、朝下的面 0.78 —— 天光自上而下；
       轮廓光  法线越垂直于视线越亮（最多 +80%），深色衣料在暗处也能从地面上分出轮廓。
     场景里的火把等点光源仍由 lights.js 逐面计算，同样查这张方向遮蔽表。 */
  var KEY = (function () {
    var x = -.62, y = .40, z = .68, l = Math.sqrt(x * x + y * y + z * z);
    return [x / l, y / l, z / l];
  })();
  var KEY_GAIN = 1.6, AO_FLOOR = .30, SKY_BASE = 1, SKY_SPAN = .22, RIM = .8;
  var keyHalf = [0, 0, 1], view = [0, 0, 1], keyLookup = new Float64Array(8), keyPitch = NaN;
  function prepareKey() {
    // 相机只平移不旋转，视线方向由俯角唯一确定；半程向量随之固定。
    var pitch = P.PITCH === undefined ? .78 : P.PITCH;
    if (pitch === keyPitch) return;
    keyPitch = pitch; view[1] = Math.cos(pitch); view[2] = Math.sin(pitch);
    var hx = KEY[0], hy = KEY[1] + view[1], hz = KEY[2] + view[2], l = Math.sqrt(hx * hx + hy * hy + hz * hz);
    keyHalf[0] = hx / l; keyHalf[1] = hy / l; keyHalf[2] = hz / l;
  }
  // 环境光系数里与朝向有关的两项：半球项和轮廓光。
  function skylight(ny, nz) {
    var grazing = 1 - (ny * view[1] + nz * view[2]);
    if (grazing > 1) grazing = 1;
    return (SKY_BASE + SKY_SPAN * nz) * (1 + RIM * grazing * grazing);
  }

  // 披风与披肩同色：正面绯红，朝向身体的里子更暗；越靠近肩背受到的遮蔽越重。
  function capeTriangle(mesh, a, b, c, tone, shade) {
    a *= 3; b *= 3; c *= 3;
    var ux = mesh[b] - mesh[a], uy = mesh[b + 1] - mesh[a + 1], uz = mesh[b + 2] - mesh[a + 2];
    var vx = mesh[c] - mesh[a], vy = mesh[c + 1] - mesh[a + 1], vz = mesh[c + 2] - mesh[a + 2];
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    var length = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (length < .00001) return;
    nx /= length; ny /= length; nz /= length;
    var key = (nx * KEY[0] + ny * KEY[1] + nz * KEY[2]) * KEY_GAIN;
    // 不透明哑光布面：由真实折面法线受光，反面较暗；不使用发光或透明叠层。
    if (P.surface) P.surface(shade * skylight(ny, nz), key > 0 ? key : 0, 0, 0, 1);
    P.tri(nx, ny, nz, 186 * tone, 56 * tone, 54 * tone,
      mesh[a], mesh[a + 1], mesh[a + 2], mesh[b], mesh[b + 1], mesh[b + 2],
      mesh[c], mesh[c + 1], mesh[c + 2]);
    if (P.surface) P.surface(shade * .55 * skylight(-ny, -nz), key < 0 ? -key : 0, 0, 0, 1);
    P.tri(-nx, -ny, -nz, 124 * tone, 36 * tone, 40 * tone,
      mesh[c], mesh[c + 1], mesh[c + 2], mesh[b], mesh[b + 1], mesh[b + 2],
      mesh[a], mesh[a + 1], mesh[a + 2]);
  }
  function drawCape(p, yaw, z, bob) {
    var mesh = G.Cape && G.Cape.mesh(p);
    if (!mesh || !P.tri) {
      P.localBox(p.x, p.y, yaw, -4.6, 0, z + 11 + bob, 2.4, 15, 19, 186, 56, 54, 1.02);
      return;
    }
    // 20 个共享顶点、24 个三角形；双面提交后由现有背面剔除和深度缓冲处理。
    for (var row = 0; row < 4; row++) {
      for (var col = 0; col < 3; col++) {
        var a = row * 4 + col, b = a + 1, c = a + 4, d = c + 1;
        var tone = (col === 1 ? .94 : 1) * (row === 3 ? .91 : 1), shade = .72 + .07 * row;
        capeTriangle(mesh, a, b, c, tone, shade); capeTriangle(mesh, b, d, c, tone, shade);
      }
    }
    if (P.surface) P.surface();
  }

  /* 材质表：r, g, b, 高光强度, 高光指数。固有色取自立绘各部位的受光中间调
     （藏青外衣、冷钢甲、绯红披肩、黄铜扣件、深棕皮具、炭灰长裤）；只有金属、
     玻璃和上过油的皮革带高光，布料、皮肤、头发是纯漫反射。编号见 player-rig.js。 */
  var MATERIALS = [
    150, 157, 176, .50, 16,    84, 100, 136, 0, 1,      48, 58, 82, 0, 1,
    228, 172, 142, 0, 1,       122, 82, 62, .10, 6,     198, 208, 220, .85, 28,
    204, 160, 98, .65, 20,     38, 42, 56, 0, 1,        104, 66, 50, 0, 1,
    186, 56, 54, 0, 1,         112, 120, 140, .45, 14,  214, 194, 180, 0, 1,
    176, 122, 100, 0, 1,       234, 240, 246, .90, 36,  140, 94, 70, 0, 1,
    68, 80, 108, 0, 1,         42, 42, 54, .08, 8,      52, 78, 102, 0, 1,
    72, 66, 72, 0, 1,          90, 66, 56, .12, 7,      50, 38, 34, 0, 1,
    98, 76, 70, .10, 6,        122, 132, 154, .30, 12,  94, 70, 60, .08, 6,
    176, 128, 62, .50, 24,     96, 70, 44, .30, 12,     58, 42, 36, 0, 1
  ];
  var MATERIAL_COUNT = MATERIALS.length / 5;
  // 受击泛红、无敌闪烁各有一张整体换色的调色板，绘制时只换指针，不改玩法状态。
  var paletteNormal = new Float64Array(MATERIAL_COUNT * 3), paletteHurt = new Float64Array(MATERIAL_COUNT * 3);
  var paletteBlink = new Float64Array(MATERIAL_COUNT * 3), flash = [255, 150, 138];
  for (var mi = 0; mi < MATERIAL_COUNT; mi++) for (var ch = 0; ch < 3; ch++) {
    var base = MATERIALS[mi * 5 + ch];
    paletteNormal[mi * 3 + ch] = base;
    paletteHurt[mi * 3 + ch] = base * .45 + flash[ch] * .55;
    paletteBlink[mi * 3 + ch] = base * .68;
  }
  function drawPlayer(p, time) {
    var rig = G.PlayerRig && G.PlayerRig.sample(p);
    if (!rig || !P.tri) { drawLegacyPlayer(p, time); return; }
    var hurt = p.hurtFlash > 0, blink = p.invuln > 0 && Math.floor(time * 22) % 2 === 0;
    var palette = blink ? paletteBlink : hurt ? paletteHurt : paletteNormal;
    var z = p.z || 0, yaw = Math.round(Math.atan2(p.dirY, p.dirX) / (Math.PI / 4)) * Math.PI / 4;
    var m = rig.matrices, lift = 1 + z * .006, fade = 1 / (1 + z * .04);
    /* 地面阴影分层，取最深值合成：
       长影  附近最强的固定灯具把身体投成有方向的软影（没有灯具照到时、性能档下不出现）；
       半影与本影  与碰撞半径同宽的浅色外圈，套一个半径约六成的深色内核；
       落脚  两只脚各自的接触影，脚抬起时随高度淡出。 */
    if (P.castShadow && (!P.qualityLevel || P.qualityLevel() > 0)) P.castShadow(p.x, p.y, 6, 18, .30 * fade, p);
    P.shadowDisc(p.x, p.y, p.r * lift, .26 * fade);
    P.shadowDisc(p.x, p.y, p.r * .62 * lift, .46 * fade);
    for (var foot = 16; foot <= 19; foot += 3) {
      var fk = foot * 12, contact = .42 * (1 - (m[fk + 11] - 2.5) / 5);
      if (contact > .02) P.shadowDisc(m[fk + 3] + m[fk], m[fk + 7] + m[fk + 4], 3.2, contact > .42 ? .42 : contact);
    }
    var mesh = rig.positions, ids = rig.indices, surface = P.surface;
    var occlusion = rig.occlusion, ambient = rig.ambient, stride = rig.occlusionStride || 0;
    var rootYaw = rig.rootYaw === undefined ? yaw : rig.rootYaw, cosYaw = Math.cos(rootYaw), sinYaw = Math.sin(rootYaw);
    var shadowed = !!(surface && occlusion && stride && G.Lights && G.Lights.occlusionWeights);
    if (surface) prepareKey();
    // 模型原点取腰线：视线方向和每盏灯在遮蔽表里的位置按它算一次，整个模型共用。
    if (P.surfaceBegin) P.surfaceBegin(p.x, p.y, z + 22, shadowed ? occlusion : null, cosYaw, sinYaw);
    drawCape(p, yaw, z, 0);
    var kw = keyLookup;
    // 主光方向转进模型空间后，在遮蔽表里的四个采样位置和权重整帧不变。
    if (shadowed) G.Lights.occlusionWeights(KEY[0] * cosYaw + KEY[1] * sinYaw, -KEY[0] * sinYaw + KEY[1] * cosYaw, KEY[2], kw);
    for (var i = 0; i < ids.length; i += 3) {
      var triangle = i / 3;
      if (!rig.weaponVisible && triangle >= rig.weaponTriangleStart && triangle < rig.weaponTriangleEnd) continue;
      var a = ids[i] * 3, b = ids[i + 1] * 3, c = ids[i + 2] * 3;
      var ux = mesh[b] - mesh[a], uy = mesh[b + 1] - mesh[a + 1], uz = mesh[b + 2] - mesh[a + 2];
      var vx = mesh[c] - mesh[a], vy = mesh[c + 1] - mesh[a + 1], vz = mesh[c + 2] - mesh[a + 2];
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      var length = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (length < .00001) continue;
      nx /= length; ny /= length; nz /= length;
      var material = rig.materials[i / 3] * 3;
      if (surface) {
        var look = material / 3 * 5, at = triangle * stride, gloss = MATERIALS[look + 3], shine = 0;
        var facing = nx * KEY[0] + ny * KEY[1] + nz * KEY[2], key = 0;
        if (facing > 0) {
          var lit = KEY_GAIN;
          if (shadowed) lit *= occlusion[at + kw[0]] * kw[4] + occlusion[at + kw[1]] * kw[5] + occlusion[at + kw[2]] * kw[6] + occlusion[at + kw[3]] * kw[7];
          key = facing * lit;
          // 主光高光与漫反射共用同一份自阴影：被挡住的甲片不会凭空发亮。
          var half = nx * keyHalf[0] + ny * keyHalf[1] + nz * keyHalf[2];
          if (gloss > 0 && half > 0) shine = Math.pow(half, MATERIALS[look + 4]) * gloss * lit;
        }
        surface((AO_FLOOR + (1 - AO_FLOOR) * (ambient ? ambient[triangle] : 1)) * skylight(ny, nz),
          key, shine, gloss, MATERIALS[look + 4], shadowed ? at : -1);
      }
      P.tri(nx, ny, nz, palette[material], palette[material + 1], palette[material + 2],
        mesh[a], mesh[a + 1], mesh[a + 2], mesh[b], mesh[b + 1], mesh[b + 2], mesh[c], mesh[c + 1], mesh[c + 2]);
    }
    if (surface) surface();
    if (P.surfaceEnd) P.surfaceEnd();
    drawSwordTrail(p);
  }
  function drawLegacyPlayer(p, time) {
    var yaw = Math.atan2(p.dirY, p.dirX);
    // 量化到 8 方向，保持像素角色的"朝向硬边"
    yaw = Math.round(yaw / (Math.PI / 4)) * (Math.PI / 4);

    var base = p.hurtFlash > 0 ? [250, 168, 156] : [190, 201, 189];
    var dark = p.hurtFlash > 0 ? [178, 92, 88] : [98, 123, 131];
    var skin = p.hurtFlash > 0 ? [252, 190, 178] : [224, 193, 158];
    var blink = p.invuln > 0 && Math.floor(time * 22) % 2 === 0;
    if (blink) { base = [128, 152, 186]; dark = [74, 90, 120]; skin = [156, 142, 132]; }

    /* 只画接触影：提灯就提在玩家自己身上（光源与圆柱同轴），
       按这个几何算出来的长影长度是 0 —— 真算一遍也只是被 d<3 挡掉。
       玩家的轮廓交给提灯本身去打亮，影子交给周围的东西去投。 */
    var z = p.z || 0;
    P.shadowDisc(p.x, p.y, p.r * 1.15 * (1 + z * 0.006), 0.38 / (1 + z * 0.04));

    var moving = p.grounded !== false && p.vx * p.vx + p.vy * p.vy > 1;
    var stride = moving ? Math.sin(p.walkPhase) : 0;
    var bob = Math.abs(stride) * 1.2;

    // 两只脚交替前后摆动，抬脚时腿仍连接到髋部，站立时归零。
    for (var side = -1; side <= 1; side += 2) {
      var step = stride * side, lift = Math.max(0, step) * 2;
      P.localBox(p.x, p.y, yaw, step * 3 + 1, side * 5, z + lift, 9, 6, 4,
        dark[0] * 0.62, dark[1] * 0.62, dark[2] * 0.68, 1.05);
      P.localBox(p.x, p.y, yaw, step * 1.5, side * 5, z + 3 + lift, 6, 5, 7 + bob - lift,
        dark[0] * 0.90, dark[1] * 0.90, dark[2] * 0.95, 1.05);
    }

    // 先画披风，身体/腰带覆盖固定肩线；物理在 update 中推进，绘制只读网格。
    drawCape(p, yaw, z, bob);
    P.box(p.x, p.y, z + 9 + bob, 13, 18, 15, yaw, base[0], base[1], base[2], 1.08);
    P.box(p.x, p.y, z + 19 + bob, 14, 19, 2.4, yaw, dark[0] * 0.82, dark[1] * 0.82, dark[2] * 0.86, 1.06);

    // 两侧肩甲和胸前护片让人物在斜视角下有明确的上半身轮廓
    P.localBox(p.x, p.y, yaw, 0, 9.4, z + 20 + bob, 8, 6, 4.5, base[0] * 0.82, base[1] * 0.84, base[2] * 0.90, 1.12);
    P.localBox(p.x, p.y, yaw, 0, -9.4, z + 20 + bob, 8, 6, 4.5, base[0] * 0.82, base[1] * 0.84, base[2] * 0.90, 1.12);
    P.localBox(p.x, p.y, yaw, 6.1, 0, z + 14 + bob, 2.4, 10, 7.5, base[0] * 1.08, base[1] * 1.06, base[2] * 1.04, 1.18);

    // 头部：肤色块、帽檐和帽顶分层，避免头身粘成一块
    P.box(p.x, p.y, z + 23 + bob, 12, 12, 10, yaw, skin[0], skin[1], skin[2], 1.06);
    P.box(p.x, p.y, z + 32 + bob, 13, 13, 3, yaw, dark[0], dark[1], dark[2], 1.12);
    P.box(p.x - Math.cos(yaw) * 1.5, p.y - Math.sin(yaw) * 1.5, z + 35 + bob, 9, 10, 3, yaw,
      dark[0] * 0.78, dark[1] * 0.78, dark[2] * 0.82, 1.08);

    // 眼睛与面部暗片：小尺寸仍保留朝向信息
    P.localBox(p.x, p.y, yaw, 6.4, 3.2, z + 26 + bob, 1.6, 2.4, 2.4, 26, 32, 46, 1);
    P.localBox(p.x, p.y, yaw, 6.4, -3.2, z + 26 + bob, 1.6, 2.4, 2.4, 26, 32, 46, 1);
    P.localBox(p.x, p.y, yaw, 1, -10, z + 14 + bob, 5, 4, 7, dark[0], dark[1], dark[2], 1.05);

    // 剑：攻击时挥动；护手、握柄和刀身分开，挥砍时轮廓更像武器
    var swingA;
    if (p.attacking > 0) {
      var motion=G.PlayerAttack.pose(p,swordNow);
      yaw=motion.yaw;swingA=motion.swing;
    } else {
      swingA = -0.55;
    }
    var swordYaw = yaw + swingA;
    var hand = P.localToWorld(p.x, p.y, yaw, 3, 10);
    P.localBox(p.x, p.y, yaw, 1, 10, z + 14 + bob, 5, 4, 7, dark[0], dark[1], dark[2], 1.05);
    // 所有武器部件都绕握持点旋转；朝向和挥砍相位变化时剑不会脱手。
    P.localBox(hand.x, hand.y, swordYaw, 0, 0, z + 14 + bob, 6, 3, 3, 104, 72, 48, 1.04);
    P.localBox(hand.x, hand.y, swordYaw, 4, 0, z + 14 + bob, 2, 9, 3, 196, 168, 120, 1.10);
    P.localBox(hand.x, hand.y, swordYaw, 14, 0, z + 14 + bob, 18, 3, 3, 218, 232, 246, 1.08);
    var tip = P.localToWorld(hand.x, hand.y, swordYaw, 25, 0);
    P.octahedron(tip.x, tip.y, z + 15.5 + bob, Math.abs(Math.cos(swordYaw)) * 2 + 1,
      Math.abs(Math.sin(swordYaw)) * 2 + 1, 1.5, 232, 240, 248);
    P.box(hand.x, hand.y, z + 13 + bob, 5, 5, 5, yaw, 196, 168, 120, 1.05);
  }

  function drawEnemy(e, time) {
    var wob = e.state === 'chase' ? Math.abs(Math.sin(e.wobble * 2.2)) : Math.sin(e.wobble) * 0.4;
    var hurt = e.hurtFlash > 0;

    /* 高度分型决定影长：软泥贴地、爬虫更矮、悬浮的射手最高。
       玩家因此能从"影子比身体先到"的长短上读出击来的是哪一种。 */
    var shadowH = e.type === 'slime' ? 22 : (e.type === 'crawler' ? 16 : 32);
    P.castShadow(e.x, e.y, e.r * 1.0, shadowH, 0.24, e);
    P.shadowDisc(e.x, e.y, e.r * 1.05, 0.34);

    if (e.type === 'slime') {
      var sq = 1 + wob * 0.16;
      var h = 20 / sq;
      var c1 = hurt ? [255, 220, 210] : [135, 180, 119];
      var c2 = hurt ? [220, 170, 160] : [96, 143, 99];
      var widen = e.r * 1.9 * sq;
      var slimeYaw = e.faceYaw || 0, radius = widen * 0.5;
      // 下宽上窄的八棱轮廓，挤压动画同时影响宽和高。
      P.octagonal(e.x, e.y, 0, radius, radius, h * 0.38, 0.90, 1, slimeYaw,
        c2[0], c2[1], c2[2], false);
      P.octagonal(e.x, e.y, h * 0.38, radius, radius, h * 0.62, 1, 0.42, slimeYaw,
        c1[0], c1[1], c1[2], true);
      // 眼睛贴在斜面外，随 AI 朝向一起转，避免藏进身体。
      P.localBox(e.x, e.y, slimeYaw, radius * 0.68, -3.5, h * 0.61,
        3, 2.8, 3.5, 24, 40, 30, 1);
      P.localBox(e.x, e.y, slimeYaw, radius * 0.68, 3.5, h * 0.61,
        3, 2.8, 3.5, 24, 40, 30, 1);
      P.localBox(e.x, e.y, slimeYaw, radius * 0.86, 0, h * 0.41,
        2, 3.5, 1.6, 42, 74, 46, 1);
    } else if (e.type === 'crawler') {
      var cA = hurt ? [255, 220, 200] : [206, 152, 72];
      var cB = hurt ? [220, 180, 160] : [150, 100, 44];
      var lift = Math.sin(e.wobble * 6) * 2;
      var bodyYaw = e.faceYaw || 0;
      P.box(e.x, e.y, 4, 20, 13, 6, bodyYaw, cB[0], cB[1], cB[2], 1.1);
      P.octagonal(e.x, e.y, 8, 11, 7.8, 6 + lift, 1, 0.65, bodyYaw,
        cA[0], cA[1], cA[2], true);
      P.localBox(e.x, e.y, bodyYaw, -6, 0, 10 + lift, 2.4, 11, 2,
        cB[0] * 0.7, cB[1] * 0.7, cB[2] * 0.7, 1.04);
      // 每侧三条节肢，根部、膝部和足端都在同一个局部坐标系。
      for (var i = -1; i <= 1; i += 2) {
        for (var j = -1; j <= 1; j++) {
          var ph = Math.sin(e.wobble * 6 + j * 1.7 + i) * 2;
          P.localBar(e.x, e.y, bodyYaw, j * 5, i * 5, j * 6 + ph, i * 11,
            4, 2.4, 2.8, cB[0], cB[1], cB[2]);
          P.localBox(e.x, e.y, bodyYaw, j * 6 + ph, i * 11, 0.5 + Math.max(0, ph),
            2.4, 2.4, 5.5 - Math.max(0, ph), cB[0] * 0.72, cB[1] * 0.72, cB[2] * 0.72, 1);
        }
      }
      // 头、前颚与身体共同旋转。
      P.localBox(e.x, e.y, bodyYaw, 9, 0, 6 + lift, 8, 9, 7,
        cA[0] * 0.9, cA[1] * 0.9, cA[2] * 0.95, 1.12);
      for (var jaw = -1; jaw <= 1; jaw += 2) {
        P.localBar(e.x, e.y, bodyYaw, 11, jaw * 3.2, 16, jaw * 2,
          7 + lift, 2.2, 2.4, cB[0] * 0.62, cB[1] * 0.62, cB[2] * 0.62);
        P.localBox(e.x, e.y, bodyYaw, 12.8, jaw * 2.6, 10 + lift,
          1.8, 2, 2, 32, 24, 16, 1);
      }
    } else {
      // shooter：悬浮八面体
      var float = 16 + Math.sin(e.wobble * 1.7) * 3;
      var cc = hurt ? [255, 240, 220] : [145, 163, 180];
      P.octahedron(e.x, e.y, float, e.r * 1.15, e.r * 1.15, e.r * 1.55, cc[0], cc[1], cc[2]);
      // 四片短翼给悬浮敌人增加横向识别轮廓，仍然保持低模几何
      P.box(e.x + e.r * 0.92, e.y, float, 7, 3, 3, 0, cc[0] * 0.68, cc[1] * 0.68, cc[2] * 0.72, 1.06);
      P.box(e.x - e.r * 0.92, e.y, float, 7, 3, 3, 0, cc[0] * 0.68, cc[1] * 0.68, cc[2] * 0.72, 1.06);
      P.box(e.x, e.y + e.r * 0.92, float, 3, 7, 3, 0, cc[0] * 0.76, cc[1] * 0.76, cc[2] * 0.80, 1.06);
      P.box(e.x, e.y - e.r * 0.92, float, 3, 7, 3, 0, cc[0] * 0.76, cc[1] * 0.76, cc[2] * 0.80, 1.06);
      P.emissive(true);
      P.box(e.x, e.y, float - 2.5, 5, 5, 5, e.wobble * 2, 240, 236, 255, 1.1);
      P.emissive(false);
    }
  }

  function drawBullet(b) {
    var col = [186, 166, 255];
    /* 会发光的弹丸一律自发光：光源就落在它自己身上（见 lights.js 里那盏
       跟着子弹走的灯），不豁免的话，法线朝外的面全都背着光源，
       整颗弹丸会被自己算成黑的。 */
    P.emissive(true);
    P.octahedron(b.x, b.y, 13, 4, 4, 5, col[0], col[1], col[2]);
    P.emissive(false);
    P.shadowDisc(b.x, b.y, 5, 0.2);
  }

  function drawPickup(it, time) {
    var bob = Math.sin(it.bob) * 2.2;
    // 拾取物自己发光（它们也各带一盏小灯，见 lights.js）：金币和心在
    // 没有火把的角落里也得看得见，那正是玩家要过去捡的东西。
    P.emissive(true);
    if (it.type === 'coin') {
      P.shadowDisc(it.x, it.y, 7, 0.22);
      // 金币：扁平方块（像素风惯例），任意 yaw 下都保有可辨识面积。
      // 旧写法 sx=2.6 把硬币侧立，转到侧面就退化成一根竖线。
      P.box(it.x, it.y, 5 + bob, 10, 10, 4, it.bob * 1.6, 246, 200, 96, 1.2);
    } else {
      P.shadowDisc(it.x, it.y, 7, 0.2);
      // 心：下半部方块 + 上方左右两个凸肩，斜视角下轮廓读成一颗心
      P.box(it.x, it.y + 1, 3 + bob, 11, 8, 8, 0, 224, 76, 90, 1.14);
      P.box(it.x - 3, it.y - 3, 9 + bob, 5, 5, 5, 0, 236, 92, 104, 1.16);
      P.box(it.x + 3, it.y - 3, 9 + bob, 5, 5, 5, 0, 236, 92, 104, 1.16);
    }
    P.emissive(false);
  }

  function drawNPC(npc, time) {
    var x = npc.x, y = npc.y, yaw = npc.yaw, c = npc.robe;
    var breath = Math.sin(time * 1.7 + x) * .4;
    P.shadowDisc(x, y, 12, .3);
    P.localBox(x, y, yaw, -4, 0, 0, 6, 7, 8, 48, 43, 37, 1);
    P.localBox(x, y, yaw, 4, 0, 0, 6, 7, 8, 48, 43, 37, 1);
    P.localBox(x, y, yaw, 0, 0, 7, 17, 12, 20, c[0], c[1], c[2], 1);
    P.localBox(x, y, yaw, 0, 0, 22 + breath, 13, 10, 7, c[0] * .8, c[1] * .8, c[2] * .8, 1);
    P.localBox(x, y, yaw, 0, 0, 28 + breath, 10, 9, 10, 207, 174, 135, 1);
    P.localBox(x, y, yaw, 0, -1, 35 + breath, 12, 10, 4, 90, 83, 69, 1);
    P.localBox(x, y, yaw, -10, 0, 14 + breath, 5, 7, 12, c[0], c[1], c[2], 1);
    P.localBox(x, y, yaw, 10, 0, 14 + breath, 5, 7, 12, c[0], c[1], c[2], 1);
    P.localBox(x, y, yaw, 0, 0, 13, 18, 13, 3, 123, 101, 62, 1);
  }

  G.Views.entities = {
    init: function (prim) { P = prim; },
    ready: function () { return !!P; },
    drawPlayer: drawPlayer,
    drawNPC: drawNPC,
    drawEnemy: drawEnemy,
    drawBullet: drawBullet,
    drawPickup: drawPickup
  };
})(window);
