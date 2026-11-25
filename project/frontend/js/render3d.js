/* ============================================================
   render3d.js —— 手写软件 3D 渲染器（真像素 3D，无 WebGL、无第三方库）
   ------------------------------------------------------------
   设计要点：
   1) 内部最高 640x360，按耗时在三个精细像素档位间切换，最近邻直接输出。
      不做全屏模糊、插值抗锯齿或纹理放大，保留像素轮廓。
   2) 自带 z-buffer 深度测试 + 背面剔除 + 平面着色（flat shading）。
      像素风要的正是"没有平滑渐变的硬边面"。
   3) 世界单位 = 像素：瓦片 32x32，墙高 38，实体由若干轴对齐/可旋转立方体拼装。
   4) 方向光 + 距离雾 + 每通道 64 级色阶，保留块面并减少暗部跳色。
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G) return;

  /* ---------------- 常量 ---------------- */
  var VW = 960, VH = 540;      // 输出分辨率（与 index.html canvas 一致）
  var SW = 640, SH = 360;      // 内部像素缓冲；切档后投影、阴影和 UI 共享此尺寸
  var HW = SW / 2, HH = SH / 2;

  var NEAR = 8;                // 近裁剪面
  var WALL_H = 46;             // 墙体高度（高于角色，形成"被墙包住"的纵深）
  var PITCH = 0.78;            // 相机俯角（弧度，约 44.7°：更接近建模斜视，而非俯视平板）
  var CAM_DIST = 330;          // 相机到注视点的斜距
  var CAM_LEAD = -60;          // 注视点相对角色的前后偏移（负值 = 视野偏前方）
  var FOV = 0.74;              // 竖直视场角
  var FSCALE = HH / Math.tan(FOV / 2);

  // 光照方向（世界空间，z 向上）：从左后方偏上打光
  var LX = -0.40, LY = 0.52, LZ = 0.75;
  (function () {
    var l = Math.sqrt(LX * LX + LY * LY + LZ * LZ);
    LX /= l; LY /= l; LZ /= l;
  })();

  var FOG_R = 14, FOG_G = 23, FOG_B = 24;
  var SKY_R = 10, SKY_G = 17, SKY_B = 18;

  /* 长影的最远长度。人比灯具高的时候，几何影子会一路铺到光照半径，
     整片地面都会被压黑 —— 截到 190px 既读得出方向，又不至于把
     战斗区域糊成一块。这个值和 lights.js 里实体遮挡的 max 是同一个思路。 */
  var SHADOW_MAX = 190;

  /* 每帧由 render() 从 game.world 刷新的两个"全局光照参数"。
     放在模块作用域而不是参数里：shadeCol 在光栅化的最内层被调用，
     多传两个参数就要改十几处调用点，收益还不如一个全局读。 */
  var AMB = 0.46;                        // 旧假光的环境光基准，只有菜单场景还在用
  var tintR = 1, tintG = 1, tintB = 1;   // 地图色调（乘性）

  /* 自发光开关。火焰、灯头、符文、金币这些"自己会亮"的东西，颜色是发出来的、
     不是被照出来的，不能再被光照乘一遍；而且它们自己就是光源，光源就落在
     自己的网格里，朝外的法线全都背着它 —— 不豁免的话，火苗会被自己算成黑的。 */
  var _emis = false;
  function emissive(on) { _emis = !!on; }

  /* 逐面表面参数：目前只有玩家模型和披风在用（views/entities.js）。
     默认关闭，关闭时 shadeCol 走原来的式子，其他场景的像素一个都不变。
     surfaceBegin(x, y, z, table, cos, sin)  一个模型开画前调一次：模型原点、方向遮蔽表
                                              和朝向。视线方向和每盏灯的查表位置按原点算一次，
                                              之后逐面只剩四次查表。
     surface(amb, key, spec, gloss, shine, at)  每个面一次；不带参数即关闭。
       amb    环境光系数 —— 烘焙的环境光遮蔽 × 天空/地面半球 × 轮廓光；
       key    主光入射量 —— 调用方算好的 n·L × 自阴影 × 主光增益，代替场景方向光的 n·L；
       spec   主光高光量；gloss / shine 是材质的高光强度和指数，点光源的高光由 lights.js 累加；
       at     这个面在遮蔽表里的起点，省略则不查表（披风）。
     surfaceEnd()  模型画完后调一次。 */
  var _surf = false, _surfAmb = 1, _surfKey = 0, _surfSpec = 0, _surfGloss = 0, _surfShine = 1;
  var _surfAt = -1, _surfLights = false;
  function surfaceBegin(x, y, z, table, cos, sin) {
    var Ls = G.Lights;
    _surfLights = !!(Ls && Ls.surfaceBegin);
    if (!_surfLights) return;
    var vx = eyeX - x, vy = eyeY - y, vz = eyeZ - z, inv = 1 / (Math.sqrt(vx * vx + vy * vy + vz * vz) || 1);
    Ls.surfaceBegin(table || null, x, y, z, cos === undefined ? 1 : cos, sin || 0, vx * inv, vy * inv, vz * inv);
  }
  function surface(amb, key, spec, gloss, shine, at) {
    if (amb === undefined) { _surf = false; return; }
    _surf = true; _surfAmb = amb; _surfKey = key; _surfSpec = spec || 0;
    _surfGloss = gloss || 0; _surfShine = shine || 1; _surfAt = at === undefined ? -1 : at;
  }
  function surfaceEnd() {
    _surf = false;
    if (_surfLights && G.Lights && G.Lights.surfaceEnd) G.Lights.surfaceEnd();
    _surfLights = false;
  }

  /* ---------------- 缓冲 ---------------- */
  var pxBuf = null;      // Uint32Array，ABGR（小端）
  var zBuf = null;       // Float32Array，存 1/z
  var imgData = null;
  var offCv = null, offCtx = null;
  var ready = false;
  var groundShadows = [], groundShadowCount = 0, deferShadows = false, groundWorld = null;
  var shadowMask, shadowTouched, shadowTouchCount = 0, groundX, groundY, groundStamp, groundFrame = 0;
  var SHADOW_CAPACITY = 96, shadowPixels = 0;
  // 水平地面的透视射线按行复用，最高档 360 行；与纹理数量无关。
  var floorRowsValid = false, floorRowX = new Float64Array(360), floorRowY = new Float64Array(360);
  var floorRowStep = new Float64Array(360), floorRowDepth = new Float64Array(360), stoneTiles = 0;
  var bloodRowsValid = false, bloodRowX = new Float64Array(360), bloodRowY = new Float64Array(360);
  var bloodRowStep = new Float64Array(360), bloodRowDepth = new Float64Array(360);
  var bloodPixels = 0, bloodSamples = 0;
  var wallSurfaces = 0, wallPixels = 0;
  var wallLight = new Float32Array(24);
  // Glows have their own fixed-resolution layer, softly scaled at presentation.
  // Geometry keeps nearest-neighbour pixels; only light diffusion is filtered.
  var HALO_W = 640, HALO_H = 360, HALO_CAPACITY = 64, HALO_RADIUS = 96;
  var haloCanvas = null, haloContext = null, haloImage = null, haloPixels = null;
  var haloQueue = [], haloCount = 0, haloDrawn = 0, haloSamples = 0;
  var haloProfile = new Float32Array(1025);
  var haloX0 = new Uint16Array(HALO_W), haloX1 = new Uint16Array(HALO_W), haloFX = new Float32Array(HALO_W);
  var haloY0 = new Uint32Array(HALO_H), haloY1 = new Uint32Array(HALO_H), haloFY = new Float32Array(HALO_H);
  for (var hi = 0; hi <= 1024; hi++) {
    var hq = hi / 1024, ht = 1 - hq;
    // Compact Gaussian core plus broad diffusion; both value and slope vanish
    // at the boundary, so the support radius never becomes a hard ring.
    haloProfile[hi] = (.42 * Math.exp(-3.5 * hq) + .58 * Math.exp(-24 * hq)) * ht * ht;
  }
  for (var hslot = 0; hslot < HALO_CAPACITY; hslot++) haloQueue.push({});
  var QUALITY = [{ name: 'performance', w: 384, h: 216 }, { name: 'balanced', w: 480, h: 270 },
    { name: 'fine', w: 640, h: 360 }];
  var buffers = [], qualityIndex = 2, qualityMode = 'auto', qualityChanges = 0;
  var renderAverage = 0, slowFrames = 0, fastFrames = 0, qualityCooldown = 30, qualityWorld = null;

  function makeBuffer(level) {
    var canvas = document.createElement('canvas');
    canvas.width = level.w; canvas.height = level.h;
    var ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: false });
    var data = ctx.createImageData(level.w, level.h), length = level.w * level.h;
    return { canvas: canvas, ctx: ctx, data: data, pixels: new Uint32Array(data.data.buffer),
      depth: new Float32Array(length), mask: new Float32Array(length), touched: new Uint32Array(length),
      x: new Float32Array(length), y: new Float32Array(length), stamp: new Uint32Array(length) };
  }
  function useQuality(index) {
    if (index !== qualityIndex) qualityChanges++;
    qualityIndex = index;
    var level = QUALITY[index], buffer = buffers[index];
    SW = level.w; SH = level.h; HW = SW / 2; HH = SH / 2; FSCALE = HH / Math.tan(FOV / 2);
    floorRowsValid = false;
    bloodRowsValid = false;
    for (var hx = 0; hx < HALO_W; hx++) {
      var gx = (hx + .5) * SW / HALO_W - .5, ix = Math.floor(gx);
      haloX0[hx] = Math.max(0, Math.min(SW - 1, ix)); haloX1[hx] = Math.max(0, Math.min(SW - 1, ix + 1)); haloFX[hx] = gx - ix;
    }
    for (var hy = 0; hy < HALO_H; hy++) {
      var gy = (hy + .5) * SH / HALO_H - .5, iy = Math.floor(gy);
      haloY0[hy] = Math.max(0, Math.min(SH - 1, iy)) * SW; haloY1[hy] = Math.max(0, Math.min(SH - 1, iy + 1)) * SW; haloFY[hy] = gy - iy;
    }
    if (!buffer) return;
    offCv = buffer.canvas; offCtx = buffer.ctx; imgData = buffer.data; pxBuf = buffer.pixels; zBuf = buffer.depth;
    shadowMask = buffer.mask; shadowTouched = buffer.touched; groundX = buffer.x; groundY = buffer.y; groundStamp = buffer.stamp;
    groundStamp.fill(0); shadowMask.fill(0); groundFrame = 0; shadowTouchCount = 0; groundShadowCount = 0;
  }
  function adaptQuality(ms, game) {
    if (qualityMode !== 'auto' || !game.world || game.state !== 'playing' || !(ms > 0) || ms > 100) return;
    if (qualityWorld !== game.world) {
      qualityWorld = game.world; qualityCooldown = Math.max(qualityCooldown, 12);
      renderAverage = 0; slowFrames = fastFrames = 0;
    }
    renderAverage = renderAverage ? renderAverage + (ms - renderAverage) * .12 : ms;
    if (qualityCooldown > 0) { qualityCooldown--; return; }
    slowFrames = renderAverage > 13.5 ? slowFrames + 1 : 0;
    fastFrames = renderAverage < 6 ? fastFrames + 1 : 0;
    if (slowFrames >= 12 && qualityIndex > 0) {
      pendingQuality = qualityIndex - 1;
    } else if (fastFrames >= 360 && qualityIndex < QUALITY.length - 1) {
      pendingQuality = qualityIndex + 1;
    } else return;
    qualityCooldown = 240; slowFrames = fastFrames = 0; renderAverage = 0;
  }
  var pendingQuality = -1;

  /* ---------------- 相机 ---------------- */
  var eyeX = 0, eyeY = 0, eyeZ = 0;
  var fX = 0, fY = -1, fZ = 0;      // forward
  var rX = 1, rY = 0, rZ = 0;       // right
  var uX = 0, uY = 0, uZ = 1;       // up
  var camTX = 0, camTY = 0;         // 平滑后的注视点
  var camInit = false;

  /* ---------------- 统计 ---------------- */
  var statTris = 0, statQuads = 0, statCull = 0;

  /* ---------------- 颜色 ---------------- */
  function pack(r, g, b) {
    r = r < 0 ? 0 : (r > 255 ? 255 : r | 0);
    g = g < 0 ? 0 : (g > 255 ? 255 : g | 0);
    b = b < 0 ? 0 : (b > 255 ? 255 : b | 0);
    return (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
  }

  /* 逐面着色：环境光 + 方向光 + 点光源 + 地图色调 + 距离雾 + 色阶量化

     两条分支，判据是"这一帧有没有世界"：
       有世界  走 lights.js 的真实光照。冷色环境光打底（地牢的暗是偏青蓝的暗），
               一点方向光留给面一点体积感，剩下的全交给点光源 —— 火把、立灯、
               临时发光特效，逐个按法线和距离累加，中间的墙会把光挡掉。
       没世界  主菜单背景。它一个光源都没有，硬拖进新模型只会平白变暗，
               所以留着原来那条假光，逐像素与改造前一致。

     wx/wy/wz 是面心在世界空间的位置（点光源要按距离衰减，只能用它算）。
     emis 是自发光：跳过光照，直接用固有色。 */
  function shadeCol(nx, ny, nz, cr, cg, cb, depth, wx, wy, wz, emis) {
    var ndl = nx * LX + ny * LY + nz * LZ;
    if (ndl < 0) ndl = 0;

    var r, g, b, visibility = 1;
    var Ls = G.Lights;
    if (emis) {
      r = cr; g = cg; b = cb;
      if (Ls && Ls.enabled) visibility = Ls.visibilityAt(wx, wy, wz);
    } else if (Ls && Ls.enabled) {
      if (_surf) {
        // 角色表面：点光源带自阴影和高光，主光与环境光用调用方给的系数。
        var lit = _surfLights && Ls.surfaceFace;
        if (lit) Ls.surfaceFace(_surfAt, _surfGloss, _surfShine);
        Ls.accum(wx, wy, wz, nx, ny, nz);
        if (lit) Ls.surfaceFace(-1, 0, 1);
        var keyed = Ls.dirK * _surfKey;
        r = cr * (Ls.ambR * _surfAmb + keyed * Ls.dirR + Ls.r);
        g = cg * (Ls.ambG * _surfAmb + keyed * Ls.dirG + Ls.g);
        b = cb * (Ls.ambB * _surfAmb + keyed * Ls.dirB + Ls.b);
        if (_surfGloss > 0) {
          // 金属高光带一点固有色：钢偏冷白，黄铜偏暖。
          var hot = Ls.dirK * _surfSpec;
          r += (cr * 1.15 + 40) * ((lit ? Ls.specR : 0) + hot * Ls.dirR);
          g += (cg * 1.15 + 40) * ((lit ? Ls.specG : 0) + hot * Ls.dirG);
          b += (cb * 1.15 + 40) * ((lit ? Ls.specB : 0) + hot * Ls.dirB);
        }
      } else {
        Ls.accum(wx, wy, wz, nx, ny, nz);
        r = cr * (Ls.ambR + Ls.dirK * ndl * Ls.dirR + Ls.r);
        g = cg * (Ls.ambG + Ls.dirK * ndl * Ls.dirG + Ls.g);
        b = cb * (Ls.ambB + Ls.dirK * ndl * Ls.dirB + Ls.b);
      }
      visibility = Ls.visibility;
    } else {
      // 环境光抬到 0.46：像素风需要"每个面都能看清"的读图性，
      // 太低的底光会让暗面糊成一片，失去建模体积。
      // AMB 是地图可以调的（手工地图的 light 字段）：压暗环境光 = 整体变暗，
      // 方向光不变，所以明暗对比反而更强，暗处更像"只剩火把亮着"。
      var lam = _surf ? AMB * _surfAmb + 0.70 * Math.min(1, _surfKey) : AMB + 0.70 * ndl;
      r = cr * lam;
      g = cg * (lam * 1.01);
      b = cb * (lam * 1.05) + 9 * (1 - lam);
    }

    // 地图色调：乘性偏移，坐在雾之前 —— 雾是"远处的空气颜色"，
    // 应该盖在物体的固有色之上，反过来会把远处的墙染成没被色调过的颜色。
    if (tintR !== 1 || tintG !== 1 || tintB !== 1) {
      r *= tintR;
      g *= tintG;
      b *= tintB;
    }

    // 距离雾
    var f = (depth - 460) / 700;
    if (f > 0) {
      if (f > 0.80) f = 0.80;
      r += (FOG_R - r) * f;
      g += (FOG_G - g) * f;
      b += (FOG_B - b) * f;
    }

    // 遮罩读取本次实际受光：灯光可驱散远处黑暗，遮挡处和熄灯后恢复近黑。
    // 包括雾与自发光，避免没有光源的位置被效果层重新照亮。
    if (visibility < 1) {
      r = Math.min(255, r) * visibility;
      g = Math.min(255, g) * visibility;
      b = Math.min(255, b) * visibility;
    }

    // 仍按平面量化，不插值法线；更细的色阶减轻暗部和火光过渡的跳变。
    // 量化前的结果留一份给贴图面：它要先乘上贴图再量化（见 texturedQuad）。
    _rawR = r; _rawG = g; _rawB = b;
    return pack(q4(r), q4(g), q4(b));
  }
  var _rawR = 0, _rawG = 0, _rawB = 0;

  /* 单通道：夹到 0..255 后量化到 4 的倍数（最大值 252）。 */
  function q4(v) {
    v = v < 0 ? 0 : (v > 255 ? 255 : v | 0);
    return v & ~3;
  }

  /* ---------------- 初始化 ---------------- */
  function ensure() {
    if (ready) return true;
    try {
      // 一次性准备有界缓冲；运行中切档只换引用，避免临时分配引发 GC 停顿。
      for (var i = 0; i < QUALITY.length; i++) buffers[i] = makeBuffer(QUALITY[i]);
      useQuality(qualityIndex);
      ready = true;
    } catch (err) {
      ready = false;
    }
    return ready;
  }

  /* ---------------- 相机求解 ---------------- */
  function setCamera(tx, ty, tz, dist, pitch) {
    var ch = Math.cos(pitch), sh = Math.sin(pitch);
    // 相机位于注视点 +Y 方向（屏幕下方）并抬高
    eyeX = tx;
    eyeY = ty + dist * ch;
    eyeZ = tz + dist * sh;

    var dx = tx - eyeX, dy = ty - eyeY, dz = tz - eyeZ;
    var l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    fX = dx / l; fY = dy / l; fZ = dz / l;

    // right = worldUp × forward
    var rx = 0 * fZ - 1 * fY;
    var ry = 1 * fX - 0 * fZ;
    var rz = 0 * fY - 0 * fX;
    var rl = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
    rX = rx / rl; rY = ry / rl; rZ = rz / rl;

    // up = forward × right
    uX = fY * rZ - fZ * rY;
    uY = fZ * rX - fX * rZ;
    uZ = fX * rY - fY * rX;
    floorRowsValid = false;
    bloodRowsValid = false;
  }

  /* ---------------- 可见范围 ----------------
     drawWorld 每帧要遍历的瓦片范围不该是"地图有多大"，而该是"屏幕上看得见
     什么"。屏幕的四条边就是四条射线，把它们打在两个水平面上，就框出了这一帧
     真正可见的那块梯形：

       z = 0        地面。最远的那条边由它给出 —— 再远的地砖，投影落在屏幕上
                    边缘之外，画了也看不见。
       z = WALL_H   墙顶。最近的那条边由它给出：墙有高度，会比地面多露出一截
                    （地面在屏幕底边之外时，紧贴着的墙顶还在画面里）。

     两端的"最远 / 最近"方向是确定的：抬高 z 会让同一条射线与平面交得更近，
     所以地面给出下界、墙顶给出上界，不必两个平面各取一遍极值。
     -------------------------------------------------- */

  /* 屏幕四角射线与水平面 z = h 的交点，返回世界 Y 的极值。
     相机不朝下看时返回 null（调用方退回保守范围）。 */
  function planeYSpan(h) {
    var kx = HW / FSCALE, ky = HH / FSCALE;
    var lo = 1e9, hi = -1e9;
    for (var i = 0; i < 4; i++) {
      var ex = (i & 1) ? kx : -kx;          // cx/cz：屏幕左右边缘
      var ey = (i & 2) ? -ky : ky;          // cy/cz：屏幕上下边缘
      var dz = fZ + rZ * ex + uZ * ey;
      if (dz > -1e-4) continue;             // 这条射线朝上，与 z=h 无交点
      var t = (h - eyeZ) / dz;
      if (t <= 0) continue;
      var py = eyeY + (fY + rY * ex + uY * ey) * t;
      if (py < lo) lo = py;
      if (py > hi) hi = py;
    }
    return lo <= hi ? { lo: lo, hi: hi } : null;
  }

  var rowSpan = { lo: 0, hi: 0 };

  /* 某一世界 Y 行上，屏幕左右边缘对应的世界 X 区间。
     解 cx/cz = ±HW/FSCALE，其中 cx、cz 都只在该行的 Y 上求值。
     z 越高 cz 越小、同一个屏幕 x 对应的世界 X 越窄，所以按地面（z=0）
     算出来的区间一定最宽 —— 它对墙顶也成立，不必为墙再算一遍。 */
  function rowXSpan(py) {
    var K = HW / FSCALE;
    var c1 = (py - eyeY) * rY - eyeZ * rZ;
    var c2 = (py - eyeY) * fY - eyeZ * fZ;
    var dR = rX - K * fX, dL = rX + K * fX;
    if (c2 <= 0 || Math.abs(dR) < 1e-6 || Math.abs(dL) < 1e-6) return false;
    var xr = eyeX + (c2 * K - c1) / dR;
    var xl = eyeX + (-c2 * K - c1) / dL;
    rowSpan.lo = xl < xr ? xl : xr;
    rowSpan.hi = xl < xr ? xr : xl;
    return true;
  }

  /* 逐行的列区间，两个 pass 共用。按行存是因为梯形的行宽差得很远：
     近处十几列、远处近三十列，用矩形的宽去扫每一行，近处那一半列是白扫的。 */
  /* 行扫描带已随 drawWorld 迁到 views/scene.js；这里不再持有副本。 */

  /* ---------------- 多边形管线 ---------------- */
  var cpX = new Float32Array(12), cpY = new Float32Array(12), cpZ = new Float32Array(12);
  var tpX = new Float32Array(24), tpY = new Float32Array(24), tpZ = new Float32Array(24);
  var spX = new Float32Array(24), spY = new Float32Array(24), spZ = new Float32Array(24);

  var _color = 0;         // 当前面颜色
  var _alpha = 1;         // 当前面透明度（1 = 不透明）；乘性模式下是亮度系数
  var _mode = 0;          // 0 = 覆盖, 1 = alpha 混合, 2 = 加法混合, 3 = 乘性
  /* 4 = alpha 混合但不写 z。供掩体透明通道和脚步灰尘使用：
     透明边缘不能遮住后续的透明面，仍对场景中不透明的深度做测试。 */
  var _coverDrawing = false;
  var _coverAlpha = 1;

  function rasterTri(x0, y0, z0, x1, y1, z1, x2, y2, z2) {
    statTris++;

    // 退化三角形
    var area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (area > -0.0001 && area < 0.0001) return;
    if (area < 0) {
      var sx = x1; x1 = x2; x2 = sx;
      var sy = y1; y1 = y2; y2 = sy;
      var sz = z1; z1 = z2; z2 = sz;
      area = -area;
    }
    var inv = 1 / area;

    var minX = Math.floor(Math.min(x0, x1, x2));
    var maxX = Math.ceil(Math.max(x0, x1, x2));
    var minY = Math.floor(Math.min(y0, y1, y2));
    var maxY = Math.ceil(Math.max(y0, y1, y2));
    if (minX < 0) minX = 0;
    if (minY < 0) minY = 0;
    if (maxX > SW - 1) maxX = SW - 1;
    if (maxY > SH - 1) maxY = SH - 1;
    if (minX > maxX || minY > maxY) return;

    /* 三条边各自的 x(y)：先按行求出这一行真正的跨度，再把扫描限制在跨度里。
       三角形的包围盒有一大半不属于它，而这里每个三角形平均只覆盖二三十个
       像素 —— 逐像素走完整个包围盒，是这条管线里最大的一笔开销（实测包围盒
       面积是实际覆盖的三倍多）。跨度只用来收窄循环边界，"算不算数"仍然
       只由下面那三行边函数决定，所以写进缓冲的像素集合一个都不变。 */
    var k01 = (y1 !== y0) ? (x1 - x0) / (y1 - y0) : 0;
    var k12 = (y2 !== y1) ? (x2 - x1) / (y2 - y1) : 0;
    var k20 = (y0 !== y2) ? (x0 - x2) / (y0 - y2) : 0;
    var yl01 = y0 < y1 ? y0 : y1, yh01 = y0 > y1 ? y0 : y1;
    var yl12 = y1 < y2 ? y1 : y2, yh12 = y1 > y2 ? y1 : y2;
    var yl20 = y2 < y0 ? y2 : y0, yh20 = y2 > y0 ? y2 : y0;

    // 边函数增量
    var e0dx = (y1 - y2) * inv;    // 对应顶点 0 的权重对 x 的变化
    var e1dx = (y2 - y0) * inv;
    var dzdx = e0dx * z0 + e1dx * z1 - (e0dx + e1dx) * z2;

    var col = _color, mode = _mode, alpha = _alpha;
    var buf = pxBuf, zb = zBuf;
    var rowStart = minY * SW;

    var py, pxx, idx, sx0, sx1, slo, shi, xc;
    for (py = minY; py <= maxY; py++) {
      var yc = py + 0.5;

      /* 穿到这一行的每条边给出一个交点，最左与最右的交点就是这一行的跨度。
         水平的边（除以零）不参与：它两端点的 x 已经由相邻那两条边给出。 */
      slo = 1e9; shi = -1e9;
      if (yc >= yl01 && yc <= yh01) { xc = x0 + k01 * (yc - y0); if (xc < slo) slo = xc; if (xc > shi) shi = xc; }
      if (yc >= yl12 && yc <= yh12) { xc = x1 + k12 * (yc - y1); if (xc < slo) slo = xc; if (xc > shi) shi = xc; }
      if (yc >= yl20 && yc <= yh20) { xc = x2 + k20 * (yc - y2); if (xc < slo) slo = xc; if (xc > shi) shi = xc; }
      if (slo > shi) { rowStart += SW; continue; }
      // 向外取整一格：交点与边函数是同一批顶点算出来的，差不到一个像素，
      // 但边界判定留着，宁可多扫一格也不漏。
      sx0 = Math.floor(slo) - 1; if (sx0 < minX) sx0 = minX;
      sx1 = Math.ceil(shi) + 1; if (sx1 > maxX) sx1 = maxX;

      var w0 = ((y1 - y2) * (sx0 + 0.5 - x2) + (x2 - x1) * (yc - y2)) * inv;
      var w1 = ((y2 - y0) * (sx0 + 0.5 - x2) + (x0 - x2) * (yc - y2)) * inv;
      var iz = w0 * z0 + w1 * z1 + (1 - w0 - w1) * z2;

      idx = rowStart + sx0;
      // 场景绝大多数像素是不透明面，避免在每个像素上重复选择混合模式。
      if (mode === 0) {
        // 三角形与扫描行的交集是连续区间；仅在两端判边，内部只测深度。
        while (sx0 <= sx1 && !(w0 >= 0 && w1 >= 0 && w0 + w1 <= 1)) {
          sx0++; idx++; w0 += e0dx; w1 += e1dx; iz += dzdx;
        }
        var endW0 = w0 + (sx1 - sx0) * e0dx, endW1 = w1 + (sx1 - sx0) * e1dx;
        while (sx1 >= sx0 && !(endW0 >= 0 && endW1 >= 0 && endW0 + endW1 <= 1)) {
          sx1--; endW0 -= e0dx; endW1 -= e1dx;
        }
        for (pxx = sx0; pxx <= sx1; pxx++, idx++) {
          if (iz > zb[idx]) { zb[idx] = iz; buf[idx] = col; }
          iz += dzdx;
        }
        rowStart += SW;
        continue;
      }
      for (pxx = sx0; pxx <= sx1; pxx++, idx++) {
        if (w0 >= 0 && w1 >= 0 && w0 + w1 <= 1) {
          if (iz > zb[idx]) {
            if (mode === 1 || mode === 4) {
              var d = buf[idx];
              var dr = d & 255, dg = (d >>> 8) & 255, db = (d >>> 16) & 255;
              var sr = col & 255, sg = (col >>> 8) & 255, sb = (col >>> 16) & 255;
              if (mode === 1) zb[idx] = iz;
              buf[idx] = pack(
                dr + (sr - dr) * alpha,
                dg + (sg - dg) * alpha,
                db + (sb - db) * alpha
              );
            } else if (mode === 2) {
              var d2 = buf[idx];
              var ar = (d2 & 255) + (col & 255) * alpha;
              var ag = ((d2 >>> 8) & 255) + ((col >>> 8) & 255) * alpha;
              var ab = ((d2 >>> 16) & 255) + ((col >>> 16) & 255) * alpha;
              buf[idx] = pack(ar, ag, ab);
            } else {
              /* 乘性：影子用它。影子应该把底下的颜色按比例压暗，而不是盖一层
                 固定的深色 —— 盖色在亮地上是一块灰饼、在暗地上是一块黑饼，
                 而"压暗"在本来就暗的地方自然就看不见了，那才是影子。
                 alpha 在这里是亮度系数（0.6 = 压到六成）。 */
              var d3 = buf[idx];
              zb[idx] = iz;
              buf[idx] = pack((d3 & 255) * alpha, ((d3 >>> 8) & 255) * alpha,
                              ((d3 >>> 16) & 255) * alpha);
            }
          }
        }
        w0 += e0dx;
        w1 += e1dx;
        iz += dzdx;
      }
      rowStart += SW;
    }
  }

  /* 输入：世界坐标多边形（凸），自动近平面裁剪 + 投影 + 扇形三角化 */
  function projectPolygon(n) {
    // 1. 世界 → 相机空间
    var i, dx, dy, dz;
    for (i = 0; i < n; i++) {
      dx = cpX[i] - eyeX;
      dy = cpY[i] - eyeY;
      dz = cpZ[i] - eyeZ;
      cpX[i] = dx * rX + dy * rY + dz * rZ;
      cpY[i] = dx * uX + dy * uY + dz * uZ;
      cpZ[i] = dx * fX + dy * fY + dz * fZ;   // 前为正
    }

    // 2. 近平面裁剪（Sutherland-Hodgman，单平面）
    var m = 0;
    var allBehind = true;
    for (i = 0; i < n; i++) {
      if (cpZ[i] >= NEAR) { allBehind = false; break; }
    }
    if (allBehind) { statCull++; return 0; }

    for (i = 0; i < n; i++) {
      var j = (i + 1) % n;
      var zi = cpZ[i], zj = cpZ[j];
      var inI = zi >= NEAR;
      if (inI) {
        tpX[m] = cpX[i]; tpY[m] = cpY[i]; tpZ[m] = zi; m++;
      }
      if (inI !== (zj >= NEAR)) {
        var t = (NEAR - zi) / (zj - zi);
        tpX[m] = cpX[i] + (cpX[j] - cpX[i]) * t;
        tpY[m] = cpY[i] + (cpY[j] - cpY[i]) * t;
        tpZ[m] = NEAR;
        m++;
      }
    }
    if (m < 3) { statCull++; return 0; }

    // 3. 投影
    var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (i = 0; i < m; i++) {
      var iz = 1 / tpZ[i];
      var sx = HW + tpX[i] * iz * FSCALE;
      var sy = HH - tpY[i] * iz * FSCALE;
      spX[i] = sx; spY[i] = sy; spZ[i] = iz;
      if (sx < minX) minX = sx;
      if (sx > maxX) maxX = sx;
      if (sy < minY) minY = sy;
      if (sy > maxY) maxY = sy;
    }
    if (maxX < 0 || minX > SW || maxY < 0 || minY > SH) { statCull++; return 0; }
    return m;
  }

  function polygon(n) {
    var m = projectPolygon(n);
    // 4. 扇形三角化
    for (var i = 1; i < m - 1; i++) {
      rasterTri(spX[0], spY[0], spZ[0], spX[i], spY[i], spZ[i], spX[i + 1], spY[i + 1], spZ[i + 1]);
    }
  }

  /* ---------------- 面 ---------------- */
  /* 背面剔除 + 着色 + 提交。法线须指向外侧。 */
  function face(nx, ny, nz, cr, cg, cb,
                x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3,
                alpha, mode) {
    statQuads++;

    var mx = (x0 + x1 + x2 + x3) * 0.25 - eyeX;
    var my = (y0 + y1 + y2 + y3) * 0.25 - eyeY;
    var mz = (z0 + z1 + z2 + z3) * 0.25 - eyeZ;
    if (mx * nx + my * ny + mz * nz >= 0) { statCull++; return; } // 背向相机

    var depth = mx * fX + my * fY + mz * fZ;
    var md = mode || 0;
    /* 加法混合（mode 2）一律当自发光：这个管线里加法面只有光晕、光柱、
       法阵这几样，全都是"自己亮"，没有一样是"被照亮的"。 */
    _color = shadeCol(nx, ny, nz, cr, cg, cb, depth,
      mx + eyeX, my + eyeY, mz + eyeZ, _emis || md === 2);
    var a = alpha === undefined ? 1 : alpha;
    if (_coverDrawing) {
      _alpha = _coverAlpha * a;
      // 自发光（加法）保留加法通道：灯头、符文不会因为半透明变成死灰。
      _mode = md === 2 ? 2 : 4;
    } else { _alpha = a; _mode = md; }

    cpX[0] = x0; cpY[0] = y0; cpZ[0] = z0;
    cpX[1] = x1; cpY[1] = y1; cpZ[1] = z1;
    cpX[2] = x2; cpY[2] = y2; cpZ[2] = z2;
    cpX[3] = x3; cpY[3] = y3; cpZ[3] = z3;
    polygon(4);
  }

  /* 三角形面（八面体等） */
  function tri(nx, ny, nz, cr, cg, cb,
               x0, y0, z0, x1, y1, z1, x2, y2, z2, alpha, mode) {
    statQuads++;
    var mx = (x0 + x1 + x2) / 3 - eyeX;
    var my = (y0 + y1 + y2) / 3 - eyeY;
    var mz = (z0 + z1 + z2) / 3 - eyeZ;
    if (mx * nx + my * ny + mz * nz >= 0) { statCull++; return; }

    var depth = mx * fX + my * fY + mz * fZ;
    var md = mode || 0;
    _color = shadeCol(nx, ny, nz, cr, cg, cb, depth,
      mx + eyeX, my + eyeY, mz + eyeZ, _emis || md === 2);
    var a = alpha === undefined ? 1 : alpha;
    if (_coverDrawing) {
      _alpha = _coverAlpha * a;
      _mode = md === 2 ? 2 : 4;
    } else { _alpha = a; _mode = md; }

    cpX[0] = x0; cpY[0] = y0; cpZ[0] = z0;
    cpX[1] = x1; cpY[1] = y1; cpZ[1] = z1;
    cpX[2] = x2; cpY[2] = y2; cpZ[2] = z2;
    polygon(3);
  }

  /* 水平面（z 恒定），法线朝上 */
  function flatQuad(x0, y0, x1, y1, z, cr, cg, cb, alpha, mode) {
    face(0, 0, 1, cr, cg, cb,
      x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z, alpha, mode);
  }

  function wallLightSample(at, nx, ny, nz, cr, cg, cb, x, y, z) {
    var depth = (x - eyeX) * fX + (y - eyeY) * fY + (z - eyeZ) * fZ;
    var color = shadeCol(nx, ny, nz, cr, cg, cb, depth, x, y, z, false);
    wallLight[at] = color & 255;
    wallLight[at + 1] = (color >>> 8) & 255;
    wallLight[at + 2] = (color >>> 16) & 255;
  }

  /* One perspective-correct plane replaces the many overlapping stone patches.
     Eight light samples per visible wall; each pixel only samples cached albedo
     and tangent-space height derivatives. Both mip levels blend continuously.
     Ray/plane coordinates also handle clipped quads and grazing side views. */
  function wallSurface(nx, ny, cr, cg, cb, ax, ay, bx, by, height, levels) {
    var dx = bx - ax, dy = by - ay, length = Math.sqrt(dx * dx + dy * dy);
    var plane = (ax - eyeX) * nx + (ay - eyeY) * ny;
    statQuads++;
    if (plane >= -.00001 || length <= 0 || height <= 0 || !levels) { statCull++; return; }
    cpX[0] = ax; cpY[0] = ay; cpZ[0] = 0;
    cpX[1] = bx; cpY[1] = by; cpZ[1] = 0;
    cpX[2] = bx; cpY[2] = by; cpZ[2] = height;
    cpX[3] = ax; cpY[3] = ay; cpZ[3] = height;
    var count = projectPolygon(4);
    if (!count) return;
    statTris += count - 2; wallSurfaces++;
    var minY = SH, maxY = 0;
    for (var i = 0; i < count; i++) { minY = Math.min(minY, spY[i]); maxY = Math.max(maxY, spY[i]); }
    minY = Math.max(0, Math.ceil(minY - .5)); maxY = Math.min(SH - 1, Math.floor(maxY - .5));

    var tx = dx / length, ty = dy / length, cx = (ax + bx) * .5, cy = (ay + by) * .5;
    // Sample just inside the cell, outside the solid wall, to keep corner
    // visibility on the correct side of the existing wall-shadow cache.
    for (var corner = 0; corner < 4; corner++) {
      var u = corner & 1 ? .9 : .1, v = corner > 1 ? .9 : .1;
      wallLightSample(corner * 3, nx, ny, 0, cr, cg, cb,
        ax + dx * u + nx * .15, ay + dy * u + ny * .15, height * v);
    }
    var tilt = .4, straight = Math.sqrt(1 - tilt * tilt);
    wallLightSample(12, nx * straight + tx * tilt, ny * straight + ty * tilt, 0, cr, cg, cb, cx + nx * .15, cy + ny * .15, height * .5);
    wallLightSample(15, nx * straight - tx * tilt, ny * straight - ty * tilt, 0, cr, cg, cb, cx + nx * .15, cy + ny * .15, height * .5);
    wallLightSample(18, nx * straight, ny * straight, tilt, cr, cg, cb, cx + nx * .15, cy + ny * .15, height * .5);
    wallLightSample(21, nx * straight, ny * straight, -tilt, cr, cg, cb, cx + nx * .15, cy + ny * .15, height * .5);
    var nrU = (wallLight[12] - wallLight[15]) / (2 * tilt * 127);
    var ngU = (wallLight[13] - wallLight[16]) / (2 * tilt * 127);
    var nbU = (wallLight[14] - wallLight[17]) / (2 * tilt * 127);
    var nrV = (wallLight[18] - wallLight[21]) / (2 * tilt * 127);
    var ngV = (wallLight[19] - wallLight[22]) / (2 * tilt * 127);
    var nbV = (wallLight[20] - wallLight[23]) / (2 * tilt * 127);
    var r0 = wallLight[0], g0 = wallLight[1], b0 = wallLight[2];
    var ru = wallLight[3] - r0, gu = wallLight[4] - g0, bu = wallLight[5] - b0;
    var rv = wallLight[6] - r0, gv = wallLight[7] - g0, bv = wallLight[8] - b0;
    var ruv = wallLight[9] - r0 - ru - rv, guv = wallLight[10] - g0 - gu - gv, buv = wallLight[11] - b0 - bu - bv;

    var nf = nx * fX + ny * fY, nr = nx * rX + ny * rY, nu = nx * uX + ny * uY;
    var tf = (tx * fX + ty * fY) / length, tr = (tx * rX + ty * rY) / length, tu = (tx * uX + ty * uY) / length;
    var originU = ((eyeX - ax) * tx + (eyeY - ay) * ty) / length, originV = eyeZ / height;
    var ddx = nr / (FSCALE * plane), ddy = -nu / (FSCALE * plane);
    var dudx = originU * ddx + tr / FSCALE, dudy = originU * ddy - tu / FSCALE;
    var dvdx = originV * ddx + rZ / (height * FSCALE), dvdy = originV * ddy - uZ / (height * FSCALE);
    for (var py = minY; py <= maxY; py++) {
      var yc = py + .5, left = SW, right = -1;
      for (var edge = 0; edge < count; edge++) {
        var next = (edge + 1) % count, ya = spY[edge], yb = spY[next];
        if ((yc >= ya && yc < yb) || (yc >= yb && yc < ya)) {
          var cross = spX[edge] + (spX[next] - spX[edge]) * (yc - ya) / (yb - ya);
          left = Math.min(left, cross); right = Math.max(right, cross);
        }
      }
      left = Math.max(0, Math.ceil(left - .5)); right = Math.min(SW - 1, Math.ceil(right - .5) - 1);
      if (left > right) continue;
      var sx = (left + .5 - HW) / FSCALE, sy = (HH - yc) / FSCALE;
      var iz = (nf + nr * sx + nu * sy) / plane;
      var uz = originU * iz + tf + tr * sx + tu * sy;
      var vz = originV * iz + (fZ + rZ * sx + uZ * sy) / height;
      // Conservative footprint at the row centre filters both distance and
      // foreshortening; tangent slopes are averaged along with base colour.
      var middle = (right - left) * .5, midZ = iz + ddx * middle;
      var midU = (uz + dudx * middle) / midZ, midV = (vz + dvdx * middle) / midZ;
      var footprintU = Math.max(Math.abs(dudx - midU * ddx), Math.abs(dudy - midU * ddy)) / midZ * levels[0].width;
      var footprintV = Math.max(Math.abs(dvdx - midV * ddx), Math.abs(dvdy - midV * ddy)) / midZ * levels[0].height;
      var lod = Math.max(0, Math.min(levels.length - 1, Math.log2(Math.max(1, footprintU, footprintV))));
      var lo = Math.floor(lod), blend = lod - lo, fine = levels[lo], coarse = levels[Math.min(lo + 1, levels.length - 1)];
      var rowInvZ = ddx === 0 ? 1 / iz : 0;
      for (var px = left, index = py * SW + left; px <= right; px++, index++, iz += ddx, uz += dudx, vz += dvdx) {
        if (iz <= zBuf[index] || iz <= 0) continue;
        var invZ = rowInvZ || 1 / iz, pu = uz * invZ, pv = vz * invZ;
        if (pu < 0) pu = 0; else if (pu >= 1) pu = .999999;
        if (pv < 0) pv = 0; else if (pv >= 1) pv = .999999;
        var a = (pv * fine.height | 0) * fine.width + (pu * fine.width | 0);
        var c = (pv * coarse.height | 0) * coarse.width + (pu * coarse.width | 0);
        var material = (fine.albedo[a] + (coarse.albedo[c] - fine.albedo[a]) * blend) / 128;
        var bumpU = fine.normalU[a] + (coarse.normalU[c] - fine.normalU[a]) * blend;
        var bumpV = fine.normalV[a] + (coarse.normalV[c] - fine.normalV[a]) * blend;
        var red = q4((r0 + ru * pu + (rv + ruv * pu) * pv + nrU * bumpU + nrV * bumpV) * material);
        var green = q4((g0 + gu * pu + (gv + guv * pu) * pv + ngU * bumpU + ngV * bumpV) * material);
        var blue = q4((b0 + bu * pu + (bv + buv * pu) * pv + nbU * bumpU + nbV * bumpV) * material);
        if (_coverDrawing) {
          var dest = pxBuf[index];
          pxBuf[index] = pack((dest & 255) + (red - (dest & 255)) * _coverAlpha,
            ((dest >>> 8) & 255) + (green - ((dest >>> 8) & 255)) * _coverAlpha,
            ((dest >>> 16) & 255) + (blue - ((dest >>> 16) & 255)) * _coverAlpha);
        } else { pxBuf[index] = pack(red, green, blue); zBuf[index] = iz; }
        wallPixels++;
      }
    }
  }

  /* ---------------- 贴图面 ----------------
     道具的大平面用它代替纯色 face：一个平行四边形只提交一次，逐像素按透视
     正确的 (u, v) 取贴图。v0 对应贴图 (0,0)、v1 对应 (1,0)、v3 对应 (0,1)，
     第四个角由前三个推出；法线须指向外侧。

     levels 是从细到粗的 mip 链，每级 { width, height, rgb, normalU?, normalV? }：
       rgb      Uint8Array(w*h*3)，相对基色 (cr,cg,cb) 的逐通道倍率，128 = 原样；
       normalU/normalV  可选 Int8Array(w*h)，表面沿 u / v 方向的倾斜，127 = 斜率 1。
     贴图只存固有色和起伏，明暗由场景灯光决定：
       · 四角各采一次场景光照，面内双线性过渡（灯光、墙影、雾、色调、室内黑暗全部沿用）；
       · 有起伏数据时，再用四个倾斜法线采样估出“表面每倾斜一点受光变多少”，
         板缝和钉头于是随光源方向变明暗，环境光下不留画死的亮边。
     相邻两级 mip 按像素足迹连续混合，纹素本身仍是最近邻硬边。
     掩体透视重绘时整面按 _coverAlpha 混合且不写深度，与 wallSurface 一致。 */
  var propLight = new Float32Array(24), propSurfaces = 0, propPixels = 0;
  function propLightSample(at, nx, ny, nz, cr, cg, cb, x, y, z) {
    shadeCol(nx, ny, nz, cr, cg, cb, (x - eyeX) * fX + (y - eyeY) * fY + (z - eyeZ) * fZ, x, y, z, false);
    propLight[at] = _rawR; propLight[at + 1] = _rawG; propLight[at + 2] = _rawB;
  }
  /* taper（可省略，默认 1）把平行四边形变成等腰梯形：上边（v = 1）的长度是下边的 taper 倍，
     两条边的中点连线不变。此时 v3 是梯形真实的左上角。贴图的每一行都铺满梯形在那一行的宽度，
     所以竖向的板缝会随梯形一起收拢 —— 八棱桶身的每一面都是这样的梯形。 */
  function texturedQuad(nx, ny, nz, cr, cg, cb, x0, y0, z0, x1, y1, z1, x3, y3, z3, levels, taper) {
    if (!ready) return;
    var k = taper === undefined ? 1 : taper, inset = (1 - k) * .5;
    var ax = x1 - x0, ay = y1 - y0, az = z1 - z0;
    // b 是“下边中点 → 上边中点”，与 a 一起构成贴图坐标的基。
    var bx = x3 - x0 - ax * inset, by = y3 - y0 - ay * inset, bz = z3 - z0 - az * inset;
    var x2 = x3 + ax * k, y2 = y3 + ay * k, z2 = z3 + az * k;
    if (!levels || !levels.length) {
      face(nx, ny, nz, cr, cg, cb, x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3);
      return;
    }
    cpX[0] = x0; cpY[0] = y0; cpZ[0] = z0;
    cpX[1] = x1; cpY[1] = y1; cpZ[1] = z1;
    cpX[2] = x2; cpY[2] = y2; cpZ[2] = z2;
    cpX[3] = x3; cpY[3] = y3; cpZ[3] = z3;
    texturedPlane(nx, ny, nz, cr, cg, cb, x0, y0, z0, ax, ay, az, bx, by, bz, levels, k, 4);
  }
  /* 朝上的水平八边形（桶盖、柱顶）：与 octagonal 的顶面同一圈顶点，贴图铺在它的外接正方形上，
     u 沿局部 +x，v 沿局部 -y（与盒子顶面一致）。没有贴图时画成纯色八边形。 */
  function texturedOctagon(cx, cy, z, rx, ry, yaw, cr, cg, cb, levels) {
    if (!ready || eyeZ <= z) return;
    var c = Math.cos(yaw || 0), s = Math.sin(yaw || 0);
    for (var i = 0; i < 8; i++) {
      cpX[i] = cx + ringX[i] * rx * c - ringY[i] * ry * s;
      cpY[i] = cy + ringX[i] * rx * s + ringY[i] * ry * c;
      cpZ[i] = z;
    }
    if (!levels || !levels.length) {
      statQuads++;
      _color = shadeCol(0, 0, 1, cr, cg, cb, (cx - eyeX) * fX + (cy - eyeY) * fY + (z - eyeZ) * fZ, cx, cy, z, _emis);
      if (_coverDrawing) { _alpha = _coverAlpha; _mode = 4; }
      else { _alpha = 1; _mode = 0; }
      polygon(8);
      return;
    }
    // 外接正方形的半边长：顶点在 22.5° 上，所以是半径乘 cos(22.5°)。
    var hx = rx * ringX[0], hy = ry * ringX[0];
    texturedPlane(0, 0, 1, cr, cg, cb, cx - hx * c - hy * s, cy - hx * s + hy * c, z,
      2 * hx * c, 2 * hx * s, 0, 2 * hy * s, -2 * hy * c, 0, levels, 1, 8);
  }
  /* 贴图面的共用主体。多边形的顶点已经放在 cpX/cpY/cpZ 里（count 个，凸，共面）；
     (x0,y0,z0) 是贴图原点，a、b 是贴图 u、v 方向的两条边。 */
  function texturedPlane(nx, ny, nz, cr, cg, cb, x0, y0, z0, ax, ay, az, bx, by, bz, levels, taper, corners) {
    statQuads++;
    var plane = (x0 - eyeX) * nx + (y0 - eyeY) * ny + (z0 - eyeZ) * nz;
    var aa = ax * ax + ay * ay + az * az, bb = bx * bx + by * by + bz * bz, ab = ax * bx + ay * by + az * bz;
    var det = aa * bb - ab * ab;
    if (plane >= -.00001 || det <= 1e-9) { statCull++; return; }
    var count = projectPolygon(corners);
    if (!count) return;
    statTris += count - 2; propSurfaces++;
    var minY = SH, maxY = 0;
    for (var i = 0; i < count; i++) { minY = Math.min(minY, spY[i]); maxY = Math.max(maxY, spY[i]); }
    minY = Math.max(0, Math.ceil(minY - .5)); maxY = Math.min(SH - 1, Math.floor(maxY - .5));
    if (minY > maxY) return;

    // 光照：四角内缩 15%，沿法线抬出一点，避免采到相邻面或自身遮挡体内部。
    var LO = .15, SPAN = 1 / (1 - 2 * LO), px0 = x0 + nx * .15, py0 = y0 + ny * .15, pz0 = z0 + nz * .15;
    for (var corner = 0; corner < 4; corner++) {
      var cu = corner & 1 ? 1 - LO : LO, cv = corner > 1 ? 1 - LO : LO;
      propLightSample(corner * 3, nx, ny, nz, cr, cg, cb,
        px0 + ax * cu + bx * cv, py0 + ay * cu + by * cv, pz0 + az * cu + bz * cv);
    }
    var r0 = propLight[0], g0 = propLight[1], b0 = propLight[2];
    var ru = propLight[3] - r0, gu = propLight[4] - g0, bu = propLight[5] - b0;
    var rv = propLight[6] - r0, gv = propLight[7] - g0, bv = propLight[8] - b0;
    var ruv = propLight[9] - r0 - ru - rv, guv = propLight[10] - g0 - gu - gv, buv = propLight[11] - b0 - bu - bv;
    var bumped = !!levels[0].normalU, nrU = 0, ngU = 0, nbU = 0, nrV = 0, ngV = 0, nbV = 0;
    if (bumped) {
      var la = 1 / Math.sqrt(aa), lb = 1 / Math.sqrt(bb), tilt = .4, straight = Math.sqrt(1 - tilt * tilt);
      var mx = px0 + (ax + bx) * .5, my = py0 + (ay + by) * .5, mz = pz0 + (az + bz) * .5;
      var sxn = nx * straight, syn = ny * straight, szn = nz * straight;
      propLightSample(12, sxn + ax * la * tilt, syn + ay * la * tilt, szn + az * la * tilt, cr, cg, cb, mx, my, mz);
      propLightSample(15, sxn - ax * la * tilt, syn - ay * la * tilt, szn - az * la * tilt, cr, cg, cb, mx, my, mz);
      propLightSample(18, sxn + bx * lb * tilt, syn + by * lb * tilt, szn + bz * lb * tilt, cr, cg, cb, mx, my, mz);
      propLightSample(21, sxn - bx * lb * tilt, syn - by * lb * tilt, szn - bz * lb * tilt, cr, cg, cb, mx, my, mz);
      var perSlope = 1 / (2 * tilt * 127);
      nrU = (propLight[12] - propLight[15]) * perSlope; ngU = (propLight[13] - propLight[16]) * perSlope; nbU = (propLight[14] - propLight[17]) * perSlope;
      nrV = (propLight[18] - propLight[21]) * perSlope; ngV = (propLight[19] - propLight[22]) * perSlope; nbV = (propLight[20] - propLight[23]) * perSlope;
    }

    /* 屏幕像素 → 面上的 (u, v)：视线 d = f + r·sx + u·sy 与平面求交，
       1/z、u/z、v/z 在屏幕上都是线性的，逐像素只做加法和一次除法。
       A、B 是边向量 a、b 的对偶基，平行四边形不必是矩形。 */
    var Ax = (ax * bb - bx * ab) / det, Ay = (ay * bb - by * ab) / det, Az = (az * bb - bz * ab) / det;
    var Bx = (bx * aa - ax * ab) / det, By = (by * aa - ay * ab) / det, Bz = (bz * aa - az * ab) / det;
    var nf = nx * fX + ny * fY + nz * fZ, nr = nx * rX + ny * rY + nz * rZ, nu = nx * uX + ny * uY + nz * uZ;
    var Af = Ax * fX + Ay * fY + Az * fZ, Ar = Ax * rX + Ay * rY + Az * rZ, Au = Ax * uX + Ay * uY + Az * uZ;
    var Bf = Bx * fX + By * fY + Bz * fZ, Br = Bx * rX + By * rY + Bz * rZ, Bu = Bx * uX + By * uY + Bz * uZ;
    var originU = (eyeX - x0) * Ax + (eyeY - y0) * Ay + (eyeZ - z0) * Az;
    var originV = (eyeX - x0) * Bx + (eyeY - y0) * By + (eyeZ - z0) * Bz;
    var ddx = nr / (FSCALE * plane), ddy = -nu / (FSCALE * plane);
    var dudx = originU * ddx + Ar / FSCALE, dudy = originU * ddy - Au / FSCALE;
    var dvdx = originV * ddx + Br / FSCALE, dvdy = originV * ddy - Bu / FSCALE;
    var baseW = levels[0].width, baseH = levels[0].height, last = levels.length - 1, narrowing = taper - 1;
    var cover = _coverDrawing, coverAlpha = _coverAlpha, buf = pxBuf, zb = zBuf;
    for (var py = minY; py <= maxY; py++) {
      var yc = py + .5, left = SW, right = -1;
      for (var edge = 0; edge < count; edge++) {
        var next = (edge + 1) % count, ya = spY[edge], yb = spY[next];
        if ((yc >= ya && yc < yb) || (yc >= yb && yc < ya)) {
          var cross = spX[edge] + (spX[next] - spX[edge]) * (yc - ya) / (yb - ya);
          left = Math.min(left, cross); right = Math.max(right, cross);
        }
      }
      left = Math.max(0, Math.ceil(left - .5)); right = Math.min(SW - 1, Math.ceil(right - .5) - 1);
      if (left > right) continue;
      var sx = (left + .5 - HW) / FSCALE, sy = (HH - yc) / FSCALE;
      var iz = (nf + nr * sx + nu * sy) / plane;
      var uz = originU * iz + Af + Ar * sx + Au * sy;
      var vz = originV * iz + Bf + Br * sx + Bu * sy;
      // 这一行中点的像素足迹（一个屏幕像素跨多少纹素）决定用哪两级 mip。
      var middle = (right - left) * .5, midZ = iz + ddx * middle;
      var midU = (uz + dudx * middle) / midZ, midV = (vz + dvdx * middle) / midZ;
      var footprintU = Math.max(Math.abs(dudx - midU * ddx), Math.abs(dudy - midU * ddy)) / midZ * baseW;
      var footprintV = Math.max(Math.abs(dvdx - midV * ddx), Math.abs(dvdy - midV * ddy)) / midZ * baseH;
      var lod = Math.max(0, Math.min(last, Math.log2(Math.max(1, footprintU, footprintV))));
      var lo = Math.floor(lod), blend = lod - lo, fine = levels[lo], coarse = levels[Math.min(lo + 1, last)];
      if (blend < .02 || fine === coarse) blend = 0;
      var fw = fine.width, fh = fine.height, frgb = fine.rgb, cw = coarse.width, ch = coarse.height, crgb = coarse.rgb;
      for (var px = left, index = py * SW + left; px <= right; px++, index++, iz += ddx, uz += dudx, vz += dvdx) {
        if (iz <= zb[index] || iz <= 0) continue;
        var invZ = 1 / iz, pu = uz * invZ, pv = vz * invZ;
        if (pv < 0) pv = 0; else if (pv >= 1) pv = .999999;
        // 光照按面上的实际位置插值；贴图坐标在梯形里要把这一行拉回满宽。
        var su = (pu - LO) * SPAN, sv = (pv - LO) * SPAN;
        if (narrowing) pu = .5 + (pu - .5) / (1 + narrowing * pv);
        if (pu < 0) pu = 0; else if (pu >= 1) pu = .999999;
        var a = (pv * fh | 0) * fw + (pu * fw | 0), k = a * 3;
        var mr = frgb[k], mg = frgb[k + 1], mb = frgb[k + 2];
        var lr = r0 + ru * su + (rv + ruv * su) * sv, lg = g0 + gu * su + (gv + guv * su) * sv, lbl = b0 + bu * su + (bv + buv * su) * sv;
        if (blend) {
          var c = (pv * ch | 0) * cw + (pu * cw | 0), kc = c * 3;
          mr += (crgb[kc] - mr) * blend; mg += (crgb[kc + 1] - mg) * blend; mb += (crgb[kc + 2] - mb) * blend;
          if (bumped) {
            var bumpU = fine.normalU[a] + (coarse.normalU[c] - fine.normalU[a]) * blend;
            var bumpV = fine.normalV[a] + (coarse.normalV[c] - fine.normalV[a]) * blend;
            lr += nrU * bumpU + nrV * bumpV; lg += ngU * bumpU + ngV * bumpV; lbl += nbU * bumpU + nbV * bumpV;
          }
        } else if (bumped) {
          var flatU = fine.normalU[a], flatV = fine.normalV[a];
          lr += nrU * flatU + nrV * flatV; lg += ngU * flatU + ngV * flatV; lbl += nbU * flatU + nbV * flatV;
        }
        var red = q4(lr * mr * .0078125), green = q4(lg * mg * .0078125), blue = q4(lbl * mb * .0078125);
        if (cover) {
          var dest = buf[index];
          buf[index] = pack((dest & 255) + (red - (dest & 255)) * coverAlpha,
            ((dest >>> 8) & 255) + (green - ((dest >>> 8) & 255)) * coverAlpha,
            ((dest >>> 16) & 255) + (blue - ((dest >>> 16) & 255)) * coverAlpha);
        } else { buf[index] = pack(red, green, blue); zb[index] = iz; }
        propPixels++;
      }
    }
  }

  /* 水平石板专用扫描：每格只采样四次光照，纹理按世界位置取样。
     不把 32×32 纹素变成三角形；光照双线性插值，材质仍为最近邻像素。
     深度和普通图元相同，家具、苔痕、接触影均继续使用原深度关系。 */
  function stoneTile(x, y, size, cr, cg, cb, levels, terrain) {
    if (!ready || !levels || Math.abs(rY) > .000001 || rX <= 0 || eyeZ <= .5) {
      flatQuad(x, y, x + size, y + size, .5, cr, cg, cb); return;
    }
    if (!floorRowsValid) {
      for (var row = 0; row < SH; row++) {
        var rayY = (HH - row - .5) / FSCALE, rayZ = fZ + uZ * rayY;
        var distance = (.5 - eyeZ) / rayZ;
        floorRowDepth[row] = rayZ < -.0001 && distance >= NEAR ? 1 / distance : 0;
        floorRowX[row] = eyeX + (fX + rX * (.5 - HW) / FSCALE + uX * rayY) * distance;
        floorRowY[row] = eyeY + (fY + uY * rayY) * distance;
        floorRowStep[row] = rX * distance / FSCALE;
      }
      floorRowsValid = true;
    }
    var z = .5 - eyeZ, dy0 = y - eyeY, dy1 = y + size - eyeY;
    var d0 = dy0 * fY + z * fZ, d1 = dy1 * fY + z * fZ;
    if (d0 < NEAR || d1 < NEAR) { flatQuad(x, y, x + size, y + size, .5, cr, cg, cb); return; }
    var sy0 = HH - (dy0 * uY + z * uZ) / d0 * FSCALE;
    var sy1 = HH - (dy1 * uY + z * uZ) / d1 * FSCALE;
    var minY = Math.max(0, Math.floor(Math.min(sy0, sy1))), maxY = Math.min(SH - 1, Math.ceil(Math.max(sy0, sy1)));
    if (minY > maxY) return;
    stoneTiles++;
    // 采样点稍离接缝，避免墙缝处采样将一整块石板染黑。
    var inset = size * .12, farY = y + inset, nearY = y + size - inset;
    var farDepth = (farY - eyeY) * fY + z * fZ, nearDepth = (nearY - eyeY) * fY + z * fZ;
    var c00 = shadeCol(0, 0, 1, cr, cg, cb, farDepth, x + inset, farY, .5, false);
    var c10 = shadeCol(0, 0, 1, cr, cg, cb, farDepth, x + size - inset, farY, .5, false);
    var c01 = shadeCol(0, 0, 1, cr, cg, cb, nearDepth, x + inset, nearY, .5, false);
    var c11 = shadeCol(0, 0, 1, cr, cg, cb, nearDepth, x + size - inset, nearY, .5, false);
    var r00 = c00 & 255, g00 = (c00 >>> 8) & 255, b00 = (c00 >>> 16) & 255;
    var r10 = c10 & 255, g10 = (c10 >>> 8) & 255, b10 = (c10 >>> 16) & 255;
    var r01 = c01 & 255, g01 = (c01 >>> 8) & 255, b01 = (c01 >>> 16) & 255;
    var r11 = c11 & 255, g11 = (c11 >>> 8) & 255, b11 = (c11 >>> 16) & 255;
    for (var py = minY; py <= maxY; py++) {
      var worldY = floorRowY[py], depth = floorRowDepth[py];
      if (depth === 0 || worldY < y || worldY >= y + size) continue;
      var step = floorRowStep[py], origin = floorRowX[py];
      var left = Math.max(0, Math.ceil((x - origin) / step));
      var right = Math.min(SW - 1, Math.ceil((x + size - origin) / step) - 1);
      if (left > right) continue;
      // 远处选预生成的 16×16 / 8×8，避免低档或远景的细纹理闪烁。
      var mip = step > size / 10 ? 2 : step > size / 22 ? 1 : 0;
      var side = 32 >> mip, texture = levels[mip], texScale = side / size;
      var ty = Math.min(side - 1, Math.floor((worldY - y) * texScale)) * side;
      // 自然地面的色斑、边缘与细纹理预合成为 16/8/4 索引，复用同一调色板。
      // 着色仍来自四角的真实光照；普通石板不进入此分支。
      var tintSide = 16 >> mip, tintRow = Math.min(tintSide - 1, Math.floor((worldY - y) / size * tintSide)) * tintSide;
      var tintMap = terrain && terrain[mip], palette = terrain && terrain.palette;
      var u = (origin + left * step - x) / size, v = (worldY - y) / size, du = step / size;
      var lr = r00 + (r01 - r00) * v, lg = g00 + (g01 - g00) * v, lb = b00 + (b01 - b00) * v;
      var dr = r10 + (r11 - r10) * v - lr, dg = g10 + (g11 - g10) * v - lg, db = b10 + (b11 - b10) * v - lb;
      var r = lr + dr * u, g = lg + dg * u, b = lb + db * u;
      dr *= du; dg *= du; db *= du;
      if (tintMap) {
        for (var px = left, dest = py * SW + left; px <= right; px++, dest++, u += du, r += dr, g += dg, b += db) {
          if (depth <= zBuf[dest]) continue;
          var tint = tintMap[tintRow + Math.min(tintSide - 1, Math.max(0, (u * tintSide) | 0))] * 3;
          pxBuf[dest] = pack(q4(r * palette[tint]), q4(g * palette[tint + 1]), q4(b * palette[tint + 2]));
          zBuf[dest] = depth;
        }
        continue;
      }
      for (var sx = left, idx = py * SW + left; sx <= right; sx++, idx++, u += du, r += dr, g += dg, b += db) {
        if (depth <= zBuf[idx]) continue;
        var tx = Math.min(side - 1, Math.max(0, (u * side) | 0));
        var material = .6 + texture[ty + tx] * .025;
        pxBuf[idx] = pack(q4(r * material), q4(g * material), q4(b * material));
        zBuf[idx] = depth;
      }
    }
  }

  /* 血迹是贴在地砖上的透明材质，不写深度、不发光。只扫描局部包围盒，
     深度和地图格双重拒绝墙体/虚空，保留石纹、接缝和真实场景光照。 */
  function bloodDecal(world, x, y, rx, ry, rotation, levels, opacity, wetness) {
    var budget = Math.round(48000 * SW * SH / (640 * 360));
    if (!ready || !world || !levels || !isFinite(x + y + rx + ry + rotation + opacity + wetness) ||
        rx <= 0 || ry <= 0 || opacity <= 0 || eyeZ <= .94 || Math.abs(rY) > .000001 || rX <= 0 || bloodSamples >= budget) return;
    rx = Math.min(96, rx); ry = Math.min(96, ry);
    opacity = G.clamp(opacity, 0, 1); wetness = G.clamp(wetness, 0, 1);
    var c = Math.cos(rotation), s = Math.sin(rotation);
    var extX = Math.abs(c) * rx + Math.abs(s) * ry, extY = Math.abs(s) * rx + Math.abs(c) * ry;
    var z = .94 - eyeZ, dy0 = y - extY - eyeY, dy1 = y + extY - eyeY;
    var d0 = dy0 * fY + z * fZ, d1 = dy1 * fY + z * fZ;
    if (d0 < NEAR || d1 < NEAR) return;
    var sy0 = HH - (dy0 * uY + z * uZ) / d0 * FSCALE, sy1 = HH - (dy1 * uY + z * uZ) / d1 * FSCALE;
    var minY = Math.max(0, Math.floor(Math.min(sy0, sy1))), maxY = Math.min(SH - 1, Math.ceil(Math.max(sy0, sy1)));
    if (minY > maxY) return;
    if (!bloodRowsValid) {
      for (var row = 0; row < SH; row++) {
        var rayY = (HH - row - .5) / FSCALE, rayZ = fZ + uZ * rayY, distance = z / rayZ;
        bloodRowDepth[row] = rayZ < -.0001 && distance >= NEAR ? 1 / distance : 0;
        bloodRowX[row] = eyeX + (fX + rX * (.5 - HW) / FSCALE + uX * rayY) * distance;
        bloodRowY[row] = eyeY + (fY + uY * rayY) * distance;
        bloodRowStep[row] = rX * distance / FSCALE;
      }
      bloodRowsValid = true;
    }
    var depth = (y - eyeY) * fY + z * fZ;
    var lit = shadeCol(0, 0, 1, 82 + wetness * 48, 23 - wetness * 5, 19 - wetness * 4, depth, x, y, .94, false);
    // 多灯重叠时限制湿血的反射亮度，避免饱和红色看起来像自发光。
    var reflection = Math.min(1, (110 + wetness * 46) / Math.max(1, lit & 255));
    var lr = (lit & 255) * reflection, lg = ((lit >>> 8) & 255) * reflection, lb = ((lit >>> 16) & 255) * reflection;
    for (var py = minY; py <= maxY; py++) {
      var wy = bloodRowY[py], iz = bloodRowDepth[py];
      if (!iz || wy < y - extY || wy > y + extY) continue;
      var origin = bloodRowX[py], step = bloodRowStep[py];
      var left = Math.max(0, Math.ceil((x - extX - origin) / step));
      var right = Math.min(SW - 1, Math.floor((x + extX - origin) / step));
      var footprint = step * 32 / Math.min(rx, ry), mip = footprint > 2.8 ? 2 : footprint > 1.3 ? 1 : 0;
      var texture = levels[mip], size = texture.size;
      var dx = origin + left * step - x, dy = wy - y;
      var u = (c * dx + s * dy) / (rx * 2) + .5, v = (-s * dx + c * dy) / (ry * 2) + .5;
      var du = c * step / (rx * 2), dv = -s * step / (ry * 2);
      for (var px = left, idx = py * SW + left; px <= right; px++, idx++, u += du, v += dv) {
        if (bloodSamples >= budget) return;
        bloodSamples++;
        if (u < 0 || u >= 1 || v < 0 || v >= 1 || zBuf[idx] <= 0 || iz < zBuf[idx] - .000001) continue;
        var at = Math.floor(v * size) * size + Math.floor(u * size), a = texture.alpha[at] / 255 * opacity;
        if (a < .012) continue;
        var wx = origin + px * step, tx = Math.floor(wx / T), ty = Math.floor(wy / T);
        if (world.grid) {
          if (tx < 0 || ty < 0 || tx >= world.W || ty >= world.H || world.grid[ty * world.W + tx] !== 0) continue;
        } else if (world.isWall && world.isWall(tx, ty)) continue;
        var old = pxBuf[idx], r = old & 255, g = (old >>> 8) & 255, b = (old >>> 16) & 255;
        var roughness = G.clamp((r + g + b) / 150, .35, 1.3);
        var body = (.65 + texture.tone[at] / 255 * .42) * (.72 + roughness * .28);
        var shine = texture.sheen[at] / 255 * wetness * .35;
        // 混合目标保留一部分地砖色差，石材和接缝不会被一层纯红色抹平。
        var br = lr * body + r * (.1 + shine), bg = lg * body + g * (.055 + shine * .6);
        var bb = lb * body + b * (.04 + shine * .4);
        pxBuf[idx] = pack(r + (br - r) * a, g + (bg - g) * a, b + (bb - b) * a);
        bloodPixels++;
      }
    }
  }

  /* 面向相机的四边形（广告牌）。
     竖直贴在墙上的面片在 45° 俯角下投影面积会被压掉近三成，
     光晕这类"应该正对镜头"的软光必须用相机基向量构面才有效。 */
  function billboardQuad(cx, cy, cz, r, cr, cg, cb, alpha, mode) {
    var ax = -r * rX, ay = -r * rY, az = -r * rZ;   // 左
    var bx2 = r * uX, by2 = r * uY, bz2 = r * uZ;    // 上
    face(-fX, -fY, -fZ, cr, cg, cb,
      cx - ax + bx2, cy - ay + by2, cz - az + bz2,
      cx + ax + bx2, cy + ay + by2, cz + az + bz2,
      cx + ax - bx2, cy + ay - by2, cz + az - bz2,
      cx - ax - bx2, cy - ay - by2, cz - az - bz2,
      alpha, mode);
  }

  /* Queue light diffusion until all opaque geometry has populated depth.
     sourceRadius is the small luminous object's radius, never the halo radius:
     it avoids self-occlusion without allowing bloom through foreground walls. */
  function lightHalo(x, y, z, radius, r, g, b, alpha, sourceRadius, stretch) {
    if (!ready || haloCount >= HALO_CAPACITY || !isFinite(x + y + z + radius + r + g + b + alpha) || radius <= 0 || alpha <= 0) return;
    sourceRadius = sourceRadius === undefined ? 1 : sourceRadius;
    stretch = stretch === undefined ? 1 : stretch;
    if (!isFinite(sourceRadius + stretch)) return;
    var dx = x - eyeX, dy = y - eyeY, dz = z - eyeZ;
    var depth = dx * fX + dy * fY + dz * fZ;
    if (depth < NEAR) return;
    var scale = HALO_W / SW, projected = FSCALE / depth * scale;
    var sx = HALO_W * .5 + (dx * rX + dy * rY + dz * rZ) * projected;
    var sy = HALO_H * .5 - (dx * uX + dy * uY + dz * uZ) * projected;
    var rad = Math.min(HALO_RADIUS, Math.min(radius, 96) * projected);
    var aspect = Math.max(.75, Math.min(1.3, stretch)), ry = Math.min(HALO_RADIUS, rad * aspect);
    if (rad < .5 || sx + rad < 0 || sy + ry < 0 || sx - rad >= HALO_W || sy - ry >= HALO_H) return;
    var haze = Math.max(.2, 1 - Math.max(0, depth - 460) / 700);
    var halo = haloQueue[haloCount++];
    halo.x = sx; halo.y = sy; halo.rx = rad; halo.ry = ry;
    halo.r = Math.max(0, Math.min(255, r * tintR));
    halo.g = Math.max(0, Math.min(255, g * tintG));
    halo.b = Math.max(0, Math.min(255, b * tintB));
    halo.alpha = Math.min(1, alpha) * haze * (_coverDrawing ? _coverAlpha : 1) * visibilityAt(x, y, z);
    halo.depth = 1 / Math.max(NEAR, depth - Math.max(0, Math.min(8, sourceRadius)));
    halo.source = Math.max(.5, Math.min(4, sourceRadius * projected * .35));
  }

  function haloVisible(x, y, depth) {
    // Bilinear coverage of depth comparisons softens only the occlusion edge.
    // Never interpolate the depths themselves across foreground/background.
    var gx = x * SW / HALO_W - .5, gy = y * SH / HALO_H - .5;
    var ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy;
    var x0 = Math.max(0, Math.min(SW - 1, ix)), x1 = Math.max(0, Math.min(SW - 1, ix + 1));
    var y0 = Math.max(0, Math.min(SH - 1, iy)) * SW, y1 = Math.max(0, Math.min(SH - 1, iy + 1)) * SW;
    var a = depth >= zBuf[y0 + x0] - .000001 ? 1 : 0, b = depth >= zBuf[y0 + x1] - .000001 ? 1 : 0;
    var c = depth >= zBuf[y1 + x0] - .000001 ? 1 : 0, d = depth >= zBuf[y1 + x1] - .000001 ? 1 : 0;
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
  }

  function haloMemoryBytes() {
    return (haloImage ? haloImage.data.byteLength : 0) + haloProfile.byteLength + HALO_W * 8 + HALO_H * 12;
  }

  function composeLightHalos(ctx) {
    if (!haloCount) return;
    if (!haloCanvas) {
      haloCanvas = document.createElement('canvas'); haloCanvas.width = HALO_W; haloCanvas.height = HALO_H;
      haloContext = haloCanvas.getContext('2d', { alpha: false });
      if (!haloContext) { haloCanvas = null; return; }
      haloImage = haloContext.createImageData(HALO_W, HALO_H);
      haloPixels = new Uint32Array(haloImage.data.buffer);
    }
    // Black is neutral under screen compositing, including masked pixels.
    haloPixels.fill(0xff000000);
    for (var i = 0; i < haloCount; i++) {
      var h = haloQueue[i], visibility = 0;
      // Gate the entire glow by the emitter's visibility: an occluded lamp
      // must not leave a floating crescent sticking out from behind a wall.
      for (var oy = -1; oy <= 1; oy++) for (var ox = -1; ox <= 1; ox++)
        visibility += haloVisible(h.x + ox * h.source, h.y + oy * h.source, h.depth);
      visibility /= 9;
      if (visibility <= .001) continue;
      var gain = h.alpha * visibility;
      var threshold = 1 / Math.max(1, h.r, h.g, h.b);
      if (gain < threshold) continue;
      // Below one channel step the pixel would remain black. Find that radius
      // once per source instead of scanning its invisible outer annulus.
      var lower = 0, upper = 1024;
      while (upper - lower > 1) {
        var mid = (lower + upper) >> 1;
        if (haloProfile[mid] * gain >= threshold) lower = mid; else upper = mid;
      }
      var support = upper / 1024, supportY = h.ry * Math.sqrt(support);
      var red = h.r / 255, green = h.g / 255, blue = h.b / 255;
      var invRX = 1 / (h.rx * h.rx), invRY = 1 / (h.ry * h.ry);
      var minY = Math.max(0, Math.ceil(h.y - supportY - .5)), maxY = Math.min(HALO_H - 1, Math.floor(h.y + supportY - .5));
      haloDrawn++;
      for (var py = minY; py <= maxY; py++) {
        var yy = py + .5 - h.y, qy = yy * yy * invRY;
        if (qy >= support) continue;
        var span = h.rx * Math.sqrt(support - qy);
        var row0 = haloY0[py], row1 = haloY1[py], fy = haloFY[py], depth = h.depth + .000001;
        var left = Math.max(0, Math.ceil(h.x - span - .5)), right = Math.min(HALO_W - 1, Math.floor(h.x + span - .5));
        for (var px = left, index = py * HALO_W + left; px <= right; px++, index++) {
          haloSamples++;
          var xx = px + .5 - h.x, q = Math.min(1024, (xx * xx * invRX + qy) * 1024);
          var at = q | 0, weight = (haloProfile[at] + (haloProfile[Math.min(1024, at + 1)] - haloProfile[at]) * (q - at)) * gain;
          if (weight < threshold) continue;
          if (SW === HALO_W) {
            if (depth < zBuf[index]) continue;
          } else {
            var x0 = haloX0[px], x1 = haloX1[px], fx = haloFX[px];
            var a = depth >= zBuf[row0 + x0] ? 1 : 0, b = depth >= zBuf[row0 + x1] ? 1 : 0;
            var c = depth >= zBuf[row1 + x0] ? 1 : 0, d = depth >= zBuf[row1 + x1] ? 1 : 0;
            weight *= (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
            if (weight < threshold) continue;
          }
          var dest = haloPixels[index], dr = dest & 255, dg = (dest >>> 8) & 255, db = (dest >>> 16) & 255;
          // Screen-like accumulation preserves colour under overlapping lamps
          // instead of clipping several warm cores into a solid white square.
          haloPixels[index] = pack(dr + (255 - dr) * red * weight,
            dg + (255 - dg) * green * weight, db + (255 - db) * blue * weight);
        }
      }
    }
    if (!haloDrawn) return;
    haloContext.putImageData(haloImage, 0, 0);
    ctx.save();
    ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(haloCanvas, 0, 0, VW, VH);
    ctx.restore();
    ctx.imageSmoothingEnabled = false;
  }

  /* 白色交互光点的亚像素软采样。最多访问 6×6 个内部像素，不建纹理、
     不增添三角面，也不改动原 pixelAdd（攻击火花仍保留原来的锐利感）。
     先按完整核归一化，再裁屏，防止跨像素时忽明忽暗或屏幕边缘突然增亮。 */
  function softPixelAdd(x, y, z, r, g, b, alpha, radius) {
    if (!ready || !isFinite(x + y + z + r + g + b)) return;
    alpha = alpha === undefined ? 1 : alpha;
    alpha *= visibilityAt(x, y, z);
    if (!(alpha > 0) || !isFinite(alpha)) return;
    var dx = x - eyeX, dy = y - eyeY, dz = z - eyeZ;
    var depth = dx * fX + dy * fY + dz * fZ;
    if (depth < NEAR) return;
    var sx = HW + (dx * rX + dy * rY + dz * rZ) / depth * FSCALE;
    var sy = HH - (dx * uX + dy * uY + dz * uZ) / depth * FSCALE;
    var pixelScale = SW / 320;
    var rad = (radius > 0 && isFinite(radius) ? Math.max(1, Math.min(1.25, radius)) : 1.05) * pixelScale;
    if (sx < -rad || sx >= SW + rad || sy < -rad || sy >= SH + rad) return;
    var left = Math.floor(sx - rad), right = Math.floor(sx + rad);
    var top = Math.floor(sy - rad), bottom = Math.floor(sy + rad);
    var ix, iy, sumX = 0, sumY = 0;
    for (ix = left; ix <= right; ix++) sumX += Math.max(0, 1 - Math.abs(ix + .5 - sx) / rad);
    for (iy = top; iy <= bottom; iy++) sumY += Math.max(0, 1 - Math.abs(iy + .5 - sy) / rad);
    var strength = Math.min(1, alpha) * pixelScale * pixelScale / (sumX * sumY);
    for (iy = top; iy <= bottom; iy++) {
      if (iy < 0 || iy >= SH) continue;
      var wy = Math.max(0, 1 - Math.abs(iy + .5 - sy) / rad);
      for (ix = left; ix <= right; ix++) {
        if (ix < 0 || ix >= SW) continue;
        var weight = wy * Math.max(0, 1 - Math.abs(ix + .5 - sx) / rad) * strength;
        if (weight <= .001) continue;
        var index = iy * SW + ix, old = pxBuf[index];
        pxBuf[index] = pack((old & 255) + r * weight,
          ((old >>> 8) & 255) + g * weight, ((old >>> 16) & 255) + b * weight);
      }
    }
  }

  /* ---------------- 立方体 ---------------- */
  /* 以底面中心定位，绕 z 轴旋转 yaw；局部 +x 为"前方" */
  function box(cx, cy, zb, sx, sy, h, yaw, cr, cg, cb, topBoost) {
    var c = Math.cos(yaw || 0), s = Math.sin(yaw || 0);
    var hx = sx * 0.5, hy = sy * 0.5;

    // 四个底角（局部 → 世界）
    var ax = cx + (-hx) * c - (-hy) * s, ay = cy + (-hx) * s + (-hy) * c; // (-hx,-hy)
    var bx = cx + (hx) * c - (-hy) * s, by = cy + (hx) * s + (-hy) * c; // ( hx,-hy)
    var dx = cx + (hx) * c - (hy) * s, dy = cy + (hx) * s + (hy) * c; // ( hx, hy)
    var ex = cx + (-hx) * c - (hy) * s, ey = cy + (-hx) * s + (hy) * c; // (-hx, hy)

    var zt = zb + h;
    var tb = topBoost || 1;

    // 四个侧面的外法线（局部轴旋转到世界）
    var nxp = c, nyp = s;        // 局部 +x
    var nxn = -c, nyn = -s;      // 局部 -x
    var nypx = -s, nyyp = c;     // 局部 +y
    var nynx = s, nyny = -c;     // 局部 -y

    // +y 面：局部 y = +hy，由 d( hx, hy) 与 e(-hx, hy) 构成
    face(nypx, nyyp, 0, cr, cg, cb, dx, dy, zb, ex, ey, zb, ex, ey, zt, dx, dy, zt);
    // -y 面：局部 y = -hy，由 a(-hx,-hy) 与 b( hx,-hy) 构成
    face(nynx, nyny, 0, cr, cg, cb, ax, ay, zb, bx, by, zb, bx, by, zt, ax, ay, zt);
    // +x 面：局部 x = +hx，由 b( hx,-hy) 与 d( hx, hy) 构成
    face(nxp, nyp, 0, cr, cg, cb, bx, by, zb, dx, dy, zb, dx, dy, zt, bx, by, zt);
    // -x 面：局部 x = -hx，由 e(-hx, hy) 与 a(-hx,-hy) 构成
    face(nxn, nyn, 0, cr, cg, cb, ex, ey, zb, ax, ay, zb, ax, ay, zt, ex, ey, zt);

    // 顶面（略亮，形成"建模感"的明暗对比）
    face(0, 0, 1, cr * tb, cg * tb, cb * tb,
      ax, ay, zt, bx, by, zt, dx, dy, zt, ex, ey, zt);
  }

  /* 八棱台共用一个截面：桶身、石柱和软泥可以收腰、鼓起或收尖。
     顶面只提交一个凸多边形，侧面按斜率计算单位法线，与点光源共用着色。 */
  var ringX = new Float32Array(8), ringY = new Float32Array(8);
  for (var ringI = 0; ringI < 8; ringI++) {
    var ringA = (ringI + 0.5) * Math.PI / 4;
    ringX[ringI] = Math.cos(ringA); ringY[ringI] = Math.sin(ringA);
  }

  function octagonal(cx, cy, zb, rx, ry, h, bottom, top, yaw, cr, cg, cb, cap) {
    var c = Math.cos(yaw || 0), s = Math.sin(yaw || 0), zt = zb + h;
    for (var i = 0; i < 8; i++) {
      var j = (i + 1) % 8;
      var ux = ringX[i] * rx * c - ringY[i] * ry * s;
      var uy = ringX[i] * rx * s + ringY[i] * ry * c;
      var vx = ringX[j] * rx * c - ringY[j] * ry * s;
      var vy = ringX[j] * rx * s + ringY[j] * ry * c;
      var ex = (vx - ux) * bottom, ey = (vy - uy) * bottom;
      var nx = ey * h, ny = -ex * h;
      var nz = (ex * uy - ey * ux) * (top - bottom);
      var len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      face(nx / len, ny / len, nz / len, cr, cg, cb,
        cx + ux * bottom, cy + uy * bottom, zb,
        cx + vx * bottom, cy + vy * bottom, zb,
        cx + vx * top, cy + vy * top, zt,
        cx + ux * top, cy + uy * top, zt);
    }
    if (!cap || eyeZ <= zt) return;
    statQuads++;
    var depth = (cx - eyeX) * fX + (cy - eyeY) * fY + (zt - eyeZ) * fZ;
    _color = shadeCol(0, 0, 1, cr, cg, cb, depth, cx, cy, zt, _emis);
    // 八棱台顶面原来强制不透明；掩体回绘时也要跟着淡出，否则柱子顶会留下硬块。
    if (_coverDrawing) { _alpha = _coverAlpha; _mode = 4; }
    else { _alpha = 1; _mode = 0; }
    for (var k = 0; k < 8; k++) {
      cpX[k] = cx + (ringX[k] * rx * c - ringY[k] * ry * s) * top;
      cpY[k] = cy + (ringX[k] * rx * s + ringY[k] * ry * c) * top;
      cpZ[k] = zt;
    }
    polygon(8);
  }

  /* 八面体（低模宝石），c 中心 */
  function octahedron(cx, cy, cz, rx, ry, rz, cr, cg, cb) {
    var p = [
      cx + rx, cy, cz,
      cx - rx, cy, cz,
      cx, cy + ry, cz,
      cx, cy - ry, cz,
      cx, cy, cz + rz,
      cx, cy, cz - rz
    ];
    // 上 4 面
    octaFace(p, cx, cy, cz, 0, 2, 4, cr, cg, cb);
    octaFace(p, cx, cy, cz, 2, 1, 4, cr, cg, cb);
    octaFace(p, cx, cy, cz, 1, 3, 4, cr, cg, cb);
    octaFace(p, cx, cy, cz, 3, 0, 4, cr, cg, cb);
    // 下 4 面（压暗，表现受光弱）
    var dr = cr * 0.68, dg = cg * 0.68, db = cb * 0.72;
    octaFace(p, cx, cy, cz, 2, 0, 5, dr, dg, db);
    octaFace(p, cx, cy, cz, 1, 2, 5, dr, dg, db);
    octaFace(p, cx, cy, cz, 3, 1, 5, dr, dg, db);
    octaFace(p, cx, cy, cz, 0, 3, 5, dr, dg, db);
  }

  function octaFace(p, cx, cy, cz, i0, i1, i2, cr, cg, cb) {
    var ax = p[i0 * 3], ay = p[i0 * 3 + 1], az = p[i0 * 3 + 2];
    var bx = p[i1 * 3], by = p[i1 * 3 + 1], bz = p[i1 * 3 + 2];
    var ex = p[i2 * 3], ey = p[i2 * 3 + 1], ez = p[i2 * 3 + 2];

    var ux = bx - ax, uy = by - ay, uz = bz - az;
    var vx = ex - ax, vy = ey - ay, vz = ez - az;
    var nx = uy * vz - uz * vy;
    var ny = uz * vx - ux * vz;
    var nz = ux * vy - uy * vx;

    // 让法线朝外：与 (面心 - 体心) 同向
    var fx = (ax + bx + ex) / 3 - cx;
    var fy = (ay + by + ey) / 3 - cy;
    var fz = (az + bz + ez) / 3 - cz;
    if (nx * fx + ny * fy + nz * fz < 0) { nx = -nx; ny = -ny; nz = -nz; }

    // 叉积长度取决于棱长，必须先归一化：
    // shadeCol 认为传进来的法线是单位向量，未归一化会让 ndl 变成几十，
    // 光照项爆掉、颜色被 clamp 成纯白（shooter 会渲染成一个白菱形）。
    var nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;

    tri(nx, ny, nz, cr, cg, cb, ax, ay, az, bx, by, bz, ex, ey, ez, 1, 0);
  }

  /* ---------------- 场景：地面与墙 ---------------- */
  /* 每帧重建的火把表：贴在朝向相机的墙面上，由 drawWorld 收集、
     drawTorches 统一绘制。张开成模块级数组是为了避免每帧分配。 */
  var torchX = new Float32Array(24);
  var torchY = new Float32Array(24);
  var torchSeed = new Float32Array(24);
  var torchCount = 0;

  /* 某面墙上有没有火把 —— 一条规则，两个用户。
     drawWorld 用它决定这一帧要画哪几支（只扫可见范围），
     emitters 用它扫全图给光照烘焙（光是照到视野外的，不能只看可见范围）。
     两处各写一遍哈希盐和一串魔数的话，迟早会漂成"看得见火把，脚下却没有光"。 */
  function torchSpot(world, tx, ty, seed) {
    if (world.outdoors) return null; // 庭院使用门廊灯与天光，不自动沿围墙挂室内火把。
    if (world.isWall(tx, ty + 1)) return null;   // 下方是墙：这支火把挂不出去
    if (G.hash2(tx, ty, seed + 97) <= 0.89) return null;
    return {
      x: tx * G.TILE + G.TILE * 0.5,
      y: (ty + 1) * G.TILE - 2.5,
      ph: G.hash2(tx, ty, seed + 131)
    };
  }

  /* 地牢场景外观已搬到 js/views/scene.js。
     可见梯形扫描、墙高、火把表都通过端口传递，这里只负责转发。 */
  function drawWorld(world) {
    if (G.Views && G.Views.scene && G.Views.scene.ready()) G.Views.scene.drawWorld(world);
  }

  /* ---------------- 掩体透视（纯渲染层） ----------------
     这只回答一个问题：从当前相机眼点看过去，哪些实体挡在玩家身前？
     它是几何投影检查，不调用 world.isBlocked / solidNow 的玩法结果，
     更不写回它们。碰撞、光照遮挡、敌人视线全部仍走原来的代码。 */
  var coverEnabled = true;
  var coverFloorAlpha = 0.30;   // 完全淡出时掩体仍保留三成可见度
  var coverSpeed = 10;          // 每秒逼近速度，约 0.2 秒完成一次切换
  var coverStates = Object.create(null);
  var coverHits = Object.create(null);
  var coverWorld = null;

  function wallCoverKey(tx, ty) { return 'w:' + tx + ',' + ty; }

  function propCoverKey(p, index) { return 'p:' + index; }

  function boundaryCoverKey(index) { return 'f:' + index; }

  function fadeToAlpha(fade) { return 1 - (1 - coverFloorAlpha) * fade; }

  function coverAlpha(key) {
    var s = coverStates[key];
    return s ? fadeToAlpha(s.a) : 1;
  }

  function wallCoverAlpha(tx, ty) { return coverAlpha(wallCoverKey(tx, ty)); }

  function propCoverAlpha(p) {
    // Wall hangings follow the wall's fade instead of remaining as opaque cloth.
    if (p.kind === 'banner') {
      var yaw = p.rot || 0;
      return wallCoverAlpha(Math.floor((p.x + Math.sin(yaw) * 3) / G.TILE),
        Math.floor((p.y - Math.cos(yaw) * 3) / G.TILE));
    }
    var props = coverWorld && coverWorld.props;
    var index = props ? props.indexOf(p) : -1;
    return index < 0 ? 1 : coverAlpha(propCoverKey(p, index));
  }

  /* 射线 vs 轴对齐盒。返回命中参数 t（0=眼点，1=玩家身体中心）；
     用 slab 法，只在 segment 内命中才算遮挡。 */
  function rayBox(ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1) {
    var tMin = 0, tMax = 1, t0, t1, inv;
    var axes = [0, 1, 2];
    for (var a = 0; a < axes.length; a++) {
      var o = a === 0 ? ox : a === 1 ? oy : oz;
      var d = a === 0 ? dx : a === 1 ? dy : dz;
      var lo = a === 0 ? x0 : a === 1 ? y0 : z0;
      var hi = a === 0 ? x1 : a === 1 ? y1 : z1;
      if (Math.abs(d) < 0.00001) {
        if (o < lo || o > hi) return -1;
        continue;
      }
      inv = 1 / d;
      t0 = (lo - o) * inv;
      t1 = (hi - o) * inv;
      if (t0 > t1) { var tmp = t0; t0 = t1; t1 = tmp; }
      if (t0 > tMin) tMin = t0;
      if (t1 < tMax) tMax = t1;
      if (tMin > tMax) return -1;
    }
    return tMin;
  }

  function detectCover(game) {
    var hits = Object.create(null);
    if (!coverEnabled || !game || !game.world || !game.player) return hits;
    var world = game.world, player = game.player;
    var px = player.x, py = player.y, pz = 18 + (player.z || 0);   // 身体中段，随短跳升高
    var dx = px - eyeX, dy = py - eyeY, dz = pz - eyeZ;

    var tx0 = Math.floor(Math.min(eyeX, px) / T) - 1;
    var tx1 = Math.floor(Math.max(eyeX, px) / T) + 1;
    var ty0 = Math.floor(Math.min(eyeY, py) / T) - 1;
    var ty1 = Math.floor(Math.max(eyeY, py) / T) + 1;
    for (var ty = ty0; ty <= ty1; ty++) {
      for (var tx = tx0; tx <= tx1; tx++) {
        if (tx < 0 || ty < 0 || tx >= world.W || ty >= world.H) continue;
        if (!world.isWall(tx, ty)) continue;
        var t = rayBox(eyeX, eyeY, eyeZ, dx, dy, dz,
          tx * T, ty * T, 0, (tx + 1) * T, (ty + 1) * T, WALL_H);
        if (t >= 0) hits[wallCoverKey(tx, ty)] = t;
      }
    }

    if (world.props) {
      for (var i = 0; i < world.props.length; i++) {
        var p = world.props[i];
        if (!p || p.broken || p.kind === 'blood' || p.kind === 'sigil' || p.kind === 'rug' || p.kind === 'banner') continue;
        if (p.solidNow === false) continue;       // 开着的门不再是掩体
        if (p.kind === 'door' && G.Views && G.Views.props && G.Views.props.ready()) {
          var leaves = G.Views.props.doorLeafBounds(p);
          for (var leafIndex = 0; leafIndex < leaves.length; leafIndex++) {
            var leaf = leaves[leafIndex];
            var leafX = Math.abs(leaf.c) * leaf.hw + Math.abs(leaf.s) * leaf.hh;
            var leafY = Math.abs(leaf.s) * leaf.hw + Math.abs(leaf.c) * leaf.hh;
            var doorHit = rayBox(eyeX, eyeY, eyeZ, dx, dy, dz,
              leaf.x - leafX, leaf.y - leafY, leaf.bottom, leaf.x + leafX, leaf.y + leafY, leaf.top);
            var key = propCoverKey(p, i);
            if (doorHit >= 0 && (hits[key] === undefined || doorHit < hits[key])) hits[key] = doorHit;
          }
          continue;
        }
        if (p.kind === 'chest' && G.Chests) {
          var chest = G.Chests.bounds(p);
          var chestX = Math.abs(chest.c) * chest.hw + Math.abs(chest.s) * chest.hh;
          var chestY = Math.abs(chest.s) * chest.hw + Math.abs(chest.c) * chest.hh;
          var chestHit = rayBox(eyeX, eyeY, eyeZ, dx, dy, dz,
            chest.x - chestX, chest.y - chestY, 0, chest.x + chestX, chest.y + chestY, chest.top);
          if (chestHit >= 0) hits[propCoverKey(p, i)] = chestHit;
          continue;
        }
        var k = PROP_KINDS[p.kind] || PROP_KINDS.crate;
        var sx = (p.tw === undefined ? 1 : p.tw) * T * k.fw * 0.5;
        var sy = (p.th === undefined ? 1 : p.th) * T * k.fd * 0.5;
        var h = p.h === undefined ? k.h : p.h;
        var pt = rayBox(eyeX, eyeY, eyeZ, dx, dy, dz,
          p.x - sx, p.y - sy, 0, p.x + sx, p.y + sy, h);
        if (pt >= 0) hits[propCoverKey(p, i)] = pt;
      }
    }
    // 林墙是从现有不可通行地形派生的可视网格，不加入物件/存档列表。
    // 仅检测冠层，树干与贴地根丛始终保持实体外观，避免淡出后露出空气墙。
    var boundary = G.Views && G.Views.forestBoundary;
    var trees = boundary && boundary.items ? boundary.items(world) : [];
    for (var tree = 0; tree < trees.length; tree++) {
      var crown = trees[tree], extent = Math.max(crown.rx, crown.ry) * 1.08;
      var crownHit = rayBox(eyeX, eyeY, eyeZ, dx, dy, dz,
        crown.x - extent, crown.y - extent, crown.z0,
        crown.x + extent, crown.y + extent, crown.h);
      if (crownHit >= 0) hits[boundaryCoverKey(crown.index)] = crownHit;
    }
    return hits;
  }

  function updateCoverFade(game, dt) {
    if (coverWorld !== (game && game.world)) {
      coverWorld = game && game.world;
      coverStates = Object.create(null);
      coverHits = Object.create(null);
    }
    var hits = detectCover(game);
    var key, step = 1 - Math.exp(-coverSpeed * Math.min(Math.max(dt || 0.016, 0), 0.05));
    for (key in hits) {
      if (!Object.prototype.hasOwnProperty.call(hits, key)) continue;
      var s = coverStates[key];
      if (!s) s = coverStates[key] = { a: 0, target: 0 };
      s.target = 1;
      s.a += (1 - s.a) * step;
      if (1 - s.a < 0.008) s.a = 1;
    }
    for (key in coverStates) {
      if (!Object.prototype.hasOwnProperty.call(coverStates, key)) continue;
      if (hits[key]) continue;
      var st = coverStates[key];
      st.target = 0;
      st.a += (0 - st.a) * step;
      if (st.a < 0.008) delete coverStates[key];
    }
    coverHits = hits;
  }

  /* ---------------- 阴影 ---------------- */  /* 贴地阴影。用乘性混合，不是盖一层深色。
     有光照之后，影子在物理上是"这里的光被挡住了"，所以它应该把底下的颜色
     按比例压暗：亮地上明显、本来就没有光的角落里自动消失。原来的盖色做不到
     这一点 —— 亮地上是一块灰饼，暗地上是一块黑饼，草席上那块黑饼尤其假。

     strength 是"压掉多少"：0.38 → 乘 0.62。 */
  function shadowDisc(x, y, r, strength) {
    queueGroundShadow(x, y, r, 0, 1, 0, strength === undefined ? .36 : strength, 0);
  }
  function queueGroundShadow(x, y, r, length, ux, uy, strength, type) {
    if (!ready || !isFinite(x + y + r + length + strength) || r <= 0 || strength <= 0 || groundShadowCount >= SHADOW_CAPACITY) return;
    var s = groundShadows[groundShadowCount];
    if (!s) { s = {}; groundShadows[groundShadowCount] = s; }
    s.x = x; s.y = y; s.r = r; s.len = length; s.ux = ux; s.uy = uy;
    s.strength = Math.min(.55, strength); s.type = type;
    groundShadowCount++;
    if (!deferShadows) flushGroundShadows();
  }
  function smoothShadow(t) { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); }
  function flushGroundShadows() {
    groundFrame++; shadowPixels = 0;
    if (!groundFrame) { groundStamp.fill(0); groundFrame = 1; }
    // 每个接收像素只反投影一次；只扫描阴影的屏幕包围盒，不做整屏模糊。
    for (var n = 0; n < groundShadowCount; n++) {
      var s = groundShadows[n], pad = s.r + (s.type ? 10 : 2);
      var minX = SW, minY = SH, maxX = 0, maxY = 0;
      for (var corner = 0; corner < 4; corner++) {
        var along = corner & 1 ? s.len + pad : -pad, side = corner & 2 ? pad : -pad;
        var wx = s.x + s.ux * along - s.uy * side, wy = s.y + s.uy * along + s.ux * side;
        var dx = wx - eyeX, dy = wy - eyeY, dz = 1 - eyeZ;
        var depth = dx * fX + dy * fY + dz * fZ;
        if (depth < NEAR) continue;
        var sx = HW + (dx * rX + dy * rY + dz * rZ) / depth * FSCALE;
        var sy = HH - (dx * uX + dy * uY + dz * uZ) / depth * FSCALE;
        minX = Math.min(minX, sx); maxX = Math.max(maxX, sx);
        minY = Math.min(minY, sy); maxY = Math.max(maxY, sy);
      }
      minX = Math.max(0, Math.floor(minX)); maxX = Math.min(SW - 1, Math.ceil(maxX));
      minY = Math.max(0, Math.floor(minY)); maxY = Math.min(SH - 1, Math.ceil(maxY));
      for (var y = minY; y <= maxY; y++) {
        // 相机 right 轴始终平行地面，同一扫描行的交点深度相同。
        var vy = (HH - y - .5) / FSCALE, rz = fZ + uZ * vy, t = (1 - eyeZ) / rz;
        if (rz >= -.0001 || t < NEAR) continue;
        var groundDepth = 1 / t, stepX = rX * t / FSCALE, stepY = rY * t / FSCALE;
        var rowX = eyeX + (fX + rX * (.5 - HW) / FSCALE + uX * vy) * t;
        var rowY = eyeY + (fY + rY * (.5 - HW) / FSCALE + uY * vy) * t;
        for (var x = minX; x <= maxX; x++) {
          var idx = y * SW + x;
          if (groundStamp[idx] !== groundFrame) {
            groundStamp[idx] = groundFrame;
            // 接收面在地砖/苔痕上方少许，不写深度，不会挡住角色、透明特效或其他影子。
            if (zBuf[idx] <= 0 || groundDepth < zBuf[idx] - .000001) groundX[idx] = NaN;
            else {
              groundX[idx] = rowX + x * stepX;
              groundY[idx] = rowY + x * stepY;
              if (groundWorld && groundWorld.isWall(Math.floor(groundX[idx] / T), Math.floor(groundY[idx] / T))) groundX[idx] = NaN;
            }
          }
          var px = groundX[idx] - s.x, py = groundY[idx] - s.y;
          if (!isFinite(px)) continue;
          var alpha;
          if (!s.type) {
            var radius = Math.sqrt(px * px + py * py) / s.r;
            if (radius >= 1) continue;
            alpha = s.strength * (1 - smoothShadow((radius - .22) / .78));
          } else {
            var longitudinal = px * s.ux + py * s.uy;
            if (longitudinal < 0 || longitudinal >= s.len) continue;
            var progress = longitudinal / s.len, lateral = Math.abs(-px * s.uy + py * s.ux);
            var half = s.r * (1 - progress * .45), soft = 1.5 + progress * 7;
            alpha = s.strength * (1 - smoothShadow((lateral - half + soft) / (soft * 2))) *
              (1 - smoothShadow(progress)) * smoothShadow(longitudinal / Math.max(2, s.r * .3));
          }
          if (alpha < .002) continue;
          if (shadowMask[idx] === 0) shadowTouched[shadowTouchCount++] = idx;
          // 多个软影取最深值，避免叠加成大块纯黑。
          shadowMask[idx] = Math.max(shadowMask[idx], alpha);
        }
      }
    }
    for (var i = 0; i < shadowTouchCount; i++) {
      var index = shadowTouched[i], color = pxBuf[index], shade = 1 - shadowMask[index];
      pxBuf[index] = pack((color & 255) * shade, ((color >>> 8) & 255) * shade, ((color >>> 16) & 255) * shade);
      shadowMask[index] = 0;
    }
    shadowPixels = shadowTouchCount;
    shadowTouchCount = groundShadowCount = 0;
  }

  /* ---------------- 实体投射的长影 ----------------
     脚下的圆盘只说明"这个东西站在地上"，说明不了光从哪来。
     光源来自附近实际可见的场景灯具，家具/怪物在灯下投出方向性阴影。

     沿"场景灯具 → 实体"投影，长度由物高和灯高差决定并限制最大范围。
     局部像素遮罩实现连续的横向半影与尾部淡出，和接触影取较深值合成。
     阴影不写深度，接收位置检查地面和墙体；多灯实际遮挡由 lights.js 计算，
     这里的主光长影仅补充较弱的形状提示。 */
  function castShadow(x, y, r, height, strength, owner) {
    var Ls = G.Lights;
    if (!Ls || !Ls.enabled) return;
    var lamp = Ls.shadowLight ? Ls.shadowLight(x, y, 0, owner) : Ls.playerLight && Ls.playerLight();
    if (!lamp) return;

    var dx = x - lamp.x, dy = y - lamp.y;
    var d2 = dx * dx + dy * dy;
    if (d2 < 9) return;                    // 光源就在脚底，方向没有定义
    var d = Math.sqrt(d2);
    var lz = lamp.z > 6 ? lamp.z : 6;
    var len = height * d / Math.max(lz - height, lz * .18);
    if (len > SHADOW_MAX) len = SHADOW_MAX;
    if (Ls.shadowReach) len = Ls.shadowReach(x, y, dx / d, dy / d, len);
    if (len < 4) return;                   // 太短就当接触阴影，交给 shadowDisc

    var gain = lamp.shadowGain === undefined ? 1 : lamp.shadowGain;
    queueGroundShadow(x, y, r * .92, len, dx / d, dy / d,
      (strength === undefined ? .5 : strength) * gain, 1);
  }

  /* ---------------- 实体：玩家 ---------------- */
  function localToWorld(cx, cy, yaw, lx, ly) {
    var c = Math.cos(yaw), s = Math.sin(yaw);
    return { x: cx + lx * c - ly * s, y: cy + lx * s + ly * c };
  }

  /* 角色和家具共享的局部坐标盒：模型细节只写一次坐标变换，避免
     每个零件都手算旋转后的世界位置。局部 +x 是朝向，+y 是右侧。 */
  function localBox(cx, cy, yaw, lx, ly, zb, sx, sy, h, cr, cg, cb, topBoost) {
    var c = Math.cos(yaw), s = Math.sin(yaw);
    box(cx + lx * c - ly * s, cy + lx * s + ly * c, zb, sx, sy, h, yaw, cr, cg, cb, topBoost);
  }

  /* 平面上的两端点定义细杆，脚、颚、木箱斜撑不再各写一套旋转。 */
  function localBar(cx, cy, yaw, ax, ay, bx, by, z, width, h, cr, cg, cb) {
    var c = Math.cos(yaw), s = Math.sin(yaw);
    var mx = (ax + bx) * 0.5, my = (ay + by) * 0.5;
    var dx = bx - ax, dy = by - ay;
    box(cx + mx * c - my * s, cy + mx * s + my * c, z,
      Math.sqrt(dx * dx + dy * dy), width, h, yaw + Math.atan2(dy, dx), cr, cg, cb, 1.06);
  }

  /* 实体外观已搬到 js/views/entities.js。这里只做转发，
     光栅化状态和几何原语仍然只存在于本模块。 */
  function drawPlayer(p, time) {
    if (G.Views && G.Views.entities && G.Views.entities.ready()) G.Views.entities.drawPlayer(p, time);
  }
  function drawEnemy(e, time) {
    if (G.Views && G.Views.entities && G.Views.entities.ready()) G.Views.entities.drawEnemy(e, time);
  }
  function drawBullet(b) {
    if (G.Views && G.Views.entities && G.Views.entities.ready()) G.Views.entities.drawBullet(b);
  }
  function drawPickup(it, time) {
    if (G.Views && G.Views.entities && G.Views.entities.ready()) G.Views.entities.drawPickup(it, time);
  }

  /* ---------------- 子弹 / 拾取 / 传送门 ---------------- */

  function drawPortal(world, time, active) {
    if (G.Views && G.Views.scene && G.Views.scene.ready()) G.Views.scene.drawPortal(world, time, active);
  }

  /* ---------------- 火把 ---------------- */
  /* 冷蓝地牢 + 暖橙火光，是恐怖题材最省的氛围组合。
     火焰用几个方块拼接（像素风的火就该是有棱角的），光晕用加法混合的四边形，
     地面再补一块暖色光斑，让火光"照到地上"而不只是浮在墙上。
     glow 阶段收集柔光并画支架，flame 阶段画火苗；柔光在最终深度完整后合成。 */
  /* 火苗抖动。公式在 lights.js 里：那里还管着同一支火把的光照强度，
     两处必须是同一条曲线、同一个相位，否则火苗在跳、地上的光斑不跳，
     一眼就看出来光是贴上去的。 */
  function drawTorchGlow(time) {
    if (G.Views && G.Views.scene && G.Views.scene.ready()) G.Views.scene.drawTorchGlow(time);
  }
  function drawTorchFlame(time) {
    if (G.Views && G.Views.scene && G.Views.scene.ready()) G.Views.scene.drawTorchFlame(time);
  }

  /* ---------------- 剧情交互标记 ---------------- */
  /* 漂浮的白色光点：告诉玩家"这里能按 E"，而不必去翻剧本。
     交互标记走亚像素软采样；攻击火花仍走 pixelAdd，二者预算互不影响。 */
  function drawStoryMarkers(game) {
    if (G.Views && G.Views.effects && G.Views.effects.ready()) G.Views.effects.drawStoryMarkers(game);
  }

  /* ---------------- 粒子 ---------------- */
  function drawParticles(items) {
    if (G.Views && G.Views.effects && G.Views.effects.ready()) G.Views.effects.drawParticles(items);
  }

  /* ---------------- 道具（手工地图的家具） ----------------     手工地图之所以看起来"有人住过"，靠的就是这些东西。
     每个 kind 只是几个 box 的堆叠 —— 没有模型文件，也没有美术资源，
     形状写在代码里，颜色从地图数据来。

     尺寸基准：玩家本体约 35 单位高（drawPlayer），墙高 WALL_H = 46。
     所以"齐腰"约 20，"齐胸"约 30，"比人高"约 44。
     -------------------------------------------------- */
  var T = G.TILE;

  var PROP_KINDS = {
    house:  { fw: 1, fd: 1, h: 94, r: 161, g: 163, b: 140, top: 1.06 },
    //         宽/深是格宽的倍数   高    基色              顶面提亮  固体
    crate:  { fw: 0.80, fd: 0.80, h: 18, r: 148, g: 117, b: 76,  top: 1.12 },
    chest:  { fw: 0.80, fd: 0.80, h: 18, r: 159, g: 119, b: 72,  top: 1.12 },
    barrel: { fw: 0.66, fd: 0.66, h: 22, r: 126, g: 102, b: 71,  top: 1.10 },
    desk:   { fw: 0.92, fd: 0.60, h: 20, r: 146, g: 111, b: 72,  top: 1.12 },
    shelf:  { fw: 0.94, fd: 0.42, h: 42, r: 112, g: 94,  b: 66,  top: 1.10 },
    pillar: { fw: 0.62, fd: 0.62, h: 50, r: 159, g: 164, b: 144, top: 1.06 },
    altar:  { fw: 0.84, fd: 0.84, h: 18, r: 137, g: 150, b: 135, top: 1.12 },
    stele:  { fw: 0.56, fd: 0.56, h: 46, r: 150, g: 164, b: 151, top: 1.08 },
    door:   { fw: 0.98, fd: 0.26, h: 42, r: 129, g: 113, b: 79,  top: 1.08 },
    lamp:   { fw: 0.26, fd: 0.26, h: 36, r: 112, g: 105, b: 78,  top: 1.06 },
    rubble: { fw: 0.70, fd: 0.70, h: 10, r: 118, g: 130, b: 117, top: 1.08 },
    urn:    { fw: 0.56, fd: 0.56, h: 22, r: 151, g: 106, b: 77, top: 1.06, decorative: true },
    planter:{ fw: 0.72, fd: 0.72, h: 32, r: 152, g: 104, b: 72, top: 1.06, decorative: true, occluderHeight: .43 },
    tree:   { fw: 0.92, fd: 0.88, h: 68, r: 87, g: 112, b: 75, top: 1.08, decorative: true },
    bush:   { fw: 0.88, fd: 0.82, h: 16, r: 79, g: 110, b: 68, top: 1.08, decorative: true },
    well:   { fw: 0.88, fd: 0.88, h: 23, r: 143, g: 151, b: 133, top: 1.08 },
    bench:  { fw: 0.94, fd: 0.86, h: 25, r: 129, g: 105, b: 70, top: 1.10 },
    sack:   { fw: 0.66, fd: 0.56, h: 15, r: 151, g: 135, b: 98, top: 1.04, decorative: true },
    books:  { fw: 0.68, fd: 0.52, h: 7, r: 117, g: 83, b: 66, top: 1.04, decorative: true },
    rug:    { fw: 0.96, fd: 0.96, h: 1, r: 104, g: 65, b: 57, top: 1, decorative: true, flat: true },
    banner: { fw: 0.66, fd: 0.04, h: 44, r: 117, g: 72, b: 62, top: 1, decorative: true, mounted: true }
  };

  function propOccluder(p) {
    if (p.broken) return null;
    if (p.kind === 'chest' && G.Chests) return G.Chests.bounds(p);
    var k = PROP_KINDS[p.kind];
    if (!k || k.flat || k.mounted || p.kind === 'lamp' || (p.kind === 'door' && p.solidNow === false)) return null;
    // 灯光缓存使用门扇的关门位置；黑幕下短暂开合不触发整图重新烘焙。
    if (p.kind === 'door' && G.Views && G.Views.props && G.Views.props.ready()) {
      var door = G.Views.props.doorBounds(p, false);
      // 铁栅上半部透光，只让下部铁板成为连续遮光体。
      if (p.doorStyle === 'iron-double') door.top = G.Views.props.propSize(p).h * .35 + 2.2;
      return door;
    }
    var height = p.h === undefined ? k.h : p.h;
    if (k.occluderHeight) height *= k.occluderHeight;
    if (height <= 1) return null;
    return { x: p.x, y: p.y, hw: (p.tw || 1) * T * k.fw * .5,
      hh: (p.th || 1) * T * k.fd * .5, c: Math.cos(p.rot || 0), s: Math.sin(p.rot || 0),
      bottom: p.kind === 'tree' ? height * .46 : p.kind === 'desk' ? height * .7 : 0,
      top: p.kind === 'desk' ? height + 3 : height,
      owner: p };
  }

  /* 每个道具实例的尺寸解析：地图给的 tw/th 是"占几格"，
     kind 的 fw/fd 是"在这个格子里占多少"。
     这样作者只要写 tw:2 就能把书架拉长，不必去算像素。 */

  /* ---------------- 静态光源表 ----------------
     给 lights.js 收集这一层有哪些固定的光。放在渲染器里而不是光照模块里，
     是因为"哪面墙挂火把、灯头在多高"是几何知识，本来就是这一层的事；
     光照模块只管"这些光怎么传、怎么被墙挡"。

     只收静态的。子弹、拾取物、符文由 lights.js 每帧收集，玩家不生成光源。 */
  function emitters(world) {
    var out = [];
    var seed = world.floor * 77;
    var i, tx, ty, p, sp;

    /* 火把：全图扫一遍。drawWorld 只扫视野里那一小片（扫多了是白烧），
       但光是要照到视野之外的 —— 站在门口的时候，屋里那支火把的光
       应该先洒出来，玩家才看得出里面亮着。 */
    for (ty = 0; ty < world.H; ty++) {
      for (tx = 0; tx < world.W; tx++) {
        if (!world.isWall(tx, ty)) continue;
        sp = torchSpot(world, tx, ty, seed);
        if (!sp) continue;
        /* 光源落在火苗中段（火焰方块在 WALL_H*0.52 往上，见 drawTorchFlame）。
           挂高一点光斑才铺得开：光源贴地的话，地面法线朝上、跟光线几乎垂直，
           朗伯项把地上的光吃光了，只剩墙上一个小亮点。
           射程 300 ≈ 九格，隔着一条走廊还能看见对面墙上那片暖色。 */
        out.push({ x: sp.x, y: sp.y, z: WALL_H * 0.52 + 9, R: 290, k: 1.05, ph: sp.ph,
          r: 1.00, g: 0.76, b: 0.45 });
      }
    }

    var props = world.props;
    if (props) {
      var lk = PROP_KINDS.lamp;
      for (i = 0; i < props.length; i++) {
        p = props[i];
        if (p.kind === 'lamp' && p.lit !== false) {
          // 高度跟 drawProp 的灯头对齐：灯头中心 = 底座 + 柱高 + 9
          out.push({ x: p.x, y: p.y, z: (p.h === undefined ? lk.h : p.h) + 9,
            R: 250, k: 1.05, ph: 0.5, r: 1.00, g: 0.85, b: 0.58 });
        } else if (p.kind === 'stele') {
          // 碑面上那道刻痕是加法广告牌，自己会亮 —— 给它一点冷白
          out.push({ x: p.x, y: p.y, z: PROP_KINDS.stele.h * 0.62,
            R: 150, k: 0.45, ph: 0.25, r: 0.62, g: 0.88, b: 0.92 });
        }
      }
    }
    return out;
  }

  /* 道具外观已搬到 js/views/props.js。这里只留一个转发：
     渲染器仍然是唯一持有光栅化状态的模块，视图层通过 prim 端口作画。 */
  function drawProp(p, time) {
    if (G.Views && G.Views.props && G.Views.props.ready()) G.Views.props.drawProp(p, time);
  }

  /* 血渍与法阵的绘制也搬进视图层；渲染顺序不变（仍在实体之前单独一遍）。 */
  function drawPropDecals(world, time) {
    if (G.Views && G.Views.props && G.Views.props.ready()) G.Views.props.drawPropDecals(world, time);
  }

  /* ---------------- 菜单背景场景 ---------------- */
  function drawMenuScene(time) {
    if (G.Views && G.Views.effects && G.Views.effects.ready()) G.Views.effects.drawMenuScene(time);
  }

  /* ---------------- 主入口 ---------------- */  function render(game, dt) {
    if (!ensure()) return;
    // 切档只发生在帧首，整帧的世界、飘字和 DOM 投影始终使用同一分辨率。
    if (pendingQuality >= 0) { useQuality(pendingQuality); pendingQuality = -1; }
    var renderStart = performance.now();

    statTris = 0; statQuads = 0; statCull = 0;
    stoneTiles = 0;
    wallSurfaces = 0; wallPixels = 0; propSurfaces = 0; propPixels = 0;
    bloodPixels = bloodSamples = 0;
    haloCount = haloDrawn = haloSamples = 0;
    groundShadowCount = 0; deferShadows = true; groundWorld = game.world || null;

    // 相机跟随（带平滑）
    var tX = 0, tY = 0;
    var following = !!(game.player && game.world);
    if (following) {
      tX = game.player.x;
      tY = game.player.y + CAM_LEAD;
    }
    if (!camInit) { camTX = tX; camTY = tY; camInit = true; }
    var k = 1 - Math.exp(-9 * Math.min(dt || 0.016, 0.05));
    camTX += (tX - camTX) * k;
    camTY += (tY - camTY) * k;

    // 屏幕震动直接作用在相机上
    var shk = G.Camera ? G.Camera.shake : 0;
    var ox = 0, oy = 0;
    if (shk > 0.2) {
      ox = (Math.random() - 0.5) * shk * 0.55;
      oy = (Math.random() - 0.5) * shk * 0.55;
    }

    setCamera(camTX + ox, camTY + oy, 0, CAM_DIST, PITCH);

    /* 相机就位后才能判断"谁挡在玩家前面"。检测只读世界数据；
       结果是每个掩体自己的淡入系数，不写回地图、物理或光照。 */
    updateCoverFade(game, dt);

    /* 每帧刷新地图级光照。程序化地牢没有这两个字段，取默认值，
       所以它的画面和改动前逐像素一致。 */
    var wld = game.world;
    AMB = (wld && wld.light !== null && wld.light !== undefined) ? 0.46 * wld.light : 0.46;
    if (wld && wld.tint) { tintR = wld.tint[0]; tintG = wld.tint[1]; tintB = wld.tint[2]; }
    else { tintR = 1; tintG = 1; tintB = 1; }

    /* 光照。有世界才开：菜单背景一个光源都没有，走回上面那条假光。
       换层时这里顺带把整层的静态光源和它们的遮挡烘焙一次（每层几毫秒），
       之后每帧只是重算跟着人走的那几盏 + 查表。 */
    if (G.Lights) G.Lights.frame(game, camTX, camTY);

    // 室内空白也收进近黑，避免未覆盖的背景泄露地图边缘。
    var sky = G.Lights && G.Lights.enabled && G.Lights.gloomOn() ? pack(1, 2, 3) : pack(SKY_R, SKY_G, SKY_B);
    pxBuf.fill(sky);
    zBuf.fill(0);

    if (game.world) {
      drawWorld(game.world);
      if (G.Views && G.Views.forestBoundary) G.Views.forestBoundary.draw(game.world, false);

      // 手工地图的出口通常是门 / 剧情触发点，默认不画那个发光旋涡；
      // 想要的话在地图数据里写 showExit: true
      if (game.world.showPortal !== false) drawPortal(game.world, game.time, game.portalReady);

      // 火把先绘支架并收集光晕，火苗在实体之后绘制；光晕统一延后合成，
      // 使用整帧深度检测，避免角色和后画的家具被光圈穿透。
      drawTorchGlow(game.time);

      // 贴地道具紧跟在世界之后：它们和地板同层，不该参与 y 排序
      drawPropDecals(game.world, game.time);
      if (G.Blood) G.Blood.draw(game, viewPort);

      var i;
      for (i = 0; i < game.pickups.length; i++) drawPickup(game.pickups[i], game.time);

      /* 实体按 y 排序：只影响半透明阴影的叠放，观感更自然。
         道具也进这个列表 —— 不然站在书架后面会被书架"盖住"，
         或者反过来，人穿在桌上。用 __prop 包一层，避免和实体的 kind 字段撞名。 */
      var drawables = [];
      for (i = 0; i < game.enemies.length; i++) drawables.push(game.enemies[i]);
      if (game.player) drawables.push(game.player);
      if (G.NPCs) drawables = drawables.concat(G.NPCs.list(game));
      if (game.world.props) {
        for (i = 0; i < game.world.props.length; i++) {
          var pr = game.world.props[i];
          if (pr.broken || pr.kind === 'blood' || pr.kind === 'sigil' || pr.kind === 'rug') continue;
          if (propCoverAlpha(pr) < 0.995) continue;   // 淡出中的道具留到透明通道
          drawables.push({ __prop: pr, y: pr.y });
        }
      }
      drawables.sort(function (a, b) { return a.y - b.y; });

      for (i = 0; i < drawables.length; i++) {
        var d = drawables[i];
        if (d.__prop) drawProp(d.__prop, game.time);
        else if (d.kind === 'player') drawPlayer(d, game.time);
        else if (d.kind === 'npc') G.Views.entities.drawNPC(d, game.time);
        else drawEnemy(d, game.time);
      }

      /* 掩体回绘：先墙后道具，逐对象设置 alpha。这条通道不写 z，
         所以玩家已经写进颜色缓冲的像素会被半透明掩体"盖一层"而不是被抹掉。 */
      if (G.Views && G.Views.scene && G.Views.scene.ready() && G.Views.scene.drawFadedWalls) {
        G.Views.scene.drawFadedWalls(game.world);
      }
      if (G.Views && G.Views.forestBoundary) G.Views.forestBoundary.draw(game.world, true);
      if (game.world.props) {
        for (i = 0; i < game.world.props.length; i++) {
          var coverProp = game.world.props[i];
          if (!coverProp || coverProp.broken || coverProp.kind === 'blood' || coverProp.kind === 'sigil' || coverProp.kind === 'rug') continue;
          var ca = propCoverAlpha(coverProp);
          if (ca >= 0.995) continue;
          viewPort.beginCover(ca);
          drawProp(coverProp, game.time);
          viewPort.endCover();
        }
      }

      if (G.Breakables) G.Breakables.draw(game, viewPort);
      drawTorchFlame(game.time);

      // 剧情标记画在实体之后：加法光晕需要角色作底才不会显成一块贴纸
      drawStoryMarkers(game);

      for (i = 0; i < game.bullets.length; i++) drawBullet(game.bullets[i]);
    } else {
      drawMenuScene(game.time);
    }

    flushGroundShadows();
    deferShadows = false;
    // 粒子（世界空间光点，最后叠加）
    var parts = G.FX.items();
    if (parts && parts.length) drawParticles(parts);
    if (G.FootDust && G.Views && G.Views.effects && G.Views.effects.ready()) {
      G.Views.effects.drawDust(G.FootDust.items());
    }
    if (G.Fireflies && G.Views && G.Views.effects && G.Views.effects.ready()) {
      G.Views.effects.drawFireflies(G.Fireflies.items(game));
    }
    if (G.BottledFlame && G.Views && G.Views.effects && G.Views.effects.ready()) {
      G.Views.effects.drawBottledFlame(G.BottledFlame.items(game));
    }
    if (G.Views && G.Views.effects && G.Views.effects.ready() && G.Views.effects.drawOutdoorWeather) {
      G.Views.effects.drawOutdoorWeather(game, dt);
    }

    present(game);

    // 世界空间飘字：投影后画在清晰层
    drawFloats(game);
    if (G.Views && G.Views.effects && G.Views.effects.drawInteractionHints) {
      G.Views.effects.drawInteractionHints(game);
    }
    adaptQuality(performance.now() - renderStart, game);
  }

  /* 输出变换：canvas 的后备缓冲已经等于元素的真实像素尺寸（见 Game.resize），
     所以这里用 game.layerTransform 把 960x540 折算过去之后，drawImage 的目标
     矩形正好盖满整块画布 —— 内部缓冲到屏幕之间只做一次最近邻放大，
     CSS 不会再插一脚。 */
  function outTransform(ctx, game) {
    if (game.layerTransform) { game.layerTransform(ctx); return; }
    var s = (game.dpr || 1) * (game.scale || 1);
    ctx.setTransform(s, 0, 0, s, 0, 0);
  }

  function present(game) {
    var ctx = game.ctx;
    offCtx.putImageData(imgData, 0, 0);

    outTransform(ctx, game);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(offCv, 0, 0, VW, VH);
    composeLightHalos(ctx);
    drawVignette(ctx, game);
  }

  /* ---------------- 屏幕级暗角 ----------------
     逐面的黑暗梯度是跟着几何走的：墙后面暗、房间深处暗。但它有一个
     边界问题 —— 画面最外圈仍然是"世界里的某个位置"，如果那里正好
     有一盏灯，边缘就会亮得和中心一样，整个"被黑暗包住"的感觉就散了。

     所以最外面再补一层屏幕空间暗角，两层叠起来：
       1) 世界里的黑暗（有遮挡、有纵深，是"那个方向真的没光"）；
       2) 屏幕上的收边（与几何无关，是"视野被压窄"）。
     第一层负责物理可信，第二层负责情绪。

     实现用 multiply 合成 + 径向渐变，交给 canvas 的合成器做，
     不进软件像素循环 —— 内部缓冲已经写满了，再逐像素乘一遍
     等于把清晰度预算花在一条渐变上，不划算。

     强度带 0.10Hz 的慢呼吸，血量低于 35% 时收紧并偏红：
     不给 UI 加血条闪烁那种廉价提示，改用"视野本身在缩"来表达危险。 */
  /* 暗角的三个参数单独提出来：它们是"氛围强度"的唯一真源，
     既给绘制用，也给自检用 —— 不然只能靠截图肉眼判断"够不够暗"。 */
  function vignetteInfo(t, hp) {
    var danger = hp < 0.35 ? (0.35 - hp) / 0.35 : 0;
    if (danger > 1) danger = 1;
    var pulse = 0.5 + 0.5 * Math.sin(t * 2.1);
    return {
      danger: danger,
      // 留出更宽的柔和过渡，墙角材质能被读出，远处仍由真实照明收进黑暗。
      strength: 0.40 + 0.025 * Math.sin(t * 0.9) + danger * (0.10 + 0.08 * pulse),
      inner: 0.25 - danger * 0.03,
      outer: 0.70 - danger * 0.04
    };
  }

  function drawVignette(ctx, game) {
    if (!game.world) return;                 // 菜单场景不加，避免盖住 title

    var t = game.time || 0;
    var hp = game.player ? game.player.hp / (game.player.maxHp || 100) : 1;
    var vi = vignetteInfo(t, hp);
    var strength = vi.strength;
    var danger = vi.danger;
    var inner = VW * vi.inner;
    var outer = VW * vi.outer;

    /* 椭圆而不是圆：16:9 的画面上下边缘离中心只有 249px，左右有 480px。
       用正圆的话，上下早就压黑了、左右还亮着，暗角会歪。把坐标按
       VH/VW 压扁，圆就成了和画面同比例的椭圆。 */
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.translate(VW * 0.5, VH * 0.54);
    ctx.scale(1, VH / VW);

    var g = ctx.createRadialGradient(0, 0, inner, 0, 0, outer);
    // 中心不动（multiply 遇到白 = 原样），外圈压到接近黑
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.60, 'rgba(198,212,202,' + (strength * 0.30).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(' + (20 + danger * 30) + ',' + (31 + danger * 8) + ',' + (30 + danger * 6) + ',1)');
    ctx.fillStyle = g;
    ctx.fillRect(-VW, -VW, VW * 2, VW * 2);
    ctx.restore();
  }

  function drawFloats(game) {
    var floats = G.FX.floating();
    if (!floats || !floats.length) return;
    var ctx = game.ctx;

    outTransform(ctx, game);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 15px "GamePixel", "Segoe UI", sans-serif';

    for (var i = 0; i < floats.length; i++) {
      var f = floats[i];
      var dx = f.x - eyeX, dy = f.y - eyeY, dz = 18 - eyeZ;
      var vz = dx * fX + dy * fY + dz * fZ;
      if (vz < NEAR) continue;
      var vx = dx * rX + dy * rY + dz * rZ;
      var vy = dx * uX + dy * uY + dz * uZ;
      var sx = HW + vx / vz * FSCALE;
      var sy = HH - vy / vz * FSCALE;
      // 内部坐标 → 输出坐标
      var ox = sx * VW / SW, oy = sy * VH / SH;

      var t = G.clamp(f.life / f.max, 0, 1);
      ctx.globalAlpha = t * visibilityAt(f.x, f.y, 18);
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(4,7,12,0.85)';
      ctx.strokeText(f.text, ox, oy);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, ox, oy);
    }
    ctx.restore();
  }

  // 加法粒子、光晕与清晰层飘字共用世界能见度，不能绕过暗部衰减。
  function visibilityAt(x, y, z) {
    return G.Lights && G.Lights.enabled ? G.Lights.visibilityAt(x, y, z) : 1;
  }

  /* 视图层需要的图元与数据。做成一个显式端口，而不是把内部函数挂到
     G.Render3D 上：端口只有一个方向（渲染器 -> 视图），视图层拿不到
     像素缓冲、z-buffer 和着色函数，也就改不坏它们。 */
  // 保守 AABB 视锥检查：八角只有全部位于同一裁剪平面外才拒绝。
  // 不除以深度，跨近平面的冠层仍保留；一个像素的边缘余量避免临界闪动。
  function boundsVisible(x0, y0, z0, x1, y1, z1) {
    var outside = 31;
    for (var i = 0; i < 8; i++) {
      var dx = (i & 1 ? x1 : x0) - eyeX, dy = (i & 2 ? y1 : y0) - eyeY;
      var dz = (i & 4 ? z1 : z0) - eyeZ;
      var depth = dx * fX + dy * fY + dz * fZ;
      var vx = (dx * rX + dy * rY + dz * rZ) * FSCALE;
      var vy = (dx * uX + dy * uY + dz * uZ) * FSCALE;
      var flags = depth < NEAR ? 1 : 0;
      if (vx < -(HW + 1) * depth) flags |= 2;
      if (vx > (HW + 1) * depth) flags |= 4;
      if (vy > (HH + 1) * depth) flags |= 8;
      if (vy < -(HH + 1) * depth) flags |= 16;
      outside &= flags;
      if (!outside) return true;
    }
    return false;
  }

  var viewPort = {
    T: T,
    PROP_KINDS: PROP_KINDS,
    box: box,
    localBox: localBox,
    localBar: localBar,
    octagonal: octagonal,
    octahedron: octahedron,
    localToWorld: localToWorld,
    billboardQuad: billboardQuad,
    lightHalo: lightHalo,
    softPixelAdd: softPixelAdd,
    flatQuad: flatQuad,
    stoneTile: stoneTile,
    wallSurface: wallSurface,
    texturedQuad: texturedQuad,
    texturedOctagon: texturedOctagon,
    bloodDecal: bloodDecal,
    face: face,
    tri: tri,
    emissive: emissive,
    surface: surface,
    surfaceBegin: surfaceBegin,
    surfaceEnd: surfaceEnd,
    PITCH: PITCH,
    shadowDisc: shadowDisc,
    castShadow: castShadow,
    WALL_H: WALL_H,
    /* 可见梯形的行/列扫描是纯几何，但结果对象存在模块里给自测读；
       这里用只读快照交出去，视图层拿到的是值，不是可写的引用。 */
    planeYSpan: planeYSpan,
    rowXSpan: rowXSpan,
    rowSpan: function () { return { lo: rowSpan.lo, hi: rowSpan.hi }; },
    boundsVisible: boundsVisible,
    qualityLevel: function () { return qualityIndex; },
    torchSpot: torchSpot,
    /* 掩体透视只读端口：视图层据此把正在淡出的墙/道具从主 pass 跳过，
       回绘通道再由渲染器统一设 _coverAlpha。 */
    wallFade: wallCoverAlpha,
    propFade: propCoverAlpha,
    boundaryFade: function (index) { return coverAlpha(boundaryCoverKey(index)); },
    coverDrawing: function () { return _coverDrawing; },
    beginCover: function (alpha) { _coverDrawing = true; _coverAlpha = alpha; },
    endCover: function () { _coverDrawing = false; _coverAlpha = 1; },
    torch: {
      reset: function () { torchCount = 0; },
      count: function () { return torchCount; },
      add: function (x, y, ph) {
        if (torchCount >= 24) return;
        torchX[torchCount] = x; torchY[torchCount] = y; torchSeed[torchCount] = ph;
        torchCount++;
      },
      at: function (i) { return { x: torchX[i], y: torchY[i], ph: torchSeed[i] }; }
    },
    /* 粒子是唯一需要按屏幕像素直接加色的效果。与其把 pxBuf 和相机矩阵
       整个交出去，不如把"投影 + 加法混合"封成一次调用 —— 视图层只给颜色。 */
    pixelAdd: function (x, y, z, r, g, b) {
      var visibility = visibilityAt(x, y, z);
      r *= visibility; g *= visibility; b *= visibility;
      var dx = x - eyeX, dy = y - eyeY, dz = z - eyeZ;
      var vz = dx * fX + dy * fY + dz * fZ;
      if (vz < NEAR) return;
      var vx = dx * rX + dy * rY + dz * rZ;
      var vy = dx * uX + dy * uY + dz * uZ;
      var sx = (HW + vx / vz * FSCALE) | 0;
      var sy = (HH - vy / vz * FSCALE) | 0;
      if (sx < 0 || sx >= SW || sy < 0 || sy >= SH) return;
      var c = pack(r, g, b);
      var size = Math.max(1, Math.round(SW / 320));
      for (var py = sy; py < Math.min(SH, sy + size); py++) for (var px = sx; px < Math.min(SW, sx + size); px++) {
        var idx = py * SW + px, d = pxBuf[idx];
        pxBuf[idx] = pack((d & 255) + (c & 255),
          ((d >>> 8) & 255) + ((c >>> 8) & 255),
          ((d >>> 16) & 255) + ((c >>> 16) & 255));
      }
    },
    lightsFlicker: function (ph, t) { return G.Lights ? G.Lights.flicker(ph, t) : 0; },
    storyMarkers: function (game) {
      return (G.Story && G.Story.markers) ? G.Story.markers(game) : [];
    },
    camera: function () { return { x: camTX, y: camTY }; }
  };
  if (G.Views && G.Views.props) G.Views.props.init(viewPort);
  if (G.Views && G.Views.entities) G.Views.entities.init(viewPort);
  if (G.Views && G.Views.scene) G.Views.scene.init(viewPort);
  if (G.Views && G.Views.forestBoundary) G.Views.forestBoundary.init(viewPort);
  if (G.Views && G.Views.effects) G.Views.effects.init(viewPort);
  /* ---------------- 对外 ---------------- */
  G.Render3D = {
    get ready() { return ready; },
    get SW() { return SW; },
    get SH() { return SH; },
    setQuality: function (mode) {
      var index = -1;
      for (var i = 0; i < QUALITY.length; i++) if (QUALITY[i].name === mode) index = i;
      if (mode !== 'auto' && index < 0) return false;
      qualityMode = mode; pendingQuality = -1; renderAverage = 0; slowFrames = fastFrames = 0; qualityCooldown = 30;
      useQuality(index < 0 ? 2 : index);
      return true;
    },
    quality: function () {
      return { mode: qualityMode, level: QUALITY[qualityIndex].name, width: SW, height: SH,
        renderMs: renderAverage, changes: qualityChanges,
        bufferBytes: buffers.reduce(function (bytes, b) { return bytes + b.pixels.length * 28; }, 0) + haloMemoryBytes() };
    },
    render: render,
    drawWorld: drawWorld,
    /* 这一层的静态光源（火把 / 立灯 / 石碑），交给 lights.js 烘焙 */
    emitters: emitters,
    propOccluder: propOccluder,
    /* 自发光开关：不进光照的绘制块（火焰、光晕、弹丸）用得着 */
    emissive: emissive,
    /* 实体投射的长影。抽出来是为了让单测能直接画一笔、量像素，
       不必先跑一整套 render()（那条路要真 canvas）。 */
    castShadow: castShadow,
    /* 暗角参数：氛围强度的唯一真源，测试直接读它 */
    vignetteInfo: vignetteInfo,
    stats: function () {
      return { tris: statTris, quads: statQuads, cull: statCull, stoneTiles: stoneTiles, wallSurfaces: wallSurfaces, wallPixels: wallPixels, propSurfaces: propSurfaces, propPixels: propPixels,
        shadowPixels: shadowPixels, shadowCapacity: SHADOW_CAPACITY, bloodPixels: bloodPixels, bloodSamples: bloodSamples,
        haloQueued: haloCount, haloDrawn: haloDrawn, haloSamples: haloSamples, haloCapacity: HALO_CAPACITY,
        haloBufferBytes: haloMemoryBytes() };
    },
    /* 掩体透视开关与自检接口。enabled=false 时走完全旧的绘制路径，
       静态像素基线页会用这个开关冻结渲染，避免把过渡帧写进基线。 */
    coverFade: {
      get enabled() { return coverEnabled; },
      set enabled(v) { coverEnabled = !!v; if (!coverEnabled) coverStates = Object.create(null); },
      configure: function (options) {
        if (!options) return;
        if (options.fadeAlpha !== undefined) coverFloorAlpha = G.clamp(options.fadeAlpha, 0.05, 0.85);
        if (options.speed !== undefined) coverSpeed = G.clamp(options.speed, 0.5, 60);
      },
      reset: function () { coverStates = Object.create(null); coverHits = Object.create(null); },
      probe: function (game) { return Object.keys(detectCover(game)); },
      update: function (game, dt) { updateCoverFade(game, dt); return Object.keys(coverHits); },
      state: function (key) {
        var s = coverStates[key];
        return s ? { fade: s.a, target: s.target, alpha: fadeToAlpha(s.a) } : null;
      }
    },
    /* 重置相机（切层 / 重开时避免长距离插值） */
    snap: function (x, y) {
      camTX = x;
      camTY = y + CAM_LEAD;
      camInit = true;
    },
    /* 供测试：投影单个世界点，返回内部像素坐标 + 深度 */
    project: function (x, y, z) {
      var dx = x - eyeX, dy = y - eyeY, dz = z - eyeZ;
      var vz = dx * fX + dy * fY + dz * fZ;
      var vx = dx * rX + dy * rY + dz * rZ;
      var vy = dx * uX + dy * uY + dz * uZ;
      return {
        x: HW + vx / vz * FSCALE,
        y: HH - vy / vz * FSCALE,
        depth: vz
      };
    },
    setCamera: function (tx, ty, tz, dist, pitch) {
      setCamera(tx, ty, tz, dist === undefined ? CAM_DIST : dist, pitch === undefined ? PITCH : pitch);
    },
    /* 无窗口自检：投影方向、深度排序、光栅化覆盖、背面剔除 */
    selfTest: function () {
      var out = [];
      function ok(name, cond, detail) { out.push({ name: name, pass: !!cond, detail: detail || '' }); }

      ok('像素缓冲初始化', ensure(), ready ? SW + 'x' + SH : 'canvas 不可用');
      if (!ready) return { cases: out };
      deferShadows = false; groundShadowCount = 0; groundWorld = null;

      /* 光照层先关掉。下面这一大段量的是投影、深度、量化这些几何与管线的事，
         留着上一次渲染残留的光源表，会让它们的颜色随"跑到哪一步"而变。 */
      if (G.Lights) G.Lights.reset();

      setCamera(0, 0, 0, 600, 0.92);

      var c = this.project(0, 0, 0);
      ok('注视点投影到屏幕中心',
        Math.abs(c.x - HW) < 0.6 && Math.abs(c.y - HH) < 0.6,
        'x=' + c.x.toFixed(2) + ' y=' + c.y.toFixed(2));

      var far = this.project(0, -240, 0);
      var near = this.project(0, 240, 0);
      var above = this.project(0, 0, 60);

      ok('+Y 方向（屏幕下方）投影更靠下', near.y > c.y, 'near.y=' + near.y.toFixed(1));
      ok('-Y 方向（屏幕上方）投影更靠上', far.y < c.y, 'far.y=' + far.y.toFixed(1));
      ok('抬高 Z 后投影更靠上', above.y < c.y, 'above.y=' + above.y.toFixed(1));
      ok('更远的点深度值更大', far.depth > near.depth,
        far.depth.toFixed(0) + ' > ' + near.depth.toFixed(0));
      ok('相机前方深度为正', c.depth > 0, 'depth=' + c.depth.toFixed(0));

      var right = this.project(150, 0, 0);
      ok('+X 投影在屏幕右侧', right.x > HW, 'x=' + right.x.toFixed(1));

      /* --- z-buffer：先画远面，再画近面，近面必须覆盖 --- */
      pxBuf.fill(0);
      zBuf.fill(0);
      var cxp = SW / 2 | 0, cyp = SH / 2 | 0;
      var idx = cyp * SW + cxp;

      _color = pack(255, 0, 0); _alpha = 1; _mode = 0;
      rasterTri(cxp - 20, cyp - 20, 1 / 900, cxp + 20, cyp - 20, 1 / 900, cxp, cyp + 20, 1 / 900);
      var farPx = pxBuf[idx] & 0xffffff;
      ok('远处三角形写入像素缓冲', farPx !== 0, 'rgb=' + farPx.toString(16));

      _color = pack(0, 255, 0); _alpha = 1; _mode = 0;
      rasterTri(cxp - 20, cyp - 20, 1 / 300, cxp + 20, cyp - 20, 1 / 300, cxp, cyp + 20, 1 / 300);
      var nearPx = pxBuf[idx] & 0xffffff;
      ok('近处三角形覆盖远处三角形', nearPx !== farPx,
        'far=' + farPx.toString(16) + ' near=' + nearPx.toString(16));

      /* 反向顺序：先近后远，远面不得覆盖近面 */
      _color = pack(255, 0, 0); _alpha = 1; _mode = 0;
      rasterTri(cxp - 20, cyp - 20, 1 / 900, cxp + 20, cyp - 20, 1 / 900, cxp, cyp + 20, 1 / 900);
      var still = pxBuf[idx] & 0xffffff;
      ok('z-buffer 阻止远处面回写', still === nearPx, 'now=' + still.toString(16));

      /* --- 三角形外区域不应被写入 --- */
      var outside = pxBuf[2 * SW + 2];
      ok('裁剪到缓冲外不写入', outside === 0, 'px=' + outside.toString(16));

      /* --- 背面剔除：法线背离相机的面必须被丢弃 --- */
      var beforeCull = statCull;
      // 位于相机正后方的一块面，法线指向 -Y（背向相机）
      face(0, -1, 0, 200, 200, 200,
        -30, -400, 0, 30, -400, 0, 30, -400, 20, -30, -400, 20);
      ok('背向相机的面被剔除', statCull > beforeCull, 'cull=' + (statCull - beforeCull));

      /* --- 缓冲 alpha：生产路径用不透明色清屏，任何写入都不得破坏 alpha ---
         这里按 render() 的真实做法清屏（不透明背景），再验证所有像素保持不透明。 */
      pxBuf.fill(pack(0, 0, 0));
      zBuf.fill(0);
      _color = pack(200, 120, 60); _alpha = 1; _mode = 0;
      rasterTri(cxp - 30, cyp - 30, 1 / 400, cxp + 30, cyp - 30, 1 / 400, cxp, cyp + 30, 1 / 400);
      _color = pack(60, 200, 120); _alpha = 0.5; _mode = 1;
      rasterTri(cxp - 30, cyp - 30, 1 / 380, cxp + 30, cyp - 30, 1 / 380, cxp, cyp + 30, 1 / 380);
      _color = pack(90, 90, 255); _alpha = 0.4; _mode = 2;
      rasterTri(cxp - 30, cyp - 30, 1 / 360, cxp + 30, cyp - 30, 1 / 360, cxp, cyp + 30, 1 / 360);
      var bad = 0;
      for (var i = 0; i < pxBuf.length; i++) {
        if ((pxBuf[i] >>> 24) !== 255) bad++;
      }
      ok('颜色缓冲 alpha 通道完整', bad === 0, 'bad=' + bad + ' / ' + pxBuf.length);

      /* --- 着色量化：同一法线的颜色只取决于深度，色阶是 8 的倍数 --- */
      var s1 = shadeCol(0, 0, 1, 120, 130, 150, 300, 0, 0, 0);
      var s2 = shadeCol(0, 0, 1, 120, 130, 150, 300, 0, 0, 0);
      ok('着色函数结果确定', s1 === s2, '');
      var q = shadeCol(0, 0, 1, 121, 131, 151, 300, 0, 0, 0);
      ok('颜色按 4 步长量化（64 级像素色阶）',
        (q & 3) === 0 && ((q >>> 8) & 3) === 0 && ((q >>> 16) & 3) === 0,
        'rgb=' + (q & 255) + ',' + ((q >>> 8) & 255) + ',' + ((q >>> 16) & 255));

      /* --- 掩体透视：只检测"相机→玩家"射线上的遮挡，不碰世界数据 --- */
      var CF = G.Render3D.coverFade;
      var wasCoverEnabled = CF.enabled;
      CF.enabled = true;
      CF.configure({ fadeAlpha: 0.30, speed: 10 });
      CF.reset();

      var coverMap = {
        W: 8, H: 12, floor: 1,
        isWall: function (tx, ty) { return ty === 1 && tx === 0; },
        props: []
      };
      var coverGame = { world: coverMap, player: { x: 16, y: 16 } };
      setCamera(16, 16 - 60, 0, CAM_DIST, PITCH);
      var wallHits = CF.probe(coverGame);
      ok('[掩体] 相机与玩家之间的墙被检测为遮挡',
        wallHits.indexOf('w:0,1') >= 0, 'hits=' + wallHits.join(','));
      ok('[掩体] 检测不修改墙地图', coverMap.isWall(0, 1) === true, '');

      CF.update(coverGame, 0.1);
      var wallState = CF.state('w:0,1');
      ok('[掩体] 遮挡后淡入且仍有最低可见度',
        wallState && wallState.fade > 0 && wallState.alpha < 1 && wallState.alpha >= 0.30,
        wallState ? 'fade=' + wallState.fade.toFixed(2) + ' a=' + wallState.alpha.toFixed(2) : 'no state');
      var fadedOnce = wallState.fade;
      for (var cf = 0; cf < 8; cf++) CF.update(coverGame, 1 / 30);
      ok('[掩体] 持续遮挡时平滑趋近目标',
        CF.state('w:0,1').fade > fadedOnce, 'fade=' + CF.state('w:0,1').fade.toFixed(2));

      coverGame.player.x = 500;
      setCamera(500, 500 - 60, 0, CAM_DIST, PITCH);
      for (cf = 0; cf < 20; cf++) CF.update(coverGame, 1 / 30);
      ok('[掩体] 玩家离开后自动恢复不透明',
        CF.state('w:0,1') === null, 'state=' + JSON.stringify(CF.state('w:0,1')));

      var propMap = {
        W: 8, H: 12, floor: 1,
        isWall: function () { return false; },
        props: [
          { kind: 'pillar', x: 16, y: 40, tw: 1, th: 1, h: 60, solidNow: true },
          { kind: 'door', x: 16, y: 36, tw: 1, th: 1, h: 42, solidNow: false }
        ]
      };
      var propGame = { world: propMap, player: { x: 16, y: 16 } };
      setCamera(16, 16 - 60, 0, CAM_DIST, PITCH);
      var propHits = CF.probe(propGame);
      ok('[掩体] 高道具算遮挡，开着的门不算',
        propHits.indexOf('p:0') >= 0 && propHits.indexOf('p:1') < 0,
        'hits=' + propHits.join(','));
      ok('[掩体] 检测不修改道具碰撞状态',
        propMap.props[1].solidNow === false, '');
      CF.reset();
      CF.enabled = wasCoverEnabled;

      /* --- 光影：从收集、遮挡到着色的整条链路 ---
         这一段的每个用例都走生产代码：emitters 收集光源、lights.preview 装表、
         shadeCol 出颜色，没有一条是"另写一遍公式再自己验自己"。 */
      if (G.Lights && G.Lights.preview) {
        var Ls = G.Lights;
        Ls.reset();

        // (1) 光源表：程序化地牢上确实收到火把，且都挂在朝空的那面上
        var lw = G.World.generate(4242, 3);
        var em = emitters(lw);
        var anchOk = 0, expOk = 0;
        for (i = 0; i < em.length; i++) {
          var etx = Math.floor(em[i].x / G.TILE), ety = Math.floor(em[i].y / G.TILE);
          if (lw.isWall(etx, ety)) anchOk++;
          if (!lw.isWall(etx, ety + 1)) expOk++;
        }
        ok('[光影] 地牢里收集到火把光源', em.length > 0, 'emitters=' + em.length);
        ok('[光影] 火把全部锚在朝空的墙面上',
          anchOk === em.length && expOk === em.length,
          anchOk + '/' + em.length + ' 在墙格，' + expOk + '/' + em.length + ' 朝空地');

        /* 一块空地 + 一盏灯。用全空的假世界当容器，
           免得被测地图的墙顺手把光挡掉，让用例变成看运气。 */
        var openW = { W: 16, H: 16, light: null, isWall: function () { return false; } };

        var paintGround = function (lightY) {
          Ls.preview(openW, [{ x: 0, y: lightY, z: 40, R: 900, k: 1.4 }]);
          pxBuf.fill(pack(0, 0, 0)); zBuf.fill(0);
          setCamera(0, 60, 0, CAM_DIST, PITCH);
          flatQuad(-140, -140, 140, 140, 0, 130, 130, 130);
        };
        var bufHash = function () {
          var h = 2166136261;
          for (var q2 = 0; q2 < pxBuf.length; q2 += 3) {
            h ^= pxBuf[q2];
            h = Math.imul(h, 16777619) >>> 0;
          }
          return h;
        };
        var bufLevel = function () {
          var s = 0, n = 0;
          for (var q3 = 0; q3 < pxBuf.length; q3++) {
            if ((pxBuf[q3] & 0xffffff) === 0) continue;
            s += (pxBuf[q3] & 255) + ((pxBuf[q3] >>> 8) & 255) + ((pxBuf[q3] >>> 16) & 255);
            n++;
          }
          return n ? s / n : -1;
        };

        paintGround(60);
        var litHash = bufHash(), litLevel = bufLevel();
        paintGround(60);
        ok('[光影] 同一状态两次绘制逐字节一致', litHash === bufHash(), 'hash=' + litHash);

        paintGround(-320);   // 光源挪远
        var farLevel = bufLevel();
        ok('[光影] 光源挪远，地面整体变暗', farLevel < litLevel,
          '近=' + litLevel.toFixed(1) + ' 远=' + farLevel.toFixed(1));

        Ls.preview(openW, []);   // 同一个模型，只是没有光源
        pxBuf.fill(pack(0, 0, 0)); zBuf.fill(0);
        setCamera(0, 60, 0, CAM_DIST, PITCH);
        flatQuad(-140, -140, 140, 140, 0, 130, 130, 130);
        ok('[光影] 关掉光源后画面与开灯不同', bufHash() !== litHash, '');
        ok('[光影] 没光时靠环境光仍然看得见（不是全黑）', bufLevel() > 10,
          'env=' + bufLevel().toFixed(1));

        /* 自发光：颜色是发出来的，开关灯一个样 */
        Ls.preview(openW, [{ x: 0, y: 0, z: 5, R: 900, k: 3 }]);
        pxBuf.fill(pack(0, 0, 0)); zBuf.fill(0);
        setCamera(0, 60, 0, CAM_DIST, PITCH);
        emissive(true);
        flatQuad(-140, -140, 140, 140, 0, 130, 130, 130);
        emissive(false);
        var emisOn = bufLevel();
        Ls.reset();
        pxBuf.fill(pack(0, 0, 0)); zBuf.fill(0);
        setCamera(0, 60, 0, CAM_DIST, PITCH);
        emissive(true);
        flatQuad(-140, -140, 140, 140, 0, 130, 130, 130);
        emissive(false);
        ok('[光影] 自发光的面不受光照影响',
          Math.abs(emisOn - bufLevel()) < 0.01 && Math.abs(emisOn - 384) < 1,
          '开灯=' + emisOn.toFixed(1) + ' 关灯=' + bufLevel().toFixed(1) + '（RGB 固有色 130，量化后 128）');

        /* 开灯之后颜色仍然按 4 步长量化 —— 光照是乘在颜色上的，
           量化必须还在最后一道，否则色阶会被乘出 1 像素一档的噪点。 */
        Ls.preview(openW, [{ x: 0, y: 0, z: 40, R: 900, k: 1.4 }]);
        var qc = shadeCol(0, 0, 1, 130, 130, 130, 300, 0, 20, 0);
        ok('[光影] 开灯后颜色仍按 4 步长量化',
          (qc & 3) === 0 && ((qc >>> 8) & 3) === 0 && ((qc >>> 16) & 3) === 0,
          'rgb=' + (qc & 255) + ',' + ((qc >>> 8) & 255) + ',' + ((qc >>> 16) & 255));
        var qd = shadeCol(0, 0, 1, 130, 130, 130, 300, 0, 20, 0);
        Ls.preview(openW, []);
        var qDark = shadeCol(0, 0, 1, 130, 130, 130, 300, 0, 20, 0);
        ok('[光影] 点光源确实照亮了面', qd !== qDark && (qd & 255) > (qDark & 255),
          '有灯=' + (qd & 255) + ' 无灯=' + (qDark & 255));

        /* 墙后是暗的：同一个点，隔着墙收不到光，拆掉墙就收得到 */
        var wallW = {
          W: 16, H: 16, light: null,
          isWall: function (tx) { return tx === 8; }
        };
        var lampX = 4 * G.TILE + 16, lampY = 5 * G.TILE + 16;
        var farX = 12 * G.TILE + 16, farY = 5 * G.TILE + 16;
        Ls.preview(wallW, [{ x: lampX, y: lampY, z: 30, R: 900, k: 1.4 }]);
        var behind = shadeCol(0, 0, 1, 130, 130, 130, 300, farX, farY, 0) & 255;
        Ls.preview(openW, [{ x: lampX, y: lampY, z: 30, R: 900, k: 1.4 }]);
        var clear = shadeCol(0, 0, 1, 130, 130, 130, 300, farX, farY, 0) & 255;
        ok('[光影] 墙后的面收不到那盏灯的光（阴影）', behind < clear,
          '墙后=' + behind + ' 通透=' + clear);

        /* 实体投影要真的落到像素上，而不只是 accum 返回 0。
           同一盏灯、同一块地面：中间放一根 30 高的圆柱，砖面必须明显变暗。
           坐标必须落在这张 16x16 的假图里 —— accum 会按面心落格，
           面心跑到地图外就直接按"环境光"返回，测出来两边一样亮。 */
        var shadowLamp = [{ x: 256, y: 400, z: 40, R: 600, k: 1.6 }];
        var shadowFloor = function () {
          pxBuf.fill(pack(0, 0, 0)); zBuf.fill(0);
          setCamera(256, 250, 0, CAM_DIST, PITCH);
          flatQuad(186, 40, 326, 160, 0, 130, 130, 130);
        };
        Ls.preview(openW, shadowLamp, [{ x: 256, y: 300, r: 16, top: 30, owner: null, max: 300 }]);
        shadowFloor();
        var shadowScene = bufLevel();

        Ls.preview(openW, shadowLamp, []);
        shadowFloor();
        var litScene = bufLevel();
        ok('[光影] 实体在地面上投下可见阴影',
          shadowScene < litScene - 20,
          '有实体=' + shadowScene.toFixed(1) + ' 无实体=' + litScene.toFixed(1));

        /* ---- 方向性长影：这是这一版氛围的主体，必须真的落到像素上 ----
           量法：先画一块地面，记下缓冲；再画一笔长影，逐像素数"变暗了多少格"。
           不依赖投影公式，也不依赖某个固定坐标 —— 换个相机参数也不会假失败。 */
        Ls.preview(openW, [{ x: 256, y: 220, z: 30, R: 900, k: 1.6 }]);

        var shadowSample = function (lampY, h) {
          pxBuf.fill(pack(0, 0, 0)); zBuf.fill(0);
          setCamera(256, 380, 0, CAM_DIST, PITCH);
          flatQuad(120, 240, 392, 560, 0, 150, 150, 150);
          var before = new Uint32Array(pxBuf);
          Ls.setPlayerLight(256, lampY, 30, 900);
          castShadow(256, 360, 12, h, 0.6);

          var n = 0, sumY = 0;
          for (var k = 0; k < pxBuf.length; k++) {
            if ((pxBuf[k] & 255) < (before[k] & 255)) {
              n++;
              sumY += (k / SW) | 0;
            }
          }
          return { n: n, comY: n ? sumY / n : 0 };
        };

        // 灯在实体南侧（y 小）→ 影子朝北（y 大）→ 屏幕更靠下
        var sSouth = shadowSample(220, 34);
        // 灯在实体北侧（y 大）→ 影子朝南 → 屏幕更靠上
        var sNorth = shadowSample(500, 34);

        ok('[光影] 实体投出有面积的长影', sSouth.n > 300,
          'pixels=' + sSouth.n);
        ok('[光影] 影子朝远离光源的方向倒下', sSouth.comY > sNorth.comY + 3,
          '灯在南 comY=' + sSouth.comY.toFixed(1) + ' 灯在北 comY=' + sNorth.comY.toFixed(1));

        // 同一盏灯、同一个位置，只改高度：越高的东西影子越长
        var sShort = shadowSample(220, 8);
        ok('[光影] 越高的实体影子越长', sSouth.n > sShort.n * 1.5,
          '高=' + sSouth.n + ' 矮=' + sShort.n);

        /* 影子必须有淡出：远端不能有一条"到此为止"的硬边。
           做法是检查阴影覆盖像素里，暗度分布不是只有两档。 */
        pxBuf.fill(pack(0, 0, 0)); zBuf.fill(0);
        setCamera(256, 380, 0, CAM_DIST, PITCH);
        flatQuad(120, 240, 392, 560, 0, 150, 150, 150);
        var flatBefore = new Uint32Array(pxBuf);
        Ls.setPlayerLight(256, 220, 30, 900);
        castShadow(256, 360, 12, 34, 0.6);
        var lv = {};
        for (var k2 = 0; k2 < pxBuf.length; k2++) {
          var now = pxBuf[k2] & 255, was = flatBefore[k2] & 255;
          if (now < was) lv[now] = 1;
        }
        var levels = 0;
        for (var key in lv) levels++;
        ok('[光影] 影子远端是渐隐的，没有一刀切的硬边', levels >= 3,
          '不同暗度=' + levels + ' 档');

        Ls.reset();
      }

      /* --- 立方体：用真实游戏相机参数，24 单位方块必须覆盖可辨识的屏幕面积 ---
         放在注视点正前方，模拟玩家角色的实际投影尺寸。 */
      pxBuf.fill(pack(0, 0, 0)); zBuf.fill(0);
      setCamera(0, 0, 0, CAM_DIST, PITCH);
      box(0, 0, 0, 24, 24, 26, 0.7, 200, 120, 90, 1.1);
      var covered = 0;
      for (i = 0; i < pxBuf.length; i++) if ((pxBuf[i] & 0xffffff) !== 0) covered++;
      ok('立方体产生可见像素覆盖', covered > 200 && covered < SW * SH * 0.5,
        'pixels=' + covered + ' cam=' + CAM_DIST + '/' + PITCH);

      /* --- 八面体的法线必须归一化，否则着色爆掉成纯白 --- */
      pxBuf.fill(pack(0, 0, 0)); zBuf.fill(0);
      setCamera(0, 0, 0, CAM_DIST, PITCH);
      octahedron(0, 0, 24, 12, 12, 18, 150, 132, 226);
      var maxCh = 0, litPx = 0, whitePixels = 0;
      for (i = 0; i < pxBuf.length; i++) {
        var px = pxBuf[i] & 0xffffff;
        if (px === 0) continue;
        litPx++;
        var cr8 = px & 255, cg8 = (px >>> 8) & 255, cb8 = (px >>> 16) & 255;
        if (cr8 === 252 && cg8 === 252 && cb8 === 252) whitePixels++;
        var mx8 = Math.max(cr8, cg8, cb8);
        if (mx8 > maxCh) maxCh = mx8;
      }
      ok('八面体产生可见像素', litPx > 40, 'pixels=' + litPx);
      // 基色最大分量 226，量化 + 顶光后不应整片饱和到 255（那就是法线未归一化的症状）
      ok('八面体着色未被 clamp 成纯白', maxCh <= 252 && whitePixels === 0,
        'maxChannel=' + maxCh + '（基色 226）');

      /* --- 怪物不显示血量：同一姿态在不同剩余生命值下没有额外的血条像素。 --- */
      var G2 = window.G;
      if (G2.createEnemy && G2.World) {
        function snapshot() {
          pxBuf.fill(pack(0, 0, 0)); zBuf.fill(0);
          setCamera(0, 0, 0, CAM_DIST, PITCH);
        }
        function stats() {
          var n = 0, sumY = 0, minY = SH, maxY = -1, sumX = 0;
          for (var k = 0; k < pxBuf.length; k++) {
            if ((pxBuf[k] & 0xffffff) === 0) continue;
            var yy = (k / SW) | 0, xx = k % SW;
            n++; sumY += yy; sumX += xx;
            if (yy < minY) minY = yy;
            if (yy > maxY) maxY = yy;
          }
          return { n: n, avgY: n ? sumY / n : 0, minY: minY, maxY: maxY, avgX: n ? sumX / n : 0 };
        }

        var types = ['slime', 'crawler', 'shooter'];
        for (var ti = 0; ti < types.length; ti++) {
          var ty2 = types[ti];
          var en = G2.createEnemy(ty2, 1);
          en.x = 0; en.y = 0; en.wobble = 0; en.state = 'idle';
          en.hurtFlash = 0; en.vx = 0; en.vy = 0; en.faceYaw = 0;

          en.maxHp = 100; en.hp = 100;
          snapshot(); drawEnemy(en, 0);
          var full = stats(), withoutBar = pxBuf.slice();
          ok('[实体] ' + ty2 + ' 模型正常可见', full.n > 60, 'pixels=' + full.n);
          for (var healthIndex = 0; healthIndex < 3; healthIndex++) {
            en.hp = [50, 1, 0][healthIndex];
            snapshot(); drawEnemy(en, 0);
            var changedPixels = 0;
            for (var k2 = 0; k2 < pxBuf.length; k2++) {
              if (pxBuf[k2] !== withoutBar[k2]) changedPixels++;
            }
            ok('[实体] ' + ty2 + ' 剩余生命 ' + en.hp + ' 不显示血条',
              changedPixels === 0, 'extraPixels=' + changedPixels);
          }
        }

        /* 模型回归：所有朝向都能画出实体，渲染不修改实体状态，
           相同姿态逐像素一致。面数检查限制每件模型的几何成本。 */
        var modelKinds = ['player', 'slime', 'crawler', 'shooter'];
        for (var mi = 0; mi < modelKinds.length; mi++) {
          var model = mi === 0 ? G2.createPlayer(0, 0) : G2.createEnemy(modelKinds[mi], 1);
          var minPixels = Infinity, maxFaces = 0, stableModel = true, pureModel = true;
          model.x = 0; model.y = 0; model.wobble = 0.6; model.walkPhase = 0.8;
          model.vx = 60; model.vy = 0;
          for (var turn = 0; turn < 8; turn++) {
            var modelYaw = turn * Math.PI / 4;
            model.dirX = Math.cos(modelYaw); model.dirY = Math.sin(modelYaw);
            model.faceYaw = modelYaw; model.attacking = turn % 2 ? 0.1 : 0;
            var beforeModel = JSON.stringify(model);
            snapshot();
            var beforeFaces = statQuads;
            if (mi === 0) drawPlayer(model, 0); else drawEnemy(model, 0);
            maxFaces = Math.max(maxFaces, statQuads - beforeFaces);
            minPixels = Math.min(minPixels, stats().n);
            var pixels = pxBuf.slice();
            snapshot();
            if (mi === 0) drawPlayer(model, 0); else drawEnemy(model, 0);
            for (var pi2 = 0; pi2 < pxBuf.length; pi2++) {
              if (pixels[pi2] !== pxBuf[pi2] || !isFinite(zBuf[pi2])) { stableModel = false; break; }
            }
            if (JSON.stringify(model) !== beforeModel) pureModel = false;
          }
          // 精修玩家网格预算 1400 三角形，另含披风 48 个双面提交；敌人预算独立。
          ok('[建模] ' + modelKinds[mi] + ' 八方向可见且面数受控',
            minPixels > 60 && maxFaces <= (mi === 0 && G2.PlayerRig ? 1450 : 160),
            'minPixels=' + minPixels + ' faces=' + maxFaces);
          ok('[建模] ' + modelKinds[mi] + ' 姿态确定且不修改游戏状态', stableModel && pureModel, '8 个朝向');
        }

        var propKinds = ['desk', 'shelf', 'pillar', 'barrel', 'crate', 'altar', 'stele'];
        for (var mp = 0; mp < propKinds.length; mp++) {
          var propPixels = Infinity, propFaces = 0;
          for (var pt = 0; pt < 4; pt++) {
            snapshot();
            var propStart = statQuads;
            drawProp({ kind: propKinds[mp], x: 0, y: 0, tw: 1, th: 1, rot: pt * Math.PI / 2 }, 0);
            propFaces = Math.max(propFaces, statQuads - propStart);
            propPixels = Math.min(propPixels, stats().n);
          }
          ok('[建模] ' + propKinds[mp] + ' 四方向可见且面数受控',
            propPixels > 60 && propFaces < 160, 'minPixels=' + propPixels + ' faces=' + propFaces);
        }

        /* 拾取物：不同旋转相位下最小覆盖面积 */
        function pickupPixels(type, phases) {
          var worst = 1e9, worstPhase = 0;
          for (var pi = 0; pi < phases.length; pi++) {
            snapshot();
            var it2 = { type: type, x: 0, y: 0, value: 1, bob: phases[pi], life: 10 };
            drawPickup(it2, 0);
            var s3 = stats();
            if (s3.n < worst) { worst = s3.n; worstPhase = phases[pi]; }
          }
          return { min: worst, phase: worstPhase };
        }
        var coinP = pickupPixels('coin', [0, 0.4, 0.98, 1.57, 2.36, 3.14]);
        var heartP = pickupPixels('heart', [0, 1.57]);
        ok('[实体] 金币在最差旋转相位仍有可辨识面积', coinP.min > 40,
          'minPixels=' + coinP.min + ' @bob=' + coinP.phase);
        ok('[实体] 心形拾取物有足够覆盖面积', heartP.min > 60,
          'minPixels=' + heartP.min);

        /* --- 火把：必须真的挂在实心墙格上，且数量有上限 ---
           火把是"每帧按可见范围收集"的：drawWorld 只收进这一帧画得出来的那些，
           机位不同，收进的火把也不同。所以这里扫几个机位再统计 —— 只看地图
           正中心那一个位置的话，窄视野下常常只剩一两支，锚点校验就形同虚设。 */
        var tw = G2.World.generate(2024, 1);
        var spots = [[0.5, 0.5], [0.3, 0.35], [0.72, 0.32], [0.28, 0.72], [0.74, 0.76]];
        var seen = 0, maxPerView = 0, capOk = true;
        var onWall = 0, exposed = 0, offList = [];
        for (var si = 0; si < spots.length; si++) {
          camTX = tw.W * G2.TILE * spots[si][0];
          camTY = tw.H * G2.TILE * spots[si][1];
          setCamera(camTX, camTY, 0, CAM_DIST, PITCH);
          drawWorld(tw);
          if (torchCount > maxPerView) maxPerView = torchCount;
          if (torchCount > 24) capOk = false;

          // 每支火把的锚点必须落在实心墙格内（挂空就是穿帮）。
          // 注意 torchY 存的已经是"墙面内侧 2.5 单位"的坐标，直接用 floor 落格；
          // 再加偏移会把它推到下一格，测出来就是假失败。
          for (var ti2 = 0; ti2 < torchCount; ti2++) {
            seen++;
            var txw = Math.floor(torchX[ti2] / G2.TILE);
            var tyw = Math.floor(torchY[ti2] / G2.TILE);
            if (tw.isWall(txw, tyw)) onWall++;
            else if (offList.length < 3) offList.push(txw + ',' + tyw);
            // 火把只挂 +y 面，所以该墙格下方一格必须是空地（否则会被下一排墙挡住）
            if (!tw.isWall(txw, tyw + 1)) exposed++;
          }
        }

        ok('[火把] 场景中收集到火把', seen > 0, 'total=' + seen + ' maxPerView=' + maxPerView);
        ok('[火把] 数量不超过上限 24', capOk, 'maxPerView=' + maxPerView);
        ok('[火把] 全部锚定在实心墙格', onWall === seen,
          onWall + '/' + seen + (offList.length ? ' off=' + offList.join(' ') : ''));
        ok('[火把] 全部朝向空地的墙面上', exposed === seen, exposed + '/' + seen);

        /* --- 广告牌必须正对相机：屏幕上应近似正方形 --- */
        pxBuf.fill(pack(0, 0, 0)); zBuf.fill(0);
        setCamera(0, 0, 0, CAM_DIST, PITCH);
        billboardQuad(0, 0, 24, 20, 220, 220, 220, 1, 0);
        var bMinX = SW, bMaxX = -1, bMinY = SH, bMaxY = -1, bPix = 0;
        for (var bk = 0; bk < pxBuf.length; bk++) {
          if ((pxBuf[bk] & 0xffffff) === 0) continue;
          bPix++;
          var bxx = bk % SW, byy = (bk / SW) | 0;
          if (bxx < bMinX) bMinX = bxx;
          if (bxx > bMaxX) bMaxX = bxx;
          if (byy < bMinY) bMinY = byy;
          if (byy > bMaxY) bMaxY = byy;
        }
        var bw = bMaxX - bMinX + 1, bh = bMaxY - bMinY + 1;
        ok('[3D] 广告牌投影覆盖可见像素', bPix > 100, 'pixels=' + bPix);
        // 正对方块在屏幕上的宽高比应接近 1；若用竖墙面片会被俯角压扁
        ok('[3D] 广告牌正对相机呈正方形', bw > 0 && bh > 0 && Math.abs(bw / bh - 1) < 0.2,
          'w=' + bw + ' h=' + bh + ' ratio=' + (bh ? (bw / bh).toFixed(2) : 'n/a'));
      }

      /* --- 视图层接线：道具外观已经搬出渲染器，缺脚本就会静默不画 ---
         这一类失败最阴险：没有异常、没有报错，只是家具凭空消失。
         所以"端口接上了没有"本身必须是一条断言。 */
      /* 四个视图模块缺任何一个都会静默丢内容：少 props 是家具消失，
         少 entities 是角色消失，少 scene 是整张地图消失，少 effects
         是标记与粒子消失。所以这里一次把它们全钉住。 */
      var viewMods = ['props', 'entities', 'scene', 'effects'];
      var missing = [];
      for (var vm = 0; vm < viewMods.length; vm++) {
        var mod = G.Views && G.Views[viewMods[vm]];
        if (!mod || !mod.ready()) missing.push(viewMods[vm]);
      }
      ok('[3D] 四个视图模块全部接入', missing.length === 0,
        missing.length ? 'missing=' + missing.join(',') : 'props+entities+scene+effects');

      /* --- 氛围：暗角强度必须健康（满血不过压、残血明显收紧） ---
         这组参数是"恐怖感"的唯一旋钮，写死在绘制里就只能靠截图判断，
         改成函数之后可以在这里钉住上下界，防止以后调参调过头。 */
      var viFull = G.Render3D.vignetteInfo(0, 1);
      var viLow = G.Render3D.vignetteInfo(0, 0.12);
      ok('[氛围] 满血时暗角在位但不过度',
        viFull.strength > 0.35 && viFull.strength < 0.60,
        'strength=' + viFull.strength.toFixed(3));
      ok('[氛围] 残血时暗角收紧', viLow.strength > viFull.strength + 0.05 &&
        viLow.inner < viFull.inner,
        '满血=' + viFull.strength.toFixed(3) + ' 残血=' + viLow.strength.toFixed(3));
      ok('[氛围] 亮区半径小于暗区外沿（否则没有渐变空间）',
        viFull.inner < viFull.outer, 'inner=' + viFull.inner + ' outer=' + viFull.outer);
      ok('[氛围] 暗角强度有缓慢呼吸（不是死值）',
        Math.abs(G.Render3D.vignetteInfo(0, 1).strength - G.Render3D.vignetteInfo(1.6, 1).strength) > 0.005,
        'Δ=' + Math.abs(G.Render3D.vignetteInfo(0, 1).strength -
          G.Render3D.vignetteInfo(1.6, 1).strength).toFixed(4));

      return { cases: out };
    }
  };
})(window);
