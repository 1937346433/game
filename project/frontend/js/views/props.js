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
    var ux = Math.cos(angle), uy = Math.sin(angle), base = [x, y, z];
    var tip = [x + ux * length, y + uy * length, z - length * .10];
    var left = [x + ux * length * .46 - uy * width, y + uy * length * .46 + ux * width, z + width * .32];
    var right = [x + ux * length * .55 + uy * width, y + uy * length * .55 - ux * width, z - width * .22];
    mesh.triangle(base, tip, left, material, tone, true); mesh.triangle(base, right, tip, material, tone * .91, true);
    mesh.triangle(tip, base, left, material, tone * .78, true); mesh.triangle(right, base, tip, material, tone * .76, true);
  }

  function buildGardenTree(variant) {
    var mesh = new GardenMesh(), seed = 37 + variant * 19;
    var trunkRings = gardenLobe(mesh, 0, 0, .12, .105, [[.012, 1], [.10, .79, .009, -.007],
      [.30, .61, .018, -.013], [.48, .43, -.021, .012], [.64, .25, .036, -.014]], 8, seed, 1, 1);
    for (var root = 0; root < 6; root++) {
      var angle = root * Math.PI / 3 + variant * .17, c = Math.cos(angle), s = Math.sin(angle), reach = .21 + gardenNoise(root, seed) * .06;
      mesh.quad([c * .06 - s * .034, s * .06 + c * .034, .11],
        [c * .06 + s * .034, s * .06 - c * .034, .11],
        [c * reach + s * .012, s * reach - c * .012, .014],
        [c * reach - s * .012, s * reach + c * .012, .014], 1, .88);
      mesh.triangle([c * .06 + s * .034, s * .06 - c * .034, .11], [c * .06, s * .06, .015],
        [c * reach + s * .012, s * reach - c * .012, .014], 1, .78);
      mesh.triangle([c * .06, s * .06, .015], [c * .06 - s * .034, s * .06 + c * .034, .11],
        [c * reach - s * .012, s * reach + c * .012, .014], 1, .83);
    }
    var crowns = [[.035, .035, .29, .27, .53, .47], [-.22, -.055, .255, .255, .435, .40],
      [.225, -.04, .25, .25, .45, .41], [-.015, -.205, .225, .18, .525, .39],
      [-.16, .19, .17, .15, .45, .30], [.16, .205, .165, .14, .48, .31]];
    var crownRings = [];
    for (var branch = 0; branch < crowns.length; branch++) {
      var crown = crowns[branch];
      gardenBranch(mesh, [.006, -.006, .32 + branch * .025], [crown[0], crown[1], crown[4] + .12], .035, .015, 6, 1, .97);
      crownRings.push(gardenLobe(mesh, crown[0], crown[1], crown[2], crown[3],
        [[crown[4], .29], [crown[4] + crown[5] * .20, .87],
          [crown[4] + crown[5] * .49, 1, .009, -.006], [crown[4] + crown[5] * .81, .72, .015, -.010],
          [crown[4] + crown[5], .19, .012, -.008]],
        branch < 4 ? 8 : 6, seed + branch * 17, 0, branch ? .99 : 1.08, true));
      gardenFoliage(mesh, crownRings[branch], seed + branch * 17, branch ? .99 : 1.06);
    }
    // 沿弯曲树干的宽浅树皮沟，不用密集噪点覆盖整个表面。
    for (var bark = 0; bark < 8; bark++) for (var barkBand = 1; barkBand < 3; barkBand++) {
      var u = .29 + gardenNoise(bark, seed) * .25, width = bark % 2 ? .08 : .045;
      mesh.quad(gardenSkinPoint(trunkRings, barkBand, bark, u - width, .08, .0012),
        gardenSkinPoint(trunkRings, barkBand, bark, u + width, .08, .0012),
        gardenSkinPoint(trunkRings, barkBand, bark, u + width * .5, .94, .0012),
        gardenSkinPoint(trunkRings, barkBand, bark, u - width * .5, .94, .0012), 1, bark % 2 ? .73 : 1.15, true);
    }
    for (var leaf = 0; leaf < 12; leaf++) {
      var cluster = leaf % crowns.length, sides = crownRings[cluster][0].length, side = (leaf * 3 + variant) % sides;
      var skin = gardenSkinPoint(crownRings[cluster], 3, side, .49, .16 + leaf % 3 * .14, .002);
      gardenLeaf(mesh, skin[0], skin[1], skin[2], (side + .9) * Math.PI * 2 / sides,
        .063, .025, 9, 1.06 + gardenNoise(leaf, seed + 83) * .18);
    }
    // 树皮脱落与根部苔衣附着在下半截树干，打破整齐平行的刻线。
    for (var scar = 0; scar < 4; scar++) {
      var face = (scar * 2 + variant) % 8, next = (face + 1) % 8;
      gardenSurfaceMark(mesh, trunkRings[1][face], trunkRings[2][next], trunkRings[2][face],
        [[.14, .18], [.35, .12], [.40, .31], [.25, .54], [.13, .45]], 1, 1.19);
      gardenSurfaceMark(mesh, trunkRings[0][face], trunkRings[0][next], trunkRings[1][next],
        [[.12, .08], [.61, .10], [.36, .32], [.14, .46]], 3, .83);
    }
    return mesh.finish();
  }

  function buildGardenBush(variant) {
    var mesh = new GardenMesh(), seed = 83 + variant * 23;
    var clumps = [[-.20, .015, .26, .33, .10, .77], [.20, -.035, .27, .31, .10, .84],
      [0, -.10, .30, .28, .25, .74], [-.015, .21, .25, .19, .07, .59]];
    var clumpRings = [];
    for (var i = 0; i < clumps.length; i++) {
      var b = clumps[i];
      gardenBranch(mesh, [0, 0, .015], [b[0] * .65, b[1], .45], .017, .010, 5, 1, .86);
      clumpRings.push(gardenLobe(mesh, b[0], b[1], b[2], b[3], [[b[4], .29], [b[4] + b[5] * .22, .88],
        [b[4] + b[5] * .51, 1], [b[4] + b[5] * .81, .70], [b[4] + b[5], .18]],
        7, seed + i * 17, 0, i === 2 ? 1.10 : 1, true));
      gardenFoliage(mesh, clumpRings[i], seed + i * 17, i === 2 ? 1.06 : 1);
    }
    for (var leaf = 0; leaf < 10; leaf++) {
      var side = (leaf * 2 + variant) % 7;
      var skin = gardenSkinPoint(clumpRings[leaf % 4], 3, side, .49, .10 + leaf % 3 * .17, .003);
      gardenLeaf(mesh, skin[0], skin[1], skin[2], (side + .9) * Math.PI * 2 / 7,
        .075, .032, 9, 1.05 + gardenNoise(leaf, seed) * .18);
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
    var palette = [[s.cr, s.cg, s.cb], [101, 86, 63], [68, 89, 58], [82, 105, 66], [72, 80, 74],
      [125, 98, 66], [146, 126, 86], [37, 59, 62], [89, 107, 97],
      [s.cr * 1.13, s.cg * 1.13, s.cb * 1.03], [s.cr * .91, s.cg * .87, s.cb * .79]];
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

  // 场景门的开合只取切场动画进度；solidNow 表示碰撞，不再控制门板是否存在。
  function doorOpening(p, animated) {
    var opening = p.solidNow === false ? 1 : 0;
    if (p.doorway) {
      opening = 0;
      var transition = G.Game && G.Game.doorTransition;
      if (animated !== false && transition && transition.animateDoor) {
        var active = transition.phase === 'in' ? transition.arrivalDoor : transition.sourceDoor;
        if (active === p) opening = transition.alpha;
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
        // 桌面前后沿的窄拼板，让厚桌板在像素尺寸下仍保有层次。
        local(0, -s.sy * 0.32, s.h + 3.2, s.sx * 0.68, 0.75, 0.75,
          184, 143, 91, 1.03);
        local(0, s.sy * 0.32, s.h + 3.2, s.sx * 0.68, 0.75, 0.75,
          184, 143, 91, 1.03);
        break;
      }
      case 'crate': {
        var crateFront = s.sy * 0.51;
        // 前板浅分区与四角包件，铆钉保持为稳定的大像素点。
        local(0, crateFront, s.h * 0.53, s.sx * 0.58, 0.85, s.h * 0.3,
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
        local(0, 0, s.h - 1.1, s.sx * 0.72, s.sy * 0.72, 1.1,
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
        for (var stave = 0; stave < 8; stave++) {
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
        P.box(p.x, p.y, s.h * 0.70, s.sx * 0.88, s.sy * 0.86, s.h * 0.30, deskYaw,
          s.cr * 0.86, s.cg * 0.86, s.cb * 0.9, 1.02);
        P.box(p.x, p.y, s.h, s.sx * 1.04, s.sy * 1.06, 3, deskYaw, s.cr, s.cg, s.cb, 1.14);
        // 顺着木板的浅色纹理；宽而少的笔触在低分辨率下也不闪动。
        for (i = -1; i <= 1; i += 2) {
          P.localBox(p.x, p.y, deskYaw, s.sx * .02, i * s.sy * .23, s.h + 3.05,
            s.sx * .82, .45, .12, s.cr * .87, s.cg * .91, s.cb * .90, 1);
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
        P.localBox(p.x, p.y, shelfYaw, 0, -s.sy * 0.42, 0, s.sx, s.sy * 0.16, s.h,
          s.cr * 0.65, s.cg * 0.65, s.cb * 0.68, 1.04);
        for (i = -1; i <= 1; i += 2) {
          P.localBox(p.x, p.y, shelfYaw, i * s.sx * 0.45, 0, 0, s.sx * 0.1, s.sy, s.h + 2,
            s.cr, s.cg, s.cb, 1.1);
        }
        for (i = 0; i <= 3; i++) {
          var shelfZ = s.h * i / 3;
          P.box(p.x, p.y, shelfZ, s.sx, s.sy, 2, shelfYaw, s.cr, s.cg, s.cb, 1.12);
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
        P.octagonal(p.x, p.y, 0, s.sx * 0.54, s.sy * 0.54, s.h * 0.5,
          0.86, 1, barrelYaw, s.cr, s.cg, s.cb, false);
        P.octagonal(p.x, p.y, s.h * 0.5, s.sx * 0.54, s.sy * 0.54, s.h * 0.5,
          1, 0.86, barrelYaw, s.cr, s.cg, s.cb, true);
        for (var bi = 1; bi <= 3; bi++) {
          var hoop = bi === 2 ? 1.025 : 0.965;
          P.octagonal(p.x, p.y, s.h * (bi / 4) - 1, s.sx * 0.54, s.sy * 0.54, 2,
            hoop, hoop, barrelYaw, s.cr * 0.52, s.cg * 0.52, s.cb * 0.56, true);
        }
        P.octagonal(p.x, p.y, s.h, s.sx * 0.46, s.sy * 0.46, 1.2,
          1, 0.94, barrelYaw, s.cr * 1.16, s.cg * 1.14, s.cb * 1.18, true);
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
    init: function (prim) { P = prim; if (G.Chests) G.Chests.init(prim); },
    ready: ready,
    propSize: propSize,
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
