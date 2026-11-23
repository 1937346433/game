/* ============================================================
   player-rig.js —— 自研角色骨架 / 双权重线性蒙皮（仅影响外观）。
   root -> pelvis -> spine -> chest -> neck/head、双臂；骨盆连接双腿。
   四肢有独立肘/膝/腕/踝；剑与披风挂点继承手部/胸部世界变换。
   不使用第三方动画库，不改动命中判定或物理碰撞体。
   ============================================================ */
(function (window) {
  'use strict';
  var G = window.G;
  if (!G) return;
  var bones = [
    ['root', -1, 0, 0, 0], ['pelvis', 0, 0, 0, 12],
    ['spine', 1, 0, 0, 4], ['chest', 2, 0, 0, 4],
    ['neck', 3, 0, 0, 4.5], ['head', 4, 0, 0, 1],
    ['shoulder.L', 3, 0, 6.5, 2.5], ['upperArm.L', 6, 0, 3, 0],
    ['forearm.L', 7, 0, 0, -5.5], ['hand.L', 8, 0, 0, -4.5],
    ['shoulder.R', 3, 0, -6.5, 2.5], ['upperArm.R', 10, 0, -3, 0],
    ['forearm.R', 11, 0, 0, -5.5], ['hand.R', 12, 0, 0, -4.5],
    ['thigh.L', 1, 0, 5, 1], ['shin.L', 14, 0, 0, -6], ['foot.L', 15, 0, 0, -5.5],
    ['thigh.R', 1, 0, -5, 1], ['shin.R', 17, 0, 0, -6], ['foot.R', 18, 0, 0, -5.5],
    ['weapon', 13, 2, 0, -.1], ['cape', 3, 0, 0, 4]
  ];
  var COUNT = bones.length, basis = new Float64Array(9), bind = new Float64Array(COUNT * 12);
  var vertices = [], triangles = [], materials = [], lookup = Object.create(null);
  var aLocal, bLocal, aBone, bBone, weights, indices, materialIds;
  var weaponTriangleStart, weaponTriangleEnd;
  for (var n = 0; n < COUNT; n++) lookup[bones[n][0]] = n;

  // 行优先 3×4 刚体变换。父节点总在前，正向运动学只需线性遍历一次。
  function compose(out, bone, parent, x, y, z, rx, ry, rz) {
    var sx = Math.sin(rx), cx = Math.cos(rx), sy = Math.sin(ry), cy = Math.cos(ry);
    var sz = Math.sin(rz), cz = Math.cos(rz), o = bone * 12, p = parent * 12;
    basis[0] = cz * cy; basis[1] = cz * sy * sx - sz * cx; basis[2] = cz * sy * cx + sz * sx;
    basis[3] = sz * cy; basis[4] = sz * sy * sx + cz * cx; basis[5] = sz * sy * cx - cz * sx;
    basis[6] = -sy; basis[7] = cy * sx; basis[8] = cy * cx;
    for (var row = 0; row < 3; row++) {
      for (var col = 0; col < 3; col++) out[o + row * 4 + col] = parent < 0 ? basis[row * 3 + col] :
        out[p + row * 4] * basis[col] + out[p + row * 4 + 1] * basis[3 + col] + out[p + row * 4 + 2] * basis[6 + col];
      out[o + row * 4 + 3] = parent < 0 ? (row === 0 ? x : row === 1 ? y : z) :
        out[p + row * 4] * x + out[p + row * 4 + 1] * y + out[p + row * 4 + 2] * z + out[p + row * 4 + 3];
    }
  }
  for (n = 0; n < COUNT; n++) compose(bind, n, bones[n][1], bones[n][2], bones[n][3], bones[n][4], 0, 0, 0);
  function vertex(x, y, z, a, b, weight) {
    vertices.push([x, y, z, a, b === undefined ? a : b, weight === undefined ? 1 : weight]);
    return vertices.length - 1;
  }
  function triangle(a, b, c, mat) { triangles.push(a, b, c); materials.push(mat); }
  function quad(a, b, c, d, mat) { triangle(a, b, c, mat); triangle(a, c, d, mat); }
  function box(bone, x, y, z, sx, sy, sz, mat) {
    var start = vertices.length, m = bone * 12;
    for (var i = 0; i < 8; i++) {
      var px = x + (i & 1 ? .5 : -.5) * sx, py = y + (i & 2 ? .5 : -.5) * sy;
      var pz = z + (i & 4 ? .5 : -.5) * sz;
      vertex(bind[m] * px + bind[m + 1] * py + bind[m + 2] * pz + bind[m + 3],
        bind[m + 4] * px + bind[m + 5] * py + bind[m + 6] * pz + bind[m + 7],
        bind[m + 8] * px + bind[m + 9] * py + bind[m + 10] * pz + bind[m + 11], bone);
    }
    quad(start, start + 4, start + 6, start + 2, mat);
    quad(start + 1, start + 3, start + 7, start + 5, mat);
    quad(start, start + 1, start + 5, start + 4, mat);
    quad(start + 2, start + 6, start + 7, start + 3, mat);
    quad(start, start + 2, start + 3, start + 1, mat);
    quad(start + 4, start + 5, start + 7, start + 6, mat);
  }
  // 贴附在既有表面的细节仅需两个三角形，继承原骨骼，不改变外轮廓和碰撞。
  function frontDetail(bone, x, y, z, width, height, mat, slopeY, slopeZ) {
    var start = vertices.length, m = bone * 12;
    for (var i = 0; i < 4; i++) {
      var dy = (i & 1 ? .5 : -.5) * width, dz = (i & 2 ? .5 : -.5) * height;
      vertex(x + dy * (slopeY || 0) + dz * (slopeZ || 0) + bind[m + 3], y + dy + bind[m + 7],
        z + dz + bind[m + 11], bone);
    }
    quad(start, start + 1, start + 3, start + 2, mat);
  }
  // 削角八边截面保留清楚的平面受光，同时改善旧四边柱的方块轮廓。
  var section = [-1, -.55, -.55, -1, .55, -1, 1, -.55, 1, .55, .55, 1, -.55, 1, -1, .55];
  function localVertex(bone, x, y, z) {
    var m = bone * 12;
    return vertex(bind[m] * x + bind[m + 1] * y + bind[m + 2] * z + bind[m + 3],
      bind[m + 4] * x + bind[m + 5] * y + bind[m + 6] * z + bind[m + 7],
      bind[m + 8] * x + bind[m + 9] * y + bind[m + 10] * z + bind[m + 11], bone);
  }
  function closeRings(start, count, mat) {
    for (var row = 1; row < count; row++) for (var side = 0; side < 8; side++) {
      var a = start + (row - 1) * 8 + side, b = start + (row - 1) * 8 + (side + 1) % 8;
      quad(a, a + 8, b + 8, b, mat);
    }
    for (var side = 1; side < 7; side++) triangle(start, start + side, start + side + 1, mat);
    var end = start + (count - 1) * 8;
    for (var side = 1; side < 7; side++) triangle(end, end + side + 1, end + side, mat);
  }
  // rings 从上往下排列：[z, 前后半径, 左右半径, 可选前后偏移, 可选左右偏移]。
  function hull(bone, x, y, rings, mat) {
    var start = vertices.length;
    for (var row = 0; row < rings.length; row++) {
      var r = rings[row];
      for (var side = 0; side < 8; side++) localVertex(bone,
        x + (r[3] || 0) + section[side * 2] * r[1],
        y + (r[4] || 0) + section[side * 2 + 1] * r[2], r[0]);
    }
    closeRings(start, rings.length, mat);
  }
  // 护片的 yz 多边形逆时针排列；略凸的前中心形成可受光的真实甲面折线。
  function plate(bone, x, outline, depth, mat, bulge) {
    var start = vertices.length, count = outline.length, cy = 0, cz = 0;
    for (var face = 0; face < 2; face++) for (var i = 0; i < count; i++) {
      localVertex(bone, x - (face ? depth : 0), outline[i][0], outline[i][1]);
      if (!face) { cy += outline[i][0]; cz += outline[i][1]; }
    }
    var center = localVertex(bone, x + (bulge || 0), cy / count, cz / count);
    for (var i = 0; i < count; i++) {
      var next = (i + 1) % count;
      triangle(center, start + i, start + next, mat);
      quad(start + count + i, start + count + next, start + next, start + i, mat);
    }
    for (var i = 1; i < count - 1; i++) triangle(start + count, start + count + i + 1, start + count + i, mat);
  }
  // 在凸甲面的实际三角形上求重心插值，饰片只偏移 .025，避免在侧视角漂浮。
  function plateDetail(bone, x, outline, bulge, y, z, width, height, mat) {
    var cy = 0, cz = 0, count = outline.length, start = vertices.length;
    for (var i = 0; i < count; i++) { cy += outline[i][0]; cz += outline[i][1]; }
    cy /= count; cz /= count;
    for (var corner = 0; corner < 4; corner++) {
      var py = y + (corner & 1 ? .5 : -.5) * width, pz = z + (corner & 2 ? .5 : -.5) * height, px = x;
      for (var i = 0; i < count; i++) {
        var a = outline[i], b = outline[(i + 1) % count];
        var den = (a[1] - b[1]) * (cy - b[0]) + (b[0] - a[0]) * (cz - b[1]);
        var w = ((a[1] - b[1]) * (py - b[0]) + (b[0] - a[0]) * (pz - b[1])) / den;
        var u = ((b[1] - cz) * (py - b[0]) + (cy - b[0]) * (pz - b[1])) / den;
        if (w >= -.00001 && u >= -.00001 && w + u <= 1.00001) { px += bulge * w; break; }
      }
      localVertex(bone, px + .025, py, pz);
    }
    quad(start, start + 1, start + 3, start + 2, mat);
  }
  // 环截面共同构成连续蒙皮；关节环混合相邻骨骼，护甲仍为刚性单骨绑定。
  function tube(y, rings, mat) {
    var start = vertices.length;
    for (var i = 0; i < rings.length; i++) {
      var r = rings[i];
      for (var side = 0; side < 8; side++) vertex(section[side * 2] * r[1],
        y + section[side * 2 + 1] * r[2], r[0], r[3], r[4], r[5]);
    }
    closeRings(start, rings.length, mat);
  }
  function detailedChest(vertex, tri, quad, outline) {
    var count = outline.length, cy = 0, cz = 0, ids = [];
    for (var i = 0; i < count; i++) { cy += outline[i][0]; cz += outline[i][1]; }
    cy /= count; cz /= count;
    // A closed cuirass: dark thickness, a brass bevel, and inset steel facets.
    // The inset is on the same pyramid as plateDetail(..., .95), so fittings
    // sit on the actual surface instead of floating in front of the animation.
    for (var ring = 0; ring < 3; ring++) for (i = 0; i < count; i++) {
      var scale = ring === 2 ? .82 : 1;
      ids.push(vertex(3, ring === 0 ? 5.8 : ring === 1 ? 6.6 : 6.6 + .95 * .18,
        cy + (outline[i][0] - cy) * scale, cz + (outline[i][1] - cz) * scale));
    }
    var center = vertex(3, 7.55, cy, cz);
    for (i = 0; i < count; i++) {
      var j = (i + 1) % count;
      quad(ids[i], ids[j], ids[count + j], ids[count + i], 10);
      quad(ids[count + i], ids[count + j], ids[count * 2 + j], ids[count * 2 + i], 6);
      tri(center, ids[count * 2 + i], ids[count * 2 + j], 0);
    }
    for (i = 1; i < count - 1; i++) tri(ids[0], ids[i + 1], ids[i], 10);
  }

  function enrichArmor(p) {
    var plate = p.plate, hull = p.hull, detail = p.plateDetail;
    var chestOutline = p.chestOutline;
    // Broad chased bands remain legible at the game's native pixel scale.
    detail(3, 6.6, chestOutline, .95, 0, 1.2, 5.5, .65, 6);
    detail(3, 6.6, chestOutline, .95, 0, -.65, .85, 3.1, 6);
    for (var s = -1; s <= 1; s += 2) {
      detail(3, 6.6, chestOutline, .95, s * 3.3, -2.4, .9, .75, 5);
      // Raised cheek planes stop below the eyes and inherit the head matrix.
      var cheek = [[s * 1.1, .25], [s * 3.7, .6], [s * 4.45, 1.65], [s * 2.45, 1.35]];
      if (s < 0) cheek.reverse();
      plate(5, 5.71, cheek, .20, 3, .23);
      var shoulder = s > 0 ? 6 : 10, fore = s > 0 ? 8 : 12;
      var shin = s > 0 ? 15 : 18, foot = shin + 1;
      // Overlapping shoulder lames with volume on the top and outer contour.
      hull(shoulder, .05, s * 2.1, [[2.6, 3.5, 2.5], [2.05, 4.35, 3.1], [1.45, 4.55, 3.35]], 6);
      var arm = [[-1.5, -3.6], [1.5, -3.6], [1.8, -.25], [1.35, .8], [-1.35, .8], [-1.8, -.25]];
      plate(fore, 2.12, arm, .55, 0, .45);
      detail(fore, 2.12, arm, .45, 0, -2.8, 2.3, .6, 6);
      detail(fore, 2.12, arm, .45, 0, -.2, .6, 1.5, 5);
      // Lower shin plates make the boot silhouette and knee separation readable.
      var greave = [[-1.6, -4.45], [1.6, -4.45], [1.85, -2.05], [-1.85, -2.05]];
      plate(shin, 2.25, greave, .38, 10, .28);
      detail(shin, 2.25, greave, .28, 0, -3.1, .6, 2.15, 6);
      // A beveled toe cap follows the ankle including running and landing.
      hull(foot, 3.65, 0, [[1.2, 1.3, 1.65], [.35, 1.9, 2.35], [-.5, 1.8, 2.32]], 0);
    }
    // Hat seams and crown panels share the original contour; no emissive trim.
    p.frontDetail(5, 5.31, 1.7, 6.85, 1.25, .85, 6, 0, .1 / 1.8);
  }


  // 0 暖灰甲、1 灰蓝布、2 深色内衬、3 肤色、4 皮革、5 钢、6 黄铜、7 五官，
  // 8 棕发、9 红领巾、10 护甲暗边、11 袖口布、12 皮肤暗面、13 刃口、14 发束高光。
  hull(1, 0, 0, [[2.5, 5.6, 6.9], [-1.9, 5.8, 6.7]], 2);
  tube(0, [[23, 6.4, 8.0, 3, 3, 1], [17, 6.1, 7.6, 2, 3, .65], [13, 5.6, 6.8, 1, 2, .8]], 1);
  var chestOutline = [[-4.4, -3.9], [4.4, -3.9], [5.5, 1.3], [3.8, 3], [-3.8, 3], [-5.5, 1.3]];
  detailedChest(localVertex, triangle, quad, chestOutline);
  // 两片下摆随骨盆摆动，分开留出迈步空间。
  plate(1, 5.7, [[-6.2, -2.6], [-1.0, -3.3], [-.6, 1.5], [-6.8, 1.5]], .6, 1, .1);
  plate(1, 5.7, [[1.0, -3.3], [6.2, -2.6], [6.8, 1.5], [.6, 1.5]], .6, 1, .1);
  hull(1, .1, 0, [[3.9, 6.2, 7.1], [2.3, 6.1, 7.1]], 4);
  box(1, 6.5, 0, 3.1, .8, 3.2, 2.1, 6);
  frontDetail(1, 6.94, 0, 3.1, 1.8, 1.05, 4);
  // 腰侧皮包具有独立厚度，翻盖仅覆盖正面，不随腿部拉伸。
  hull(1, 2.7, -7.1, [[2.2, 2.1, 1.6], [-1.8, 1.8, 1.5]], 4);
  frontDetail(1, 4.735, -7.1, 1, 1.6, 1.2, 10, 0, .075);
  frontDetail(1, 4.69, -7.1, .4, .65, .9, 6, 0, .075);
  hull(4, 0, 0, [[1.2, 2.2, 2.4], [-1.9, 2.4, 2.5]], 3);
  hull(3, -.6, 0, [[5.0, 3.1, 3.8], [3.2, 4.7, 5.8]], 9);
  plateDetail(3, 6.6, chestOutline, .95, -3.4, 1.5, 1.1, 1.1, 6);
  // 下颌、颧骨、额头分层；肤色从颈部连续连接到帽檐，不再悬空。
  hull(5, 0, 0, [[5.7, 5.1, 5.1], [4.4, 5.7, 5.6], [2.0, 5.65, 5.55], [-.3, 5.6, 5.3], [-1.25, 4.9, 4.6], [-2.1, 3.8, 4.0]], 3);
  for (var side = -1; side <= 1; side += 2) {
    frontDetail(5, 5.687, side * 2.25, 2.5, 1.5, .65, 7, 0, .1 / 4.7);
    frontDetail(5, 5.71, side * 2.25, 3.6, 1.6, .4, 8, 0, .1 / 4.7);
    box(5, -.5, side * 5.3, 2.35, 2.1, 1.15, 2.1, 12);
    // 侧鬓为收尖的立体棱片，后侧头发在八方向都保留棕色轮廓。
    var lock = side > 0 ? [[4.5, .5], [5.8, 2.8], [6, 5.8], [3.9, 5.8]] :
      [[-5.8, 2.8], [-4.5, .5], [-3.9, 5.8], [-6, 5.8]];
    plate(5, -.2, lock, 5.8, 8, .1);
  }
  // 鼻梁突出于面部，正面口线只占一条深肤色面。
  plate(5, 5.7, [[-.6, .4], [.6, .4], [.45, 2.2], [-.45, 2.2]], .15, 3, .8);
  frontDetail(5, 5.63, 0, -.05, 1.6, .3, 12, 0, .1 / 4.7);
  // 帽檐前伸，帽冠收顶且略向后倾；不再使用两块叠放的方盒。
  hull(5, .2, 0, [[6.4, 7.2, 6.8], [5.5, 7.4, 6.8]], 2);
  hull(5, -1.1, 0, [[9.9, 4.7, 4.8, -.5], [8.0, 6.4, 6.1], [6.2, 6.3, 6.0]], 1);
  frontDetail(5, 5.258, 0, 6.8, 6.1, .7, 4, 0, .1 / 1.8);
  plate(5, 5.42, [[-3.7, 6.5], [-2.4, 6.5], [-2.2, 7.3], [-3.0, 8], [-3.8, 7.3]], .2, 6, .12);
  // 前额斜刘海从帽檐下伸出，色块本身也有厚度。
  plate(5, 5.82, [[-4.8, 3.8], [-2.5, 4.9], [-1.8, 5.7], [-4.8, 5.7]], .7, 8, .1);
  plate(5, 5.84, [[.8, 4.2], [3.7, 4.9], [4.8, 5.7], [1.0, 5.7]], .7, 14, .1);
  for (side = 0; side < 2; side++) {
    var sign = side === 0 ? 1 : -1, upper = side === 0 ? 7 : 11;
    var fore = upper + 1, hand = upper + 2, thigh = side === 0 ? 14 : 17, shin = thigh + 1;
    hull(upper - 1, 0, sign * 2.1, [[2.3, 3.3, 2.2], [1.55, 4.2, 2.9], [.8, 4.5, 3.1], [-.85, 4.4, 3.25], [-1.8, 4.1, 3.1]], 0);
    frontDetail(upper - 1, 4.433, sign * 2.1, .2, 3.2, .65, 6, 0, .4 / 2.6);
    tube(sign * 9.5, [[22.1, 2.3, 2.4, upper, upper, 1], [18, 1.9, 1.9, upper, fore, .8],
      [17, 2, 2, upper, fore, .5], [16, 1.7, 1.8, upper, fore, .2],
      [12.8, 1.5, 1.6, fore, hand, .5]], 1);
    hull(hand, 0, 0, [[2.2, 1.8, 1.9], [1.1, 1.9, 2]], 11);
    hull(hand, .3, 0, [[1.0, 1.9, 2.0], [-2.1, 1.5, 1.65]], 4);
    var bracerOutline = [[-1.5, -3.3], [1.5, -3.3], [1.6, -.5], [-1.6, -.5]];
    plate(fore, 1.88, bracerOutline, .5, 10, .3);
    plateDetail(fore, 1.88, bracerOutline, .3, 0, -2.75, .7, .45, 6);
    tube(sign * 5, [[12.4, 2.6, 2.7, thigh, thigh, 1], [8, 2.3, 2.4, thigh, shin, .8],
      [7, 2.5, 2.5, thigh, shin, .5], [6, 2.2, 2.2, thigh, shin, .2],
      [1.7, 1.9, 2, shin, shin, 1]], 2);
    plate(shin, 2.5, [[-1.9, -1.7], [1.9, -1.7], [2.3, -.2], [1.6, 1.4], [-1.6, 1.4], [-2.3, -.2]], .5, 0, .4);
    hull(shin, 0, 0, [[-1.6, 2.25, 2.3], [-4.6, 1.95, 2.15]], 4);
    hull(thigh + 2, 1.3, 0, [[1.8, 3.3, 2.25, -.2], [.35, 4.2, 2.55], [-.8, 4.1, 2.5]], 4);
    hull(thigh + 2, 1.3, 0, [[-.7, 4.25, 2.65], [-1.2, 4.2, 2.6]], 10);
    frontDetail(thigh + 2, 5.465, 0, -.35, 2.6, .4, 6, 0, .1 / 1.15);
  }
  plateDetail(3, 6.6, chestOutline, .95, 0, -2.3, .6, 2.6, 10);
  plateDetail(3, 6.6, chestOutline, .95, -2.7, 1.2, .6, .6, 6);
  plateDetail(3, 6.6, chestOutline, .95, 2.7, 1.2, .6, .6, 6);
  // 剑的几何保持在手骨子级网格末尾，渲染层可按攻击状态整段显隐。
  enrichArmor({ hull: hull, plate: plate, plateDetail: plateDetail, frontDetail: frontDetail, chestOutline: chestOutline });
  weaponTriangleStart = materials.length;
  box(20, 0, 0, 0, 5.8, 2.6, 2.6, 4);
  box(20, -3.1, 0, 0, 1.3, 3.2, 3.2, 6);
  hull(20, 3.8, 0, [[1.15, .65, 3.6], [.3, 1.05, 4.7], [-1.1, .7, 3.6]], 6);
  // 菱形剑身截面让中脊与刃口由真实几何受光；尖端与剑身共用末端环。
  var blade = vertices.length, bladeRings = [[4.8, 1.45, .85], [19.5, 1.2, .65], [22.8, .8, .45]];
  for (var j = 0; j < bladeRings.length; j++) {
    var br = bladeRings[j];
    localVertex(20, br[0], -br[1], 0); localVertex(20, br[0], 0, -br[2]);
    localVertex(20, br[0], br[1], 0); localVertex(20, br[0], 0, br[2]);
    if (j) for (var k = 0; k < 4; k++) {
      var a = blade + (j - 1) * 4 + k, b = blade + (j - 1) * 4 + (k + 1) % 4;
      quad(a, b, b + 4, a + 4, k % 2 ? 13 : 5);
    }
  }
  quad(blade + 3, blade + 2, blade + 1, blade, 5);
  var tip = localVertex(20, 25, 0, 0), ring = blade + 8;
  for (j = 0; j < 4; j++) triangle(ring + j, ring + (j + 1) % 4, tip, j % 2 ? 13 : 5);
  weaponTriangleEnd = materials.length;

  // 两份局部坐标就是 inverseBind * bindVertex；运行期只做两次刚体变换加权。
  aLocal = new Float64Array(vertices.length * 3); bLocal = new Float64Array(vertices.length * 3);
  aBone = new Uint8Array(vertices.length); bBone = new Uint8Array(vertices.length); weights = new Float64Array(vertices.length);
  for (n = 0; n < vertices.length; n++) {
    var v = vertices[n]; aBone[n] = v[3]; bBone[n] = v[4]; weights[n] = v[5];
    for (var influence = 0; influence < 2; influence++) {
      var bone = influence ? v[4] : v[3], o = bone * 12, out = influence ? bLocal : aLocal;
      var dx = v[0] - bind[o + 3], dy = v[1] - bind[o + 7], dz = v[2] - bind[o + 11];
      for (var axis = 0; axis < 3; axis++) out[n * 3 + axis] = bind[o + axis] * dx + bind[o + 4 + axis] * dy + bind[o + 8 + axis] * dz;
    }
  }
  indices = new Uint16Array(triangles); materialIds = new Uint8Array(materials);
  var VERTICES = vertices.length, TRIANGLES = materials.length, BLENDED = 0;
  for (n = 0; n < VERTICES; n++) if (aBone[n] !== bBone[n] && weights[n] > 0 && weights[n] < 1) BLENDED++;
  vertices = triangles = materials = null;
  function makePose() {
    return { player: null, world: null, matrices: new Float64Array(COUNT * 12), positions: new Float64Array(VERTICES * 3),
      rotations: new Float64Array(COUNT * 3), capePose: new Float64Array(7), indices: indices, materials: materialIds,
      weaponTriangleStart: weaponTriangleStart, weaponTriangleEnd: weaponTriangleEnd, weaponVisible: false,
      sword: {}, move: 0, run: 0, air: 0, turn: 0, land: 0, attack: 0, hit: 0, time: 0, yaw: 0, x: 0, y: 0, z: 0,
      attackClock: -1, attackAim: 0 };
  }
  var active = makePose(), preview = makePose();
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function yawOf(p) { return Math.round(Math.atan2(p.dirY || 0, p.dirX === undefined ? 1 : p.dirX) / (Math.PI / 4)) * Math.PI / 4; }
  function angleDelta(a, b) { return Math.atan2(Math.sin(b - a), Math.cos(b - a)); }
  function set(r, bone, x, y, z) { var k = bone * 3; r[k] = x; r[k + 1] = y; r[k + 2] = z; }
  function leg(r, thigh, stride, move, air, rootBob) {
    var x = stride * 3.8 * move + air * 1.4, lift = Math.max(0, stride) * 2.3 * move + air * 3.2;
    var down = 11.5 + rootBob - lift, distance = clamp(Math.hypot(x, down), 2, 11.5 * .997);
    var hip = Math.atan2(-x, down) - Math.acos(clamp((36 + distance * distance - 30.25) / (12 * distance), -1, 1));
    var knee = Math.PI - Math.acos(clamp((36 + 30.25 - distance * distance) / 66, -1, 1));
    set(r, thigh, 0, hip, 0); set(r, thigh + 1, 0, knee, 0); set(r, thigh + 2, 0, -hip - knee, 0);
  }
  // Align a limb's local -Z axis with the segment. Full rigid transforms keep
  // the bracer, glove and sword attached while the elbow bends independently.
  function limb(m, bone, x,y,z, ex,ey,ez, yaw) {
    var zx=x-ex,zy=y-ey,zz=z-ez,inv=1/(Math.hypot(zx,zy,zz)||1);
    zx*=inv;zy*=inv;zz*=inv;
    var xx=Math.cos(yaw),xy=Math.sin(yaw),xz=0,dot=xx*zx+xy*zy;
    xx-=dot*zx;xy-=dot*zy;xz-=dot*zz;
    inv=1/(Math.hypot(xx,xy,xz)||1);xx*=inv;xy*=inv;xz*=inv;
    var o=bone*12;
    m[o]=xx;m[o+1]=zy*xz-zz*xy;m[o+2]=zx;m[o+3]=x;
    m[o+4]=xy;m[o+5]=zz*xx-zx*xz;m[o+6]=zy;m[o+7]=y;
    m[o+8]=xz;m[o+9]=zx*xy-zy*xx;m[o+10]=zz;m[o+11]=z;
  }
  function swordArm(s) {
    var m=s.matrices,a=11*12,h=13*12,pose=s.sword,w=pose.weight;
    var sx=m[a+3],sy=m[a+7],sz=m[a+11];
    var hx=m[h+3]+(pose.x-m[h+3])*w,hy=m[h+7]+(pose.y-m[h+7])*w,hz=m[h+11]+(pose.z-m[h+11])*w;
    var dx=hx-sx,dy=hy-sy,dz=hz-sz,raw=Math.hypot(dx,dy,dz),distance=clamp(raw,1.01,9.99);
    var inv=1/(raw||1);dx*=inv;dy*=inv;dz*=inv;
    hx=sx+dx*distance;hy=sy+dy*distance;hz=sz+dz*distance;
    // Elbow trails outward and below the hand rather than flipping across it.
    var bx=Math.sin(pose.yaw),by=-Math.cos(pose.yaw),bz=-.55;
    var dot=bx*dx+by*dy+bz*dz;bx-=dot*dx;by-=dot*dy;bz-=dot*dz;
    inv=1/(Math.hypot(bx,by,bz)||1);bx*=inv;by*=inv;bz*=inv;
    var oldX=m[12*12+3]-sx,oldY=m[12*12+7]-sy,oldZ=m[12*12+11]-sz;
    dot=oldX*dx+oldY*dy+oldZ*dz;oldX-=dot*dx;oldY-=dot*dy;oldZ-=dot*dz;
    var oldLength=Math.hypot(oldX,oldY,oldZ);
    if(oldLength>1e-5) {
      bx=oldX/oldLength*(1-w)+bx*w;by=oldY/oldLength*(1-w)+by*w;bz=oldZ/oldLength*(1-w)+bz*w;
      inv=1/(Math.hypot(bx,by,bz)||1);bx*=inv;by*=inv;bz*=inv;
    }
    var along=(5.5*5.5-4.5*4.5+distance*distance)/(2*distance);
    var lift=Math.sqrt(Math.max(0,5.5*5.5-along*along));
    var ex=sx+dx*along+bx*lift,ey=sy+dy*along+by*lift,ez=sz+dz*along+bz*lift;
    limb(m,11,sx,sy,sz,ex,ey,ez,pose.yaw);
    limb(m,12,ex,ey,ez,hx,hy,hz,pose.yaw);
    var handYaw=Math.atan2(m[h+4],m[h]),handPitch=Math.asin(clamp(-m[h+8],-1,1)),handRoll=Math.atan2(m[h+9],m[h+10]);
    compose(m,13,-1,hx,hy,hz,handRoll*(1-w),handPitch+(pose.pitch-handPitch)*w,
      handYaw+angleDelta(handYaw,pose.angle)*w);
    compose(m,20,13,2,0,-.1,0,0,0);
  }
  function evaluate(s, p, time) {
    var r = s.rotations, yaw = yawOf(p), phase = p.walkPhase || 0;
    s.weaponVisible = p.attacking > 0;
    var attackClock=G.PlayerAttack?G.PlayerAttack.elapsed(p):0;
    if(s.weaponVisible && G.PlayerAttack) { G.PlayerAttack.pose(p,s.sword); yaw=s.sword.yaw; }
    var stride = Math.sin(phase), breath = Math.sin(time * 1.8) * .07;
    var bob = Math.abs(stride) * .8 * s.move * (1 - s.air) - s.land * .8;
    var attackWeight=s.weaponVisible&&G.PlayerAttack?s.sword.weight:0;
    var twist=attackWeight?s.sword.body:0;
    r.fill(0);
    set(r, 0, 0, 0, yaw);
    set(r, 2, 0, .045 * s.move + .045 * s.run - .07 * s.hit, -.06 * stride * s.move);
    set(r, 3, .025 * stride * s.move*(1-attackWeight*.75), .035 * s.run, -.13 * s.turn*(1-attackWeight) + twist);
    set(r, 4, 0, -.025 * s.move, .06 * s.turn - twist*.45);
    set(r, 5, 0, -.025 * s.run, .035 * s.turn);
    leg(r, 14, stride, s.move, s.air, bob); leg(r, 17, -stride, s.move, s.air, bob);
    if(attackWeight) {
      var speed=Math.hypot(p.vx||0,p.vy||0)||1;
      var forward=((p.vx||0)*Math.cos(yaw)+(p.vy||0)*Math.sin(yaw))/speed;
      var side=(-(p.vx||0)*Math.sin(yaw)+(p.vy||0)*Math.cos(yaw))/speed;
      leg(r,14,stride*forward,s.move,s.air,bob);leg(r,17,-stride*forward,s.move,s.air,bob);
      r[14*3]=side*stride*.28*s.move;r[17*3]=-side*stride*.28*s.move;
      r[16*3]=-r[14*3];r[19*3]=-r[17*3];
    }
    set(r, 6, 0, 0, .035 * s.turn); set(r, 10, 0, 0, -.035 * s.turn);
    set(r, 7, .10 + s.run * .06, stride * (.32 + .13 * s.run) * s.move*(1-attackWeight*.7)-attackWeight*.25, .035+twist*.35);
    set(r, 8, 0, -.16 - .25 * s.run - Math.max(0, -stride) * .16 * s.move-attackWeight*.32, 0);
    set(r, 9, 0, .06, 0);
    set(r, 11, -.10 - s.run * .06, -stride * .27 * s.move, -.035);
    set(r, 12, 0, -.2 - s.run * .15, 0);
    set(r, 13, 0, .08, 0);
    set(r, 20, 0, 0, -.55);
    for (var bone = 0; bone < COUNT; bone++) {
      var b = bones[bone], k = bone * 3;
      compose(s.matrices, bone, b[1], bone ? b[2] : p.x, bone ? b[3] : p.y,
        bone ? b[4] : (p.z || 0) + bob + breath, r[k], r[k + 1], r[k + 2]);
    }
    if(s.weaponVisible && G.PlayerAttack) swordArm(s);
    for (var i = 0; i < VERTICES; i++) {
      var k = i * 3, a = aBone[i] * 12, b = bBone[i] * 12, w = weights[i], m = s.matrices;
      for (var axis = 0; axis < 3; axis++) {
        var row = axis * 4;
        var va = m[a + row] * aLocal[k] + m[a + row + 1] * aLocal[k + 1] + m[a + row + 2] * aLocal[k + 2] + m[a + row + 3];
        if (w === 1) s.positions[k + axis] = va;
        else {
          var vb = m[b + row] * bLocal[k] + m[b + row + 1] * bLocal[k + 1] + m[b + row + 2] * bLocal[k + 2] + m[b + row + 3];
          s.positions[k + axis] = va * w + vb * (1 - w);
        }
      }
    }
    // 披风网格以 chest 子级 cape 骨骼为挂点，继承脊柱/胸腔的完整空间变换。
    var m = s.matrices, o = 21 * 12, cape = s.capePose;
    cape[0] = m[o + 3]; cape[1] = m[o + 7]; cape[2] = m[o + 11];
    cape[3] = Math.atan2(m[o + 4], m[o]); cape[4] = Math.asin(clamp(-m[o + 8], -1, 1));
    cape[5] = Math.atan2(m[o + 9], m[o + 10]); cape[6] = p.z || 0;
    s.x = p.x; s.y = p.y; s.z = p.z || 0; s.yaw = yawOf(p);
    s.attackClock=attackClock;s.attackAim=p.facing;
  }
  function sample(p) {
    if (!p || !isFinite(p.x + p.y + (p.z || 0))) return null;
    if (active.player === p && active.x === p.x && active.y === p.y && active.z === (p.z || 0) && active.yaw === yawOf(p) &&
        active.weaponVisible === (p.attacking>0) && active.attackAim === p.facing &&
        (!G.PlayerAttack || active.attackClock === G.PlayerAttack.elapsed(p))) return active;
    preview.move = Math.hypot(p.vx || 0, p.vy || 0) > 1 ? 1 : 0;
    preview.run = 0; preview.air = p.grounded === false ? 1 : 0; preview.turn = preview.land = preview.hit = 0;
    preview.attack = p.attacking > 0 ? 1 : 0;
    evaluate(preview, p, 0); return preview;
  }
  G.PlayerRig = {
    update: function (game, dt) {
      if (!game || game.state !== 'playing' || !game.player || !(dt > 0) || !isFinite(dt)) return;
      var p = game.player, s = active, frame = Math.min(.05, dt), yaw = yawOf(p);
      if (!isFinite(p.x + p.y + (p.z || 0))) return;
      if (s.player !== p || s.world !== game.world || game.time < s.time || Math.hypot(p.x - s.x, p.y - s.y) > 64) {
        s.player = p; s.world = game.world; s.move = s.run = s.turn = s.land = s.attack = s.hit = 0;
        s.air = p.grounded === false ? 1 : 0; s.yaw = yaw;
      }
      var speed = Math.hypot(p.vx || 0, p.vy || 0), response = 1 - Math.exp(-14 * frame);
      s.move += ((speed > 1 ? 1 : 0) - s.move) * response;
      s.run += (clamp((speed / (p.speed || 140) - 1) / (G.Movement ? G.Movement.runMultiplier - 1 : 200 / 140 - 1), 0, 1) - s.run) * response;
      s.air += ((p.grounded === false ? 1 : 0) - s.air) * response;
      s.turn += (clamp(angleDelta(s.yaw, yaw) / frame / 12, -1, 1) - s.turn) * (1 - Math.exp(-10 * frame));
      s.attack += ((p.attacking > 0 ? 1 : 0) - s.attack) * (1 - Math.exp(-28 * frame));
      s.hit += ((p.hurtFlash > 0 ? 1 : 0) - s.hit) * response;
      s.land = Math.max(s.land * Math.exp(-14 * frame), p.justLanded ? Math.min(.65, (p.landImpact || 0) / 400) : 0);
      s.time = isFinite(game.time) ? game.time : s.time + frame;
      evaluate(s, p, s.time);
    },
    sample: sample,
    capePose: function (p) { var s = sample(p); return s && s.capePose; },
    joint: function (p, name) {
      var s = sample(p), bone = lookup[name];
      if (!s || bone === undefined) return null;
      var k = bone * 12;
      return { x: s.matrices[k + 3], y: s.matrices[k + 7], z: s.matrices[k + 11] };
    },
    hierarchy: function () { return bones.map(function (b) { return { name: b[0], parent: b[1] < 0 ? null : bones[b[1]][0], offset: b.slice(2) }; }); },
    stats: function () { return { bones: COUNT, vertices: VERTICES, triangles: TRIANGLES, maxInfluences: 2,
      blendedVertices: BLENDED, weaponTriangles: weaponTriangleEnd - weaponTriangleStart }; },
    reset: function () { active.player = null; }
  };
})(window);
