/* ============================================================
   views/props.js —— 道具外观（从 render3d.js 搬出来的第一块）
   ------------------------------------------------------------
   这一层的定位：**只描述"长什么样"，不碰光栅化**。
   三角形怎么裁、z-buffer 怎么写、像素怎么量化，全部留在 render3d.js；
   这里只调用它给的图元（box / localBox / octagonal / billboardQuad …）。

   为什么值得搬：
     改造前，加一种新家具要动 render3d.js —— 那个文件同时管光栅器、
     光照接线和全部美术。搬出来之后，"加一个 kind"只动这个文件。
     这是判定标准第 1 条（新增内容要不要改渲染器）从"要"变"不要"的第一步。

   依赖注入而不是直接读 G.Render3D：
     图元里有几个是模块私有的（localBar、PROP_KINDS、相机注视点）。
     与其把它们提升成公开 API 污染渲染器，不如由渲染器在启动时把
     一个 prim 端口递给这里（见 render3d.js 末尾的 G.Views.init）。
     端口是只读约定：本文件不写回任何状态。

   外观共用暮色旧宅配色，家具的木纹、书页、陶盆均用世界空间几何绘制，
   与主体一起受光和遮挡。仅描绘外观，不新增碰撞或可交互对象。
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G) return;

  var P = null;   // prim 端口，由 render3d.js 注入

  function ready() { return !!P; }

  /* ---------------- 道具贴图 ----------------
     程序生成：首次用到时算一次，之后复用；不读文件、不用随机数、不随时间变化。
     每个纹素存的是“相对道具基色的逐通道倍率”（1 = 原样），所以地图或编辑器给
     道具换颜色时木纹跟着换色。高度只用来导出 u / v 两个方向的坡度，交给渲染器
     按真实光源方向算明暗 —— 贴图里不画高光和阴影。
     密度：木箱一个面约 26×18 世界单位，贴图 32 纹素宽，约 1.2 纹素/单位。相机距离
     固定，精细档下 1 世界单位约 1.4 个屏幕像素，再细的纹素会被 mip 滤掉。 */
  function texNoise(x, y, seed) {
    var n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
    n = Math.imul(n ^ (n >>> 13), 1103515245);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  function blankTexture(width, height) {
    var size = width * height, t = { width: width, height: height, r: new Float32Array(size),
      g: new Float32Array(size), b: new Float32Array(size), relief: new Float32Array(size) };
    t.r.fill(1); t.g.fill(1); t.b.fill(1);
    return t;
  }
  function paint(t, x, y, r, g, b, relief) {
    if (x < 0 || y < 0 || x >= t.width || y >= t.height) return;
    var i = y * t.width + x;
    t.r[i] = r; t.g[i] = g; t.b[i] = b;
    if (relief !== undefined) t.relief[i] = relief;
  }
  var propTextureBytes = 0;
  // 浮点画布 → 渲染器用的 mip 链。坡度取中心差分；每级 mip 是上一级的 2×2 平均。
  // flat：不带起伏。small：贴图本身很小时，mip 链多走一级（到 4 纹素为止）。
  function bakeTexture(t, flat, small) {
    var width = t.width, height = t.height, size = width * height, SLOPE = .8;
    var level = { width: width, height: height, rgb: new Uint8Array(size * 3) };
    if (!flat) { level.normalU = new Int8Array(size); level.normalV = new Int8Array(size); }
    for (var y = 0; y < height; y++) for (var x = 0; x < width; x++) {
      var i = y * width + x;
      level.rgb[i * 3] = G.clamp(Math.round(t.r[i] * 128), 0, 255);
      level.rgb[i * 3 + 1] = G.clamp(Math.round(t.g[i] * 128), 0, 255);
      level.rgb[i * 3 + 2] = G.clamp(Math.round(t.b[i] * 128), 0, 255);
      if (flat) continue;
      var du = (t.relief[y * width + Math.min(width - 1, x + 1)] - t.relief[y * width + Math.max(0, x - 1)]) * .5;
      var dv = (t.relief[Math.min(height - 1, y + 1) * width + x] - t.relief[Math.max(0, y - 1) * width + x]) * .5;
      // 高度沿 u 增加时，表面法线朝 -u 倾斜。
      level.normalU[i] = G.clamp(Math.round(-du * SLOPE * 127), -127, 127);
      level.normalV[i] = G.clamp(Math.round(-dv * SLOPE * 127), -127, 127);
    }
    var levels = [level];
    while (width > (small ? 4 : 8) && height > (small ? 4 : 6) && !(width & 1) && !(height & 1)) {
      var previous = levels[levels.length - 1], halfW = width >> 1, halfH = height >> 1;
      var next = { width: halfW, height: halfH, rgb: new Uint8Array(halfW * halfH * 3) };
      if (!flat) { next.normalU = new Int8Array(halfW * halfH); next.normalV = new Int8Array(halfW * halfH); }
      for (y = 0; y < halfH; y++) for (x = 0; x < halfW; x++) {
        var src = y * 2 * width + x * 2, dst = y * halfW + x;
        for (var channel = 0; channel < 3; channel++) {
          next.rgb[dst * 3 + channel] = Math.round((previous.rgb[src * 3 + channel] + previous.rgb[(src + 1) * 3 + channel] +
            previous.rgb[(src + width) * 3 + channel] + previous.rgb[(src + width + 1) * 3 + channel]) / 4);
        }
        if (flat) continue;
        next.normalU[dst] = Math.round((previous.normalU[src] + previous.normalU[src + 1] + previous.normalU[src + width] + previous.normalU[src + width + 1]) / 4);
        next.normalV[dst] = Math.round((previous.normalV[src] + previous.normalV[src + 1] + previous.normalV[src + width] + previous.normalV[src + width + 1]) / 4);
      }
      levels.push(next); width = halfW; height = halfH;
    }
    for (var l = 0; l < levels.length; l++) propTextureBytes += levels[l].rgb.byteLength + (flat ? 0 : levels[l].normalU.byteLength * 2);
    return levels;
  }
  // 一块木板里的一个纹素：板色 + 顺纹的细条纹 + 少量色斑。along 是顺纹方向的坐标。
  function woodTexel(t, x, y, across, along, tone, warm, seed, relief) {
    var streak = (texNoise(across, 0, seed) - .5) * .10 + (texNoise(across, along >> 2, seed + 7) - .5) * .07;
    var speck = texNoise(across, along, seed + 13) > .93 ? -.07 : 0;
    var value = tone + streak + speck;
    paint(t, x, y, value * (1 + warm), value, value * (1 - warm * 1.6), relief);
  }
  var CRATE_VARIANTS = 4, crateTextures = [];
  var CRATE_PLANKS = [[6, 7, 6, 7, 6], [7, 6, 6, 6, 7], [6, 6, 7, 6, 7], [7, 7, 6, 6, 6]];
  /* 侧面 32×24（u 向右，v 向上）：五块竖板、板缝、两道横木条和铁钉、两端立柱、
     一个木节、底部受潮发暗。横木条取代了原先两圈凸出的薄盒。 */
  function crateSide(variant) {
    var W = 32, H = 24, t = blankTexture(W, H), seed = 40 + variant * 17, widths = CRATE_PLANKS[variant];
    for (var plank = 0, start = 0; plank < widths.length; start += widths[plank], plank++) {
      var tone = 1 + (texNoise(plank, variant, 3) - .5) * .16, warm = (texNoise(plank, variant, 5) - .5) * .07;
      for (var x = start; x < start + widths[plank]; x++) for (var y = 0; y < H; y++) {
        var seam = plank < widths.length - 1 && x === start + widths[plank] - 1;
        if (seam) paint(t, x, y, .56, .52, .50, 0);
        else woodTexel(t, x, y, x, y, tone, warm, seed + plank, 1);
      }
    }
    // 木节：深色核心加一圈略深的年轮。
    var knotX = 3 + (texNoise(variant, 1, 9) * 24 | 0), knotY = 9 + (texNoise(variant, 2, 9) * 5 | 0);
    for (var ky = -1; ky <= 1; ky++) for (var kx = -1; kx <= 1; kx++) {
      var i = (knotY + ky) * W + knotX + kx;
      if (t.relief[i] !== 1) continue;                      // 不画到板缝上
      var core = !kx && !ky, k = core ? .58 : Math.abs(kx) + Math.abs(ky) === 1 ? .82 : 1;
      t.r[i] *= k; t.g[i] *= k * .97; t.b[i] *= k * .94;
    }
    // 底部三行受潮发暗，最上一行是磨白的棱边。
    for (x = 0; x < W; x++) {
      for (y = 0; y < 3; y++) { i = y * W + x; var damp = .80 + y * .07; t.r[i] *= damp; t.g[i] *= damp; t.b[i] *= damp * 1.03; }
      i = (H - 1) * W + x; t.r[i] *= 1.07; t.g[i] *= 1.07; t.b[i] *= 1.05;
    }
    // 两道横木条（各三行），顺纹横向，比竖板深、比竖板高。
    for (var band = 0; band < 2; band++) {
      var y0 = band ? 16 : 5;
      for (y = y0; y < y0 + 3; y++) for (x = 0; x < W; x++) woodTexel(t, x, y, y + band * 5, x, .71, .01, seed + 31 + band, 2);
      // 每块竖板的中线上钉一颗铁钉。
      for (plank = 0, start = 0; plank < widths.length; start += widths[plank], plank++) {
        paint(t, start + (widths[plank] >> 1) - (plank === widths.length - 1 ? 0 : 1), y0 + 1, .44, .46, .52, 2.7);
      }
    }
    // 两端的立柱各两列，略深、略高。
    for (y = 0; y < H; y++) for (var post = 0; post < 4; post++) {
      x = post < 2 ? post : W - 4 + post; i = y * W + x;
      t.r[i] *= .88; t.g[i] *= .88; t.b[i] *= .90; t.relief[i] += .5;
    }
    return bakeTexture(t);
  }
  /* 顶面 32×32：一圈三纹素宽的边框、框内四块横板、两条交叉斜撑、四角铁钉。
     斜撑取代了原先叠在箱顶的两根细杆。 */
  function crateTop(variant) {
    var S = 32, t = blankTexture(S, S), seed = 90 + variant * 23;
    for (var y = 0; y < S; y++) for (var x = 0; x < S; x++) {
      var edge = Math.min(x, y, S - 1 - x, S - 1 - y);
      if (edge < 3) {
        // 边框：上下两条顺 u，左右两条顺 v。
        var horizontal = Math.min(y, S - 1 - y) <= Math.min(x, S - 1 - x);
        woodTexel(t, x, y, horizontal ? y : x, horizontal ? x : y, .93, .015, seed + (horizontal ? 1 : 2), 2);
      } else {
        var row = (y - 3) / 6.5 | 0, seam = y > 3 && ((y - 3) / 6.5 | 0) !== ((y - 4) / 6.5 | 0);
        if (seam) paint(t, x, y, .56, .52, .50, 0);
        else woodTexel(t, x, y, y, x + row * 11, 1 + (texNoise(row, variant, 21) - .5) * .14,
          (texNoise(row, variant, 23) - .5) * .06, seed + 5 + row, 1);
        // 交叉斜撑：到两条对角线的距离不超过 1 个纹素。
        if (Math.abs(x - y) <= 1 || Math.abs(x + y - (S - 1)) <= 1) woodTexel(t, x, y, x - y + 40, x + y, .72, .01, seed + 3, 2);
      }
    }
    for (var corner = 0; corner < 4; corner++) paint(t, corner & 1 ? S - 2 : 1, corner & 2 ? S - 2 : 1, .44, .46, .52, 2.7);
    paint(t, 15, 15, .44, .46, .52, 2.7); paint(t, 16, 16, .44, .46, .52, 2.7);
    return bakeTexture(t);
  }
  function crateTexture(p) {
    var variant = texNoise(Math.round(p.x), Math.round(p.y), 61) * CRATE_VARIANTS | 0, skin = crateTextures[variant];
    if (!skin) {
      skin = crateTextures[variant] = { side: crateSide(variant), top: crateTop(variant) };
      skin.faces = [skin.side, skin.side, skin.side, skin.side, skin.top];
    }
    return skin;
  }
  /* 道具是否走贴图面。性能档（384×216）下一个箱面只有十几个像素宽，贴图读不出来，
     退回纯色盒子省掉逐像素采样；旧的 primitive port 没有 texturedQuad 时同样退回。 */
  function woodTextured() {
    return !!P.texturedQuad && (!P.qualityLevel || P.qualityLevel() > 0);
  }
  function crateTextured(p, s) {
    return p.kind === 'crate' && s.h >= 12 && woodTextured();
  }

  /* 一组平行木板。boards 是每块板占的纹素数（含它后面那条板缝），沿“横跨木纹”的方向排；
     vertical 为真时板竖着排（木纹沿 v），否则横着排（木纹沿 u）。返回浮点画布，
     调用方可以继续往上画端头、木条、钉子，最后交给 bakeTexture。 */
  function plankTexture(width, height, seed, boards, vertical, tone) {
    var t = blankTexture(width, height), length = vertical ? height : width;
    for (var board = 0, start = 0; board < boards.length; start += boards[board], board++) {
      var value = (tone || 1) + (texNoise(board, seed, 3) - .5) * .14, warm = (texNoise(board, seed, 5) - .5) * .06;
      for (var across = start; across < start + boards[board]; across++) {
        var seam = board < boards.length - 1 && across === start + boards[board] - 1;
        for (var along = 0; along < length; along++) {
          var x = vertical ? across : along, y = vertical ? along : across;
          if (seam) paint(t, x, y, .56, .52, .50, 0);
          else woodTexel(t, x, y, across, along + board * 9, value, warm, seed + board, 1);
        }
      }
    }
    return t;
  }
  // 木节：深色核心加一圈略深的年轮，只画在板面上，不盖板缝。
  function paintKnot(t, x, y) {
    for (var ky = -1; ky <= 1; ky++) for (var kx = -1; kx <= 1; kx++) {
      if (x + kx < 0 || y + ky < 0 || x + kx >= t.width || y + ky >= t.height) continue;
      var i = (y + ky) * t.width + x + kx;
      if (t.relief[i] !== 1) continue;
      var k = !kx && !ky ? .58 : Math.abs(kx) + Math.abs(ky) === 1 ? .82 : 1;
      t.r[i] *= k; t.g[i] *= k * .97; t.b[i] *= k * .94;
    }
  }
  function shadeTexels(t, x0, y0, x1, y1, factor) {
    for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) {
      var i = y * t.width + x; t.r[i] *= factor; t.g[i] *= factor; t.b[i] *= factor;
    }
  }
  var WOOD_VARIANTS = 2, woodTextures = {};
  var woodBuilders = {
    /* 桌面 48×16（u 沿桌长）：三条长板，两端各一条横纹的封边板，一个木节，四周一圈磨白的棱。 */
    deskTop: function (variant) {
      var seed = 140 + variant * 19, t = plankTexture(48, 16, seed, variant ? [5, 6, 5] : [6, 6, 4], false);
      for (var y = 0; y < 16; y++) for (var end = 0; end < 2; end++) {
        for (var column = 0; column < 3; column++) {
          woodTexel(t, end ? 47 - column : column, y, column + end * 5, y, .94, .01, seed + 40 + end, 1.4);
        }
        paint(t, end ? 44 : 3, y, .56, .52, .50, 0);
      }
      paintKnot(t, 11 + (texNoise(variant, 1, seed) * 24 | 0), variant ? 8 : 2);
      shadeTexels(t, 0, 0, 47, 0, 1.06); shadeTexels(t, 0, 15, 47, 15, 1.06);
      return bakeTexture(t);
    },
    /* 桌子围板 32×8：一整条横纹板，下沿一行略深。只有约 6 个像素高，不带起伏。 */
    deskApron: function (variant) {
      var t = plankTexture(32, 8, 170 + variant * 13, [8], false);
      shadeTexels(t, 0, 0, 31, 0, .84);
      return bakeTexture(t, true);
    },
    /* 书架侧板 16×48（v 向上）：两块竖板，顶端和落地的一段发暗，一个木节。 */
    shelfSide: function (variant) {
      var seed = 200 + variant * 23, t = plankTexture(16, 48, seed, variant ? [9, 7] : [7, 9], true);
      shadeTexels(t, 0, 0, 15, 3, .86); shadeTexels(t, 0, 46, 15, 47, .92);
      paintKnot(t, variant ? 4 : 11, 14 + (texNoise(variant, 2, seed) * 20 | 0));
      return bakeTexture(t);
    },
    /* 书架顶板 48×16：两条长板，靠前的一行是磨白的棱。 */
    shelfTop: function (variant) {
      var seed = 230 + variant * 29, t = plankTexture(48, 16, seed, variant ? [9, 7] : [8, 8], false);
      shadeTexels(t, 0, 0, 47, 0, 1.07);
      paintKnot(t, 8 + (texNoise(variant, 3, seed) * 30 | 0), variant ? 12 : 4);
      return bakeTexture(t);
    },
    /* 书架背面 32×40：六块竖板，上下各一道带铁钉的横木条，落地一段受潮发暗。 */
    shelfBack: function (variant) {
      var seed = 260 + variant * 31, widths = variant ? [5, 6, 5, 5, 6, 5] : [6, 5, 5, 6, 5, 5];
      var t = plankTexture(32, 40, seed, widths, true);
      shadeTexels(t, 0, 0, 31, 3, .84);
      for (var band = 0; band < 2; band++) {
        var y0 = band ? 30 : 8;
        for (var y = y0; y < y0 + 3; y++) for (var x = 0; x < 32; x++) woodTexel(t, x, y, y + band * 7, x, .78, .01, seed + 50 + band, 2);
        for (var plank = 0, start = 0; plank < widths.length; start += widths[plank], plank++) {
          paint(t, start + (widths[plank] >> 1) - (plank === widths.length - 1 ? 0 : 1), y0 + 1, .44, .46, .52, 2.7);
        }
      }
      return bakeTexture(t);
    }
  };
  /* 木桶。桶身是上下两圈八个梯形面，每个面 8×12 纹素：两根桶板，中间一条板缝，
     面与面的棱就是另一条板缝。上下两半取自同一张 8×24 的画布，木纹在鼓腹处连续。
     一个面在屏幕上只有十来个像素宽，所以桶身贴图不带起伏。四种面轮流用在八个面上。 */
  var BARREL_FACES = 4, barrelTextures = null;
  function barrelSkin() {
    if (barrelTextures) return barrelTextures;
    var lower = [], upper = [];
    for (var face = 0; face < BARREL_FACES; face++) {
      var seed = 300 + face * 37, whole = plankTexture(8, 24, seed, [5, 3], true), halves = [blankTexture(8, 12), blankTexture(8, 12)];
      // 落地的两行受潮发暗，桶口的一行是磨白的棱。
      shadeTexels(whole, 0, 0, 7, 1, .82); shadeTexels(whole, 0, 23, 7, 23, 1.06);
      if (face === 1) paintKnot(whole, 2, 15);
      for (var y = 0; y < 24; y++) for (var x = 0; x < 8; x++) {
        var from = y * 8 + x, half = halves[y < 12 ? 0 : 1], to = (y % 12) * 8 + x;
        half.r[to] = whole.r[from]; half.g[to] = whole.g[from]; half.b[to] = whole.b[from];
      }
      lower.push(bakeTexture(halves[0], true, true)); upper.push(bakeTexture(halves[1], true, true));
    }
    /* 桶盖 16×16：三块横板，外圈一圈略深的桶沿槽，靠边一颗铁钉。贴在八边形的外接正方形上，
       四个角落在八边形之外，不会被画出来。 */
    var lid = plankTexture(16, 16, 350, [5, 6, 5], false);
    for (y = 0; y < 16; y++) for (x = 0; x < 16; x++) {
      var dx = x - 7.5, dy = y - 7.5, radius = Math.sqrt(dx * dx + dy * dy), at = y * 16 + x;
      if (radius > 6.4) { lid.r[at] *= .80; lid.g[at] *= .80; lid.b[at] *= .82; lid.relief[at] = .4; }
    }
    paint(lid, 4, 8, .44, .46, .52, 2.7); paint(lid, 11, 7, .44, .46, .52, 2.7);
    barrelTextures = { lower: lower, upper: upper, lid: bakeTexture(lid, false, true) };
    return barrelTextures;
  }
  var octX = new Float64Array(8), octY = new Float64Array(8);
  for (var oct = 0; oct < 8; oct++) { octX[oct] = Math.cos((oct + .5) * Math.PI / 4); octY[oct] = Math.sin((oct + .5) * Math.PI / 4); }
  /* 八棱台的侧面，与 P.octagonal 同一圈顶点、同一套法线；每个面是一个梯形贴图面。
     faces 是按面轮换的贴图数组，offset 让不同的木桶从不同的面开始轮换。 */
  function texturedFrustum(cx, cy, zb, rx, ry, h, bottom, top, yaw, cr, cg, cb, faces, offset) {
    var c = Math.cos(yaw), s = Math.sin(yaw), zt = zb + h;
    for (var i = 0; i < 8; i++) {
      var j = (i + 1) % 8;
      var ux = octX[i] * rx * c - octY[i] * ry * s, uy = octX[i] * rx * s + octY[i] * ry * c;
      var vx = octX[j] * rx * c - octY[j] * ry * s, vy = octX[j] * rx * s + octY[j] * ry * c;
      var ex = (vx - ux) * bottom, ey = (vy - uy) * bottom;
      var nx = ey * h, ny = -ex * h, nz = (ex * uy - ey * ux) * (top - bottom);
      var length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      // 从外面看，下边是“后一个顶点 → 前一个顶点”：贴图从左到右，不镜像。
      P.texturedQuad(nx / length, ny / length, nz / length, cr, cg, cb,
        cx + vx * bottom, cy + vy * bottom, zb, cx + ux * bottom, cy + uy * bottom, zb,
        cx + vx * top, cy + vy * top, zt, faces[(i + offset) % faces.length], top / bottom);
    }
  }
  function barrelTextured() {
    return woodTextured() && !!P.texturedOctagon;
  }
  function woodTexture(name, p) {
    var variant = texNoise(Math.round(p.x), Math.round(p.y), 67) * WOOD_VARIANTS | 0, key = name + variant;
    return woodTextures[key] || (woodTextures[key] = woodBuilders[name](variant));
  }

  /* 与 P.box 同一套角点和法线。faces 依次是 +y、-y、+x、-x、顶面，每一项：
       贴图 mip 链   画贴图面；
       null          画纯色面（太窄、看不出贴图的面）；
       false         不画（被别的部件完全盖住的面，也避免与盖住它的面在同一深度上打架）。
     每个侧面的 u 都是“从外面看过去的左 → 右”，贴图不会镜像。 */
  function texturedBox(cx, cy, zb, sx, sy, h, yaw, cr, cg, cb, topBoost, faces) {
    var c = Math.cos(yaw), s = Math.sin(yaw), hx = sx * .5, hy = sy * .5, zt = zb + h, tb = topBoost || 1;
    var ax = cx - hx * c + hy * s, ay = cy - hx * s - hy * c;   // (-hx, -hy)
    var bx = cx + hx * c + hy * s, by = cy + hx * s - hy * c;   // ( hx, -hy)
    var dx = cx + hx * c - hy * s, dy = cy + hx * s + hy * c;   // ( hx,  hy)
    var ex = cx - hx * c - hy * s, ey = cy - hx * s + hy * c;   // (-hx,  hy)
    if (faces[0]) P.texturedQuad(-s, c, 0, cr, cg, cb, ex, ey, zb, dx, dy, zb, ex, ey, zt, faces[0]);
    else if (faces[0] === null) P.face(-s, c, 0, cr, cg, cb, dx, dy, zb, ex, ey, zb, ex, ey, zt, dx, dy, zt);
    if (faces[1]) P.texturedQuad(s, -c, 0, cr, cg, cb, bx, by, zb, ax, ay, zb, bx, by, zt, faces[1]);
    else if (faces[1] === null) P.face(s, -c, 0, cr, cg, cb, ax, ay, zb, bx, by, zb, bx, by, zt, ax, ay, zt);
    if (faces[2]) P.texturedQuad(c, s, 0, cr, cg, cb, dx, dy, zb, bx, by, zb, dx, dy, zt, faces[2]);
    else if (faces[2] === null) P.face(c, s, 0, cr, cg, cb, bx, by, zb, dx, dy, zb, dx, dy, zt, bx, by, zt);
    if (faces[3]) P.texturedQuad(-c, -s, 0, cr, cg, cb, ax, ay, zb, ex, ey, zb, ax, ay, zt, faces[3]);
    else if (faces[3] === null) P.face(-c, -s, 0, cr, cg, cb, ex, ey, zb, ax, ay, zb, ax, ay, zt, ex, ey, zt);
    if (faces[4]) P.texturedQuad(0, 0, 1, cr * tb, cg * tb, cb * tb, ex, ey, zt, dx, dy, zt, ax, ay, zt, faces[4]);
    else if (faces[4] === null) P.face(0, 0, 1, cr * tb, cg * tb, cb * tb, ax, ay, zt, bx, by, zt, dx, dy, zt, ex, ey, zt);
  }
  // 局部坐标版：与 P.localBox 的参数顺序一致。
  function texturedLocalBox(cx, cy, yaw, lx, ly, zb, sx, sy, h, cr, cg, cb, topBoost, faces) {
    var c = Math.cos(yaw), s = Math.sin(yaw);
    texturedBox(cx + lx * c - ly * s, cy + lx * s + ly * c, zb, sx, sy, h, yaw, cr, cg, cb, topBoost, faces);
  }
  var faceSet = [null, null, null, null, null];
  function facesOf(py, ny, px, nx, top) {
    faceSet[0] = py; faceSet[1] = ny; faceSet[2] = px; faceSet[3] = nx; faceSet[4] = top;
    return faceSet;
  }

  // Folded leaves have real, double-sided normals rather than luminous sprites.
  function leafFace(r, g, b, x0, y0, z0, x1, y1, z1, x2, y2, z2) {
    var ux = x1 - x0, uy = y1 - y0, uz = z1 - z0, vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    var length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= length; ny /= length; nz /= length;
    P.tri(nx, ny, nz, r, g, b, x0, y0, z0, x1, y1, z1, x2, y2, z2);
    P.tri(-nx, -ny, -nz, r * .79, g * .83, b * .79, x2, y2, z2, x1, y1, z1, x0, y0, z0);
  }

  function rugPatch(p, x0, y0, x1, y1, z, r, g, b) {
    var c = Math.cos(p.rot || 0), s = Math.sin(p.rot || 0);
    P.face(0, 0, 1, r, g, b,
      p.x + x0 * c - y0 * s, p.y + x0 * s + y0 * c, z,
      p.x + x1 * c - y0 * s, p.y + x1 * s + y0 * c, z,
      p.x + x1 * c - y1 * s, p.y + x1 * s + y1 * c, z,
      p.x + x0 * c - y1 * s, p.y + x0 * s + y1 * c, z);
  }

  function drawRug(p, s) {
    var hx = s.sx * .5, hy = s.sy * .5;
    rugPatch(p, -hx, -hy, hx, hy, .90, s.cr * .65, s.cg * .69, s.cb * .67);
    rugPatch(p, -hx + 1.3, -hy + 1.3, hx - 1.3, hy - 1.3, .91, 149, 126, 83);
    rugPatch(p, -hx + 3, -hy + 3, hx - 3, hy - 3, .92, s.cr, s.cg, s.cb);
    // Worn strips break up the broad cloth without adding per-pixel texture.
    for (var wear = 0; wear < 3; wear++) {
      var seed = G.hash2(Math.round(p.x), Math.round(p.y), 941 + wear), wy = (wear - 1) * hy * .55;
      rugPatch(p, -hx * (.48 + seed * .24), wy - .55, hx * (.22 + seed * .45), wy + .55,
        .925, s.cr * 1.10, s.cg * 1.13, s.cb * 1.11);
    }
    // Broad woven motifs and irregular short fringes survive distant views.
    for (var i = -1; i <= 1; i++) {
      var y = i * hy * .45, w = hx * (i ? .32 : .50);
      rugPatch(p, -w, y - 1.1, w, y + 1.1, .93, 153, 125, 88);
      var cc = Math.cos(p.rot || 0), ss = Math.sin(p.rot || 0), diamondW = hx * .12, diamondH = hy * .12;
      P.face(0, 0, 1, 153, 125, 88,
        p.x - (y - diamondH) * ss, p.y + (y - diamondH) * cc, .935,
        p.x + diamondW * cc - y * ss, p.y + diamondW * ss + y * cc, .935,
        p.x - (y + diamondH) * ss, p.y + (y + diamondH) * cc, .935,
        p.x - diamondW * cc - y * ss, p.y - diamondW * ss + y * cc, .935);
    }
    for (var fringe = 0; fringe < 7; fringe++) {
      var x = (fringe - 3) * hx * .25;
      var len = fringe % 3 ? 2.0 : 3.2;
      rugPatch(p, x - .6, -hy - len, x + .6, -hy + .1, .91, 158, 139, 102);
      rugPatch(p, x - .6, hy - .1, x + .6, hy + len, .91, 158, 139, 102);
    }
  }

  /* 道具的物理尺寸与配色。表在渲染器的 PROP_KINDS 里（那是数据，不是绘制），
     这里只做一次换算，和搬迁前完全一致。 */
  function propSize(p) {
    var k = P.PROP_KINDS[p.kind] || P.PROP_KINDS.crate;
    if (p.kind === 'chest' && G.Chests) {
      var b = G.Chests.bounds(p);
      return { k: k, sx: b.hw * 2, sy: b.hh * 2, h: b.top, cr: k.r, cg: k.g, cb: k.b, top: k.top };
    }
    return {
      k: k,
      sx: p.tw * P.T * k.fw,
      sy: p.th * P.T * k.fd,
      h: p.h === undefined ? k.h : p.h,
      cr: p.color ? p.color[0] : k.r,
      cg: p.color ? p.color[1] : k.g,
      cb: p.color ? p.color[2] : k.b,
      top: k.top
    };
  }

  // 庭院模型以局部尺寸缓存网格。纹理刻在模型上，换机位不重新抽样；
  // 非等比缩放用逆转置法线，所有面仍走原有光照、深度与掩体回绘。
  var courtyardMeshes = Object.create(null), courtyardMeshBytes = 0;
  function GardenMesh() {
    this.vertices = []; this.normals = []; this.materials = []; this.tones = []; this.details = [];
  }
  GardenMesh.prototype.triangle = function (a, b, c, material, tone, detail) {
    var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    var vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    var length = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (length < 1e-10) return;
    this.vertices.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.normals.push(nx / length, ny / length, nz / length);
    this.materials.push(material); this.tones.push(tone === undefined ? 1 : tone); this.details.push(detail ? 1 : 0);
  };
  GardenMesh.prototype.quad = function (a, b, c, d, material, tone, detail) {
    this.triangle(a, b, c, material, tone, detail); this.triangle(a, c, d, material, tone, detail);
  };
  GardenMesh.prototype.finish = function () {
    // 面仍独立保留法线与颜色，共用位置顶点，控制加细后的缓存体积。
    var unique = [], indices = [], lookup = new Map();
    for (var i = 0; i < this.vertices.length; i += 3) {
      var x = Math.fround(this.vertices[i]), y = Math.fround(this.vertices[i + 1]), z = Math.fround(this.vertices[i + 2]);
      var key = x + ',' + y + ',' + z, index = lookup.get(key);
      if (index === undefined) { index = unique.length / 3; lookup.set(key, index); unique.push(x, y, z); }
      indices.push(index);
    }
    this.vertices = new Float32Array(unique); this.indices = new Uint16Array(indices);
    this.normals = new Float32Array(this.normals);
    this.materials = new Uint8Array(this.materials); this.tones = new Float32Array(this.tones);
    this.details = new Uint8Array(this.details);
    this.bytes = this.vertices.byteLength + this.indices.byteLength + this.normals.byteLength + this.materials.byteLength +
      this.tones.byteLength + this.details.byteLength;
    courtyardMeshBytes += this.bytes; return this;
  };

  function gardenNoise(index, seed) { return G.hash2(index, seed, 1297); }

  // 分层的不规则圆截面：保留低面像素感，收拢顶部并打散直锥轮廓。
  function gardenLobe(mesh, cx, cy, rx, ry, profile, sides, seed, material, tone, organic) {
    var rings = [];
    for (var row = 0; row < profile.length; row++) {
      var level = profile[row], ring = [];
      for (var i = 0; i < sides; i++) {
        var angle = (i + .5) * Math.PI * 2 / sides + (gardenNoise(i, seed) - .5) * .15;
        var shape = .91 + gardenNoise(i, seed + 3) * .14;
        if (organic) {
          angle += Math.sin(i * 2.3 + row * 1.7 + seed) * .10;
          shape *= 1 + (gardenNoise(i + row * sides, seed + 29) - .5) * .22;
        }
        ring.push([cx + (level[2] || 0) + Math.cos(angle) * rx * level[1] * shape,
          cy + (level[3] || 0) + Math.sin(angle) * ry * level[1] * shape,
          level[0] + (row && row < profile.length - 1 ? (gardenNoise(i, seed + 7) - .5) * .025 : 0)]);
      }
      rings.push(ring);
    }
    for (var band = 0; band < rings.length - 1; band++) {
      for (var side = 0; side < sides; side++) {
        var next = (side + 1) % sides, tint = tone * (.91 + gardenNoise(side + band * sides, seed + 11) * .18);
        if (organic) tint *= band === 0 ? .78 : band === 1 ? .94 : 1.06;
        mesh.quad(rings[band][side], rings[band][next], rings[band + 1][next], rings[band + 1][side], material, tint);
      }
    }
    var top = profile[profile.length - 1], center = [cx + (top[2] || 0), cy + (top[3] || 0), top[0]];
    for (var cap = 0; cap < sides; cap++) mesh.triangle(center, rings[rings.length - 1][cap],
      rings[rings.length - 1][(cap + 1) % sides], material, tone * 1.03);
    return rings;
  }

  // 贴在确切三角面上，避免树皮和叶片细节埋进体积网格。
  function gardenSkinPoint(rings, band, side, u, v, offset) {
    var next = (side + 1) % rings[band].length, a = rings[band][side], b, c, wa, wb, wc;
    if (v <= u) {
      b = rings[band][next]; c = rings[band + 1][next]; wa = 1 - u; wb = u - v; wc = v;
    } else {
      b = rings[band + 1][next]; c = rings[band + 1][side]; wa = 1 - v; wb = u; wc = v - u;
    }
    var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    var vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    var length = Math.hypot(nx, ny, nz) || 1;
    return [a[0] * wa + b[0] * wb + c[0] * wc + nx / length * offset,
      a[1] * wa + b[1] * wb + c[1] * wc + ny / length * offset,
      a[2] * wa + b[2] * wb + c[2] * wc + nz / length * offset];
  }

  // 纹理块在同一三角面内用重心坐标定位，轮廓不跨折面、不漂浮。
  function gardenSurfaceMark(mesh, a, b, c, outline, material, tone, offset) {
    var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    var vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    var length = Math.hypot(nx, ny, nz) || 1, lift = offset === undefined ? .0015 : offset;
    var points = [];
    for (var i = 0; i < outline.length; i++) {
      var u = outline[i][0], v = outline[i][1];
      points.push([a[0] + ux * u + vx * v + nx / length * lift,
        a[1] + uy * u + vy * v + ny / length * lift, a[2] + uz * u + vz * v + nz / length * lift]);
    }
    for (var j = 1; j < points.length - 1; j++) mesh.triangle(points[0], points[j], points[j + 1], material, tone, true);
  }

  // 宽叶簇色块在游戏原生分辨率下仍有数个像素，不以密集噪点模拟枝叶。
  function gardenFoliage(mesh, rings, seed, tone) {
    var sides = rings[0].length;
    for (var side = 0; side < sides; side++) {
      var band = 1 + side % (rings.length - 2), next = (side + 1) % sides;
      var a = rings[band][side], b = rings[band][next], c = rings[band + 1][next], d = rings[band + 1][side];
      gardenSurfaceMark(mesh, a, b, c, [[.10, .14], [.45, .10], [.58, .24], [.29, .57], [.15, .41]],
        9, tone * (1.01 + gardenNoise(side, seed) * .16));
      if (side % 2 === 0) gardenSurfaceMark(mesh, a, c, d,
        [[.14, .18], [.43, .12], [.48, .27], [.26, .53], [.12, .40]], 0, tone * .75);
    }
  }

  // 真正朝任意方向的收细枝条/绳索，交接处藏在树干或石沿内部。
  function gardenBranch(mesh, a, b, radius, endRadius, sides, material, tone, detail) {
    var dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], length = Math.hypot(dx, dy, dz);
    if (!length) return;
    dx /= length; dy /= length; dz /= length;
    var ux = -dy, uy = dx, uz = 0, ul = Math.hypot(ux, uy);
    if (ul < .01) { ux = 1; uy = 0; ul = 1; }
    ux /= ul; uy /= ul;
    var vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
    var lower = [], upper = [];
    for (var i = 0; i < sides; i++) {
      var angle = i * Math.PI * 2 / sides, c = Math.cos(angle), s = Math.sin(angle);
      var x = ux * c + vx * s, y = uy * c + vy * s, z = uz * c + vz * s;
      lower.push([a[0] + x * radius, a[1] + y * radius, a[2] + z * radius]);
      upper.push([b[0] + x * endRadius, b[1] + y * endRadius, b[2] + z * endRadius]);
    }
    for (var side = 0; side < sides; side++) {
      var next = (side + 1) % sides;
      mesh.quad(lower[side], lower[next], upper[next], upper[side], material, tone * (side % 2 ? .97 : 1.03), detail);
    }
    for (var cap = 0; cap < sides; cap++) mesh.triangle(b, upper[cap], upper[(cap + 1) % sides], material, tone, detail);
  }

  function gardenBox(mesh, cx, cy, z, width, depth, height, cut, bevel, material, tone, roundCorners, wearSeed) {
    cut = Math.min(cut, width * .22, depth * .22);
    var inset = Math.min(cut * .5, width * .07, depth * .07), edge = Math.min(bevel, height * .24);
    var worn = wearSeed !== undefined;
    var bands = worn ? [[z, inset * .65], [z + edge * .65, 0], [z + height - edge, 0], [z + height, inset]] :
      [[z, 0], [z + height - edge, 0], [z + height, inset]], rings = [];
    for (var band = 0; band < bands.length; band++) {
      var hx = width * .5 - bands[band][1], hy = depth * .5 - bands[band][1];
      var corner = Math.max(.0001, cut - bands[band][1] * .5), zz = bands[band][0];
      rings.push(roundCorners ? [[cx - hx + corner, cy - hy, zz], [cx + hx - corner, cy - hy, zz],
        [cx + hx, cy - hy + corner, zz], [cx + hx, cy + hy - corner, zz],
        [cx + hx - corner, cy + hy, zz], [cx - hx + corner, cy + hy, zz],
        [cx - hx, cy + hy - corner, zz], [cx - hx, cy - hy + corner, zz]] :
        [[cx - hx, cy - hy, zz], [cx + hx, cy - hy, zz], [cx + hx, cy + hy, zz], [cx - hx, cy + hy, zz]]);
      if (worn) for (var v = 0; v < rings[band].length; v++) {
        rings[band][v][0] += (gardenNoise(v, wearSeed) - .5) * Math.min(width * .045, .009);
        rings[band][v][1] += (gardenNoise(v + 13, wearSeed) - .5) * Math.min(depth * .045, .009);
      }
    }
    var sides = rings[0].length, last = rings.length - 1;
    for (var row = 0; row < last; row++) for (var i = 0; i < sides; i++) {
      var j = (i + 1) % sides;
      mesh.quad(rings[row][i], rings[row][j], rings[row + 1][j], rings[row + 1][i], material,
        tone * (row === last - 1 ? 1.13 : worn && row === 0 ? .79 : 1));
    }
    if (sides === 4) mesh.quad(rings[last][0], rings[last][1], rings[last][2], rings[last][3], material, tone * 1.04);
    else for (var cap = 0; cap < sides; cap++) mesh.triangle([cx, cy, z + height], rings[last][cap], rings[last][(cap + 1) % sides], material, tone * 1.04);
    return rings;
  }

  function gardenLeaf(mesh, x, y, z, angle, length, width, material, tone) {
    var cx = G.clamp(x, -.48, .48), cy = G.clamp(y, -.48, .48), cz = G.clamp(z, .06, 1.03);
    var ux = Math.cos(angle), uy = Math.sin(angle), base = [cx, cy, cz];
    var tip = [cx + ux * length, cy + uy * length, cz - length * .10];
    var left = [cx + ux * length * .46 - uy * width, cy + uy * length * .46 + ux * width, cz + width * .32];
    var right = [cx + ux * length * .55 + uy * width, cy + uy * length * .55 - ux * width, cz - width * .22];
    mesh.triangle(base, tip, left, material, tone, true); mesh.triangle(base, right, tip, material, tone * .91, true);
    mesh.triangle(tip, base, left, material, tone * .78, true); mesh.triangle(right, base, tip, material, tone * .76, true);
  }

  // 有机多层叶垫：圆润云枕穹顶取代尖锥轮廓，带冷暗底面、波形边缘与暖受光顶梢。
  // profile 省略时为灌木用的三环云枕；树冠传入更圆的剖面，梢头小簇传两环剖面。
  // lean 让上层环朝外偏移并使下缘参差；每个侧面拆成两片明暗略异的三角面，得到碎叶斑驳感。
  function gardenCrownPad(mesh, cx, cy, rx, ry, base, height, sides, seed, lowMat, midMat, topMat, tone, profile, lean) {
    var prof = profile || [[0, .54], [.32, 1.0], [.78, .82]], rows = prof.length, rings = [];
    var lx = lean ? lean[0] : 0, ly = lean ? lean[1] : 0;
    for (var row = 0; row < rows; row++) {
      var ring = [], t = prof[row][0];
      for (var i = 0; i < sides; i++) {
        var angle = (i + .5) * Math.PI * 2 / sides + Math.sin(i * 2.1 + row * 1.5 + seed) * .12;
        var wave = 1 + Math.sin(angle * 2 + seed) * .10 + Math.cos(angle * 3 - seed * 1.2) * .07;
        var scale = prof[row][1] * wave * (.89 + gardenNoise(i + row * sides, seed) * .18);
        var zOff = row === 0 ? (lean ? gardenNoise(i, seed + 5) * .10 : 0) : (gardenNoise(i, seed + row * 7) - .5) * .05;
        var px = G.clamp(cx + lx * t + Math.cos(angle) * rx * scale, -.56, .56);
        var py = G.clamp(cy + ly * t + Math.sin(angle) * ry * scale, -.56, .56);
        var pz = G.clamp(base + height * G.clamp(t + zOff, 0, .96), .03, 1.11);
        ring.push([px, py, pz]);
      }
      rings.push(ring);
    }
    var apex = [
      G.clamp(cx + lx + (gardenNoise(1, seed + 31) - .5) * rx * .16, -.55, .55),
      G.clamp(cy + ly + (gardenNoise(2, seed + 31) - .5) * ry * .16, -.55, .55),
      G.clamp(base + height * .96, .04, 1.12)
    ];
    for (var band = 0; band < rows - 1; band++) {
      var mat = band === 0 && rows > 2 ? lowMat : midMat;
      var bandShade = rows === 2 ? .98 : band === 0 ? .94 : 1.02;
      for (var side = 0; side < sides; side++) {
        var next = (side + 1) % sides;
        var dapple = tone * bandShade * (.91 + gardenNoise(side + band * sides, seed + 13) * .18);
        var fleck = dapple * (.93 + gardenNoise(side + band * sides, seed + 17) * .13);
        mesh.triangle(rings[band][side], rings[band][next], rings[band + 1][next], mat, dapple);
        mesh.triangle(rings[band][side], rings[band + 1][next], rings[band + 1][side], mat, fleck);
      }
    }
    for (var top = 0; top < sides; top++) {
      var tj = (top + 1) % sides;
      mesh.triangle(rings[rows - 1][top], rings[rows - 1][tj], apex, topMat, tone * (.95 + gardenNoise(top, seed + 23) * .15));
    }
    var bottomCenter = [G.clamp(cx, -.54, .54), G.clamp(cy, -.54, .54), G.clamp(base + (lean ? height * .06 : 0), .02, 1.08)];
    for (var cap = 0; cap < sides; cap++) {
      mesh.triangle(bottomCenter, rings[0][(cap + 1) % sides], rings[0][cap], lowMat, tone * .80);
    }
    return rings;
  }

  // 带纵裂树皮明暗的三维收细枝干（可跳过隐藏端盖，把面数留给分叉结构）。
  function gardenWoodLimb(mesh, a, b, r0, r1, sides, ridgeMat, furrowMat, tone, detail, cap) {
    var dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], length = Math.hypot(dx, dy, dz);
    if (length < 1e-6) return;
    dx /= length; dy /= length; dz /= length;
    var ux = -dy, uy = dx, uz = 0, ul = Math.hypot(ux, uy);
    if (ul < .01) { ux = 1; uy = 0; ul = 1; }
    ux /= ul; uy /= ul;
    var vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
    var lower = [], upper = [];
    for (var i = 0; i < sides; i++) {
      var angle = i * Math.PI * 2 / sides, c = Math.cos(angle), s = Math.sin(angle);
      var x = ux * c + vx * s, y = uy * c + vy * s, z = uz * c + vz * s;
      lower.push([G.clamp(a[0] + x * r0, -.55, .55), G.clamp(a[1] + y * r0, -.55, .55), G.clamp(a[2] + z * r0, .005, 1.10)]);
      upper.push([G.clamp(b[0] + x * r1, -.55, .55), G.clamp(b[1] + y * r1, -.55, .55), G.clamp(b[2] + z * r1, .005, 1.10)]);
    }
    for (var side = 0; side < sides; side++) {
      var next = (side + 1) % sides;
      mesh.quad(lower[side], lower[next], upper[next], upper[side], side % 2 ? furrowMat : ridgeMat, tone * (side % 2 ? .96 : 1.04), detail);
    }
    if (cap) {
      // cap 传材质编号时用它画断面（如折枝露出的浅色心材），传 true 沿用沟壑色。
      var capMat = cap === true ? furrowMat : cap, capTone = cap === true ? tone * .95 : tone * 1.16;
      for (var k = 0; k < sides; k++) mesh.triangle(b, upper[k], upper[(k + 1) % sides], capMat, capTone, detail);
    }
  }

  // 立体弯曲盘根：从基干平滑过渡至湿土，根脊和苔缝自然衔接。
  function gardenRootButtress(mesh, bx, by, angle, reach, baseZ, width) {
    var c = Math.cos(angle), s = Math.sin(angle);
    var midR = reach * .52;
    var pTop = [bx + c * .075, by + s * .075, baseZ];
    var pMid = [bx + c * midR, by + s * midR, baseZ * .48];
    var pLeft = [bx + c * .07 - s * width, by + s * .07 + c * width, baseZ * .42];
    var pRight = [bx + c * .07 + s * width, by + s * .07 - c * width, baseZ * .42];
    var mLeft = [bx + c * midR - s * (width * .72), by + s * midR + c * (width * .72), baseZ * .16];
    var mRight = [bx + c * midR + s * (width * .72), by + s * midR - c * (width * .72), baseZ * .16];
    var gLeft = [bx + c * reach - s * (width * .32), by + s * reach + c * (width * .32), .008];
    var gRight = [bx + c * reach + s * (width * .32), by + s * reach - c * (width * .32), .008];
    var gTip = [bx + c * (reach * 1.08), by + s * (reach * 1.08), .008];
    mesh.quad(pTop, pRight, mRight, pMid, 1, .94);
    mesh.quad(pTop, pMid, mLeft, pLeft, 12, .92);
    mesh.triangle(pMid, mRight, gTip, 13, .92);
    mesh.triangle(pMid, gTip, mLeft, 13, 1.02);
    mesh.triangle(mRight, gRight, gTip, 11, .90);
    mesh.triangle(mLeft, gTip, gLeft, 11, .86);
  }

  function buildGardenTree(variant) {
    var mesh = new GardenMesh(), v = variant & 3, seed = 37 + v * 29;
    // 四种差异鲜明的自然林木姿态：古橡展冠、临路斜木、叠冠乔木、双叉老木。
    var configs = [
      {
        trunk: [[0, 0, .008, .128], [.012, -.009, .11, .094], [.018, -.011, .28, .072], [-.012, .012, .45, .052], [.018, -.008, .61, .031]],
        boughs: [
          [[.012, -.006, .32], [-.18, -.05, .44], [-.30, -.09, .54], .038, .022, .012, [-.22, .12, .56]],
          [[.004, .004, .36], [.19, .05, .48], [.31, .09, .58], .037, .021, .012, [.26, -.10, .60]],
          [[-.006, .008, .41], [-.03, -.18, .54], [-.06, -.28, .63], .033, .019, .011, [.10, -.24, .66]],
          [[.006, .004, .47], [-.12, .17, .58], [-.21, .25, .66], .030, .017, .010, null],
          [[.014, -.004, .54], [.10, .14, .67], [.16, .20, .75], .028, .015, .009, null]
        ],
        pads: [
          [-.04, -.02, .27, .25, .42, .29, 6, 14, 15, 0],
          [-.29, -.08, .25, .24, .44, .32, 6, 14, 15, 0],
          [.29, .07, .25, .24, .47, .33, 6, 15, 0, 9],
          [-.05, -.25, .24, .20, .50, .33, 6, 14, 15, 0],
          [-.20, .22, .20, .18, .48, .28, 5, 15, 0, 9],
          [.20, -.20, .19, .17, .52, .29, 5, 14, 15, 9],
          [.04, .06, .27, .25, .61, .39, 6, 15, 0, 16],
          [.18, .21, .18, .17, .57, .31, 5, 0, 9, 16],
          [-.32, .08, .15, .14, .56, .24, 5, 0, 9, 16],
          [.32, -.06, .15, .14, .60, .24, 5, 15, 9, 16]
        ]
      },
      {
        trunk: [[0, 0, .008, .122], [.026, .012, .12, .088], [.066, .028, .29, .066], [.098, .042, .47, .047], [.124, .050, .63, .028]],
        boughs: [
          [[.058, .024, .32], [-.10, -.09, .45], [-.23, -.16, .55], .034, .020, .011, [-.26, .04, .58]],
          [[.078, .033, .37], [.24, .10, .48], [.36, .14, .57], .037, .021, .011, [.34, -.04, .61]],
          [[.096, .040, .45], [.12, -.16, .57], [.16, -.26, .66], .031, .018, .010, [.02, -.24, .68]],
          [[.112, .046, .53], [-.02, .20, .65], [-.08, .28, .73], .028, .016, .009, null],
          [[.120, .048, .58], [.19, .16, .71], [.25, .20, .79], .026, .014, .009, null]
        ],
        pads: [
          [.05, .01, .24, .22, .43, .27, 5, 14, 15, 0],
          [-.22, -.14, .24, .23, .46, .30, 6, 14, 15, 0],
          [.32, .13, .24, .23, .47, .31, 6, 15, 0, 9],
          [.15, -.24, .22, .19, .52, .31, 6, 14, 15, 0],
          [-.12, .22, .21, .18, .54, .30, 5, 15, 0, 9],
          [.10, .08, .26, .24, .63, .38, 6, 15, 0, 16],
          [.28, -.08, .18, .16, .56, .29, 5, 0, 9, 16],
          [-.24, .07, .17, .16, .54, .27, 5, 14, 0, 9],
          [.35, .06, .14, .13, .61, .23, 5, 0, 9, 16],
          [-.06, -.26, .15, .14, .58, .24, 5, 15, 0, 9]
        ]
      },
      {
        trunk: [[0, 0, .008, .120], [-.014, .012, .13, .086], [-.018, -.006, .32, .064], [.008, -.014, .52, .046], [.004, -.004, .70, .026]],
        boughs: [
          [[-.016, -.004, .30], [-.19, .07, .40], [-.31, .11, .48], .035, .020, .011, [-.26, -.08, .51]],
          [[-.010, -.008, .35], [.19, -.07, .45], [.31, -.11, .53], .035, .020, .011, [.25, .09, .56]],
          [[.002, -.012, .47], [-.12, -.18, .60], [-.20, -.25, .69], .030, .017, .010, null],
          [[.006, -.010, .54], [.13, .16, .66], [.21, .24, .75], .028, .016, .009, null],
          [[.004, -.006, .64], [-.04, .06, .78], [.02, -.04, .86], .024, .013, .008, null]
        ],
        pads: [
          [-.29, .10, .24, .22, .40, .26, 6, 14, 15, 0],
          [.29, -.10, .24, .22, .44, .27, 6, 14, 15, 0],
          [-.02, .02, .24, .22, .46, .25, 5, 14, 15, 0],
          [-.20, -.22, .22, .20, .58, .30, 6, 15, 0, 9],
          [.20, .20, .22, .20, .62, .31, 6, 15, 0, 9],
          [-.18, .18, .18, .16, .64, .26, 5, 0, 9, 16],
          [.18, -.16, .18, .16, .66, .26, 5, 15, 0, 9],
          [.00, -.02, .23, .22, .75, .33, 6, 0, 9, 16],
          [-.30, -.08, .15, .14, .47, .22, 5, 14, 0, 9],
          [.28, .10, .15, .14, .51, .22, 5, 15, 9, 16]
        ]
      },
      {
        trunk: [[0, 0, .008, .132], [.014, -.014, .11, .098], [.004, -.006, .26, .078], [-.018, .008, .38, .054], [-.030, .012, .46, .036]],
        boughs: [
          [[.002, -.006, .25], [-.14, -.09, .43], [-.28, -.16, .59], .044, .026, .013, [-.33, .04, .63]],
          [[.006, -.004, .27], [.15, .09, .45], [.29, .16, .61], .043, .025, .013, [.34, -.05, .64]],
          [[-.14, -.09, .43], [-.18, .14, .56], [-.24, .24, .66], .028, .016, .010, null],
          [[.15, .09, .45], [.18, -.15, .58], [.24, -.25, .68], .028, .016, .010, null],
          [[.06, .04, .39], [.02, .04, .62], [.08, .06, .74], .026, .015, .009, null]
        ],
        pads: [
          [.00, .00, .23, .21, .43, .26, 5, 14, 15, 0],
          [-.28, -.16, .25, .23, .49, .34, 6, 14, 15, 0],
          [.29, .16, .25, .23, .52, .35, 6, 15, 0, 9],
          [-.23, .22, .21, .19, .54, .30, 6, 15, 0, 9],
          [.23, -.22, .21, .19, .56, .30, 6, 14, 15, 0],
          [-.12, -.08, .21, .20, .66, .32, 5, 0, 9, 16],
          [.14, .10, .22, .21, .68, .34, 6, 0, 9, 16],
          [.28, -.06, .17, .15, .58, .27, 5, 15, 9, 16],
          [-.32, .04, .15, .14, .60, .23, 5, 0, 9, 16],
          [.04, -.26, .15, .14, .60, .23, 5, 14, 0, 9]
        ]
      }
    ];
    var cfg = configs[v], tProf = cfg.trunk, trunkRings = [];
    // 7 边弯曲树干：根颈先外扩再收腰，表面带纵棱/树皮沟壑与根部苔渍。
    var spine = [[tProf[0][0], tProf[0][1], tProf[0][2], tProf[0][3] * 1.26],
      [tProf[0][0] + (tProf[1][0] - tProf[0][0]) * .40, tProf[0][1] + (tProf[1][1] - tProf[0][1]) * .40, .05, tProf[0][3] * .99]]
      .concat(tProf.slice(1));
    for (var row = 0; row < spine.length; row++) {
      var ring = [], tp = spine[row];
      for (var i = 0; i < 7; i++) {
        var ang = i * Math.PI * 2 / 7 + row * .10 + v * .18;
        var shape = .90 + gardenNoise(i + row * 7, seed + 5) * .20;
        ring.push([tp[0] + Math.cos(ang) * tp[3] * shape, tp[1] + Math.sin(ang) * tp[3] * shape, tp[2]]);
      }
      trunkRings.push(ring);
    }
    var lastBand = trunkRings.length - 2;
    for (var band = 0; band <= lastBand; band++) {
      for (var side = 0; side < 7; side++) {
        var next = (side + 1) % 7;
        // 根颈一圈苔与树皮相间，苔痕沿个别棱面再向上爬一段；其上为沟壑/亮棱/本色交替。
        var mat = band === 0 ? (side % 2 ? 13 : 1) :
          band === 1 ? (side % 2 ? 11 : (side % 3 === 0 ? 13 : 1)) : (side % 2 ? 11 : (side % 3 === 0 ? 12 : 1));
        var shade = (band === lastBand ? .86 : band === 0 ? .90 : 1.0) * (.92 + gardenNoise(side + band * 7, seed + 17) * .16);
        mesh.quad(trunkRings[band][side], trunkRings[band][next], trunkRings[band + 1][next], trunkRings[band + 1][side], mat, shade);
      }
    }
    // 6 条弯曲立体盘根，稳稳抓地。
    for (var root = 0; root < 6; root++) {
      var rAng = root * Math.PI / 3 + v * .25 + (gardenNoise(root, seed + 3) - .5) * .24;
      var reach = .195 + gardenNoise(root, seed + 7) * .058;
      gardenRootButtress(mesh, tProf[0][0], tProf[0][1], rAng, reach, .118, .036);
    }
    // 一级主枝（两段自然微弯）+ 二级分叉细枝 + 枝梢探出叶团的细梢（后两者远景自动剔除）。
    for (var b = 0; b < cfg.boughs.length; b++) {
      var bg = cfg.boughs[b];
      gardenWoodLimb(mesh, bg[0], bg[1], bg[3], bg[4], 5, 1, 11, .96, false, false);
      gardenWoodLimb(mesh, bg[1], bg[2], bg[4], bg[5], 4, 1, 11, .92, false, false);
      if (bg[6]) {
        gardenWoodLimb(mesh, bg[1], bg[6], bg[4] * .84, bg[5] * .85, 3, 1, 11, .90, true, false);
      }
      if (b < 4) {
        var tipAng = Math.atan2(bg[2][1] - bg[1][1], bg[2][0] - bg[1][0]) + (b % 2 ? .55 : -.55);
        gardenWoodLimb(mesh, bg[2], [bg[2][0] + Math.cos(tipAng) * .075, bg[2][1] + Math.sin(tipAng) * .075, bg[2][2] + .065],
          bg[5] * .62, .004, 3, 12, 11, .98, true, false);
      }
    }
    // 中干一截折断的旧枝桩，断面露出浅色心材（近景细节）。
    var stubAt = spine[3], stubAng = v * 1.7 + 2.1 + gardenNoise(3, seed + 59) * 1.2, stubZ = stubAt[2] * .78;
    gardenWoodLimb(mesh, [stubAt[0], stubAt[1], stubZ],
      [stubAt[0] + Math.cos(stubAng) * .115, stubAt[1] + Math.sin(stubAng) * .115, stubZ + .035], .026, .018, 3, 1, 11, .95, true, 12);
    // 10 组层次错落的立体叶垫：更圆的穹顶剖面、朝外伸展、下缘参差，暗部/中层/受光顶梢自然过渡。
    var padProfile = [[0, .50], [.36, 1.0], [.80, .68]], padRings = [];
    for (var p = 0; p < cfg.pads.length; p++) {
      var pd = cfg.pads[p];
      padRings.push(gardenCrownPad(mesh, pd[0], pd[1], pd[2], pd[3], pd[4], pd[5], pd[6],
        seed + p * 19, pd[7], pd[8], pd[9], p >= 6 ? 1.04 : .99, padProfile, [pd[0] * .10, pd[1] * .10]));
    }
    // 3 个梢头/垂枝小叶簇：一高两低挂在侧向主叶团外缘，其一染枯黄，拉开冠层疏密与高低层次。
    var tuftProfile = [[0, .60], [.46, 1.0]], tuftRings = [];
    for (var tuft = 0; tuft < 3; tuft++) {
      var host = cfg.pads[1 + tuft], high = tuft === 0;
      var out = Math.atan2(host[1], host[0]) + (gardenNoise(tuft, seed + 91) - .5) * 1.6;
      var dist = host[2] * (.78 + gardenNoise(tuft, seed + 93) * .22);
      var tr = .105 + gardenNoise(tuft, seed + 95) * .035, th = .16 + gardenNoise(tuft, seed + 97) * .06;
      var tx = host[0] + Math.cos(out) * dist, ty = host[1] + Math.sin(out) * dist, far = Math.hypot(tx, ty), limit = .50 - tr;
      if (far > limit) { tx *= limit / far; ty *= limit / far; }
      var tz = high ? Math.min(1.02 - th, host[4] + host[5] * (.55 + gardenNoise(tuft, seed + 99) * .20)) :
        Math.max(.30, host[4] - .05 + gardenNoise(tuft, seed + 99) * .06);
      var accent = tuft === 1 + (v & 1);
      tuftRings.push(gardenCrownPad(mesh, tx, ty, tr, tr * .92, tz, th, 4, seed + 211 + tuft * 13,
        high ? 15 : 18, high ? 0 : (accent ? 15 : 14), accent ? 17 : (high ? 16 : 15), high ? 1.04 : .98,
        tuftProfile, [Math.cos(out) * .03, Math.sin(out) * .03]));
    }
    // 近景精细树皮纵沟、基部苔斑与中干地衣（detail=true，远景自动剔除）。
    for (var bark = 0; bark < 7; bark++) for (var bBand = 2; bBand < 4; bBand++) {
      var u = .28 + gardenNoise(bark + bBand * 7, seed + 41) * .28, w = bark % 2 ? .075 : .045;
      mesh.quad(
        gardenSkinPoint(trunkRings, bBand, bark, u - w, .08, .0014),
        gardenSkinPoint(trunkRings, bBand, bark, u + w, .08, .0014),
        gardenSkinPoint(trunkRings, bBand, bark, u + w * .5, .92, .0014),
        gardenSkinPoint(trunkRings, bBand, bark, u - w * .5, .92, .0014),
        bark % 2 ? 11 : 12, bark % 2 ? .86 : 1.08, true);
    }
    for (var moss = 0; moss < 4; moss++) {
      var face = (moss * 2 + v) % 7, mNext = (face + 1) % 7;
      gardenSurfaceMark(mesh, trunkRings[1][face], trunkRings[1][mNext], trunkRings[2][mNext],
        [[.10, .06], [.64, .10], [.40, .38], [.12, .48]], 3, .88);
    }
    for (var lichen = 0; lichen < 3; lichen++) {
      var lFace = (lichen * 3 + v + 1) % 7, lNext = (lFace + 1) % 7, lRow = 2 + lichen % 2;
      gardenSurfaceMark(mesh, trunkRings[lRow][lFace], trunkRings[lRow][lNext], trunkRings[lRow + 1][lNext],
        [[.22, .30], [.50, .26], [.56, .46], [.30, .58]], 19, .96 + lichen * .05, .0022);
    }
    // 26 组双面折叶簇点缀外缘受光冠梢与垂枝边缘，另 6 组落在小叶簇上，破除几何硬轮廓。
    for (var leaf = 0; leaf < 26; leaf++) {
      var cluster = leaf % padRings.length, ringSet = padRings[cluster], sides = ringSet[0].length;
      var lSide = (leaf * 2 + v) % sides, lBand = leaf % 3 === 0 ? 1 : 2;
      var skin = gardenSkinPoint(ringSet, Math.min(1, lBand - 1), lSide, .35 + (leaf % 3) * .16, .35 + (leaf % 2) * .35, .003);
      var lAngle = (lSide + .65) * Math.PI * 2 / sides + (gardenNoise(leaf, seed + 89) - .5) * .5;
      var lMat = leaf % 3 === 0 ? 16 : 9;
      gardenLeaf(mesh, skin[0], skin[1], skin[2], lAngle, .066 + (leaf % 3) * .009, .027, lMat,
        1.03 + gardenNoise(leaf, seed + 83) * .16);
    }
    for (var tLeaf = 0; tLeaf < 6; tLeaf++) {
      var tSet = tuftRings[tLeaf % 3], tSide = (tLeaf + v) % 4;
      var tSkin = gardenSkinPoint(tSet, 0, tSide, .40 + (tLeaf % 2) * .18, .45, .003);
      gardenLeaf(mesh, tSkin[0], tSkin[1], tSkin[2], (tSide + .6) * Math.PI * .5 + (gardenNoise(tLeaf, seed + 101) - .5) * .6,
        .058 + (tLeaf % 3) * .008, .024, tLeaf % 3 === 1 + (v & 1) ? 17 : 9, 1.02 + gardenNoise(tLeaf, seed + 103) * .14);
    }
    return mesh.finish();
  }

  function buildGardenBush(variant) {
    var mesh = new GardenMesh(), v = variant & 3, seed = 83 + v * 23;
    var layouts = [
      [[-.21, .02, .25, .30, .06, .74, 14, 15, 0], [.21, -.03, .26, .29, .08, .80, 14, 0, 9],
       [0, -.10, .28, .26, .22, .74, 15, 0, 16], [-.02, .20, .24, .19, .05, .58, 14, 15, 0]],
      [[-.23, -.08, .26, .26, .06, .80, 14, 15, 0], [.18, .08, .27, .27, .10, .82, 15, 0, 9],
       [.04, -.16, .24, .22, .24, .70, 15, 0, 16], [-.10, .20, .22, .20, .05, .60, 14, 15, 9]],
      [[-.18, .08, .27, .27, .05, .68, 14, 15, 0], [.22, .02, .25, .26, .06, .72, 14, 0, 9],
       [-.04, -.14, .26, .25, .14, .76, 15, 0, 9], [.06, .04, .22, .21, .30, .68, 0, 9, 16]],
      [[-.22, -.02, .24, .28, .08, .76, 14, 15, 0], [.20, -.06, .24, .26, .06, .72, 14, 15, 0],
       [.02, .12, .26, .24, .18, .80, 15, 0, 16], [-.06, -.16, .21, .20, .24, .66, 15, 0, 9]]
    ];
    var clumps = layouts[v], clumpRings = [];
    for (var i = 0; i < clumps.length; i++) {
      var b = clumps[i];
      gardenWoodLimb(mesh, [0, 0, .012], [b[0] * .68, b[1] * .85, .44], .019, .009, 4, 1, 11, .88, false, false);
      clumpRings.push(gardenCrownPad(mesh, b[0], b[1], b[2], b[3], b[4], b[5], 6, seed + i * 17, b[6], b[7], b[8], i === 2 ? 1.06 : 1));
    }
    for (var leaf = 0; leaf < 18; leaf++) {
      var pad = clumpRings[leaf % 4], side = (leaf * 2 + v) % 6;
      var skin = gardenSkinPoint(pad, leaf % 2, side, .42, .28 + (leaf % 3) * .22, .003);
      gardenLeaf(mesh, skin[0], skin[1], skin[2], (side + .8) * Math.PI * 2 / 6 + (gardenNoise(leaf, seed + 5) - .5) * .4,
        .076, .031, leaf % 3 === 0 ? 16 : 9, 1.04 + gardenNoise(leaf, seed) * .17);
    }
    return mesh.finish();
  }

  function gardenStoneMarks(mesh, rings, side, seed, tone, damp) {
    var next = (side + 1) % rings[0].length, low = rings[1], high = rings[rings.length - 2];
    var a = low[side], b = low[next], c = high[next], d = high[side];
    var stain = .72 + gardenNoise(side, seed) * .15;
    gardenSurfaceMark(mesh, a, b, c, [[.06, .04], [.65, .04], [.69, .13], [.42, .22], [.20, .16], [.08, .24]],
      damp ? 8 : 0, tone * stain);
    gardenSurfaceMark(mesh, a, c, d, [[.17, .16], [.44, .10], [.45, .21], [.24, .30], [.13, .25]], 0, tone * 1.13);
    // 偶发细裂缝，避免每块石头都带相同花纹。
    if (seed % 3 === 0) {
      gardenSurfaceMark(mesh, a, c, d, [[.32, .31], [.34, .31], [.31, .48], [.29, .48]], 8, .68);
      gardenSurfaceMark(mesh, a, c, d, [[.29, .48], [.31, .48], [.43, .50], [.42, .52]], 8, .68);
    }
  }

  function gardenCoping(mesh, x, y, width, depth, seed) {
    var tone = 1.05 + gardenNoise(3, seed) * .15;
    var rings = gardenBox(mesh, x, y, .944, width, depth, .151, .028, .036, 0, tone, true, seed);
    var top = rings[rings.length - 1], center = [x, y, 1.095];
    for (var side = 0; side < top.length; side += 2) {
      var next = (side + 1) % top.length;
      gardenSurfaceMark(mesh, center, top[side], top[next],
        [[.11, .10], [.68, .10], [.57, .24], [.16, .56], [.06, .40]], 0, tone * (side % 4 ? .84 : 1.11));
    }
    gardenStoneMarks(mesh, rings, y > 0 ? 4 : 0, seed, tone, false);
  }

  function buildGardenWell() {
    var mesh = new GardenMesh();
    gardenBox(mesh, 0, 0, .025, 1.08, 1.08, .09, .055, .02, 8, 1.10, true, 91);
    // 井底暗水只占空口，不在井沿高度盖上一块实心顶板。
    mesh.quad([-.34, -.34, .126], [.34, -.34, .126], [.34, .34, .126], [-.34, .34, .126], 7, .92);
    mesh.quad([-.23, -.18, .127], [.18, -.12, .127], [.23, -.09, .127], [-.19, -.15, .127], 7, 1.20, true);
    for (var course = 0; course < 3; course++) {
      var z = .13 + course * .276, height = .257;
      // 交替错缝砌块。东西两边收进角石，避免四壁重叠闪烁。
      var cuts = course % 2 ? [-.49, -.32, 0, .32, .49] : [-.49, -.17, .17, .49];
      for (var side = -1; side <= 1; side += 2) {
        for (var block = 0; block < cuts.length - 1; block++) {
          var width = cuts[block + 1] - cuts[block] - .008, x = (cuts[block] + cuts[block + 1]) * .5;
          var seed = block + course * 19 + side + 53;
          var tone = .89 + gardenNoise(block + course * 7, side + 71) * .24;
          var rings = gardenBox(mesh, x, side * .415, z, width, .15, height, .022, .024, 0, tone, false, seed);
          gardenStoneMarks(mesh, rings, side > 0 ? 2 : 0, seed, tone, course === 0);
        }
        var sideCuts = course % 2 ? [-.332, -.12, .12, .332] : [-.332, 0, .332];
        for (var stone = 0; stone < sideCuts.length - 1; stone++) {
          var depth = sideCuts[stone + 1] - sideCuts[stone] - .008, y = (sideCuts[stone] + sideCuts[stone + 1]) * .5;
          var sideSeed = stone + course * 17 + side + 91;
          var sideTone = .91 + gardenNoise(stone + course * 11, side + 37) * .22;
          var sideRings = gardenBox(mesh, side * .415, y, z, .15, depth, height, .022, .024, 0, sideTone, false, sideSeed);
          gardenStoneMarks(mesh, sideRings, side > 0 ? 1 : 3, sideSeed, sideTone, course === 0);
        }
      }
    }
    // 较暗的内壁与外砌石独立，井口始终有可读的深度。
    for (var inner = -1; inner <= 1; inner += 2) {
      var x = inner * .330, y = inner * .330;
      if (inner > 0) {
        mesh.quad([-.330, y, .13], [.330, y, .13], [.330, y, .94], [-.330, y, .94], 8, .90);
        mesh.quad([x, .330, .13], [x, -.330, .13], [x, -.330, .94], [x, .330, .94], 8, .96);
      } else {
        mesh.quad([.330, y, .13], [-.330, y, .13], [-.330, y, .94], [.330, y, .94], 8, .90);
        mesh.quad([x, -.330, .13], [x, .330, .13], [x, .330, .94], [x, -.330, .94], 8, .96);
      }
    }
    for (var edge = -1; edge <= 1; edge += 2) {
      for (var cap = -1; cap <= 1; cap++) {
        gardenCoping(mesh, cap * .344, edge * .445, .338, .19, cap + edge * 11 + 47);
        gardenCoping(mesh, edge * .445, cap * .235, .19, .227, cap + edge * 13 + 79);
      }
    }
    for (var moss = 0; moss < 7; moss++) {
      var mx = -.38 + moss * .12 + (gardenNoise(moss, 61) - .5) * .032;
      var my = .496, spread = .025 + gardenNoise(moss, 41) * .029;
      mesh.quad([mx + spread, my, .14], [mx - spread, my, .14],
        [mx - spread * .61, my, .20 + moss % 3 * .016], [mx + spread * .38, my, .18], 3, .81, true);
    }
    // 井沿上的旧绳圈与一段下垂绳，留出中央空口。
    for (var coil = 0; coil < 9; coil++) {
      var a = coil * Math.PI * 2 / 9, b = (coil + 1) * Math.PI * 2 / 9;
      gardenBranch(mesh, [.28 + Math.cos(a) * .050, .435 + Math.sin(a) * .033, 1.108],
        [.28 + Math.cos(b) * .050, .435 + Math.sin(b) * .033, 1.108], .008, .008, 4, 6, .94, true);
    }
    gardenBranch(mesh, [.265, .402, 1.11], [.252, .325, .93], .009, .009, 5, 6, 1, true);
    gardenBranch(mesh, [.252, .325, .93], [.233, .298, .19], .009, .007, 5, 6, .79, true);
    return mesh.finish();
  }

  // 顺板方向的浅木纹与椭圆年轮，粗细克制；远景只留拼板和倒角。
  function gardenGrain(mesh, y, z, depth, vertical, seed) {
    function point(x, v) { return vertical ? [x, y, z + v] : [x, y + v, z]; }
    for (var line = 0; line < 4; line++) {
      var offset = (line - 1.5) * depth * .20, start = -.43 + gardenNoise(line, seed) * .10;
      var end = .28 + gardenNoise(line + 5, seed) * .14, width = .0055 + line % 2 * .003;
      for (var segment = 0; segment < 3; segment++) {
        var x0 = start + (end - start) * segment / 3, x1 = start + (end - start) * (segment + 1) / 3;
        var v0 = offset + Math.sin(x0 * 13 + seed) * depth * .045, v1 = offset + Math.sin(x1 * 13 + seed) * depth * .045;
        if (vertical) mesh.quad(point(x1, v1 - width), point(x0, v0 - width), point(x0, v0 + width), point(x1, v1 + width), 0, line % 2 ? .88 : 1.12, true);
        else mesh.quad(point(x0, v0 - width), point(x1, v1 - width), point(x1, v1 + width), point(x0, v0 + width), 0, line % 2 ? .88 : 1.12, true);
      }
    }
    var knotX = -.19 + gardenNoise(11, seed) * .35;
    for (var ring = 0; ring < 8; ring++) {
      var a = ring * Math.PI / 4, b = (ring + 1) * Math.PI / 4;
      var outer0 = point(knotX + Math.cos(a) * .048, Math.sin(a) * depth * .16);
      var outer1 = point(knotX + Math.cos(b) * .048, Math.sin(b) * depth * .16);
      var inner0 = point(knotX + Math.cos(a) * .030, Math.sin(a) * depth * .085);
      var inner1 = point(knotX + Math.cos(b) * .030, Math.sin(b) * depth * .085);
      if (vertical) mesh.quad(outer1, outer0, inner0, inner1, 0, .81, true);
      else mesh.quad(outer0, outer1, inner1, inner0, 0, .81, true);
    }
  }

  function gardenEndGrain(mesh, x, y, z, depth, height, end) {
    for (var segment = 0; segment < 8; segment++) {
      var a = segment * Math.PI / 4, b = (segment + 1) * Math.PI / 4;
      var p0 = [x, y + Math.cos(a) * depth * .35, z + Math.sin(a) * height * .29];
      var p1 = [x, y + Math.cos(b) * depth * .35, z + Math.sin(b) * height * .29];
      var q0 = [x, y + Math.cos(a) * depth * .26, z + Math.sin(a) * height * .19];
      var q1 = [x, y + Math.cos(b) * depth * .26, z + Math.sin(b) * height * .19];
      if (end > 0) mesh.quad(p0, p1, q1, q0, 10, .84, true);
      else mesh.quad(p1, p0, q0, q1, 10, .84, true);
    }
  }

  function buildGardenBench() {
    var mesh = new GardenMesh();
    for (var x = -1; x <= 1; x += 2) for (var y = -1; y <= 1; y += 2) {
      var height = y < 0 ? .995 : .487;
      gardenBox(mesh, x * .38, y * .32, .008, .063, .155, .05, .01, .012, 4, .94);
      gardenBox(mesh, x * .38, y * .32, .045, .054, .13, height - .045, .01, .018, 4, 1.04);
      gardenBox(mesh, x * .38, y * .32, .36, .063, .14, .066, .01, .015, 5, .82);
    }
    // 座下横梁、两侧榫接框，透空处仍可见四根独立椅腿。
    gardenBox(mesh, 0, 0, .35, .84, .08, .068, .012, .014, 4, .92);
    for (var frame = -1; frame <= 1; frame += 2) {
      gardenBox(mesh, frame * .38, 0, .43, .071, .82, .06, .012, .013, 4, 1.08);
      gardenBranch(mesh, [frame * .38, -.31, .61], [frame * .38, -.12, .46], .018, .016, 4, 4, .92);
    }
    for (var plank = -1; plank <= 1; plank++) {
      var centerY = plank * .28, tone = 1 + plank * .065;
      var plankRings = gardenBox(mesh, 0, centerY, .49, 1, .245, .096, .018, .025, 0, tone, true, 59 + plank * 23);
      gardenGrain(mesh, centerY, .587, .23, false, 59 + plank * 23);
      var top = plankRings[plankRings.length - 1];
      gardenSurfaceMark(mesh, [0, centerY, .586], top[0], top[1],
        [[.10, .07], [.59, .11], [.43, .22], [.09, .42]], 0, tone * 1.15);
      // 端面保留横截年轮；两端缩入倒角，不覆盖板缝。
      for (var end = -1; end <= 1; end += 2) {
        gardenEndGrain(mesh, end * .505, centerY, .539, .23, .067, end);
      }
      for (var bolt = -1; bolt <= 1; bolt += 2) {
        gardenLobe(mesh, bolt * .38, centerY, .010, .024, [[.587, 1], [.598, .75]], 6, 11, 4, 1.30);
      }
    }
    for (var back = 0; back < 2; back++) {
      var z = .68 + back * .18, backY = -.235 - back * .035;
      gardenBox(mesh, 0, backY, z, .96, .091, .14, .016, .019, 0, back ? 1.02 : .95, true, 107 + back * 31);
      gardenGrain(mesh, backY + .048, z + .069, .12, true, 107 + back * 31);
      for (var rivet = -1; rivet <= 1; rivet += 2) {
        gardenBranch(mesh, [rivet * .38, backY + .049, z + .069], [rivet * .38, backY + .062, z + .069], .017, .012, 6, 5, 1.34, true);
      }
    }
    return mesh.finish();
  }

  function drawGardenModel(p, s) {
    var varied = p.kind === 'tree' || p.kind === 'bush';
    var variant = varied ? Math.min(3, Math.floor(G.hash2(Math.round(p.x), Math.round(p.y), 1259) * 4)) : 0;
    var key = p.kind + ':' + variant, mesh = courtyardMeshes[key];
    if (!mesh) {
      mesh = p.kind === 'tree' ? buildGardenTree(variant) : p.kind === 'bush' ? buildGardenBush(variant) :
        p.kind === 'well' ? buildGardenWell() : buildGardenBench();
      courtyardMeshes[key] = mesh;
    }
    if (!(s.sx > 0 && s.sy > 0 && s.h > 0)) return;
    var fr = 1, fg = 1, fb = 1, br = 1, bg = 1, bb = 1;
    if (varied) {
      var spIdx = Math.min(3, Math.floor(G.hash2(Math.round(p.x), Math.round(p.y), 1319) * 4));
      var bIdx = Math.min(3, Math.floor(G.hash2(Math.round(p.x), Math.round(p.y), 1373) * 4));
      var fTints = [[.91, .99, .95], [1.00, 1.04, .92], [.87, .97, 1.03], [1.06, 1.04, .86]];
      var bTints = [[.90, .87, .84], [1.00, .98, .95], [1.07, .99, .89], [.92, .98, .86]];
      var toneJitter = .93 + G.hash2(Math.round(p.x), Math.round(p.y), 1361) * .15;
      fr = fTints[spIdx][0] * toneJitter; fg = fTints[spIdx][1] * toneJitter; fb = fTints[spIdx][2] * toneJitter;
      br = bTints[bIdx][0]; bg = bTints[bIdx][1]; bb = bTints[bIdx][2];
    }
    var palette = [
      [s.cr * fr, s.cg * fg, s.cb * fb],
      [101 * br, 86 * bg, 63 * bb],
      [68 * fr, 89 * fg, 58 * fb],
      [82 * fr, 105 * fg, 66 * fb],
      [72, 80, 74],
      [125, 98, 66],
      [146, 126, 86],
      [37, 59, 62],
      [89, 107, 97],
      [s.cr * 1.14 * fr, s.cg * 1.14 * fg, s.cb * .98 * fb],
      [s.cr * .91, s.cg * .87, s.cb * .79],
      [66 * br, 54 * bg, 41 * bb],
      [116 * br, 99 * bg, 75 * bb],
      [72 * br, 86 * bg, 56 * bb],
      [s.cr * .64 * fr, s.cg * .75 * fg, s.cb * .79 * fb],
      [s.cr * .84 * fr, s.cg * .91 * fg, s.cb * .87 * fb],
      [s.cr * 1.21 * fr, s.cg * 1.20 * fg, s.cb * .91 * fb],
      // 17 枯黄橄榄叶簇、18 冠内深影、19 树干浅灰绿地衣。
      [s.cr * 1.24 * fr, s.cg * 1.06 * fg, s.cb * .74 * fb],
      [s.cr * .52 * fr, s.cg * .64 * fg, s.cb * .74 * fb],
      [128 * br, 134 * bg, 104 * bb]
    ];
    var yaw = p.rot || 0, c = Math.cos(yaw), sn = Math.sin(yaw), camera = P.camera();
    var distance = Math.hypot(p.x - camera.x, p.y - camera.y), detail = G.clamp((320 - distance) / 120, 0, 1);
    var vertices = mesh.vertices, indices = mesh.indices, normals = mesh.normals;
    for (var i = 0; i < mesh.materials.length; i++) {
      if (mesh.details[i] && !detail) continue;
      var n = i * 3, ia = indices[n] * 3, ib = indices[n + 1] * 3, ic = indices[n + 2] * 3;
      var nx = normals[n] / s.sx, ny = normals[n + 1] / s.sy, nz = normals[n + 2] / s.h;
      var norm = Math.hypot(nx, ny, nz), wx = (nx * c - ny * sn) / norm, wy = (nx * sn + ny * c) / norm;
      var color = palette[mesh.materials[i]], tone = mesh.tones[i];
      if (mesh.details[i]) tone = 1 + (tone - 1) * detail;
      var ax = vertices[ia] * s.sx, ay = vertices[ia + 1] * s.sy;
      var bx = vertices[ib] * s.sx, by = vertices[ib + 1] * s.sy;
      var cx = vertices[ic] * s.sx, cy = vertices[ic + 1] * s.sy;
      P.tri(wx, wy, nz / norm, color[0] * tone, color[1] * tone, color[2] * tone,
        p.x + ax * c - ay * sn, p.y + ax * sn + ay * c, vertices[ia + 2] * s.h,
        p.x + bx * c - by * sn, p.y + bx * sn + by * c, vertices[ib + 2] * s.h,
        p.x + cx * c - cy * sn, p.y + cx * sn + cy * c, vertices[ic + 2] * s.h);
    }
  }

  // 场景门的开合取独立门扇进度；solidNow 表示碰撞，不再控制门板是否存在。
  function doorOpening(p, animated) {
    var opening = p.solidNow === false ? 1 : 0;
    if (p.doorway) {
      opening = 0;
      var transition = G.Game && G.Game.doorTransition;
      if (animated !== false && transition && transition.animateDoor) {
        var active = transition.phase === 'in' ? transition.arrivalDoor : transition.sourceDoor;
        if (active === p) opening = transition.doorProgress;
      }
    }
    return Math.max(0, Math.min(1, opening));
  }

  function doorPose(p, s, animated) {
    var yaw = p.rot || 0, opening = doorOpening(p, animated);
    var width = Math.max(8, s.sx - 5.2), depth = Math.max(3.4, s.sy * .5);
    var front = p.doorway ? p.th * P.T * .5 - 4 : 0;
    // 合页轴落在门板背侧边缘，向墙厚内的门洞转动，不扫过门前角色或穿入立框。
    var hinge = P.localToWorld(p.x, p.y, yaw, -width * .5, front - depth * .5);
    var leafYaw = yaw - opening * 1.34;
    var center = P.localToWorld(hinge.x, hinge.y, leafYaw, width * .5, depth * .5);
    return { x: center.x, y: center.y, hinge: hinge, yaw: leafYaw,
      width: width, depth: depth, bottom: 2, top: s.h - 2 };
  }

  function doorBounds(p, animated) {
    if (p.doorStyle === 'iron-double') {
      // 兼容需要单个包围盒的静态光照；掩体检测分别使用两扇门的实时位置。
      var leaves = doorLeafBounds(p, animated), x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (var i = 0; i < leaves.length; i++) {
        var leaf = leaves[i], rx = Math.abs(leaf.c) * leaf.hw + Math.abs(leaf.s) * leaf.hh;
        var ry = Math.abs(leaf.s) * leaf.hw + Math.abs(leaf.c) * leaf.hh;
        x0 = Math.min(x0, leaf.x - rx); x1 = Math.max(x1, leaf.x + rx);
        y0 = Math.min(y0, leaf.y - ry); y1 = Math.max(y1, leaf.y + ry);
      }
      return { x: (x0 + x1) * .5, y: (y0 + y1) * .5, hw: (x1 - x0) * .5, hh: (y1 - y0) * .5,
        c: 1, s: 0, bottom: leaves[0].bottom, top: leaves[0].top, owner: p };
    }
    var d = doorPose(p, propSize(p), animated);
    return { x: d.x, y: d.y, hw: d.width * .5, hh: d.depth * .5,
      c: Math.cos(d.yaw), s: Math.sin(d.yaw), bottom: d.bottom, top: d.top, owner: p };
  }

  // 铁质双扇对开门：两个真实合页轴，门扇在中央留缝，各自反向转动。
  // doorSwing 在森林侧取 -1，使同一扇北门始终朝庭院内开启。
  function ironGatePoses(p, s, animated) {
    var half = Math.max(8, s.sx * .5 - 3.5), gap = 1.2, width = half - gap * .5;
    var yaw = p.rot || 0, angle = doorOpening(p, animated) * 1.40 * (p.doorSwing === -1 ? -1 : 1), leaves = [];
    for (var side = -1; side <= 1; side += 2) {
      var hinge = P.localToWorld(p.x, p.y, yaw, side * half, 0);
      var leafYaw = yaw - side * angle;
      var center = P.localToWorld(hinge.x, hinge.y, leafYaw, -side * width * .5, 0);
      leaves.push({ x: center.x, y: center.y, hinge: hinge, yaw: leafYaw, side: side,
        width: width, depth: 3.2, bottom: 2.2, top: s.h - 2 });
    }
    return leaves;
  }

  function doorLeafBounds(p, animated) {
    if (p.doorStyle !== 'iron-double') return [doorBounds(p, animated)];
    return ironGatePoses(p, propSize(p), animated).map(function (d) {
      return { x: d.x, y: d.y, hw: d.width * .5, hh: d.depth * .5,
        c: Math.cos(d.yaw), s: Math.sin(d.yaw), bottom: d.bottom, top: d.top, owner: p };
    });
  }

  function drawIronGate(p, s) {
    var yaw = p.rot || 0, depth = p.doorway ? p.th * P.T : 14;
    var half = Math.max(8, s.sx * .5 - 3.5), postX = half + 4, pierX = postX + 5.5;
    function frame(x, y, z, w, d, h, r, g, b, boost) {
      P.localBox(p.x, p.y, yaw, x, y, z, w, d, h, r, g, b, boost || 1.08);
    }
    // 灰石门柱嵌进旧围墙，铁框通过三层锚板和穿墙螺栓安装，底脚固定在石基上。
    frame(0, 0, .4, s.sx + 6, depth + 4, 1.5, 120, 132, 118);
    for (var side = -1; side <= 1; side += 2) {
      for (var course = 0; course < 5; course++) {
        var tone = (course + (side > 0 ? 1 : 0)) % 2 ? 6 : 0;
        frame(side * pierX, 0, course * (s.h + 3) / 5, 10.6, depth + 1,
          (s.h + 3) / 5 - .5, 127 + tone, 139 + tone, 122 + tone);
      }
      frame(side * pierX, 0, s.h + 3, 14, depth + 4, 2.6, 150, 157, 137);
      frame(side * pierX, 0, 1, 12, depth + 3, 3, 88, 107, 89);
      frame(side * postX, 0, 1.9, 4.6, 7, s.h + 1, 49, 60, 57, 1.14);
      frame(side * postX, 0, 1.9, 8, 11, 2, 72, 82, 74);
      for (var level = 0; level < 3; level++) {
        var z = 8 + level * (s.h - 17) / 2;
        for (var face = -1; face <= 1; face += 2) {
          var faceY = face * (depth * .5 + .8);
          frame(side * (postX + 3), faceY, z, 11, 1.6, 4.5, 67, 78, 72);
          for (var bolt = 0; bolt < 2; bolt++) {
            frame(side * (postX + .5 + bolt * 5), faceY + face * 1.1, z + 1.4,
              1.5, 1, 1.5, 130, 138, 122);
          }
        }
        // 贯穿墙厚的安装耳板连接到铁立框，圆柱合页轴保持固定。
        frame(side * postX, 0, z + 1, 4.4, depth + 2, 2.1, 65, 76, 70);
        var hinge = P.localToWorld(p.x, p.y, yaw, side * half, 0);
        P.octagonal(hinge.x, hinge.y, z - .6, 2, 2, 6.1, 1, 1, yaw, 89, 100, 89, true);
        P.octagonal(hinge.x, hinge.y, z + 5.5, 2.2, 2.2, .9, 1, .8, yaw, 128, 136, 119, true);
      }
    }
    // 焊接铁质横框；门槛中央的止挡和落地插销孔使闭合位置可读。
    frame(0, 0, s.h + .4, postX * 2 + 5, 7.5, 3, 60, 73, 68, 1.18);
    frame(0, 0, 1.9, 5.2, 6.2, 1.1, 79, 89, 78);

    var leaves = ironGatePoses(p, s, true);
    for (var index = 0; index < leaves.length; index++) {
      var d = leaves[index], width = d.width, bottom = d.bottom, panelTop = s.h * .35, railZ = s.h - 10;
      function leaf(x, y, z, w, thickness, h, r, g, b, boost) {
        P.localBox(d.hinge.x, d.hinge.y, d.yaw, -d.side * x, y, z, w, thickness, h, r, g, b, boost || 1.12);
      }
      // 两扇均为锻铁：厚边框、下部铁板、上部透空竖杆，没有木纹或木芯。
      leaf(width * .5, 0, bottom + 1.2, width - 3, 2, panelTop - bottom - 1.2, 56, 69, 65);
      for (var stile = 0; stile < 2; stile++) {
        leaf(stile ? width - 1.3 : 1.3, 0, bottom, 2.6, d.depth, railZ + 2.2 - bottom, 65, 78, 72);
      }
      for (var rail = 0; rail < 3; rail++) {
        var rz = rail === 0 ? bottom : rail === 1 ? panelTop : railZ;
        leaf(width * .5, 0, rz, width, 3.7, 2.2, 85, 99, 90, 1.17);
      }
      for (var bar = 0; bar < 6; bar++) {
        var bx = 5.2 + bar * (width - 10.4) / 5;
        leaf(bx, 0, panelTop + 2.2, 1.5, 1.8, railZ + 3.6 - panelTop - 2.2, 76, 92, 84);
        var tip = P.localToWorld(d.hinge.x, d.hinge.y, d.yaw, -d.side * bx, 0);
        P.octagonal(tip.x, tip.y, railZ + 3, 1.65, 1.35, 5, 1, .05, d.yaw, 110, 120, 103, true);
      }
      // 双面压边、铆钉、菱形锻铁饰片和拉手都跟随各自门扇转动。
      for (var face = -1; face <= 1; face += 2) {
        for (var trim = 0; trim < 2; trim++) {
          leaf(width * .5, face * 1.3, trim ? panelTop - 3 : bottom + 4,
            width - 9, .7, 1, 103, 115, 100);
          leaf(trim ? width - 4.5 : 4.5, face * 1.3, bottom + 4,
            1, .7, panelTop - bottom - 6, 87, 103, 90);
        }
        for (var rivet = 0; rivet < 4; rivet++) {
          leaf(4.8 + rivet * (width - 9.6) / 3, face * 2.1, panelTop + .55,
            1.1, .8, 1.1, 134, 140, 119);
        }
        var decoX = -d.side * width * .5, decoZ = (panelTop + railZ) * .5 + 2;
        var diamond = [[decoX - 4, decoZ], [decoX, decoZ - 6], [decoX + 4, decoZ], [decoX, decoZ + 6]];
        var corners = diamond.map(function (v) {
          var q = P.localToWorld(d.hinge.x, d.hinge.y, d.yaw, v[0], face * 1.2);
          return [q.x, q.y, v[1]];
        });
        if (face > 0) corners.reverse();
        P.face(-Math.sin(d.yaw) * face, Math.cos(d.yaw) * face, 0, 92, 108, 94,
          corners[0][0], corners[0][1], corners[0][2], corners[1][0], corners[1][1], corners[1][2],
          corners[2][0], corners[2][1], corners[2][2], corners[3][0], corners[3][1], corners[3][2]);
        leaf(width - 5, face * 2, panelTop - 2, 4.4, 1, 10, 48, 60, 57);
        leaf(width - 5, face * 3.4, panelTop, 1.5, 1.4, 5, 123, 132, 115);
        for (var bracket = 0; bracket < 2; bracket++) {
          leaf(width - 5, face * 2.7, panelTop + bracket * 4, 2.3, 2.2, 1.1, 103, 115, 99);
        }
        // 雨后灰绿包浆与少量锈斑集中在下缘、接缝，避开过亮的新金属感。
        leaf(width * .24, face * 1.45, bottom + 2.4, 4.5, .35, 1, 110, 79, 53, 1);
        leaf(width * .65, face * 1.45, bottom + 2.8, 6, .35, 1.2, 65, 88, 68, 1);
        for (var strap = 0; strap < 3; strap++) {
          leaf(4.5, face * 1.9, 9 + strap * (s.h - 17) / 2, 9, 1.1, 2.2, 77, 91, 79);
        }
      }
      if (d.side > 0) {
        leaf(width - 2.1, 2.6, 2.2, 1.2, 1.3, 10, 120, 129, 110);
        leaf(width - 3.2, 2.6, 11, 3.4, 1.3, 1.2, 120, 129, 110);
      }
      if (!(P.coverDrawing && P.coverDrawing())) {
        P.castShadow(d.x, d.y, width * .43, panelTop, .18, p);
        P.shadowDisc(d.x, d.y, width * .42, .20);
      }
    }
  }

  function drawDoor(p, s) {
    if (p.doorStyle === 'iron-double') { drawIronGate(p, s); return; }
    var yaw = p.rot || 0, depth = p.doorway ? p.th * P.T : s.sy * 1.4;
    var front = p.doorway ? depth * .5 - 2 : 0;
    var postX = s.sx * .5 + .2, postWidth = 4.6;
    function frame(lx, ly, z, sx, sy, h, r, g, b, boost) {
      P.localBox(p.x, p.y, yaw, lx, ly, z, sx, sy, h, r, g, b, boost || 1);
    }

    if (p.doorway) {
      // 石砌门套贯穿整块墙厚，两侧嵌入相邻墙砖；横过梁补齐门洞上方。
      var courseH = (s.h + 1) / 3;
      for (var side = -1; side <= 1; side += 2) {
        for (var course = 0; course < 3; course++) {
          var tone = (course + (side > 0 ? 1 : 0)) % 2 ? 7 : 0;
          frame(side * (s.sx * .5 + 2.2), 0, course * courseH,
            6.4, depth + 1.4, courseH - .45, 141 + tone, 149 + tone, 133 + tone, 1.07);
        }
      }
      frame(0, 0, s.h + 1, s.sx + 10.8, depth + 1.4, 3.65, 151, 157, 138, 1.08);
    }

    // 门槛、厚木立框和完整上梁。所有部件共用局部坐标，旋转后仍与墙面对齐。
    frame(0, 1, .55, s.sx + 3, depth + 4, 1.45, 133, 138, 121, 1.12);
    for (var post = -1; post <= 1; post += 2) {
      frame(post * postX, front, 1.3, postWidth, 8, s.h + .7,
        s.cr * .64, s.cg * .60, s.cb * .54, 1.1);
      frame(post * postX, front + 4.25, 3.3, postWidth * .65, .7, s.h - 4,
        s.cr * .9, s.cg * .82, s.cb * .7, 1.08);
      frame(post * postX, front, 1.5, postWidth + 1, 8.6, 4, 75, 78, 70, 1.07);
    }
    frame(0, front, s.h - 1, s.sx + 5.6, 8.6, 4,
      s.cr * .77, s.cg * .69, s.cb * .59, 1.12);

    // 门扇围绕真实合页转动，木板、铁箍和把手随门扇一起转动；开门也不删除几何。
    var d = doorPose(p, s, true), height = d.top - d.bottom;
    function leaf(lx, ly, z, sx, sy, h, r, g, b, boost) {
      P.localBox(d.hinge.x, d.hinge.y, d.yaw, lx, ly + d.depth * .5, z, sx, sy, h, r, g, b, boost || 1);
    }
    leaf(d.width * .5, 0, d.bottom, d.width, d.depth, height,
      s.cr * .55, s.cg * .49, s.cb * .43, 1.06);
    for (var plank = 0; plank < 5; plank++) {
      var toneWood = [1.04, .91, 1, .95, 1.07][plank];
      leaf((plank + .5) * d.width / 5, 0, d.bottom + .35,
        d.width / 5 - .45, d.depth + .15, height - .7,
        s.cr * toneWood, s.cg * toneWood * .89, s.cb * toneWood * .77, 1.1);
    }
    // 两面都建模，南墙的背面、开启后的侧面也能读出实体门板。
    for (var face = -1; face <= 1; face += 2) {
      var skin = face * (d.depth * .5 + .45);
      for (var band = 0; band < 2; band++) {
        var bz = d.bottom + height * (band ? .76 : .23);
        leaf(d.width * .5, skin, bz, d.width * .94, .8, 2.8, 69, 76, 73, 1.14);
        leaf(.8, skin + face * .45, bz - .7, 1.6, 1.8, 4.2, 108, 111, 91, 1.12);
        for (var bolt = 0; bolt < 2; bolt++) {
          leaf(d.width * (bolt ? .84 : .17), skin + face * .6, bz + .8,
            1.1, .65, 1.1, 171, 151, 108, 1.12);
        }
      }
      for (var grain = 0; grain < 3; grain++) {
        leaf(d.width * (.15 + grain * .3), face * (d.depth * .5 + .12),
          d.bottom + height * (.33 + grain % 2 * .09), .45, .2, height * .23,
          s.cr * .7, s.cg * .62, s.cb * .54, 1);
      }
      var handleX = d.width * .79, handleZ = d.bottom + height * .47;
      leaf(handleX, skin, handleZ - 1, 3.4, .9, 6.6, 77, 82, 75, 1.1);
      leaf(handleX - 1.1, skin + face * 1.1, handleZ, .9, 1.4, 4.2, 193, 157, 91, 1.12);
      leaf(handleX + 1.1, skin + face * 1.1, handleZ, .9, 1.4, 4.2, 193, 157, 91, 1.12);
      leaf(handleX, skin + face * 1.6, handleZ, 3, .7, .9, 205, 174, 108, 1.12);
      leaf(handleX, skin + face * 1.6, handleZ + 3.3, 3, .7, .9, 205, 174, 108, 1.12);
    }
    if (!(P.coverDrawing && P.coverDrawing())) {
      P.castShadow(d.x, d.y, d.width * .45, d.top, .20, p);
      P.shadowDisc(d.x, d.y, d.width * .4, .24);
    }
  }

  // 桌边陶盆：低面数叶片与木材走同一套真实光照，避免贴图装饰悬浮。
  function deskPlant(p, s, yaw) {
    if (!P.tri) return;
    var center = P.localToWorld(p.x, p.y, yaw, s.sx * .31, -s.sy * .12);
    var x = center.x, y = center.y, z = s.h + 3;
    P.octagonal(x, y, z, 2.4, 2.4, 4.2, .72, 1, yaw, 162, 105, 73, true);
    P.octagonal(x, y, z + 3.8, 2.7, 2.7, 1, 1, 1, yaw, 185, 129, 86, true);
    for (var i = 0; i < 5; i++) {
      var a = yaw + i * 2.4, length = 4.6 + i % 2 * 1.6;
      var dx = Math.cos(a) * length, dy = Math.sin(a) * length;
      var wx = -Math.sin(a) * 1.4, wy = Math.cos(a) * 1.4;
      var base = z + 4.6, tip = base + 5 + i % 3;
      P.tri(0, 0, 1, 99, 145 + i % 2 * 12, 86,
        x, y, base, x + dx * .55 + wx, y + dy * .55 + wy, tip - 1, x + dx, y + dy, tip);
      P.tri(0, 0, 1, 79, 121 + i % 2 * 10, 73,
        x, y, base, x + dx, y + dy, tip, x + dx * .55 - wx, y + dy * .55 - wy, tip - 1);
      P.tri(0, 0, -1, 68, 100, 65,
        x + dx, y + dy, tip, x + dx * .55 + wx, y + dy * .55 + wy, tip - 1, x, y, base);
      P.tri(0, 0, -1, 68, 100, 65,
        x + dx * .55 - wx, y + dy * .55 - wy, tip - 1, x + dx, y + dy, tip, x, y, base);
    }
  }

  /* 近景可读的结构细节。它们直接落在现有道具表面上，使用同一真实光照与深度缓冲；
     只增加外观几何，不改变道具尺寸、碰撞、交互锚点或地图数据。 */
  function drawJoineryDetails(p, s) {
    var x = p.x, y = p.y;
    var yaw = p.rot || (p.kind === 'stele' ? 0.785398 : p.kind === 'barrel' ? 0.3927 : 0);
    var goldR = G.clamp(Math.round(s.cr * 1.3 + 20), 24, 230);
    var goldG = G.clamp(Math.round(s.cg * 1.14 + 25), 24, 230);
    var goldB = G.clamp(Math.round(s.cb * 0.78 + 12), 24, 230);

    function local(lx, ly, z, sx, sy, h, r, g, b, boost) {
      P.localBox(x, y, yaw, lx, ly, z, sx, sy, h, r, g, b, boost || 1);
    }
    function stud(lx, ly, z, size) {
      local(lx, ly, z, size, size, 1.2, goldR, goldG, goldB, 1.12);
    }
    function frontPatch(lx, ly, z, width, height, r, g, b) {
      var left = P.localToWorld(x, y, yaw, lx - width * 0.5, ly);
      var right = P.localToWorld(x, y, yaw, lx + width * 0.5, ly);
      P.face(-Math.sin(yaw), Math.cos(yaw), 0, r, g, b,
        right.x, right.y, z, left.x, left.y, z,
        left.x, left.y, z + height, right.x, right.y, z + height);
    }

    switch (p.kind) {
      case 'desk': {
        var front = s.sy * 0.51;
        // 抽屉面、压条、双侧桌腿与榫接端头。
        local(0, front, s.h * 0.63, s.sx * 0.55, 1.25, 2.2,
          s.cr * 0.66, s.cg * 0.63, s.cb * 0.58, 1.06);
        local(0, front + 0.82, s.h * 0.64, 5, 1, 1.3, goldR, goldG, goldB, 1.1);
        for (var side = -1; side <= 1; side += 2) {
          stud(side * s.sx * 0.28, front + 1.35, s.h * 0.65, 1.45);
          local(side * s.sx * 0.475, 0, s.h * 0.16, 1.5, s.sy * 0.84, 2.2,
            s.cr * 0.72, s.cg * 0.66, s.cb * 0.58, 1);
        }
        // 桌面前后沿的窄拼板，让厚桌板在像素尺寸下仍保有层次。贴图桌面自带板缝和封边，不再叠这两条。
        if (!woodTextured()) {
          local(0, -s.sy * 0.32, s.h + 3.2, s.sx * 0.68, 0.75, 0.75,
            184, 143, 91, 1.03);
          local(0, s.sy * 0.32, s.h + 3.2, s.sx * 0.68, 0.75, 0.75,
            184, 143, 91, 1.03);
        }
        break;
      }
      case 'crate': {
        var crateFront = s.sy * 0.51, crateSkinned = crateTextured(p, s);
        // 前板浅分区与四角包件，铆钉保持为稳定的大像素点。
        // 贴图木箱的板面细节在贴图里：不叠前板分区和箱盖内板，只留四角的黄铜包件和铆钉。
        if (!crateSkinned) local(0, crateFront, s.h * 0.53, s.sx * 0.58, 0.85, s.h * 0.3,
          s.cr * 0.82, s.cg * 0.72, s.cb * 0.56, 1.03);
        for (var cornerX = -1; cornerX <= 1; cornerX += 2) {
          for (var cornerZ = 0; cornerZ <= 1; cornerZ++) {
            local(cornerX * s.sx * 0.44, crateFront + 0.55,
              cornerZ ? s.h * 0.82 : s.h * 0.16, 3.2, 0.9, s.h * 0.22,
              goldR * 0.84, goldG * 0.78, goldB * 0.62, 1.1);
            stud(cornerX * s.sx * 0.44, crateFront + 1.1,
              cornerZ ? s.h * 0.91 : s.h * 0.23, 1.25);
          }
        }
        if (!crateSkinned) local(0, 0, s.h - 1.1, s.sx * 0.72, s.sy * 0.72, 1.1,
          s.cr * 1.08, s.cg * 1.02, s.cb * 0.92, 1.08);
        break;
      }
      case 'barrel': {
        // 三道旧黄铜箍和可辨识的桶塞；桶板纹理顺着八棱桶身排列。
        var hoopLevels = [0.18, 0.48, 0.78];
        for (var hoop = 0; hoop < hoopLevels.length; hoop++) {
          P.octagonal(x, y, s.h * hoopLevels[hoop], s.sx * 0.55, s.sy * 0.55,
            1.25, 1.015, 1.015, yaw, goldR * 0.73, goldG * 0.68,
            goldB * 0.57, true);
        }
        P.octagonal(x, y, s.h + 1.5, 2.5, 2.5, 1.2, 1, 1, yaw, 105, 72, 45, true);
        // 贴图桶身自带板缝，不再叠这八根深色板条。
        for (var stave = 0; stave < 8 && !barrelTextured(); stave++) {
          var staveAngle = yaw + stave * Math.PI / 4;
          var staveRadius = Math.min(s.sx, s.sy) * 0.405;
          P.localBox(x, y, staveAngle, staveRadius, 0, s.h * 0.2,
            0.72, s.sy * 0.15, s.h * 0.6,
            s.cr * 0.63, s.cg * 0.57, s.cb * 0.49, 1.02);
        }
        break;
      }
      case 'shelf': {
        // 侧立柱、层板前沿与书脊压线，把原有书格明确成木框结构。
        for (var post = -1; post <= 1; post += 2) {
          local(post * s.sx * 0.44, s.sy * 0.06, 0,
            s.sx * 0.075, s.sy * 0.13, s.h + 1,
            s.cr * 0.84, s.cg * 0.78, s.cb * 0.67, 1.05);
        }
        for (var level = 1; level <= 3; level++) {
          var shelfZ = s.h * level / 3;
          local(0, s.sy * 0.36, shelfZ, s.sx * 0.95, 1.15, 1.2,
            s.cr * 1.08, s.cg * 1.02, s.cb * 0.9, 1.1);
          var bookZ = shelfZ - s.h / 3 + 2, bookFront = 0.4 + s.sy * 0.31;
          // 书脊条纹贴在现有书本上，每条只提交一面，避免薄盒浪费四个侧面。
          for (var book = 0; book < 4; book++) {
            var bookX = (book - 1.5) * s.sx * 0.19;
            frontPatch(bookX, bookFront + 0.04, bookZ,
              s.sx * 0.055, s.h * 0.12,
              book % 2 ? 152 : 190, book % 2 ? 118 : 142,
              book % 2 ? 77 : 92);
            frontPatch(bookX, bookFront + 0.08, bookZ + s.h * 0.07 + 0.8,
              s.sx * 0.037, 1.1, goldR * 0.8, goldG * 0.76, goldB * 0.67);
          }
        }
        local(0, s.sy * 0.13, s.h - 1, s.sx * 1.04, s.sy * 0.16, 2.3,
          s.cr * 1.12, s.cg * 1.04, s.cb * 0.86, 1.12);
        break;
      }
      case 'lamp': {
        // 矮灯座、承托环、灯笼框和顶盖。灯芯仍与原灯头光源同高。
        P.box(x, y, 3, s.sx * 1.7, s.sy * 1.7, 2, 0, 72, 63, 43, 1.08);
        P.box(x, y, s.h * 0.56, s.sx * 0.55, s.sy * 0.55, 2, 0,
          goldR * 0.75, goldG * 0.68, goldB * 0.54, 1.12);
        for (var frameX = -1; frameX <= 1; frameX += 2) {
          for (var frameY = -1; frameY <= 1; frameY += 2) {
            P.localBox(x, y, 0, frameX * s.sx * 0.53, frameY * s.sy * 0.53,
              s.h + 3, 0.8, 0.8, 9, 107, 81, 48, 1.12);
          }
        }
        P.box(x, y, s.h + 13, s.sx * 1.55, s.sy * 1.55, 2, 0,
          goldR * 0.82, goldG * 0.76, goldB * 0.63, 1.12);
        P.box(x, y, s.h + 16, s.sx * 1.12, s.sy * 1.12, 2.4, 0,
          105, 75, 43, 1.08);
        var lampOn = p.lit !== false;
        P.emissive(lampOn);
        P.octagonal(x, y, s.h + 5, s.sx * 0.32, s.sy * 0.32, 7,
          0.8, 1, 0, lampOn ? 239 : 68, lampOn ? 173 : 61, lampOn ? 82 : 49, true);
        P.emissive(false);
        break;
      }
      case 'pillar': {
        // 基座/柱头的分节压边与竖向凹槽，仍保留原石柱的宽轮廓。
        var ringLevels = [5, s.h * 0.18, s.h * 0.8, s.h - 4];
        for (var ring = 0; ring < ringLevels.length; ring++) {
          P.octagonal(x, y, ringLevels[ring], s.sx * 0.54, s.sy * 0.54,
            2.2, 1.08, 1.08, yaw, 166, 153, 119, true);
        }
        for (var flute = 0; flute < 8; flute++) {
          var fluteAngle = yaw + flute * Math.PI / 4;
          var fluteRadius = Math.min(s.sx, s.sy) * 0.39;
          P.localBox(x, y, fluteAngle, fluteRadius, 0, 9,
            0.8, 1.3, s.h - 18, 194, 191, 164, 1.08);
        }
        break;
      }
      case 'altar': {
        // 祭台顶部加压沿、碗沿与低调石饰点，增强可触摸的石作厚度。
        P.box(x, y, s.h - 1, s.sx * 1.04, s.sy * 1.04, 2.4, yaw,
          168, 158, 130, 1.08);
        P.box(x, y, s.h * 1.58, s.sx * 0.82, s.sy * 0.82, 2, yaw,
          goldR * 0.85, goldG * 0.78, goldB * 0.62, 1.1);
        P.octagonal(x, y, s.h * 1.6 + 2.1, s.sx * 0.19, s.sy * 0.19,
          1.2, 0.86, 1, yaw, 143, 82, 64, true);
        for (var altarCorner = -1; altarCorner <= 1; altarCorner += 2) {
          stud(altarCorner * s.sx * 0.37, altarCorner * s.sy * 0.37, s.h - 1, 1.8);
        }
        break;
      }
      case 'stele': {
        // 碑座压边与浅刻符号用凹色而非发光贴纸表达。
        P.box(x, y, 0, s.sx * 1.18, s.sy * 1.18, 3, yaw,
          116, 126, 108, 1.08);
        P.box(x, y, s.h + 3, s.sx * 1.29, s.sy * 1.29, 2, yaw,
          177, 166, 134, 1.12);
        for (var glyph = 0; glyph < 5; glyph++) {
          var glyphY = s.h * (0.35 + glyph * 0.075);
          local(0, s.sy * 0.52, glyphY, 1.1, 0.65, 4.8,
            78 + glyph * 3, 118 + glyph * 2, 104 + glyph * 2, 1.05);
          local(1.8, s.sy * 0.52, glyphY + 1.1, 1.1, 0.65, 2.8,
            goldR * 0.7, goldG * 0.7, goldB * 0.62, 1.08);
        }
        break;
      }
      default: break;
    }
  }

  function drawProp(p, time) {
    if (!P || p.broken) return;
    if (p.kind === 'house' && G.Views.buildings) { G.Views.buildings.draw(p); return; }
    if (p.kind === 'chest' && G.Chests) { G.Chests.draw(p); return; }
    var s = propSize(p);
    if (s.k.decorative) {
      var cam = P.camera();
      var margin = Math.max(s.sx, s.sy, s.h);
      if (Math.abs(p.x - cam.x) > 520 + margin || p.y < cam.y - 520 - margin || p.y > cam.y + 340 + margin) return;
    }
    if (p.breakFlash > 0) { s.cr = Math.min(240, s.cr + 55); s.cg += 35; s.cb += 20; }
    if (p.kind === 'door') { drawDoor(p, s); return; }
    var i, lx, ly;

    /* 贴地阴影：有高度的东西不给影子就会"浮"在地砖上。
       书架和祭坛这类高家具也会根据附近场景灯具投出长影，
       方向取决于实际灯光位置，不随玩家位置旋转。 */
    /* 半透明回绘只重画物体本身，避免重复提交同一物体的接触影和长影。 */
    var ghost = P.coverDrawing && P.coverDrawing();
    if (!s.k.flat && !s.k.mounted && s.h > 6 && !ghost) {
      var pr = Math.max(s.sx, s.sy) * 0.5;
      P.castShadow(p.x, p.y, pr, s.h, 0.20, p);
      P.shadowDisc(p.x, p.y, pr, 0.3);
    }

    switch (p.kind) {
      case 'tree': case 'bush': case 'well': case 'bench': drawGardenModel(p, s); break;
      case 'urn': {
        var urnYaw = p.rot || 0, rx = s.sx * .5, ry = s.sy * .5;
        P.octagonal(p.x, p.y, 0, rx, ry, s.h * .55, .60, 1, urnYaw, s.cr, s.cg, s.cb, false);
        P.octagonal(p.x, p.y, s.h * .55, rx, ry, s.h * .29, 1, .53, urnYaw, s.cr * 1.07, s.cg * 1.04, s.cb, false);
        P.octagonal(p.x, p.y, s.h * .84, rx, ry, s.h * .16, .53, .63, urnYaw, s.cr * .83, s.cg * .84, s.cb * .85, false);
        P.octagonal(p.x, p.y, s.h * .93, rx * .47, ry * .47, .1, 1, 1, urnYaw, 45, 38, 30, true);
        P.octagonal(p.x, p.y, s.h * .32, rx * .92, ry * .92, .8, 1, 1, urnYaw, s.cr * .77, s.cg * .78, s.cb * .79, false);
        break;
      }
      case 'planter': {
        var plantYaw = p.rot || 0, potH = s.h * .40, radiusX = s.sx * .28, radiusY = s.sy * .28;
        P.octagonal(p.x, p.y, 0, radiusX, radiusY, potH, .68, 1, plantYaw, s.cr, s.cg, s.cb, false);
        P.octagonal(p.x, p.y, potH, radiusX * 1.08, radiusY * 1.08, s.h * .045, 1, 1, plantYaw, s.cr * 1.12, s.cg * 1.09, s.cb, false);
        P.octagonal(p.x, p.y, potH + .1, radiusX * .91, radiusY * .91, .2, 1, 1, plantYaw, 56, 51, 32, true);
        P.box(p.x, p.y, potH, 1.3, 1.3, s.h * .36, plantYaw, 78, 101, 55, 1);
        for (i = 0; i < 5; i++) {
          var angle = plantYaw + i * 2.4, reach = s.sx * (.33 + i % 2 * .10);
          var ux = Math.cos(angle), uy = Math.sin(angle), width = Math.min(s.sx, s.sy) * .13;
          var tipX = p.x + ux * reach, tipY = p.y + uy * reach, tipZ = s.h * (.74 + i % 3 * .10);
          var ridgeX = p.x + ux * reach * .52, ridgeY = p.y + uy * reach * .52, ridgeZ = Math.min(s.h, tipZ + s.h * .1);
          leafFace(87, 125 + i % 2 * 12, 73, p.x, p.y, potH + 2, ridgeX - uy * width, ridgeY + ux * width, ridgeZ, tipX, tipY, tipZ);
          leafFace(111, 142 + i % 2 * 10, 83, p.x, p.y, potH + 2, tipX, tipY, tipZ, ridgeX + uy * width, ridgeY - ux * width, ridgeZ - 1.5);
        }
        break;
      }
      case 'sack': {
        var sackYaw = p.rot || 0;
        P.octagonal(p.x, p.y, 0, s.sx * .5, s.sy * .5, s.h * .62, .76, 1, sackYaw, s.cr, s.cg, s.cb, false);
        P.octagonal(p.x, p.y, s.h * .62, s.sx * .5, s.sy * .5, s.h * .28, 1, .25, sackYaw, s.cr * .93, s.cg * .94, s.cb * .92, true);
        P.box(p.x, p.y, s.h * .88, s.sx * .23, s.sy * .23, s.h * .12, sackYaw, 99, 83, 54, 1.02);
        for(i = -1; i <= 1; i += 2) P.localBox(p.x, p.y, sackYaw, i * s.sx * .23, s.sy * .40, s.h * .12,
          .65, .6, s.h * .48, 115, 101, 69, 1);
        break;
      }
      case 'books': {
        for (i = 0; i < 3; i++) {
          var bookYaw = (p.rot || 0) + (i - 1) * .13, bookH = s.h / 3;
          var bookW = s.sx * (1 - i * .08), bookD = s.sy * (1 - i * .05), z = .6 + i * bookH;
          var red = i === 1 ? 82 : s.cr, green = i === 1 ? 107 : s.cg, blue = i === 1 ? 96 : s.cb;
          P.box(p.x, p.y, z, bookW, bookD, bookH * .18, bookYaw, red, green, blue, 1);
          P.box(p.x, p.y, z + bookH * .18, bookW * .91, bookD * .90, bookH * .63, bookYaw, 182, 168, 128, 1);
          P.box(p.x, p.y, z + bookH * .81, bookW, bookD, bookH * .19, bookYaw, red, green, blue, 1.06);
        }
        break;
      }
      case 'banner': {
        var yaw = p.rot || 0, cc = Math.cos(yaw), ss = Math.sin(yaw), half = s.sx * .5;
        P.localBox(p.x, p.y, yaw, 0, 0, s.h - 1, s.sx + 5, 1.5, 1.5, 129, 112, 75, 1.1);
        for(i = 0; i < 3; i++) {
          var x0 = -half + i * s.sx / 3, x1 = x0 + s.sx / 3;
          var y0 = i % 2 ? 1.4 : .5, y1 = i % 2 ? .5 : 1.4, bottom = s.h * (.30 + (i === 1 ? 0 : .045));
          var slope = (y0 - y1) / (x1 - x0), len = Math.sqrt(1 + slope * slope), nX = slope / len, nY = 1 / len;
          P.face(nX * cc - nY * ss, nX * ss + nY * cc, 0, s.cr * (i === 1 ? .91 : 1), s.cg, s.cb,
            p.x + x0 * cc - y0 * ss, p.y + x0 * ss + y0 * cc, bottom,
            p.x + x1 * cc - y1 * ss, p.y + x1 * ss + y1 * cc, bottom + (i === 2 ? 1.7 : 0),
            p.x + x1 * cc - y1 * ss, p.y + x1 * ss + y1 * cc, s.h - 1,
            p.x + x0 * cc - y0 * ss, p.y + x0 * ss + y0 * cc, s.h - 1);
        }
        for(i = -1; i <= 1; i += 2) P.localBox(p.x, p.y, yaw, i * half * .78, 1.7, s.h * .39, 1, .2, s.h * .51, 156, 130, 86, 1);
        var centerZ = s.h * .65, badge = s.sx * .19, front = 1.85;
        P.face(-ss, cc, 0, 163, 137, 88,
          p.x - front * ss, p.y + front * cc, centerZ + badge,
          p.x + badge * cc - front * ss, p.y + badge * ss + front * cc, centerZ,
          p.x - front * ss, p.y + front * cc, centerZ - badge,
          p.x - badge * cc - front * ss, p.y - badge * ss + front * cc, centerZ);
        break;
      }
      case 'rug': drawRug(p, s); break;
      case 'desk': {
        var deskYaw = p.rot || 0;
        // 桌下留空，围板与腿连接；碰撞范围仍由地图数据控制。
        if (woodTextured()) {
          // 贴图书桌：围板四面是横纹板（顶面压在桌板下面，不画）；桌板只有顶面贴图，
          // 三个单位厚的板边仍是纯色。原先叠在桌面上的两道浅色笔触由贴图里的板缝代替。
          var apron = woodTexture('deskApron', p);
          texturedBox(p.x, p.y, s.h * 0.70, s.sx * 0.88, s.sy * 0.86, s.h * 0.30, deskYaw,
            s.cr * 0.86, s.cg * 0.86, s.cb * 0.9, 1.02, facesOf(apron, apron, apron, apron, false));
          texturedBox(p.x, p.y, s.h, s.sx * 1.04, s.sy * 1.06, 3, deskYaw, s.cr, s.cg, s.cb, 1.14,
            facesOf(null, null, null, null, woodTexture('deskTop', p)));
        } else {
          P.box(p.x, p.y, s.h * 0.70, s.sx * 0.88, s.sy * 0.86, s.h * 0.30, deskYaw,
            s.cr * 0.86, s.cg * 0.86, s.cb * 0.9, 1.02);
          P.box(p.x, p.y, s.h, s.sx * 1.04, s.sy * 1.06, 3, deskYaw, s.cr, s.cg, s.cb, 1.14);
          // 顺着木板的浅色纹理；宽而少的笔触在低分辨率下也不闪动。
          for (i = -1; i <= 1; i += 2) {
            P.localBox(p.x, p.y, deskYaw, s.sx * .02, i * s.sy * .23, s.h + 3.05,
              s.sx * .82, .45, .12, s.cr * .87, s.cg * .91, s.cb * .90, 1);
          }
        }
        P.localBox(p.x, p.y, deskYaw, 0, s.sy * 0.44, s.h * 0.77, s.sx * 0.45, 1.2, s.h * 0.18,
          s.cr * 1.1, s.cg * 1.1, s.cb, 1.04);
        P.localBox(p.x, p.y, deskYaw, 0, s.sy * 0.49, s.h * 0.82, 4, 2, 1.5, 164, 136, 82, 1);
        for (var dx = -1; dx <= 1; dx += 2) {
          for (var dy = -1; dy <= 1; dy += 2) {
            P.localBox(p.x, p.y, deskYaw, dx * s.sx * 0.38, dy * s.sy * 0.30, 0,
              3.2, 3.2, s.h, s.cr * 0.72, s.cg * 0.72, s.cb * 0.76, 1.04);
          }
        }
        // 桌上的旧书以实体厚度和书脊区分纸张、木面。
        P.localBox(p.x, p.y, deskYaw, -s.sx * 0.18, 0, s.h + 3, 10, 9, 2.5, 84, 122, 110, 1.08);
        P.localBox(p.x, p.y, deskYaw, -s.sx * 0.18 + 0.6, 0, s.h + 5.5, 8, 7, 0.8, 221, 208, 168, 1);
        P.localBox(p.x, p.y, deskYaw, -s.sx * .18, 0, s.h + 6.35, 5, .5, .1, 149, 137, 104, 1);
        deskPlant(p, s, deskYaw);
        break;
      }
      case 'shelf': {
        var shelfYaw = p.rot || 0;
        // 薄背板、侧板和三层搁板，前方开口能看见书脊与空隙。
        var shelfSkinned = woodTextured();
        if (shelfSkinned) {
          // 贴图书架：背板朝外的一面是六块竖板加两道横木条；朝书的一面被书挡住，保持纯色。
          // 两块侧板只给朝外的一面贴竖板；背板和侧板的顶面都压在顶板下面，不画。
          // 层板的端面与背板、侧板的外表面本来在同一个平面上。贴图面和纯色面走两条光栅路径，
          // 同一平面算出的深度会差在末位上，所以把贴图的两种板往外挪 0.04（不到 0.1 个像素），
          // 让它们稳定地盖住层板端面。
          var shelfSide = woodTexture('shelfSide', p), proud = .04;
          texturedLocalBox(p.x, p.y, shelfYaw, 0, -s.sy * 0.42 - proud, 0, s.sx, s.sy * 0.16, s.h,
            s.cr * 0.65, s.cg * 0.65, s.cb * 0.68, 1.04, facesOf(null, woodTexture('shelfBack', p), null, null, false));
          for (i = -1; i <= 1; i += 2) {
            texturedLocalBox(p.x, p.y, shelfYaw, i * (s.sx * 0.45 + proud), 0, 0, s.sx * 0.1, s.sy, s.h + 2,
              s.cr, s.cg, s.cb, 1.1, facesOf(null, null, i > 0 ? shelfSide : null, i < 0 ? shelfSide : null, false));
          }
        } else {
          P.localBox(p.x, p.y, shelfYaw, 0, -s.sy * 0.42, 0, s.sx, s.sy * 0.16, s.h,
            s.cr * 0.65, s.cg * 0.65, s.cb * 0.68, 1.04);
          for (i = -1; i <= 1; i += 2) {
            P.localBox(p.x, p.y, shelfYaw, i * s.sx * 0.45, 0, 0, s.sx * 0.1, s.sy, s.h + 2,
              s.cr, s.cg, s.cb, 1.1);
          }
        }
        for (i = 0; i <= 3; i++) {
          var shelfZ = s.h * i / 3;
          // 只有最上面一层的板面完全露在外面；下面三层被书盖住，贴了也看不见。
          if (shelfSkinned && i === 3) texturedBox(p.x, p.y, shelfZ, s.sx, s.sy, 2, shelfYaw, s.cr, s.cg, s.cb, 1.12,
            facesOf(null, null, null, null, woodTexture('shelfTop', p)));
          else P.box(p.x, p.y, shelfZ, s.sx, s.sy, 2, shelfYaw, s.cr, s.cg, s.cb, 1.12);
          if (i === 3) continue;
          for (var book = 0; book < 4; book++) {
            var bookTone = G.hash2(Math.round(p.x) + book, Math.round(p.y) + i, 91);
            P.localBox(p.x, p.y, shelfYaw, (book - 1.5) * s.sx * 0.19, 0.4, shelfZ + 2,
              s.sx * 0.14, s.sy * 0.62, s.h * (0.19 + bookTone * 0.07),
              book % 2 ? 104 + bookTone * 36 : 147 + bookTone * 28,
              book % 2 ? 130 + bookTone * 20 : 104 + bookTone * 22,
              book % 2 ? 111 + bookTone * 20 : 78 + bookTone * 24, 1.08);
          }
        }
        break;
      }
      case 'pillar': {
        var pillarYaw = p.rot || 0;
        P.octagonal(p.x, p.y, 4, s.sx * 0.5, s.sy * 0.5, s.h - 8, 1, 0.86, pillarYaw,
          s.cr, s.cg, s.cb, false);
        P.octagonal(p.x, p.y, 0, s.sx * 0.62, s.sy * 0.62, 5, 1, 0.92, pillarYaw,
          s.cr * 0.9, s.cg * 0.9, s.cb * 0.94, true);
        P.octagonal(p.x, p.y, s.h - 4, s.sx * 0.62, s.sy * 0.62, 5, 0.85, 1, pillarYaw,
          s.cr, s.cg, s.cb, true);
        break;
      }
      case 'altar': {
        var altarYaw = p.rot || 0;
        P.box(p.x, p.y, 0, s.sx, s.sy, s.h, altarYaw, s.cr, s.cg, s.cb, s.top);
        P.box(p.x, p.y, s.h, s.sx * 0.72, s.sy * 0.72, s.h * 0.6, altarYaw,
          s.cr * 1.08, s.cg * 1.04, s.cb * 1.08, 1.22);
        // 石碗的低底与四边围口留出凹槽，俯视时能看见碗内。
        var bowlZ = s.h * 1.6, bowlX = s.sx * 0.34, bowlY = s.sy * 0.34;
        P.box(p.x, p.y, bowlZ, bowlX, bowlY, 0.8, altarYaw,
          s.cr * 0.42, s.cg * 0.44, s.cb * 0.48, 1);
        for (i = -1; i <= 1; i += 2) {
          P.localBox(p.x, p.y, altarYaw, i * bowlX * 0.5, 0, bowlZ,
            2, bowlY + 2, 3.5, s.cr * 0.86, s.cg * 0.86, s.cb * 0.9, 1.1);
          P.localBox(p.x, p.y, altarYaw, 0, i * bowlY * 0.5, bowlZ,
            bowlX, 2, 3.5, s.cr * 0.86, s.cg * 0.86, s.cb * 0.9, 1.1);
        }
        break;
      }
      case 'stele': {
        var steleYaw = p.rot || 0.785398;
        P.box(p.x, p.y, 0, s.sx, s.sy, s.h, steleYaw, s.cr, s.cg, s.cb, s.top);
        // 碑身上窄下宽，顶部有冠石，轮廓更接近纪念碑而不是长方柱
        P.box(p.x, p.y, 5, s.sx * 1.16, s.sy * 1.16, 4, steleYaw,
          s.cr * 0.82, s.cg * 0.82, s.cb * 0.86, 1.08);
        P.box(p.x, p.y, s.h - 4, s.sx * 1.18, s.sy * 1.18, 5, steleYaw,
          s.cr * 1.1, s.cg * 1.08, s.cb * 1.12, 1.24);
        P.box(p.x, p.y, s.h, s.sx * 0.8, s.sy * 0.8, 6, steleYaw,
          s.cr * 1.1, s.cg * 1.08, s.cb * 1.12, 1.24);
        // 碑面微光贴在刻痕表面，共用连续衰减，避免方形泛光。
        var pulse = 0.7 + Math.sin(time * 1.3) * 0.3;
        if (P.lightHalo) P.lightHalo(p.x - Math.sin(steleYaw) * s.sy * .54,
          p.y + Math.cos(steleYaw) * s.sy * .54, s.h * .62, 13, 154, 211, 196, .20 * pulse, 1);
        break;
      }
      case 'barrel': {
        var barrelYaw = p.rot || 0.3927;
        // 中段鼓起，两端收拢；环箍紧贴桶板而非悬在桶外。
        var barrelSkinned = barrelTextured(), staves = barrelSkinned && barrelSkin();
        if (barrelSkinned) {
          // 贴图木桶：上下两圈各八个梯形贴图面；上半圈的封口仍是一个纯色八边形（几乎全被桶盖盖住）。
          var turn = texNoise(Math.round(p.x), Math.round(p.y), 71) * BARREL_FACES | 0;
          texturedFrustum(p.x, p.y, 0, s.sx * 0.54, s.sy * 0.54, s.h * 0.5, 0.86, 1, barrelYaw, s.cr, s.cg, s.cb, staves.lower, turn);
          texturedFrustum(p.x, p.y, s.h * 0.5, s.sx * 0.54, s.sy * 0.54, s.h * 0.5, 1, 0.86, barrelYaw, s.cr, s.cg, s.cb, staves.upper, turn);
          P.texturedOctagon(p.x, p.y, s.h, s.sx * 0.54 * 0.86, s.sy * 0.54 * 0.86, barrelYaw, s.cr, s.cg, s.cb, null);
        } else {
          P.octagonal(p.x, p.y, 0, s.sx * 0.54, s.sy * 0.54, s.h * 0.5,
            0.86, 1, barrelYaw, s.cr, s.cg, s.cb, false);
          P.octagonal(p.x, p.y, s.h * 0.5, s.sx * 0.54, s.sy * 0.54, s.h * 0.5,
            1, 0.86, barrelYaw, s.cr, s.cg, s.cb, true);
        }
        for (var bi = 1; bi <= 3; bi++) {
          var hoop = bi === 2 ? 1.025 : 0.965;
          P.octagonal(p.x, p.y, s.h * (bi / 4) - 1, s.sx * 0.54, s.sy * 0.54, 2,
            hoop, hoop, barrelYaw, s.cr * 0.52, s.cg * 0.52, s.cb * 0.56, true);
        }
        // 桶盖：侧沿照旧，贴图木桶的盖面换成贴图八边形。
        P.octagonal(p.x, p.y, s.h, s.sx * 0.46, s.sy * 0.46, 1.2,
          1, 0.94, barrelYaw, s.cr * 1.16, s.cg * 1.14, s.cb * 1.18, !barrelSkinned);
        if (barrelSkinned) P.texturedOctagon(p.x, p.y, s.h + 1.2, s.sx * 0.46 * 0.94, s.sy * 0.46 * 0.94, barrelYaw,
          s.cr * 1.16, s.cg * 1.14, s.cb * 1.18, staves.lid);
        break;
      }
      case 'rubble': {
        for (i = 0; i < 3; i++) {
          var a = G.hash2(Math.round(p.x), Math.round(p.y), 300 + i) * 6.283;
          lx = Math.cos(a) * s.sx * 0.3;
          ly = Math.sin(a) * s.sy * 0.3;
          var hh = s.h * (0.5 + G.hash2(Math.round(p.x), i, 311) * 0.8);
          P.box(p.x + lx, p.y + ly, 0, s.sx * 0.42, s.sy * 0.42, hh, a,
            s.cr, s.cg, s.cb, s.top);
        }
        break;
      }
      case 'lamp': {
        var lampOn = p.lit !== false;
        P.box(p.x, p.y, 0, s.sx * 1.5, s.sy * 1.5, 4, 0, s.cr * 0.8, s.cg * 0.8, s.cb * 0.84, 1.1);
        P.box(p.x, p.y, 4, s.sx * 0.6, s.sy * 0.6, s.h, 0, s.cr, s.cg, s.cb, s.top);
        // 灯头是光源本身（emitters 在灯头中心放了一盏），自发光
        P.emissive(lampOn);
        P.box(p.x, p.y, s.h + 4, s.sx * 1.1, s.sy * 1.1, 10, 0,
          lampOn ? 236 : 68, lampOn ? 206 : 66, lampOn ? 150 : 59, 1.2);
        P.emissive(false);
        if (lampOn) {
          // Deferred radial diffusion uses the complete scene depth, so nearby
          // furniture can occlude the lamp even when drawn later in this pass.
          // Place the emission on the visible glass pane, not inside the box:
          // its opaque cap should not punch a black hole through the glow core.
          if (P.lightHalo) P.lightHalo(p.x, p.y + s.sy * .56, s.h + 9, 46, 242, 193, 112,
            .56 + Math.sin(time * 2.1) * .025, 1.2);
        }
        break;
      }
      default: {
        var crateYaw = p.rot || 0;
        if (crateTextured(p, s)) {
          // 贴图木箱：五个贴图面。横木条、斜撑和板缝都在贴图里，不再叠薄盒。
          var crateSkin = crateTexture(p);
          texturedBox(p.x, p.y, 0, s.sx, s.sy, s.h, crateYaw, s.cr, s.cg, s.cb, s.top, crateSkin.faces);
          break;
        }
        P.box(p.x, p.y, 0, s.sx, s.sy, s.h, crateYaw, s.cr, s.cg, s.cb, s.top);
        // 木箱：横箍 + 交叉斜撑。斜撑只加两条薄盒，像素尺寸下能稳定读成木框。
        if (p.kind === 'crate' && s.h >= 12) {
          P.box(p.x, p.y, s.h * 0.28, s.sx * 1.06, s.sy * 1.06, 2, crateYaw,
            s.cr * 0.68, s.cg * 0.68, s.cb * 0.72, 1.05);
          P.box(p.x, p.y, s.h * 0.72, s.sx * 1.06, s.sy * 1.06, 2, crateYaw,
            s.cr * 0.68, s.cg * 0.68, s.cb * 0.72, 1.05);
          P.localBar(p.x, p.y, crateYaw, -s.sx * 0.42, -s.sy * 0.42, s.sx * 0.42, s.sy * 0.42,
            s.h, 2.4, 1.5, s.cr * 0.68, s.cg * 0.68, s.cb * 0.72);
          P.localBar(p.x, p.y, crateYaw, -s.sx * 0.42, s.sy * 0.42, s.sx * 0.42, -s.sy * 0.42,
            s.h + 0.05, 2.4, 1.5, s.cr * 0.68, s.cg * 0.68, s.cb * 0.72);
        }
      }
    }

    drawJoineryDetails(p, s);
  }

  /* 贴地类道具（血渍、法阵）：它们躺在 z≈0，和地板同层，
     混进 y 排序里会被实体踩出穿模，所以在实体之前单独一遍。 */
  function drawPropDecals(world, time) {
    if (!P || !world.props) return;
    var cam = P.camera();
    for (var i = 0; i < world.props.length; i++) {
      var p = world.props[i];
      if (p.broken || (p.kind !== 'blood' && p.kind !== 'sigil' && p.kind !== 'rug')) continue;
      var r = Math.max(p.tw || 1, p.th || 1) * P.T * 0.5;
      if (Math.abs(p.x - cam.x) > 520 || p.y < cam.y - 520 || p.y > cam.y + 340) continue;
      if (p.kind === 'rug') {
        drawRug(p, propSize(p));
      } else if (p.kind === 'blood') {
        if (G.Blood && P.bloodDecal) {
          var variant = Math.floor(G.hash2(Math.round(p.x), Math.round(p.y), 811) * 8);
          P.bloodDecal(world, p.x, p.y, (p.tw || 1) * P.T * .5, (p.th || 1) * P.T * .5,
            p.rot || 0, G.Blood.texture(variant), .94, .08);
        }
      } else {
        var pulse = 0.72 + Math.sin(time * 1.7) * 0.28;
        P.flatQuad(p.x - r, p.y - r, p.x + r, p.y + r, 0.35, 70, 150, 168, 0.16 * pulse, 2);
        P.flatQuad(p.x - r * 0.62, p.y - r * 0.62, p.x + r * 0.62, p.y + r * 0.62, 0.4, 150, 220, 224, 0.14 * pulse, 2);
      }
    }
  }

  /* 和其他视图模块保持同一种导出形状：G.Views.<模块>.init/ready/draw*。
     第一块迁移时用的是 G.Views 平铺 API，这里收口，避免两套约定并存。 */
  G.Views = G.Views || {};
  G.Views.props = {
    init: function (prim) { P = prim; if (G.Chests) G.Chests.init(prim); if (G.Views.buildings) G.Views.buildings.init(prim); },
    ready: ready,
    propSize: propSize,
    /* 贴图道具的只读信息：测试和预算检查用。textures(p) 返回这个木箱会用的两张 mip 链。 */
    propTextureStats: function () {
      return { crateVariants: crateTextures.filter(Boolean).length, maxCrateVariants: CRATE_VARIANTS,
        woodTextures: Object.keys(woodTextures).length, maxWoodTextures: Object.keys(woodBuilders).length * WOOD_VARIANTS,
        barrel: !!barrelTextures,
        bytes: propTextureBytes, budget: 131072 };
    },
    crateTexture: crateTexture,
    woodTexture: woodTexture,
    barrelTexture: barrelSkin,
    courtyardModelStats: function () {
      var keys = Object.keys(courtyardMeshes), triangles = 0;
      for (var i = 0; i < keys.length; i++) triangles += courtyardMeshes[keys[i]].materials.length;
      return { models: keys.length, bytes: courtyardMeshBytes, triangles: triangles, maxModels: 10 };
    },
    doorBounds: doorBounds,
    doorLeafBounds: doorLeafBounds,
    drawProp: drawProp,
    drawPropDecals: drawPropDecals
  };
})(window);
