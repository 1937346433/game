/* ============================================================
   render3d.js —— 手写软件 3D 渲染器（真像素 3D，无 WebGL、无第三方库）
   ------------------------------------------------------------
   设计要点：
   1) 内部帧缓冲只有 320x180，最后用最近邻放大到 960x540 ——
      每个逻辑像素固定 3x3 物理像素，得到真正的像素块而非后期描边。
   2) 自带 z-buffer 深度测试 + 背面剔除 + 平面着色（flat shading）。
      像素风要的正是"没有平滑渐变的硬边面"。
   3) 世界单位 = 像素：瓦片 32x32，墙高 38，实体由若干轴对齐/可旋转立方体拼装。
   4) 方向光 + 距离雾 + 逐面颜色量化（每通道 32 级），强化像素质感。
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G) return;

  /* ---------------- 常量 ---------------- */
  var VW = 960, VH = 540;      // 输出分辨率（与 index.html canvas 一致）
  var SW = 320, SH = 180;      // 内部像素缓冲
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

  var FOG_R = 8, FOG_G = 11, FOG_B = 19;
  var SKY_R = 8, SKY_G = 11, SKY_B = 18;

  /* 长影的最远长度。人比提灯高的时候，几何影子会一路铺到光照半径，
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

  /* ---------------- 缓冲 ---------------- */
  var pxBuf = null;      // Uint32Array，ABGR（小端）
  var zBuf = null;       // Float32Array，存 1/z
  var imgData = null;
  var offCv = null, offCtx = null;
  var ready = false;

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
               玩家提灯，逐个按法线和距离累加，中间的墙会把光挡掉。
       没世界  主菜单背景。它一个光源都没有，硬拖进新模型只会平白变暗，
               所以留着原来那条假光，逐像素与改造前一致。

     wx/wy/wz 是面心在世界空间的位置（点光源要按距离衰减，只能用它算）。
     emis 是自发光：跳过光照，直接用固有色。 */
  function shadeCol(nx, ny, nz, cr, cg, cb, depth, wx, wy, wz, emis) {
    var ndl = nx * LX + ny * LY + nz * LZ;
    if (ndl < 0) ndl = 0;

    var r, g, b;
    var Ls = G.Lights;
    if (emis) {
      r = cr; g = cg; b = cb;
    } else if (Ls && Ls.enabled) {
      Ls.accum(wx, wy, wz, nx, ny, nz);
      r = cr * (Ls.ambR + Ls.dirK * ndl * Ls.dirR + Ls.r);
      g = cg * (Ls.ambG + Ls.dirK * ndl * Ls.dirG + Ls.g);
      b = cb * (Ls.ambB + Ls.dirK * ndl * Ls.dirB + Ls.b);
    } else {
      // 环境光抬到 0.46：像素风需要"每个面都能看清"的读图性，
      // 太低的底光会让暗面糊成一片，失去建模体积。
      // AMB 是地图可以调的（手工地图的 light 字段）：压暗环境光 = 整体变暗，
      // 方向光不变，所以明暗对比反而更强，暗处更像"只剩火把亮着"。
      var lam = AMB + 0.70 * ndl;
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

    /* 黑暗梯度：玩家身边原样，往外逐级沉进黑里。
       乘在色调之后、雾之前 —— 雾是"远处空气的颜色"，它应该盖在
       被压暗的地面之上；反过来先加雾再乘梯度，远处的蓝雾也会被一起
       压黑，画面会从"深蓝的暗"变成"没有颜色的脏黑"。

       自发光物体只吃轻得多的衰减：远处的火苗是黑暗里唯一的参照物，
       压死之后玩家连"那边有个房间"都看不出来，画面只剩纯黑，
       不是压迫感，是没画完。 */
    if (Ls && Ls.enabled) {
      var gk = Ls.gloomAt(wx, wy);
      if (emis) gk = 0.45 + 0.55 * gk;
      if (gk < 1) { r *= gk; g *= gk; b *= gk; }
    }

    // 距离雾
    var f = (depth - 460) / 700;
    if (f > 0) {
      if (f > 0.80) f = 0.80;
      r += (FOG_R - r) * f;
      g += (FOG_G - g) * f;
      b += (FOG_B - b) * f;
    }

    // 先 clamp 再量化：环境光 + 方向光合计 1.16，受光面会溢出。
    // 若先 &~7 再 clamp，274 会先变成 272 又被截成 255 —— 既破坏 8 级色阶，
    // 又把面糊成纯白（八面体整个变白就是这个顺序造成的）。
    return pack(q8(r), q8(g), q8(b));
  }

  /* 单通道：夹到 0..255 后量化到 8 的倍数（最大值 248，不会出现纯白） */
  function q8(v) {
    v = v < 0 ? 0 : (v > 255 ? 255 : v | 0);
    return v & ~7;
  }

  /* ---------------- 初始化 ---------------- */
  function ensure() {
    if (ready) return true;
    try {
      offCv = document.createElement('canvas');
      offCv.width = SW;
      offCv.height = SH;
      offCtx = offCv.getContext('2d', { willReadFrequently: false });
      imgData = offCtx.createImageData(SW, SH);
      pxBuf = new Uint32Array(imgData.data.buffer);
      zBuf = new Float32Array(SW * SH);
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
  var bandX0 = new Int32Array(64), bandX1 = new Int32Array(64);

  /* ---------------- 多边形管线 ---------------- */
  var cpX = new Float32Array(12), cpY = new Float32Array(12), cpZ = new Float32Array(12);
  var tpX = new Float32Array(24), tpY = new Float32Array(24), tpZ = new Float32Array(24);
  var spX = new Float32Array(24), spY = new Float32Array(24), spZ = new Float32Array(24);

  var _color = 0;         // 当前面颜色
  var _alpha = 1;         // 当前面透明度（1 = 不透明）；乘性模式下是亮度系数
  var _mode = 0;          // 0 = 覆盖, 1 = alpha 混合, 2 = 加法混合, 3 = 乘性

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
      for (pxx = sx0; pxx <= sx1; pxx++, idx++) {
        if (w0 >= 0 && w1 >= 0 && w0 + w1 <= 1) {
          if (iz > zb[idx]) {
            if (mode === 0) {
              zb[idx] = iz;
              buf[idx] = col;
            } else if (mode === 1) {
              var d = buf[idx];
              var dr = d & 255, dg = (d >>> 8) & 255, db = (d >>> 16) & 255;
              var sr = col & 255, sg = (col >>> 8) & 255, sb = (col >>> 16) & 255;
              zb[idx] = iz;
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
  function polygon(n) {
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
    if (allBehind) { statCull++; return; }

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
    if (m < 3) { statCull++; return; }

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
    if (maxX < 0 || minX > SW || maxY < 0 || minY > SH) { statCull++; return; }

    // 4. 扇形三角化
    for (i = 1; i < m - 1; i++) {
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
    _alpha = alpha === undefined ? 1 : alpha;
    _mode = md;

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
    _alpha = alpha === undefined ? 1 : alpha;
    _mode = md;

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
    _alpha = 1; _mode = 0;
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
    if (world.isWall(tx, ty + 1)) return null;   // 下方是墙：这支火把挂不出去
    if (G.hash2(tx, ty, seed + 97) <= 0.89) return null;
    return {
      x: tx * G.TILE + G.TILE * 0.5,
      y: (ty + 1) * G.TILE - 2.5,
      ph: G.hash2(tx, ty, seed + 131)
    };
  }

  function wallSide(nx, ny, r, g, b, ax, ay, bx, by, zt) {
    var ix = bx - ax, iy = by - ay;
    var il = Math.sqrt(ix * ix + iy * iy) || 1;
    var jx = ix / il * 2.5, jy = iy / il * 2.5;

    // 砖缝底色 + 墙脚接触阴影：铺满整格，一直通到墙顶。
    // 墙脚留到 0.22 的高度：一道贴地的暗带既是"墙和地接上了"的证据，
    // 也是这一面墙唯一的重量来源。横贯整面墙的暗带只有这一道，
    // 它读作阴影；一旦再往上多切一刀，就成了百叶窗。
    face(nx, ny, 0, r * 0.40, g * 0.40, b * 0.50,
      ax, ay, 0, bx, by, 0, bx, by, zt, ax, ay, zt);
    // 石块：左右各内缩 2.5 单位，竖缝在屏幕上才站得住
    face(nx, ny, 0, r, g, b,
      ax + jx, ay + jy, zt * 0.22, bx - jx, by - jy, zt * 0.22,
      bx - jx, by - jy, zt, ax + jx, ay + jy, zt);
  }

  function drawWorld(world) {
    var T = G.TILE;
    var seed = world.floor * 77;
    torchCount = 0;

    /* 本帧的遍历范围 = 可见梯形，不是"地图有多大"。
       旧写法固定扫 camTX ± 500、camTY - 500 .. + 320 的矩形盒子。45° 俯角、
       斜距 330 时，屏幕底边其实压在地面前方 131 单位处（注视点还比角色靠前
       60），注视点往后那 320 单位整片落在画面下方之外；左右两侧也是同理。
       这些格子每帧照样生成几何、走完投影 + 裁剪 + 光栅化，白烧三到七成的
       场景开销 —— 而且地图越大、相机离边界越远，白烧得越多。
       收紧之后画面逐像素不变：只是不再构造看不见的东西。 */
    var ground = planeYSpan(0);
    var top = planeYSpan(WALL_H);
    var ty0, ty1;
    if (ground && top) {
      // ±1 格余量：梯形边界与格子边界正好重合时留一点浮点误差的余地
      ty0 = Math.max(0, Math.floor(ground.lo / T) - 1);
      ty1 = Math.min(world.H - 1, Math.floor(top.hi / T) + 1);
    } else {
      ty0 = Math.max(0, Math.floor((camTY - 500) / T));
      ty1 = Math.min(world.H - 1, Math.floor((camTY + 320) / T));
    }
    if (bandX0.length < world.H) { bandX0 = new Int32Array(world.H); bandX1 = new Int32Array(world.H); }
    var tx, ty, rowLo, rowHi;
    for (ty = ty0; ty <= ty1; ty++) {
      if (rowXSpan(ty * T)) {
        rowLo = Math.max(0, Math.floor(rowSpan.lo / T) - 1);
        rowHi = Math.min(world.W - 1, Math.floor(rowSpan.hi / T) + 1);
      } else {
        rowLo = 0; rowHi = world.W - 1;
      }
      bandX0[ty] = rowLo;
      bandX1[ty] = rowHi;
    }

    // ---- 地板 ----
    // 每个 tile 细分成 2x2 小砖：像素 3D 的"块面密度"靠这个提上来，
    // 32 单位一格的砖在斜视角下太大，会读成网格纸而不是石板地。
    // 小砖只画两层（凹缝底 + 砖面），石板的倒角由凹缝的明暗差直接读出来。
    var HT = T / 2;
    for (ty = ty0; ty <= ty1; ty++) {
      for (tx = bandX0[ty]; tx <= bandX1[ty]; tx++) {
        if (world.isWall(tx, ty)) continue;
        var block = G.hash2(tx >> 2, ty >> 2, seed + 5);
        var tile = G.hash2(tx, ty, seed + 7);
        /* 色相每格一个，不逐小砖换：小砖是同一块石板上的切面，
           一块石板不会一半偏暖一半偏冷。逐小砖换色相 = 打翻的棋盘。 */
        var tone = G.hash2(tx, ty, seed + 41);
        var kr, kg, kb;
        if (tone > 0.78) { kr = 1.10; kg = 0.99; kb = 0.88; }
        else if (tone < 0.13) { kr = 0.95; kg = 0.98; kb = 1.05; }
        else { kr = 1.03; kg = 0.99; kb = 0.93; }
        var x = tx * T, y = ty * T;

        /* 墙脚接触阴影：贴着墙的地砖整体压暗，靠北（离光远）压得最狠。
           这一层不花任何面数 —— 它只是把颜色改掉 —— 但它是地板和墙"接上"的
           关键。没有它，墙读起来像浮在地板上，整个场景于是显得又平又薄。
           系数不能大：超过两成就会读成"墙边镶了一圈深色瓷砖"。 */
        var ao = 1;
        if (world.isWall(tx, ty - 1)) ao -= 0.16;
        if (world.isWall(tx, ty + 1)) ao -= 0.10;
        if (world.isWall(tx - 1, ty)) ao -= 0.13;
        if (world.isWall(tx + 1, ty)) ao -= 0.13;
        if (ao < 0.52) ao = 0.52;

        for (var sy = 0; sy < 2; sy++) {
          for (var sx = 0; sx < 2; sx++) {
            var bx = x + sx * HT, by = y + sy * HT;
            var sub = tx * 2 + sx, sub2 = ty * 2 + sy;
            var h = G.hash2(sub, sub2, seed);
            var grain = G.hash2(sub * 3 + 1, sub2 * 5 + 2, seed + 61);
            /* 基色按三个尺度叠：block（每 4 格一片，±20）定房间的整体深浅，
               tile（每格，±10）给石板之间分色，h / grain（每小砖，±9）
               只是石面本身的粗糙度。
               权重的配比方向不能反：高频那一层一旦占了大头（曾经是 42），
               地面就变成一块打翻的棋盘 —— 每一小格都在跟隔壁较劲，
               反而看不出"成片"。近看是颗粒，远看才是一整片地。
               整体色阶要够宽（66..150）：一个房间的地面要同时容得下
               "发白的新石板"和"发黑的旧石板"，挤在 74..100 里就只剩一层灰,
               那是"石板地"和"水泥地"的全部区别。 */
            var v = (66 + block * 40 + tile * 20 + h * 12 + grain * 6 + (sy === 0 ? 6 : 0)) * ao;

            /* 砖面只在自己这格的外边界上内缩 —— 小砖与小砖之间是不缩的。
               内缩是"缝"，而缝只该出现在 32 单位的大石板之间。
               原来四边一律缩 1，于是 16 单位的小砖之间也有一道同样黑的缝，
               整片地就成了一格格的网格纸：石板有多大，取决于缝在哪，
               而不是取决于格子怎么切。
               不缩的两块面片共用同一批顶点，投到屏幕上严丝合缝，
               中间只留下一道由色差构成的、几乎看不见的接缝 —— 那正是
               "同一块石板的两半"。 */
            var gx0 = bx + (sx === 0 ? 1.2 : 0);
            var gy0 = by + (sy === 0 ? 1.2 : 0);
            var gx1 = bx + HT - (sx === 1 ? 1.2 : 0);
            var gy1 = by + HT - (sy === 1 ? 1.2 : 0);

            /* 砖面先画，缝底后画 —— 顺序反过来是有意的。
               缝底的底色铺满整块小砖，砖面只比它小一圈（沿大石板的外边界
               内缩 1.2），于是缝底八成的面积写完就被砖面盖掉：每帧白写
               三万多个像素，而这一层的像素迭代又占了 drawWorld 的大头。

               对调之后砖面先把像素占住，缝底后画时 z 测试直接不通过 ——
               露在外面的那一圈缝照旧写进去，其余一个像素都不再写。
               两块面片一个在 z=0、一个在 z=0.5，前后关系是确定的
               （两者在相机空间的深度差 0.5 个单位，远超 float32 的分辨率），
               所以这不是"赌 z 测试"，是必然：画面逐像素与原来一致。 */
            /* 砖面先画，缝底后画 —— 顺序反过来是有意的。
               缝底铺满整块小砖，砖面只比它小一圈（沿石板外边界内缩 1.2），
               于是缝底将近九成的面积写完就被砖面盖掉。对调之后砖面先把
               像素占住，缝底后画时 z 测试直接不通过：露在外面的那一圈缝
               照旧写，被盖住的部分一个像素都不再写（实测每帧少写 27%）。
               两块面片一个在 z=0、一个在 z=0.5，前后关系是确定的 ——
               相机空间深度差 0.5 个单位，远超 float32 的分辨率，
               所以这不是"赌 z 测试"：最终画面逐像素与原来一致。 */
            flatQuad(gx0, gy0, gx1, gy1, 0.5,
              v * 0.94 * kr, v * 0.97 * kg, v * 1.00 * kb);
            /* 缝底的底色：铺满整块小砖。
               缝里是积年的土，所以它跟着砖面一起暖，不能单独发蓝。 */
            flatQuad(bx, by, bx + HT, by + HT, 0, v * 0.50 * kr, v * 0.51 * kg, v * 0.56 * kb);

            /* 偶尔一小块深色斑痕：裂纹、水渍、踩碎的石子。十块里出一块左右，
               只是一个压暗的贴地片，没有贴图。没有它，地面就是一张规则的
               网格纸；有了它，才有"被人走过"的证据。 */
            if (G.hash2(sub * 7 + 3, sub2 * 11 + 5, seed + 83) > 0.90) {
              flatQuad(bx + 3, by + 3, bx + HT - 4, by + HT - 5, 0.7,
                v * 0.30 * kr, v * 0.30 * kg, v * 0.34 * kb, 0.62, 1);
            }
          }
        }
      }
    }

    // ---- 地面装饰（苔藓 / 裂纹）----
    for (var d = 0; d < world.decor.length; d++) {
      var dc = world.decor[d];
      if (Math.abs(dc.x - camTX) > 480 || dc.y < camTY - 480 || dc.y > camTY + 320) continue;
      var rr = dc.r * 1.6;
      if (dc.kind === 'moss') {
        flatQuad(dc.x - rr, dc.y - rr, dc.x + rr, dc.y + rr, 0.6,
          46, 96, 74, 0.55, 1);
      } else {
        flatQuad(dc.x - rr, dc.y - rr, dc.x + rr, dc.y + rr, 0.6,
          26, 30, 42, 0.5, 1);
      }
    }

    // ---- 墙体 ----
    /* 一面墙的侧面 = "砖缝底色 + 一块石块"。
       底色铺满整格、通到墙顶，石块四周各内缩 2.5 单位 —— 相邻墙格之间于是
       自然露出一条上下连通的暗缝。砖缝是白送的，不必单独加面。
       石块内部不再切段。曾经在这里横着一刀（下段 0.74 / 上段 1.0），
       刀下得很准：同一道横向色带笔直穿过整面墙，而墙格之间的竖缝只有
       1.5 单位、在屏幕上不足 1 个像素 —— 横缝活下来、竖缝死掉，
       整面墙于是读成百叶窗 / 瓦楞铁皮。这是"简陋"里最扎眼的一条。
       石块之间的差异改由逐格色差提供：同一堵墙上要有十几种深浅，
       才是"一块块垒起来的"，而不是"一条条压出来的"。 */
    for (ty = ty0; ty <= ty1; ty++) {
      for (tx = bandX0[ty]; tx <= bandX1[ty]; tx++) {
        if (!world.isWall(tx, ty)) continue;

        var wh = G.hash2(tx, ty, seed + 13);
        var wh2 = G.hash2(tx, ty, seed + 19);
        /* 侧面基色分两个尺度抖：wh 逐格，wPat 每 2x2 格一片。
           纯逐格随机读起来是"撒了一把盐"，加上低频那一层才像渗水、像年久 ——
           整面墙于是有深有浅地成片变化，而不是均匀的噪点。
           基准压到 58：取消横切之后，整面墙都是"受光的那一段"，
           不把基色降下来，一堵墙会比原来亮四成，地牢就成了刷白的仓库。 */
        var wPat = G.hash2(tx >> 1, ty >> 1, seed + 29);
        var wb = 58 + wh * 28 + wPat * 20;
        var x0 = tx * T, y0 = ty * T;
        var x1 = x0 + T, y1 = y0 + T;
        var zt = WALL_H;

        // 只画与空地相邻的侧面，避免内部面互相打架
        if (!world.isWall(tx, ty + 1)) {
          wallSide(0, 1, wb, wb * 1.02, wb * 1.14, x0, y1, x1, y1, zt);
          // 挂在朝向相机的墙面上：约 1/9 的墙格出火把。
          // 只挂 +y 面，因为只有这面在斜视角下正对镜头，视觉上才挂得住。
          if (torchCount < 24) {
            var tp = torchSpot(world, tx, ty, seed);
            if (tp) {
              torchX[torchCount] = tp.x;
              torchY[torchCount] = tp.y;
              torchSeed[torchCount] = tp.ph;
              torchCount++;
            }
          }
        }
        if (!world.isWall(tx, ty - 1)) {
          wallSide(0, -1, wb * 0.92, wb * 0.94, wb * 1.08, x1, y0, x0, y0, zt);
        }
        if (!world.isWall(tx + 1, ty)) {
          wallSide(1, 0, wb, wb * 1.02, wb * 1.12, x1, y0, x1, y1, zt);
        }
        if (!world.isWall(tx - 1, ty)) {
          wallSide(-1, 0, wb, wb * 1.02, wb * 1.12, x0, y1, x0, y0, zt);
        }

        // 顶面：先铺暗色底，再压内缩亮面 —— 石块边缘出现"倒角高光"。
        // 所有墙格都画顶面：墙高一致不会互相遮挡，漏画会让墙体读成空心。
        // 顶面按格抖一点点明度：俯视时墙顶是画面里面积最大的一块"平色"，
        // 全同色会读成一块塑料板。幅度要克制 —— 俯视角把墙顶压得很扁，
        // 每格看起来就像一个台阶，交错一狠，整条墙就成了一段楼梯。
        var tb = (128 + wh2 * 30) * (((tx + ty) & 1) ? 1 : 0.945);
        face(0, 0, 1, tb * 0.54, tb * 0.59, tb * 0.72,
          x0, y0, zt, x1, y0, zt, x1, y1, zt, x0, y1, zt);
        face(0, 0, 1, tb * 0.98, tb, tb * 1.12,
          x0 + 2.5, y0 + 2.5, zt, x1 - 2.5, y0 + 2.5, zt,
          x1 - 2.5, y1 - 2.5, zt, x0 + 2.5, y1 - 2.5, zt);
      }
    }
  }

  /* ---------------- 阴影 ---------------- */
  /* 贴地阴影。用乘性混合，不是盖一层深色。
     有光照之后，影子在物理上是"这里的光被挡住了"，所以它应该把底下的颜色
     按比例压暗：亮地上明显、本来就没有光的角落里自动消失。原来的盖色做不到
     这一点 —— 亮地上是一块灰饼，暗地上是一块黑饼，草席上那块黑饼尤其假。

     strength 是"压掉多少"：0.38 → 乘 0.62。 */
  function shadowDisc(x, y, r, strength) {
    // 用八边形贴地片近似圆盘，比正圆便宜且边缘更"像素"
    var z = 0.4;
    var cx = x, cy = y;
    var a, b;
    var k = 1 - (strength === undefined ? 0.36 : strength);
    for (var i = 0; i < 8; i++) {
      var a0 = i * Math.PI / 4, a1 = (i + 1) * Math.PI / 4;
      a = { x: cx + Math.cos(a0) * r, y: cy + Math.sin(a0) * r };
      b = { x: cx + Math.cos(a1) * r, y: cy + Math.sin(a1) * r };
      // 单三角形扇
      cpX[0] = cx; cpY[0] = cy; cpZ[0] = z;
      cpX[1] = a.x; cpY[1] = a.y; cpZ[1] = z;
      cpX[2] = b.x; cpY[2] = b.y; cpZ[2] = z;
      _color = 0;
      _alpha = k;
      _mode = 3;
      polygon(3);
    }
    statQuads += 8;
  }

  /* ---------------- 实体投射的长影 ----------------
     脚下的圆盘只说明"这个东西站在地上"，说明不了光从哪来。
     恐怖氛围真正需要的是有方向的影子：你提着灯走过去，怪物的影子先于
     它的身体朝你扑过来；它从左边绕，影子就先往右边扫。

     做法是沿"提灯 → 实体"的延长线铺一条渐窄渐淡的带：
       · 长度用相似三角形算：影长 = 实体高度 × 水平距离 / 灯高。
         灯越低、实体越高，影子越长 —— 这个关系是真实的，所以玩家
         不需要懂公式也能感觉到"贴地的东西影子短、高个的东西影子长"。
       · 分三段画，每段亮度系数递减：远端不是被切掉的，是淡出的，
         不会出现一条生硬的阴影边界。
       · 乘性混合（mode 3），和 shadowDisc 一致：亮地上明显、本来就
         没光的角落里自动消失，不会糊出一块灰饼。 */
  function castShadow(x, y, r, height, strength) {
    var Ls = G.Lights;
    if (!Ls || !Ls.enabled || !Ls.playerLight) return;
    var lamp = Ls.playerLight();
    if (!lamp) return;

    var dx = x - lamp.x, dy = y - lamp.y;
    var d2 = dx * dx + dy * dy;
    if (d2 < 9) return;                    // 光源就在脚底，方向没有定义
    var d = Math.sqrt(d2);
    var lz = lamp.z > 6 ? lamp.z : 6;
    var len = height * d / lz;
    if (len > SHADOW_MAX) len = SHADOW_MAX;
    if (len < 4) return;                   // 太短就当接触阴影，交给 shadowDisc

    var ux = dx / d, uy = dy / d;
    var px = -uy, py = ux;                 // 垂直于影子方向
    var z = 0.4;
    var segs = 3;
    var baseHalf = r * 0.92;
    var s = strength === undefined ? 0.5 : strength;

    for (var i = 0; i < segs; i++) {
      var t0 = i / segs, t1 = (i + 1) / segs;
      var w0 = baseHalf * (1 - t0 * 0.55);
      var w1 = baseHalf * (1 - t1 * 0.55);
      var a0x = x + ux * len * t0, a0y = y + uy * len * t0;
      var a1x = x + ux * len * t1, a1y = y + uy * len * t1;

      cpX[0] = a0x + px * w0; cpY[0] = a0y + py * w0; cpZ[0] = z;
      cpX[1] = a0x - px * w0; cpY[1] = a0y - py * w0; cpZ[1] = z;
      cpX[2] = a1x - px * w1; cpY[2] = a1y - py * w1; cpZ[2] = z;
      cpX[3] = a1x + px * w1; cpY[3] = a1y + py * w1; cpZ[3] = z;

      _color = 0;
      _alpha = 1 - s * (1 - t0 * 0.62);    // 近端最暗，远端淡出
      _mode = 3;
      polygon(4);
      statQuads++;
    }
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

  function drawPlayer(p, time) {
    var yaw = Math.atan2(p.dirY, p.dirX);
    // 量化到 8 方向，保持像素角色的"朝向硬边"
    yaw = Math.round(yaw / (Math.PI / 4)) * (Math.PI / 4);

    var base = p.hurtFlash > 0 ? [250, 168, 156] : [176, 192, 218];
    var dark = p.hurtFlash > 0 ? [178, 92, 88] : [96, 116, 150];
    var skin = p.hurtFlash > 0 ? [252, 190, 178] : [206, 186, 168];
    var blink = p.invuln > 0 && Math.floor(time * 22) % 2 === 0;
    if (blink) { base = [128, 152, 186]; dark = [74, 90, 120]; skin = [156, 142, 132]; }

    /* 只画接触影：提灯就提在玩家自己身上（光源与圆柱同轴），
       按这个几何算出来的长影长度是 0 —— 真算一遍也只是被 d<3 挡掉。
       玩家的轮廓交给提灯本身去打亮，影子交给周围的东西去投。 */
    shadowDisc(p.x, p.y, p.r * 1.15, 0.38);

    var moving = p.vx * p.vx + p.vy * p.vy > 1;
    var stride = moving ? Math.sin(p.walkPhase) : 0;
    var bob = Math.abs(stride) * 1.2;

    // 两只脚交替前后摆动，抬脚时腿仍连接到髋部，站立时归零。
    for (var side = -1; side <= 1; side += 2) {
      var step = stride * side, lift = Math.max(0, step) * 2;
      localBox(p.x, p.y, yaw, step * 3 + 1, side * 5, lift, 9, 6, 4,
        dark[0] * 0.62, dark[1] * 0.62, dark[2] * 0.68, 1.05);
      localBox(p.x, p.y, yaw, step * 1.5, side * 5, 3 + lift, 6, 5, 7 + bob - lift,
        dark[0] * 0.90, dark[1] * 0.90, dark[2] * 0.95, 1.05);
    }

    // 披风先放在身后，身体和腰带压住它的前缘
    localBox(p.x, p.y, yaw, -8, 0, 9 + bob, 5, 17, 15, 176, 78, 62, 1.02);
    box(p.x, p.y, 9 + bob, 13, 18, 15, yaw, base[0], base[1], base[2], 1.08);
    box(p.x, p.y, 19 + bob, 14, 19, 2.4, yaw, dark[0] * 0.82, dark[1] * 0.82, dark[2] * 0.86, 1.06);

    // 两侧肩甲和胸前护片让人物在斜视角下有明确的上半身轮廓
    localBox(p.x, p.y, yaw, 0, 9.4, 20 + bob, 8, 6, 4.5, base[0] * 0.82, base[1] * 0.84, base[2] * 0.90, 1.12);
    localBox(p.x, p.y, yaw, 0, -9.4, 20 + bob, 8, 6, 4.5, base[0] * 0.82, base[1] * 0.84, base[2] * 0.90, 1.12);
    localBox(p.x, p.y, yaw, 6.1, 0, 14 + bob, 2.4, 10, 7.5, base[0] * 1.08, base[1] * 1.06, base[2] * 1.04, 1.18);

    // 头部：肤色块、帽檐和帽顶分层，避免头身粘成一块
    box(p.x, p.y, 23 + bob, 12, 12, 10, yaw, skin[0], skin[1], skin[2], 1.06);
    box(p.x, p.y, 32 + bob, 13, 13, 3, yaw, dark[0], dark[1], dark[2], 1.12);
    box(p.x - Math.cos(yaw) * 1.5, p.y - Math.sin(yaw) * 1.5, 35 + bob, 9, 10, 3, yaw,
      dark[0] * 0.78, dark[1] * 0.78, dark[2] * 0.82, 1.08);

    // 眼睛与面部暗片：小尺寸仍保留朝向信息
    localBox(p.x, p.y, yaw, 6.4, 3.2, 26 + bob, 1.6, 2.4, 2.4, 26, 32, 46, 1);
    localBox(p.x, p.y, yaw, 6.4, -3.2, 26 + bob, 1.6, 2.4, 2.4, 26, 32, 46, 1);
    localBox(p.x, p.y, yaw, 1, -10, 14 + bob, 5, 4, 7, dark[0], dark[1], dark[2], 1.05);

    // 剑：攻击时挥动；护手、握柄和刀身分开，挥砍时轮廓更像武器
    var swingA;
    if (p.attacking > 0) {
      var t = 1 - p.attacking / 0.19;
      swingA = -1.25 + t * 2.4;
    } else {
      swingA = -0.55;
    }
    var swordYaw = yaw + swingA;
    var hand = localToWorld(p.x, p.y, yaw, 3, 10);
    localBox(p.x, p.y, yaw, 1, 10, 14 + bob, 5, 4, 7, dark[0], dark[1], dark[2], 1.05);
    // 所有武器部件都绕握持点旋转；朝向和挥砍相位变化时剑不会脱手。
    localBox(hand.x, hand.y, swordYaw, 0, 0, 14 + bob, 6, 3, 3, 104, 72, 48, 1.04);
    localBox(hand.x, hand.y, swordYaw, 4, 0, 14 + bob, 2, 9, 3, 196, 168, 120, 1.10);
    localBox(hand.x, hand.y, swordYaw, 14, 0, 14 + bob, 18, 3, 3, 218, 232, 246, 1.08);
    var tip = localToWorld(hand.x, hand.y, swordYaw, 25, 0);
    octahedron(tip.x, tip.y, 15.5 + bob, Math.abs(Math.cos(swordYaw)) * 2 + 1,
      Math.abs(Math.sin(swordYaw)) * 2 + 1, 1.5, 232, 240, 248);
    box(hand.x, hand.y, 13 + bob, 5, 5, 5, yaw, 196, 168, 120, 1.05);
  }

  /* ---------------- 实体：敌人 ---------------- */
  function drawEnemy(e, time) {
    var wob = e.state === 'chase' ? Math.abs(Math.sin(e.wobble * 2.2)) : Math.sin(e.wobble) * 0.4;
    var hurt = e.hurtFlash > 0;
    var headZ = 20;   // 头顶高度，血条据此贴身跟随（各分支自行覆盖）

    /* 高度分型决定影长：软泥贴地、爬虫更矮、悬浮的射手最高。
       玩家因此能从"影子比身体先到"的长短上读出击来的是哪一种。 */
    var shadowH = e.type === 'slime' ? 22 : (e.type === 'crawler' ? 16 : 32);
    castShadow(e.x, e.y, e.r * 1.0, shadowH, 0.42);
    shadowDisc(e.x, e.y, e.r * 1.05, 0.34);

    if (e.type === 'slime') {
      var sq = 1 + wob * 0.16;
      var h = 20 / sq;
      var c1 = hurt ? [255, 220, 210] : [116, 204, 132];
      var c2 = hurt ? [220, 170, 160] : [86, 168, 104];
      var widen = e.r * 1.9 * sq;
      var slimeYaw = e.faceYaw || 0, radius = widen * 0.5;
      // 下宽上窄的八棱轮廓，挤压动画同时影响宽和高。
      octagonal(e.x, e.y, 0, radius, radius, h * 0.38, 0.90, 1, slimeYaw,
        c2[0], c2[1], c2[2], false);
      octagonal(e.x, e.y, h * 0.38, radius, radius, h * 0.62, 1, 0.42, slimeYaw,
        c1[0], c1[1], c1[2], true);
      // 眼睛贴在斜面外，随 AI 朝向一起转，避免藏进身体。
      localBox(e.x, e.y, slimeYaw, radius * 0.68, -3.5, h * 0.61,
        3, 2.8, 3.5, 24, 40, 30, 1);
      localBox(e.x, e.y, slimeYaw, radius * 0.68, 3.5, h * 0.61,
        3, 2.8, 3.5, 24, 40, 30, 1);
      localBox(e.x, e.y, slimeYaw, radius * 0.86, 0, h * 0.41,
        2, 3.5, 1.6, 42, 74, 46, 1);
      headZ = h;
    } else if (e.type === 'crawler') {
      var cA = hurt ? [255, 220, 200] : [206, 152, 72];
      var cB = hurt ? [220, 180, 160] : [150, 100, 44];
      var lift = Math.sin(e.wobble * 6) * 2;
      var bodyYaw = e.faceYaw || 0;
      box(e.x, e.y, 4, 20, 13, 6, bodyYaw, cB[0], cB[1], cB[2], 1.1);
      octagonal(e.x, e.y, 8, 11, 7.8, 6 + lift, 1, 0.65, bodyYaw,
        cA[0], cA[1], cA[2], true);
      localBox(e.x, e.y, bodyYaw, -6, 0, 10 + lift, 2.4, 11, 2,
        cB[0] * 0.7, cB[1] * 0.7, cB[2] * 0.7, 1.04);
      // 每侧三条节肢，根部、膝部和足端都在同一个局部坐标系。
      for (var i = -1; i <= 1; i += 2) {
        for (var j = -1; j <= 1; j++) {
          var ph = Math.sin(e.wobble * 6 + j * 1.7 + i) * 2;
          localBar(e.x, e.y, bodyYaw, j * 5, i * 5, j * 6 + ph, i * 11,
            4, 2.4, 2.8, cB[0], cB[1], cB[2]);
          localBox(e.x, e.y, bodyYaw, j * 6 + ph, i * 11, 0.5 + Math.max(0, ph),
            2.4, 2.4, 5.5 - Math.max(0, ph), cB[0] * 0.72, cB[1] * 0.72, cB[2] * 0.72, 1);
        }
      }
      // 头、前颚与身体共同旋转。
      localBox(e.x, e.y, bodyYaw, 9, 0, 6 + lift, 8, 9, 7,
        cA[0] * 0.9, cA[1] * 0.9, cA[2] * 0.95, 1.12);
      for (var jaw = -1; jaw <= 1; jaw += 2) {
        localBar(e.x, e.y, bodyYaw, 11, jaw * 3.2, 16, jaw * 2,
          7 + lift, 2.2, 2.4, cB[0] * 0.62, cB[1] * 0.62, cB[2] * 0.62);
        localBox(e.x, e.y, bodyYaw, 12.8, jaw * 2.6, 10 + lift,
          1.8, 2, 2, 32, 24, 16, 1);
      }
      headZ = 14 + lift;
    } else {
      // shooter：悬浮八面体
      var float = 16 + Math.sin(e.wobble * 1.7) * 3;
      var cc = hurt ? [255, 240, 220] : [150, 132, 226];
      octahedron(e.x, e.y, float, e.r * 1.15, e.r * 1.15, e.r * 1.55, cc[0], cc[1], cc[2]);
      // 四片短翼给悬浮敌人增加横向识别轮廓，仍然保持低模几何
      box(e.x + e.r * 0.92, e.y, float, 7, 3, 3, 0, cc[0] * 0.68, cc[1] * 0.68, cc[2] * 0.72, 1.06);
      box(e.x - e.r * 0.92, e.y, float, 7, 3, 3, 0, cc[0] * 0.68, cc[1] * 0.68, cc[2] * 0.72, 1.06);
      box(e.x, e.y + e.r * 0.92, float, 3, 7, 3, 0, cc[0] * 0.76, cc[1] * 0.76, cc[2] * 0.80, 1.06);
      box(e.x, e.y - e.r * 0.92, float, 3, 7, 3, 0, cc[0] * 0.76, cc[1] * 0.76, cc[2] * 0.80, 1.06);
      emissive(true);
      box(e.x, e.y, float - 2.5, 5, 5, 5, e.wobble * 2, 240, 236, 255, 1.1);
      emissive(false);
      headZ = float + e.r * 1.55;
    }

    // 血条：贴在敌人头顶正上方。
    // 旧的写法把它往 -y 推了 (r+12) 再抬到 WALL_H*0.75，斜视角下会投影到很远的屏幕上方，
    // 读起来像"浮在墙上的红线"。这里 y 偏移压到半个条宽内，高度跟着 headZ 走。
    if (e.hp < e.maxHp) {
      var w = e.r * 2.4;
      var ratio = G.clamp(e.hp / e.maxHp, 0, 1);
      // 新增背甲后，爬行者的可见体块更高，血条再抬两格避免贴进头部轮廓。
      var bz = headZ + 10;
      flatQuad(e.x - w / 2, e.y - 2.8, e.x + w / 2, e.y + 2.8, bz, 20, 16, 22);
      flatQuad(e.x - w / 2, e.y - 2.8, e.x - w / 2 + w * ratio, e.y + 2.8, bz + 0.4, 226, 94, 78);
    }
  }

  /* ---------------- 子弹 / 拾取 / 传送门 ---------------- */
  function drawBullet(b) {
    var col = [186, 166, 255];
    /* 会发光的弹丸一律自发光：光源就落在它自己身上（见 lights.js 里那盏
       跟着子弹走的灯），不豁免的话，法线朝外的面全都背着光源，
       整颗弹丸会被自己算成黑的。 */
    emissive(true);
    octahedron(b.x, b.y, 13, 4, 4, 5, col[0], col[1], col[2]);
    emissive(false);
    shadowDisc(b.x, b.y, 5, 0.2);
  }

  function drawPickup(it, time) {
    var bob = Math.sin(it.bob) * 2.2;
    // 拾取物自己发光（它们也各带一盏小灯，见 lights.js）：金币和心在
    // 没有火把的角落里也得看得见，那正是玩家要过去捡的东西。
    emissive(true);
    if (it.type === 'coin') {
      shadowDisc(it.x, it.y, 7, 0.22);
      // 金币：扁平方块（像素风惯例），任意 yaw 下都保有可辨识面积。
      // 旧写法 sx=2.6 把硬币侧立，转到侧面就退化成一根竖线。
      box(it.x, it.y, 5 + bob, 10, 10, 4, it.bob * 1.6, 246, 200, 96, 1.2);
    } else {
      shadowDisc(it.x, it.y, 7, 0.2);
      // 心：下半部方块 + 上方左右两个凸肩，斜视角下轮廓读成一颗心
      box(it.x, it.y + 1, 3 + bob, 11, 8, 8, 0, 224, 76, 90, 1.14);
      box(it.x - 3, it.y - 3, 9 + bob, 5, 5, 5, 0, 236, 92, 104, 1.16);
      box(it.x + 3, it.y - 3, 9 + bob, 5, 5, 5, 0, 236, 92, 104, 1.16);
    }
    emissive(false);
  }

  function drawPortal(world, time, active) {
    var p = world.portal;
    var pulse = Math.sin(time * 2.4) * 0.5 + 0.5;

    // 地面光晕
    var r = 34 + pulse * 5;
    var glowR = active ? 90 : 52;
    var glowG = active ? 220 : 150;
    var glowB = active ? 200 : 190;
    flatQuad(p.x - r, p.y - r, p.x + r, p.y + r, 0.3, glowR * 0.4, glowG * 0.5, glowB * 0.5, 0.5, 2);

    // 光柱：上小下大的四棱台
    var top = 46 + pulse * 6;
    var bw = active ? 26 : 20;
    var tw = active ? 14 : 12;
    var cr = active ? 70 : 46, cg = active ? 210 : 92, cb = active ? 196 : 120;
    var a = active ? 0.36 : 0.16;

    face(0, 1, 0, cr, cg, cb,
      p.x - bw, p.y + bw, 0, p.x + bw, p.y + bw, 0, p.x + tw, p.y + tw, top, p.x - tw, p.y + tw, top, a, 2);
    face(0, -1, 0, cr, cg, cb,
      p.x + bw, p.y - bw, 0, p.x - bw, p.y - bw, 0, p.x - tw, p.y - tw, top, p.x + tw, p.y - tw, top, a, 2);
    face(1, 0, 0, cr, cg, cb,
      p.x + bw, p.y - bw, 0, p.x + bw, p.y + bw, 0, p.x + tw, p.y + tw, top, p.x + tw, p.y - tw, top, a, 2);
    face(-1, 0, 0, cr, cg, cb,
      p.x - bw, p.y + bw, 0, p.x - bw, p.y - bw, 0, p.x - tw, p.y - tw, top, p.x - tw, p.y + tw, top, a, 2);

    // 顶部小方块，标识"可进入"
    if (active) {
      emissive(true);
      box(p.x, p.y, top + 2 + Math.sin(time * 3) * 3, 9, 9, 9, time * 1.4, 140, 246, 226, 1.2);
      emissive(false);
    }
  }

  /* ---------------- 火把 ---------------- */
  /* 冷蓝地牢 + 暖橙火光，是恐怖题材最省的氛围组合。
     火焰用几个方块拼接（像素风的火就该是有棱角的），光晕用加法混合的四边形，
     地面再补一块暖色光斑，让火光"照到地上"而不只是浮在墙上。
     拆成 glow / flame 两步绘制，让火焰能压在角色之上、光晕留在角色之下。 */
  /* 火苗抖动。公式在 lights.js 里：那里还管着同一支火把的光照强度，
     两处必须是同一条曲线、同一个相位，否则火苗在跳、地上的光斑不跳，
     一眼就看出来光是贴上去的。 */
  function torchFlick(i, time) {
    return G.Lights ? G.Lights.flicker(torchSeed[i], time) : 0;
  }

  function drawTorchGlow(time) {
    var zBase = WALL_H * 0.52;
    for (var i = 0; i < torchCount; i++) {
      var x = torchX[i], y = torchY[i];
      var flick = torchFlick(i, time);

      // 支架：斜插在墙上的深色木柄
      box(x, y + 3, zBase - 9, 3, 7, 12, 0, 62, 44, 34, 1.1);

      // 光晕：多层同心广告牌做阶梯衰减。
      // 单层大面片在加法混合下只会得到一块硬边橙色矩形，读起来像贴纸；
      // 拆成由外到内递亮的几层，边缘自然变暗，才是像素风该有的软光。
      var pulse = 1 + flick * 0.12;
      billboardQuad(x, y + 4, zBase + 6, 30 * pulse, 74, 38, 14, 0.085, 2);
      billboardQuad(x, y + 4, zBase + 6, 21 * pulse, 96, 50, 18, 0.11, 2);
      billboardQuad(x, y + 4, zBase + 6, 13 * pulse, 128, 74, 28, 0.15, 2);
      billboardQuad(x, y + 4, zBase + 6, 7 * pulse, 172, 116, 54, 0.20, 2);

      /* 地面光斑这一块删掉了：它原来是"照到地上了"的替身，现在墙脚那块地
         是真被这团火照亮的（见 lights.js），再贴一块加法方片就是双重曝光。 */
    }
  }

  function drawTorchFlame(time) {
    var zBase = WALL_H * 0.52;
    emissive(true);   // 火苗自己会亮，不能被光照再乘一遍
    for (var i = 0; i < torchCount; i++) {
      var x = torchX[i], y = torchY[i];
      var flick = torchFlick(i, time);
      // 火焰：三层方块，越往上越亮越小，抖动幅度递增
      box(x, y + 1.5, zBase + 2 + flick * 2.2, 6.5, 6.5, 7, 0.0, 168, 82, 40, 1.1);
      box(x, y + 1.5, zBase + 7 + flick * 2.8, 4.6, 4.6, 6, 0.0, 244, 168, 62, 1.2);
      box(x, y + 1.5, zBase + 11.5 + flick * 3.4, 2.6, 2.6, 4, 0.0, 252, 232, 168, 1.2);
    }
    emissive(false);
  }

  /* ---------------- 剧情交互标记 ----------------
     漂浮的发光符文：告诉玩家"这里能按 E"，而不必去翻剧本。
     三个同心加法广告牌做软光晕 + 一个绕 Z 转 45° 的实体方块做本体 ——
     只有光晕的话，站在亮地砖上会看不见。
     z-buffer 会照常遮挡它们，所以墙后的标记不会提前剧透。 */
  function drawStoryMarkers(game) {
    if (!G.Story || !G.Story.markers) return;
    var list = G.Story.markers(game);
    if (!list.length) return;

    var time = game.time;
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      var bob = Math.sin(time * 1.8 + i * 1.3) * 3;
      var z = 30 + bob;
      var k = m.near ? 1.36 : 1;             // 进入交互半径后变大变亮
      var pulse = 0.82 + Math.sin(time * 2.7 + i) * 0.18;

      billboardQuad(m.x, m.y, z, 27 * k * pulse, 58, 46, 128, 0.07, 2);
      billboardQuad(m.x, m.y, z, 17 * k * pulse, 96, 78, 190, 0.10, 2);
      billboardQuad(m.x, m.y, z, 9 * k, 170, 152, 252, 0.16, 2);

      // 保持饱和的紫罗兰：亮度交给加法光晕去堆，本体太浅会读成一张白纸片
      var cr = m.near ? 198 : 150, cg = m.near ? 168 : 124, cb = 255;
      emissive(true);   // 符文自己发光，同时它自己就是光源（见 lights.js）
      box(m.x, m.y, z - 4.5, 7 * k, 7 * k, 9 * k, Math.PI * 0.25, cr, cg, cb, 1.26);
      emissive(false);
      // 触碰型（走过去就触发）用血色调，跟"要按键"的符文区分开
      if (m.kind === 'touch') {
        billboardQuad(m.x, m.y, z + 1, 13 * k * pulse, 190, 60, 54, 0.09, 2);
      }
    }
  }

  /* ---------------- 粒子 ---------------- */
  function drawParticles(items) {
    for (var i = 0; i < items.length; i++) {
      var p = items[i];
      var z = p.z === undefined ? 12 : p.z;
      var dx = p.x - eyeX, dy = p.y - eyeY, dz = z - eyeZ;
      var vz = dx * fX + dy * fY + dz * fZ;
      if (vz < NEAR) continue;
      var vx = dx * rX + dy * rY + dz * rZ;
      var vy = dx * uX + dy * uY + dz * uZ;
      var sxx = (HW + vx / vz * FSCALE) | 0;
      var syy = (HH - vy / vz * FSCALE) | 0;
      if (sxx < 0 || sxx >= SW || syy < 0 || syy >= SH) continue;
      var idx = syy * SW + sxx;
      var a = G.clamp(p.life / p.max, 0, 1);
      if (a <= 0.02) continue;
      var c = pack(p.r * a, p.g * a, p.b * a);
      // 加法叠色，做出像素光点
      var d = pxBuf[idx];
      pxBuf[idx] = pack((d & 255) + (c & 255), ((d >>> 8) & 255) + ((c >>> 8) & 255), ((d >>> 16) & 255) + ((c >>> 16) & 255));
    }
  }

  /* ---------------- 道具（手工地图的家具） ----------------
     手工地图之所以看起来"有人住过"，靠的就是这些东西。
     每个 kind 只是几个 box 的堆叠 —— 没有模型文件，也没有美术资源，
     形状写在代码里，颜色从地图数据来。

     尺寸基准：玩家本体约 35 单位高（drawPlayer），墙高 WALL_H = 46。
     所以"齐腰"约 20，"齐胸"约 30，"比人高"约 44。
     -------------------------------------------------- */
  var T = G.TILE;

  var PROP_KINDS = {
    //         宽/深是格宽的倍数   高    基色              顶面提亮  固体
    crate:  { fw: 0.80, fd: 0.80, h: 18, r: 118, g: 84,  b: 48,  top: 1.16 },
    barrel: { fw: 0.66, fd: 0.66, h: 22, r: 96,  g: 72,  b: 52,  top: 1.14 },
    desk:   { fw: 0.92, fd: 0.60, h: 20, r: 92,  g: 66,  b: 44,  top: 1.24 },
    shelf:  { fw: 0.94, fd: 0.42, h: 42, r: 74,  g: 56,  b: 42,  top: 1.10 },
    pillar: { fw: 0.62, fd: 0.62, h: 50, r: 128, g: 132, b: 142, top: 1.08 },
    altar:  { fw: 0.84, fd: 0.84, h: 18, r: 116, g: 108, b: 116, top: 1.20 },
    stele:  { fw: 0.56, fd: 0.56, h: 46, r: 118, g: 124, b: 134, top: 1.12 },
    door:   { fw: 0.98, fd: 0.26, h: 42, r: 104, g: 72,  b: 48,  top: 1.08 },
    lamp:   { fw: 0.26, fd: 0.26, h: 36, r: 84,  g: 80,  b: 78,  top: 1.06 },
    rubble: { fw: 0.70, fd: 0.70, h: 10, r: 88,  g: 86,  b: 90,  top: 1.12 }
  };

  /* 每个道具实例的尺寸解析：地图给的 tw/th 是"占几格"，
     kind 的 fw/fd 是"在这个格子里占多少"。
     这样作者只要写 tw:2 就能把书架拉长，不必去算像素。 */
  function propSize(p) {
    var k = PROP_KINDS[p.kind] || PROP_KINDS.crate;
    return {
      k: k,
      sx: p.tw * T * k.fw,
      sy: p.th * T * k.fd,
      h: p.h === undefined ? k.h : p.h,
      cr: p.color ? p.color[0] : k.r,
      cg: p.color ? p.color[1] : k.g,
      cb: p.color ? p.color[2] : k.b,
      top: k.top
    };
  }

  /* ---------------- 静态光源表 ----------------
     给 lights.js 收集这一层有哪些固定的光。放在渲染器里而不是光照模块里，
     是因为"哪面墙挂火把、灯头在多高"是几何知识，本来就是这一层的事；
     光照模块只管"这些光怎么传、怎么被墙挡"。

     只收静态的。跟着玩家走的东西（提灯、子弹、符文）由 lights.js 每帧自己推。 */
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
          r: 1.00, g: 0.58, b: 0.26 });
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
            R: 250, k: 1.05, ph: 0.5, r: 1.00, g: 0.76, b: 0.42 });
        } else if (p.kind === 'stele') {
          // 碑面上那道刻痕是加法广告牌，自己会亮 —— 给它一点冷白
          out.push({ x: p.x, y: p.y, z: PROP_KINDS.stele.h * 0.62,
            R: 150, k: 0.45, ph: 0.25, r: 0.62, g: 0.88, b: 0.92 });
        }
      }
    }
    return out;
  }

  function drawProp(p, time) {
    var s = propSize(p);
    var open = p.kind === 'door' && p.solidNow === false;
    var i, lx, ly;

    /* 贴地阴影：有高度的东西不给影子就会"浮"在地砖上。
       书架和祭坛这类高家具也吃提灯的长影 —— 玩家举着灯走过一排柜子时，
       影子会在墙上扫过去，那一下比任何贴图都更能说明"这里的空间是真的"。 */
    if (!open && s.h > 6) {
      var pr = Math.max(s.sx, s.sy) * 0.5;
      castShadow(p.x, p.y, pr, s.h, 0.34);
      shadowDisc(p.x, p.y, pr, 0.3);
    }

    switch (p.kind) {
      case 'desk': {
        var deskYaw = p.rot || 0;
        // 桌下留空，围板与腿连接；碰撞范围仍由地图数据控制。
        box(p.x, p.y, s.h * 0.70, s.sx * 0.88, s.sy * 0.86, s.h * 0.30, deskYaw,
          s.cr * 0.86, s.cg * 0.86, s.cb * 0.9, 1.02);
        box(p.x, p.y, s.h, s.sx * 1.04, s.sy * 1.06, 3, deskYaw, s.cr, s.cg, s.cb, 1.14);
        localBox(p.x, p.y, deskYaw, 0, s.sy * 0.44, s.h * 0.77, s.sx * 0.45, 1.2, s.h * 0.18,
          s.cr * 1.1, s.cg * 1.1, s.cb, 1.04);
        localBox(p.x, p.y, deskYaw, 0, s.sy * 0.49, s.h * 0.82, 4, 2, 1.5, 164, 136, 82, 1);
        for (var dx = -1; dx <= 1; dx += 2) {
          for (var dy = -1; dy <= 1; dy += 2) {
            localBox(p.x, p.y, deskYaw, dx * s.sx * 0.38, dy * s.sy * 0.30, 0,
              3.2, 3.2, s.h, s.cr * 0.72, s.cg * 0.72, s.cb * 0.76, 1.04);
          }
        }
        // 桌上的旧书以实体厚度和书脊区分纸张、木面。
        localBox(p.x, p.y, deskYaw, -s.sx * 0.18, 0, s.h + 3, 10, 9, 2.5, 70, 88, 86, 1.08);
        localBox(p.x, p.y, deskYaw, -s.sx * 0.18 + 0.6, 0, s.h + 5.5, 8, 7, 0.8, 194, 176, 134, 1);
        break;
      }
      case 'shelf': {
        var shelfYaw = p.rot || 0;
        // 薄背板、侧板和三层搁板，前方开口能看见书脊与空隙。
        localBox(p.x, p.y, shelfYaw, 0, -s.sy * 0.42, 0, s.sx, s.sy * 0.16, s.h,
          s.cr * 0.65, s.cg * 0.65, s.cb * 0.68, 1.04);
        for (i = -1; i <= 1; i += 2) {
          localBox(p.x, p.y, shelfYaw, i * s.sx * 0.45, 0, 0, s.sx * 0.1, s.sy, s.h + 2,
            s.cr, s.cg, s.cb, 1.1);
        }
        for (i = 0; i <= 3; i++) {
          var shelfZ = s.h * i / 3;
          box(p.x, p.y, shelfZ, s.sx, s.sy, 2, shelfYaw, s.cr, s.cg, s.cb, 1.12);
          if (i === 3) continue;
          for (var book = 0; book < 4; book++) {
            var bookTone = G.hash2(Math.round(p.x) + book, Math.round(p.y) + i, 91);
            localBox(p.x, p.y, shelfYaw, (book - 1.5) * s.sx * 0.19, 0.4, shelfZ + 2,
              s.sx * 0.14, s.sy * 0.62, s.h * (0.19 + bookTone * 0.07),
              76 + bookTone * 54, 68 + (1 - bookTone) * 28, 52 + (book % 2) * 38, 1.08);
          }
        }
        break;
      }
      case 'pillar': {
        var pillarYaw = p.rot || 0;
        octagonal(p.x, p.y, 4, s.sx * 0.5, s.sy * 0.5, s.h - 8, 1, 0.86, pillarYaw,
          s.cr, s.cg, s.cb, false);
        octagonal(p.x, p.y, 0, s.sx * 0.62, s.sy * 0.62, 5, 1, 0.92, pillarYaw,
          s.cr * 0.9, s.cg * 0.9, s.cb * 0.94, true);
        octagonal(p.x, p.y, s.h - 4, s.sx * 0.62, s.sy * 0.62, 5, 0.85, 1, pillarYaw,
          s.cr, s.cg, s.cb, true);
        break;
      }
      case 'altar': {
        var altarYaw = p.rot || 0;
        box(p.x, p.y, 0, s.sx, s.sy, s.h, altarYaw, s.cr, s.cg, s.cb, s.top);
        box(p.x, p.y, s.h, s.sx * 0.72, s.sy * 0.72, s.h * 0.6, altarYaw,
          s.cr * 1.08, s.cg * 1.04, s.cb * 1.08, 1.22);
        // 石碗的低底与四边围口留出凹槽，俯视时能看见碗内。
        var bowlZ = s.h * 1.6, bowlX = s.sx * 0.34, bowlY = s.sy * 0.34;
        box(p.x, p.y, bowlZ, bowlX, bowlY, 0.8, altarYaw,
          s.cr * 0.42, s.cg * 0.44, s.cb * 0.48, 1);
        for (i = -1; i <= 1; i += 2) {
          localBox(p.x, p.y, altarYaw, i * bowlX * 0.5, 0, bowlZ,
            2, bowlY + 2, 3.5, s.cr * 0.86, s.cg * 0.86, s.cb * 0.9, 1.1);
          localBox(p.x, p.y, altarYaw, 0, i * bowlY * 0.5, bowlZ,
            bowlX, 2, 3.5, s.cr * 0.86, s.cg * 0.86, s.cb * 0.9, 1.1);
        }
        break;
      }
      case 'stele': {
        var steleYaw = p.rot || 0.785398;
        box(p.x, p.y, 0, s.sx, s.sy, s.h, steleYaw, s.cr, s.cg, s.cb, s.top);
        // 碑身上窄下宽，顶部有冠石，轮廓更接近纪念碑而不是长方柱
        box(p.x, p.y, 5, s.sx * 1.16, s.sy * 1.16, 4, steleYaw,
          s.cr * 0.82, s.cg * 0.82, s.cb * 0.86, 1.08);
        box(p.x, p.y, s.h - 4, s.sx * 1.18, s.sy * 1.18, 5, steleYaw,
          s.cr * 1.1, s.cg * 1.08, s.cb * 1.12, 1.24);
        box(p.x, p.y, s.h, s.sx * 0.8, s.sy * 0.8, 6, steleYaw,
          s.cr * 1.1, s.cg * 1.08, s.cb * 1.12, 1.24);
        // 碑面上的刻痕：加法广告牌，和剧情符文同一套语言
        var pulse = 0.7 + Math.sin(time * 1.3) * 0.3;
        billboardQuad(p.x, p.y, s.h * 0.62, 11, 118, 176, 168, 0.05 * pulse, 2);
        billboardQuad(p.x, p.y, s.h * 0.62, 6, 168, 216, 208, 0.09 * pulse, 2);
        break;
      }
      case 'door': {
        // 门框永远在：开着的门只剩下框，玩家一眼就知道"这里是通道"
        var fw = T * 0.09;
        box(p.x - s.sx * 0.5 + fw * 0.5, p.y, 0, fw, s.sy * 1.4, s.h + 5, p.rot,
          s.cr * 0.8, s.cg * 0.8, s.cb * 0.86, 1.08);
        box(p.x + s.sx * 0.5 - fw * 0.5, p.y, 0, fw, s.sy * 1.4, s.h + 5, p.rot,
          s.cr * 0.8, s.cg * 0.8, s.cb * 0.86, 1.08);
        if (!open) {
          box(p.x, p.y, 1, s.sx * 0.94, s.sy * 0.5, s.h, p.rot, s.cr, s.cg, s.cb, s.top);
          // 门把手：一个亮点就够，像素尺寸下多了会糊
          var hx = p.x + Math.cos(p.rot || 0) * s.sx * 0.34;
          box(hx, p.y, s.h * 0.5, 3, 3, 3, p.rot, 214, 186, 120, 1.1);
        }
        break;
      }
      case 'barrel': {
        var barrelYaw = p.rot || 0.3927;
        // 中段鼓起，两端收拢；环箍紧贴桶板而非悬在桶外。
        octagonal(p.x, p.y, 0, s.sx * 0.54, s.sy * 0.54, s.h * 0.5,
          0.86, 1, barrelYaw, s.cr, s.cg, s.cb, false);
        octagonal(p.x, p.y, s.h * 0.5, s.sx * 0.54, s.sy * 0.54, s.h * 0.5,
          1, 0.86, barrelYaw, s.cr, s.cg, s.cb, true);
        for (var bi = 1; bi <= 3; bi++) {
          var hoop = bi === 2 ? 1.025 : 0.965;
          octagonal(p.x, p.y, s.h * (bi / 4) - 1, s.sx * 0.54, s.sy * 0.54, 2,
            hoop, hoop, barrelYaw, s.cr * 0.52, s.cg * 0.52, s.cb * 0.56, true);
        }
        octagonal(p.x, p.y, s.h, s.sx * 0.46, s.sy * 0.46, 1.2,
          1, 0.94, barrelYaw, s.cr * 1.16, s.cg * 1.14, s.cb * 1.18, true);
        break;
      }
      case 'rubble': {
        for (i = 0; i < 3; i++) {
          var a = G.hash2(Math.round(p.x), Math.round(p.y), 300 + i) * 6.283;
          lx = Math.cos(a) * s.sx * 0.3;
          ly = Math.sin(a) * s.sy * 0.3;
          var hh = s.h * (0.5 + G.hash2(Math.round(p.x), i, 311) * 0.8);
          box(p.x + lx, p.y + ly, 0, s.sx * 0.42, s.sy * 0.42, hh, a,
            s.cr, s.cg, s.cb, s.top);
        }
        break;
      }
      case 'lamp': {
        box(p.x, p.y, 0, s.sx * 1.5, s.sy * 1.5, 4, 0, s.cr * 0.8, s.cg * 0.8, s.cb * 0.84, 1.1);
        box(p.x, p.y, 4, s.sx * 0.6, s.sy * 0.6, s.h, 0, s.cr, s.cg, s.cb, s.top);
        // 灯头是光源本身（emitters 在灯头中心放了一盏），自发光
        emissive(true);
        box(p.x, p.y, s.h + 4, s.sx * 1.1, s.sy * 1.1, 10, 0, 236, 206, 150, 1.2);
        emissive(false);
        if (p.lit !== false) {
          // 灯自带的暖光：先画光晕再画灯头，底色才压得住
          billboardQuad(p.x, p.y, s.h + 9, 46, 168, 118, 52, 0.14 + Math.sin(time * 2.1) * 0.02, 2);
          billboardQuad(p.x, p.y, s.h + 9, 24, 236, 196, 128, 0.20, 2);
        }
        break;
      }
      default: {
        var crateYaw = p.rot || 0;
        box(p.x, p.y, 0, s.sx, s.sy, s.h, crateYaw, s.cr, s.cg, s.cb, s.top);
        // 木箱：横箍 + 交叉斜撑。斜撑只加两条薄盒，像素尺寸下能稳定读成木框。
        if (p.kind === 'crate' && s.h >= 12) {
          box(p.x, p.y, s.h * 0.28, s.sx * 1.06, s.sy * 1.06, 2, crateYaw,
            s.cr * 0.68, s.cg * 0.68, s.cb * 0.72, 1.05);
          box(p.x, p.y, s.h * 0.72, s.sx * 1.06, s.sy * 1.06, 2, crateYaw,
            s.cr * 0.68, s.cg * 0.68, s.cb * 0.72, 1.05);
          localBar(p.x, p.y, crateYaw, -s.sx * 0.42, -s.sy * 0.42, s.sx * 0.42, s.sy * 0.42,
            s.h, 2.4, 1.5, s.cr * 0.68, s.cg * 0.68, s.cb * 0.72);
          localBar(p.x, p.y, crateYaw, -s.sx * 0.42, s.sy * 0.42, s.sx * 0.42, -s.sy * 0.42,
            s.h + 0.05, 2.4, 1.5, s.cr * 0.68, s.cg * 0.68, s.cb * 0.72);
        }
      }
    }
  }

  /* 贴地类道具（血渍、法阵）：它们躺在 z≈0，和地板同层，
     混进 y 排序里会被实体踩出穿模，所以在实体之前单独一遍。 */
  function drawPropDecals(world, time) {
    if (!world.props) return;
    for (var i = 0; i < world.props.length; i++) {
      var p = world.props[i];
      if (p.kind !== 'blood' && p.kind !== 'sigil') continue;
      var r = Math.max(p.tw, p.th) * T * 0.5;
      if (Math.abs(p.x - camTX) > 520 || p.y < camTY - 520 || p.y > camTY + 340) continue;
      if (p.kind === 'blood') {
        flatQuad(p.x - r, p.y - r, p.x + r, p.y + r, 0.35, 92, 22, 22, 0.5, 1);
        flatQuad(p.x - r * 0.6, p.y - r * 0.6, p.x + r * 0.6, p.y + r * 0.6, 0.4, 128, 30, 28, 0.42, 1);
      } else {
        var pulse = 0.72 + Math.sin(time * 1.7) * 0.28;
        flatQuad(p.x - r, p.y - r, p.x + r, p.y + r, 0.35, 70, 150, 168, 0.16 * pulse, 2);
        flatQuad(p.x - r * 0.62, p.y - r * 0.62, p.x + r * 0.62, p.y + r * 0.62, 0.4, 150, 220, 224, 0.14 * pulse, 2);
      }
    }
  }

  /* ---------------- 菜单背景场景 ---------------- */
  function drawMenuScene(time) {
    var i, a;
    // 地砖网格
    for (var gy = -6; gy <= 6; gy++) {
      for (var gx = -7; gx <= 7; gx++) {
        var v = 30 + G.hash2(gx, gy, 7) * 16;
        var x = gx * 64, y = gy * 64;
        flatQuad(x + 3, y + 3, x + 61, y + 61, 0, v * 0.8, v * 0.9, v * 1.2);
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
      box(px2, py2, pz, s, s, s, yaw, 88 + i * 12, 116 + i * 10, 168 + i * 8, 1.16);
    }
  }

  /* ---------------- 主入口 ---------------- */
  function render(game, dt) {
    if (!ensure()) return;

    var canvas = game.canvas;
    if (offCv && (canvas.width !== Math.round(VW * game.dpr))) {
      // dpr 变化时不需要重建离屏缓冲，只保证输出尺寸正确
    }

    statTris = 0; statQuads = 0; statCull = 0;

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

    // 清屏
    var sky = pack(SKY_R, SKY_G, SKY_B);
    pxBuf.fill(sky);
    zBuf.fill(0);

    if (game.world) {
      drawWorld(game.world);

      // 手工地图的出口通常是门 / 剧情触发点，默认不画那个发光旋涡；
      // 想要的话在地图数据里写 showExit: true
      if (game.world.showPortal !== false) drawPortal(game.world, game.time, game.portalReady);

      // 火把在实体之前绘制：火焰是加法混合，需要已有地面作底，
      // 但要在角色之后才不会盖住贴墙跑动的角色 —— 所以拆成两步：
      // 光晕先画（作底光），火焰方块随实体排序后画（见下）。
      drawTorchGlow(game.time);

      // 贴地道具紧跟在世界之后：它们和地板同层，不该参与 y 排序
      drawPropDecals(game.world, game.time);

      var i;
      for (i = 0; i < game.pickups.length; i++) drawPickup(game.pickups[i], game.time);

      /* 实体按 y 排序：只影响半透明阴影的叠放，观感更自然。
         道具也进这个列表 —— 不然站在书架后面会被书架"盖住"，
         或者反过来，人穿在桌上。用 __prop 包一层，避免和实体的 kind 字段撞名。 */
      var drawables = [];
      for (i = 0; i < game.enemies.length; i++) drawables.push(game.enemies[i]);
      if (game.player) drawables.push(game.player);
      if (game.world.props) {
        for (i = 0; i < game.world.props.length; i++) {
          var pr = game.world.props[i];
          if (pr.kind === 'blood' || pr.kind === 'sigil') continue;
          drawables.push({ __prop: pr, y: pr.y });
        }
      }
      drawables.sort(function (a, b) { return a.y - b.y; });

      for (i = 0; i < drawables.length; i++) {
        var d = drawables[i];
        if (d.__prop) drawProp(d.__prop, game.time);
        else if (d.kind === 'player') drawPlayer(d, game.time);
        else drawEnemy(d, game.time);
      }

      drawTorchFlame(game.time);

      // 剧情标记画在实体之后：加法光晕需要角色作底才不会显成一块贴纸
      drawStoryMarkers(game);

      for (i = 0; i < game.bullets.length; i++) drawBullet(game.bullets[i]);
    } else {
      drawMenuScene(game.time);
    }

    // 粒子（世界空间光点，最后叠加）
    var parts = G.FX.items();
    if (parts && parts.length) drawParticles(parts);

    present(game);

    // 世界空间飘字：投影后画在清晰层
    drawFloats(game);
  }

  /* 输出变换：canvas 的后备缓冲已经等于元素的真实像素尺寸（见 Game.resize），
     所以这里用 game.layerTransform 把 960x540 折算过去之后，drawImage 的目标
     矩形正好盖满整块画布 —— 320x180 到屏幕之间只剩这一次最近邻放大，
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
     不进像素循环 —— 320x180 的缓冲已经写满了，再逐像素乘一遍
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
      // 基线 0.46 已经很沉了；0.05 的慢呼吸让"黑暗在动"，但不会晃得难受
      strength: 0.46 + 0.05 * Math.sin(t * 0.9) + danger * (0.10 + 0.08 * pulse),
      inner: 0.22 - danger * 0.03,            // 危险时亮区收得更小
      outer: 0.60 - danger * 0.04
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
    g.addColorStop(0.60, 'rgba(196,201,216,' + (strength * 0.30).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(' + (10 + danger * 30) + ',' + (12 + danger * 8) + ',' + (20 + danger * 6) + ',1)');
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
    ctx.font = '700 15px "Segoe UI", "Microsoft YaHei", sans-serif';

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
      var ox = sx * 3, oy = sy * 3;

      var t = G.clamp(f.life / f.max, 0, 1);
      ctx.globalAlpha = t;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(4,7,12,0.85)';
      ctx.strokeText(f.text, ox, oy);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, ox, oy);
    }
    ctx.restore();
  }

  /* ---------------- 对外 ---------------- */
  G.Render3D = {
    get ready() { return ready; },
    SW: SW,
    SH: SH,
    render: render,
    drawWorld: drawWorld,
    /* 这一层的静态光源（火把 / 立灯 / 石碑），交给 lights.js 烘焙 */
    emitters: emitters,
    /* 自发光开关：不进光照的绘制块（火焰、光晕、弹丸）用得着 */
    emissive: emissive,
    /* 实体投射的长影。抽出来是为了让单测能直接画一笔、量像素，
       不必先跑一整套 render()（那条路要真 canvas）。 */
    castShadow: castShadow,
    /* 暗角参数：氛围强度的唯一真源，测试直接读它 */
    vignetteInfo: vignetteInfo,
    stats: function () {
      return { tris: statTris, quads: statQuads, cull: statCull };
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
      ok('颜色按 8 级量化（像素风硬边）',
        (q & 7) === 0 && ((q >>> 8) & 7) === 0 && ((q >>> 16) & 7) === 0,
        'rgb=' + (q & 255) + ',' + ((q >>> 8) & 255) + ',' + ((q >>> 16) & 255));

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

        /* 开灯之后颜色仍然按 8 级量化 —— 光照是乘在颜色上的，
           量化必须还在最后一道，否则色阶会被乘出 1 像素一档的噪点。 */
        Ls.preview(openW, [{ x: 0, y: 0, z: 40, R: 900, k: 1.4 }]);
        var qc = shadeCol(0, 0, 1, 130, 130, 130, 300, 0, 20, 0);
        ok('[光影] 开灯后颜色仍按 8 级量化',
          (qc & 7) === 0 && ((qc >>> 8) & 7) === 0 && ((qc >>> 16) & 7) === 0,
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
      var maxCh = 0, litPx = 0;
      for (i = 0; i < pxBuf.length; i++) {
        var px = pxBuf[i] & 0xffffff;
        if (px === 0) continue;
        litPx++;
        var cr8 = px & 255, cg8 = (px >>> 8) & 255, cb8 = (px >>> 16) & 255;
        var mx8 = Math.max(cr8, cg8, cb8);
        if (mx8 > maxCh) maxCh = mx8;
      }
      ok('八面体产生可见像素', litPx > 40, 'pixels=' + litPx);
      // 基色最大分量 226，量化 + 顶光后不应整片饱和到 255（那就是法线未归一化的症状）
      ok('八面体着色未被 clamp 成纯白', maxCh <= 255 && maxCh < 250,
        'maxChannel=' + maxCh + '（基色 226）');

      /* --- 实体行为：血条必须贴身跟随头顶，拾取物在各旋转相位都要可辨识 ---
         这两项用"渲染两遍做差分"的方式验证，不依赖写死的坐标常量：
         满血无血条 → 半血有血条，差集就是血条像素，据此判断它落在哪里。 */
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

          en.hp = 50;
          snapshot(); drawEnemy(en, 0);
          // 只统计两次绘制的差集，模型换色或增加背甲不会被误判成血条。
          var barN = 0, barSumY = 0, barSumX = 0;
          for (var k2 = 0; k2 < pxBuf.length; k2++) {
            if (pxBuf[k2] !== withoutBar[k2]) {
              barN++; barSumY += (k2 / SW) | 0; barSumX += k2 % SW;
            }
          }
          var barY = barN ? barSumY / barN : -1;
          var barX = barN ? barSumX / barN : -1;

          ok('[实体] ' + ty2 + ' 半血时出现血条像素', barN > 15, 'barPixels=' + barN);
          ok('[实体] ' + ty2 + ' 血条位于本体上方',
            barN > 0 && barY < full.avgY,
            'barY=' + barY.toFixed(1) + ' bodyY=' + full.avgY.toFixed(1));
          // 头顶间距：内部分辨率仅 180 高，超过 40 就说明又飘远了
          ok('[实体] ' + ty2 + ' 血条贴在头顶（间距 < 40）',
            barN > 0 && Math.abs(barY - full.minY) < 40,
            'barY=' + barY.toFixed(1) + ' bodyTop=' + full.minY);
          ok('[实体] ' + ty2 + ' 血条横向不偏离本体',
            barN > 0 && Math.abs(barX - full.avgX) < 30,
            'barX=' + barX.toFixed(1) + ' bodyX=' + full.avgX.toFixed(1));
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
          ok('[建模] ' + modelKinds[mi] + ' 八方向可见且面数受控',
            minPixels > 60 && maxFaces < 160, 'minPixels=' + minPixels + ' faces=' + maxFaces);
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
