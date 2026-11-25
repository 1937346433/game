/* ============================================================
   player-rig.js —— 自研角色骨架 / 双权重线性蒙皮（仅影响外观）。
   root -> pelvis -> spine -> chest -> neck/head、双臂；骨盆连接双腿。
   四肢有独立肘/膝/腕/踝；剑与披风挂点继承手部/胸部世界变换。
   绑定姿态的纵向地标取自立绘 assets/portraits/cape-swordsman-lantern.png，
   网格初始化时另烘焙一张逐面方向遮蔽表（环境光遮蔽 + 自阴影）。
   不使用第三方动画库，不改动命中判定或物理碰撞体。
   ============================================================ */
(function (window) {
  'use strict';
  var G = window.G;
  if (!G) return;
  // 髋 17.5、膝 9.9、踝 2.5、腰带 22.8、肩 29.1、下颌 31.1、帽顶 38（世界单位，脚底为 0）。
  var bones = [
    ['root', -1, 0, 0, 0], ['pelvis', 0, 0, 0, 17.2],
    ['spine', 1, 0, 0, 3.6], ['chest', 2, 0, 0, 4.4],
    ['neck', 3, 0, 0, 5.2], ['head', 4, 0, 0, 1],
    ['shoulder.L', 3, 0, 4.4, 3.9], ['upperArm.L', 6, 0, 1.5, 0],
    ['forearm.L', 7, 0, 0, -6.2], ['hand.L', 8, 0, 0, -5.6],
    ['shoulder.R', 3, 0, -4.4, 3.9], ['upperArm.R', 10, 0, -1.5, 0],
    ['forearm.R', 11, 0, 0, -6.2], ['hand.R', 12, 0, 0, -5.6],
    ['thigh.L', 1, 0, 2.6, .3], ['shin.L', 14, 0, 0, -7.6], ['foot.L', 15, 0, 0, -7.4],
    ['thigh.R', 1, 0, -2.6, .3], ['shin.R', 17, 0, 0, -7.6], ['foot.R', 18, 0, 0, -7.4],
    ['weapon', 13, 2, 0, -.1], ['cape', 3, 0, 0, 4.6]
  ];
  var UPPER_ARM = 6.2, FOREARM = 5.6, THIGH = 7.6, SHIN = 7.4, LEG = THIGH + SHIN;
  var COUNT = bones.length, basis = new Float64Array(9), bind = new Float64Array(COUNT * 12);
  var vertices = [], triangles = [], materials = [], parts = [], part = 0, lookup = Object.create(null);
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
  // part 记录三角形所属的身体部位，烘焙遮蔽时跳过自身的包围体。
  function triangle(a, b, c, mat) { triangles.push(a, b, c); materials.push(mat); parts.push(part); }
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
  // 贴身的滚边、束带只需要一圈外侧面：上下两环之间 8 个四边形，不封盖。
  function band(bone, x, y, top, bottom, rxTop, ryTop, rxBottom, ryBottom, mat) {
    var start = vertices.length;
    for (var row = 0; row < 2; row++) for (var side = 0; side < 8; side++) localVertex(bone,
      x + section[side * 2] * (row ? rxBottom : rxTop),
      y + section[side * 2 + 1] * (row ? ryBottom : ryTop), row ? bottom : top);
    for (side = 0; side < 8; side++) quad(start + side, start + side + 8, start + (side + 1) % 8 + 8, start + (side + 1) % 8, mat);
  }
  // 朝前的斜向条带（背带）：两端各自给出贴合躯干斜面的 x。
  function strip(bone, x0, y0, z0, x1, y1, z1, width, mat) {
    var dy = y1 - y0, dz = z1 - z0, inv = width * .5 / (Math.sqrt(dy * dy + dz * dz) || 1);
    var py = -dz * inv, pz = dy * inv;
    var a = localVertex(bone, x0, y0 - py, z0 - pz), b = localVertex(bone, x1, y1 - py, z1 - pz);
    var c = localVertex(bone, x1, y1 + py, z1 + pz), d = localVertex(bone, x0, y0 + py, z0 + pz);
    quad(a, b, c, d, mat);
  }
  // 朝身体外侧（±y）的贴片：护腕和靴子的带扣。
  function sideDetail(bone, x, y, z, length, height, mat, sign) {
    var a = localVertex(bone, x - length * .5, y, z - height * .5), b = localVertex(bone, x - length * .5, y, z + height * .5);
    var c = localVertex(bone, x + length * .5, y, z + height * .5), d = localVertex(bone, x + length * .5, y, z - height * .5);
    if (sign > 0) quad(a, b, c, d, mat); else quad(a, d, c, b, mat);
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
  // 环：[z, 前后半径, 左右半径, 骨骼 A, 骨骼 B, A 的权重, 可选前后偏移]。
  function tube(y, rings, mat) {
    var start = vertices.length;
    for (var i = 0; i < rings.length; i++) {
      var r = rings[i];
      for (var side = 0; side < 8; side++) vertex((r[6] || 0) + section[side * 2] * r[1],
        y + section[side * 2 + 1] * r[2], r[0], r[3], r[4], r[5]);
    }
    closeRings(start, rings.length, mat);
  }

  // 材质编号：0 冷钢甲、1 藏青衣料、2 深色内衬、3 肤色、4 腰带皮革、5 剑身钢、6 黄铜、7 五官、
  // 8 棕发、9 绯红披肩、10 暗钢、11 米白衬袖、12 皮肤暗面、13 刃口、14 发束高光、15 帽面、
  // 16 帽带与帽檐、17 领巾、18 炭灰长裤、19 靴皮、20 鞋底与束带、21 手套、22 银蓝滚边、
  // 23 腰包、24 熄灭的提灯玻璃、25 提灯铁件、26 剑柄缠皮。0–14 与旧模型含义一致。
  // 部位：1 头、2 帽、3 颈/衣领/披肩、4 躯干、5 腰带与下摆、6/8 上臂、7/9 前臂与手、
  // 10/12 大腿、11/13 小腿与脚、14 腰包、15 提灯、16 剑、18 肩甲。

  // —— 腰带、束腰外衣下摆、腰间挂件（骨盆）——
  part = 5;
  hull(1, 0, 0, [[5.4, 2.55, 3.75], [2.4, 3.05, 4.3], [-1.9, 3.5, 4.7]], 1);
  band(1, 0, 0, -1.3, -1.9, 3.5, 4.7, 3.56, 4.76, 22);
  // 前襟：中缝露出深色内衬，两侧银蓝滚边顺着下摆的斜面走。
  frontDetail(1, 2.863, 0, 3.7, .34, 2.6, 2, 0, -.1667);
  frontDetail(1, 3.305, 0, .25, .34, 4.3, 2, 0, -.1047);
  for (var side = -1; side <= 1; side += 2) {
    frontDetail(1, 2.863, side * .42, 3.7, .3, 2.6, 22, 0, -.1667);
    frontDetail(1, 3.305, side * .42, .25, .3, 4.3, 22, 0, -.1047);
  }
  // 立绘里前襟比下摆更长：左长右短两片垂尾，底边各压一道滚边。
  var tailL = [[.3, -3.4], [2.35, -2.7], [2.45, -1.7], [.3, -1.7]];
  var tailR = [[-2.35, -2.5], [-.3, -3.0], [-.3, -1.7], [-2.45, -1.7]];
  plate(1, 3.56, tailL, .3, 1, .08); plateDetail(1, 3.56, tailL, .08, 1.35, -2.5, 1.7, .26, 22);
  plate(1, 3.56, tailR, .3, 1, .08); plateDetail(1, 3.56, tailR, .08, -1.35, -2.3, 1.7, .26, 22);
  hull(1, 0, 0, [[6.2, 2.62, 3.78], [5.0, 2.72, 3.92]], 4);
  box(1, 2.9, 0, 5.6, .5, 1.5, 1.3, 6);
  frontDetail(1, 3.18, 0, 5.6, .7, .5, 20);
  // 右胯腰包：翻盖与铜扣只贴在正面。
  part = 14;
  hull(1, .9, -4.4, [[4.9, 1.25, .95], [2.6, 1.35, 1.05]], 23);
  frontDetail(1, 2.21, -4.4, 4.3, 1.0, 1.0, 20, 0, -.0435);
  frontDetail(1, 2.26, -4.4, 3.95, .3, .3, 6, 0, -.0435);
  // 左胯提灯：铁盖、玻璃灯身、底座。玩家本身不发光，所以它是一盏熄着的灯。
  part = 15;
  hull(1, 2.4, 4.4, [[4.95, .3, .3], [4.35, .95, .95]], 25);
  hull(1, 2.4, 4.4, [[4.3, .85, .85], [2.6, .85, .85]], 24);
  box(1, 2.4, 4.4, 2.42, 1.9, 1.9, .36, 25);

  // —— 躯干：束腰外衣、左胸钢甲、斜背带 ——
  part = 4;
  tube(0, [[29.3, 2.3, 4.3, 3, 3, 1], [26.6, 2.65, 4.0, 3, 3, 1], [23.4, 2.3, 3.5, 2, 3, .6], [21.6, 2.4, 3.6, 1, 2, .5]], 1);
  var chestPlate = [[.3, .35], [2.25, 1.55], [2.3, 3.7], [-.8, 3.7], [-.95, 2.1]];
  plate(3, 2.98, chestPlate, .55, 0, .28);
  plateDetail(3, 2.98, chestPlate, .28, .75, 1.75, 2.3, .24, 6);
  strip(3, 2.48, -2.1, 3.0, 2.63, 0, .85, .62, 4);
  strip(3, 2.55, .55, .1, 2.39, 1.7, -1.5, .62, 4);
  frontDetail(3, 2.6, -1.05, 1.93, .66, .66, 6);

  // —— 颈、立领、领巾、搭在双肩的披肩与胸前铜扣 ——
  part = 3;
  hull(4, 0, 0, [[1.3, 1.45, 1.5], [-1.2, 1.6, 1.7]], 3);
  hull(3, -.1, 0, [[5.6, 2.2, 2.4], [4.3, 2.5, 2.9]], 1);
  frontDetail(3, 2.26, 0, 5.05, 1.5, 1.0, 17, 0, -.2308);
  hull(3, 0, 0, [[5.0, 2.7, 3.3, -.2, .3], [4.2, 3.3, 6.3, -.3, 1.6], [2.9, 3.5, 6.9, -.35, 1.7]], 9);
  plate(3, 3.25, [[-1.6, 2.85], [-.9, 3.55], [-1.6, 4.25], [-2.3, 3.55]], .3, 6, .18);

  // —— 头：额、颧、下颌、下巴四段，棕发包住后脑与两鬓 ——
  part = 1;
  hull(5, 0, 0, [[4.0, 2.75, 2.7], [2.9, 2.95, 2.85], [1.5, 2.9, 2.75, .05], [.4, 2.45, 2.3, .2], [-.35, 1.7, 1.55, .45]], 3);
  hull(5, 0, 0, [[4.1, 3.0, 3.05, -.35], [2.2, 3.15, 3.2, -.55], [.6, 2.3, 2.75, -1.3]], 8);
  for (side = -1; side <= 1; side += 2) frontDetail(5, 2.98, side * 1.02, 2.3, .78, .42, 7);
  plate(5, 3.0, [[-.3, 1.25], [.3, 1.25], [.22, 2.15], [-.22, 2.15]], .12, 3, .42);
  frontDetail(5, 2.784, 0, .78, .85, .16, 12, 0, .2727);
  // 帽檐下探出的碎刘海：右侧压得低一些，左侧是受光的浅色发束。
  plate(5, 3.02, [[-2.45, 2.5], [-1.0, 2.75], [-.25, 3.45], [-2.6, 3.45]], 1.1, 8, .12);
  plate(5, 3.04, [[.15, 2.95], [1.5, 2.45], [2.55, 2.8], [2.5, 3.45], [.25, 3.45]], 1.1, 14, .12);
  // 报童帽：深色帽带、向后塌的宽帽冠、短帽檐，帽徽在右前。
  part = 2;
  hull(5, -.1, 0, [[4.25, 3.3, 3.28], [3.3, 3.25, 3.22]], 16);
  hull(5, 0, 0, [[6.6, 2.5, 2.7, -.9], [5.4, 3.9, 3.95, -.45], [4.2, 3.4, 3.38, -.15]], 15);
  hull(5, 0, 0, [[3.62, 1.9, 2.9, 2.5], [3.3, 2.05, 3.0, 2.7]], 16);
  frontDetail(5, 3.33, -1.1, 4.25, 1.1, 1.1, 6, 0, .1667);

  // —— 右肩两片叠甲，下缘包金边；左肩由披肩盖住 ——
  part = 18;
  hull(10, 0, -1.7, [[1.2, 1.9, 1.3], [.6, 2.9, 2.1], [-.4, 3.1, 2.4]], 0);
  hull(10, 0, -2.2, [[-.1, 3.0, 2.2], [-1.2, 3.2, 2.6], [-2.3, 2.9, 2.5]], 10);
  band(10, 0, -2.2, -1.85, -2.3, 3.08, 2.6, 2.96, 2.56, 6);

  for (side = 0; side < 2; side++) {
    var sign = side === 0 ? 1 : -1, upper = side === 0 ? 7 : 11;
    var fore = upper + 1, hand = upper + 2, thigh = side === 0 ? 14 : 17, shin = thigh + 1;
    // 上臂：长袖 + 包金边的短外袖。
    part = side === 0 ? 6 : 8;
    tube(sign * 5.9, [[29.5, 1.5, 1.45, upper, upper, 1], [25.8, 1.6, 1.55, upper, upper, 1],
      [23.5, 1.5, 1.45, upper, fore, .7], [22.4, 1.5, 1.45, upper, fore, .25]], 1);
    hull(upper, 0, 0, [[.6, 2.0, 1.9], [-2.7, 2.35, 2.3]], 1);
    band(upper, 0, 0, -2.2, -2.7, 2.35, 2.29, 2.41, 2.36, 6);
    // 前臂：米白衬袖、带翻口的皮护腕、束带铜扣、手套。
    part = side === 0 ? 7 : 9;
    hull(fore, 0, 0, [[-.3, 1.42, 1.38], [-2.5, 1.3, 1.25]], 11);
    hull(fore, 0, 0, [[-2.2, 1.8, 1.72], [-3.5, 1.55, 1.5], [-5.5, 1.3, 1.25]], 21);
    sideDetail(fore, 0, sign * 1.5, -4.1, 1.5, .42, 20, sign);
    sideDetail(fore, 0, sign * 1.53, -4.1, .5, .5, 6, sign);
    hull(hand, .15, 0, [[.2, 1.25, 1.2], [-1.3, 1.35, 1.05], [-2.4, .95, .8]], 21);
    // 大腿：宽松的炭灰长裤，裤脚收进护膝与长靴。
    part = side === 0 ? 10 : 12;
    tube(sign * 2.6, [[18.6, 2.0, 1.6, thigh, thigh, 1], [13.6, 2.15, 2.1, thigh, thigh, 1],
      [10.6, 2.05, 2.0, thigh, shin, .7], [8.8, 1.9, 1.85, thigh, shin, .2]], 18);
    // 小腿：长靴、靴口束带、包金边的钢护膝、胫部带扣、靴面与鞋底。
    part = side === 0 ? 11 : 13;
    hull(shin, 0, 0, [[-.9, 2.0, 1.95], [-3.6, 1.75, 1.7], [-7.0, 1.5, 1.45]], 19);
    band(shin, 0, 0, -.9, -1.45, 2.07, 2.02, 2.02, 1.97, 20);
    var knee = [[-1.5, -1.8], [1.5, -1.8], [1.75, -.3], [1.1, 1.0], [-1.1, 1.0], [-1.75, -.3]];
    plate(shin, 2.4, knee, .55, 10, .42);
    plateDetail(shin, 2.4, knee, .42, 0, -1.45, 2.7, .26, 6);
    frontDetail(shin, 1.76, 0, -4.1, 1.7, .42, 20, 0, .0735);
    hull(thigh + 2, 1.0, 0, [[.9, 2.2, 1.5, -.9], [-.6, 3.0, 1.75], [-1.7, 3.1, 1.8, .1]], 19);
    hull(thigh + 2, 1.0, 0, [[-1.65, 3.2, 1.9, .1], [-2.45, 3.15, 1.85, .1]], 20);
  }
  // 剑的几何保持在手骨子级网格末尾，渲染层可按攻击状态整段显隐。
  // 握点、剑身起止（4.8 → 25）与命中判定共用，不随造型改动。
  part = 16;
  weaponTriangleStart = materials.length;
  box(20, -.3, 0, 0, 5.0, 1.15, 1.15, 26);
  box(20, -3.2, 0, 0, 1.2, 1.6, 1.6, 6);
  hull(20, 3.8, 0, [[.75, .55, 2.2], [.2, .95, 3.1], [-.75, .6, 2.3]], 6);
  // 菱形剑身截面让中脊与刃口由真实几何受光；尖端与剑身共用末端环。
  var blade = vertices.length, bladeRings = [[4.8, 1.05, .5], [19.5, .9, .42], [22.8, .58, .3]];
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

  // 下摆和前襟沿用骨盆/大腿双权重：腰带以上固定，衣角随抬腿让开护膝。
  // 仍是原来的 22 根骨骼和网格；只调整低于腰线、原本僵硬绑定骨盆的衣料。
  for (n = 0; n < vertices.length; n++) {
    var cloth = vertices[n];
    if (cloth[3] === 1 && cloth[4] === 1 && cloth[2] < 19.6) {
      cloth[4] = cloth[1] >= 0 ? 14 : 17;
      cloth[5] = 1 - Math.min(.6, (19.6 - cloth[2]) * .1);
    }
  }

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

  /* ------------------------------------------------------------
     方向遮蔽烘焙（绑定姿态，一次）
     ------------------------------------------------------------
     每个三角形向 34 个方向各发一条射线：8 个方位 × 4 个仰角环，加天顶和地底。
     遮挡体不是网格本身，而是按部位摆的椭球/胶囊（头、帽冠、帽檐、披肩、躯干、
     下摆、四肢、肩甲、披风……），边缘按距离做连续过渡，所以结果没有三角形级的噪点。
       · occlusion[t * 34 + d]：光从方向 d 来时还剩多少，供主光和点光源做自阴影；
       · ambient[t]：按余弦加权、只计 9 单位内遮挡（含地面）的环境光可见度。
     方向表的布局与 lights.js 的 occlusionWeights 一致（两边各有一份常量，测试核对）。
     姿态变化后遮蔽不重算：这是烘焙值，手臂摆动时的差异在这个像素尺度上看不出来。 */
  var OCC_AZIMUTHS = 8, OCC_RINGS = [-35, 10, 40, 70], OCC_STRIDE = 34, AO_RANGE = 9;
  var occlusion = new Float32Array(TRIANGLES * OCC_STRIDE), ambient = new Float32Array(TRIANGLES);
  (function () {
    // [部位, ax, ay, az, bx, by, bz, 半径 x, y, z]。脚下的地面和背后的披风只当遮挡体。
    var proxies = [
      [1, 0, 0, 32.7, 0, 0, 34.3, 2.9, 2.85, 2.9], [2, -.45, 0, 36.7, -.45, 0, 36.7, 3.8, 3.85, 1.6],
      [2, 2.9, 0, 34.85, 2.9, 0, 34.85, 2.0, 3.0, .36], [3, 0, 0, 29.5, 0, 0, 31.4, 1.65, 1.7, 1.65],
      [3, -.3, 1.6, 29.0, -.3, 1.6, 29.0, 3.4, 6.7, 1.5], [4, 0, 0, 23.4, 0, 0, 27.4, 2.6, 4.0, 2.6],
      [5, 0, 0, 18.4, 0, 0, 21.0, 3.2, 4.4, 3.1], [18, 0, -6.4, 28.6, 0, -6.4, 28.6, 3.2, 2.7, 2.1],
      [14, .9, -4.5, 20.9, .9, -4.5, 20.9, 1.4, 1.2, 1.5], [15, 2.4, 4.4, 20.0, 2.4, 4.4, 21.5, 1.0, 1.0, 1.0],
      [17, -4.6, 0, 20.5, -4.6, 0, 20.5, 1.2, 8.0, 10.5]
    ];
    for (var s = -1; s <= 1; s += 2) {
      var arm = s > 0 ? 6 : 8, leg = s > 0 ? 10 : 12;
      proxies.push([arm, 0, s * 5.9, 23.6, 0, s * 5.9, 28.9, 1.75, 1.75, 1.75],
        [arm + 1, 0, s * 5.9, 17.6, 0, s * 5.9, 22.4, 1.6, 1.6, 1.6],
        [arm + 1, .15, s * 5.9, 16.0, .15, s * 5.9, 16.0, 1.35, 1.25, 1.4],
        [leg, 0, s * 2.6, 10.8, 0, s * 2.6, 16.6, 2.1, 2.1, 2.1],
        [leg + 1, 0, s * 2.6, 3.2, 0, s * 2.6, 9.2, 1.9, 1.85, 1.9],
        [leg + 1, 0, s * 2.6, 1.4, 3.6, s * 2.6, 1.4, 1.5, 1.8, 1.5]);
    }
    // 方向：[x, y, z, 立体角权重]。权重按各仰角环覆盖的纬度带计算。
    var sqrt = Math.sqrt, rad = Math.PI / 180, bands = [-90, -62.5, -12.5, 25, 55, 80, 90];
    var dirs = new Float64Array(OCC_STRIDE * 4), full = new Float64Array(OCC_STRIDE), near = new Float64Array(OCC_STRIDE);
    var away = new Uint8Array(OCC_STRIDE);
    for (var d = 0; d < OCC_STRIDE; d++) {
      var ringIndex = d >> 3, elevation = (d < 32 ? OCC_RINGS[ringIndex] : d === 32 ? 90 : -90) * rad, angle = (d & 7) * Math.PI / 4;
      dirs[d * 4] = d < 32 ? Math.cos(elevation) * Math.cos(angle) : 0;
      dirs[d * 4 + 1] = d < 32 ? Math.cos(elevation) * Math.sin(angle) : 0;
      dirs[d * 4 + 2] = Math.sin(elevation);
      dirs[d * 4 + 3] = d < 32 ? (Math.sin(bands[ringIndex + 2] * rad) - Math.sin(bands[ringIndex + 1] * rad)) / OCC_AZIMUTHS :
        d === 32 ? 1 - Math.sin(80 * rad) : 1 - Math.sin(62.5 * rad);
    }
    // 每个遮挡体缩放到单位半径空间：椭球/胶囊都变成“线段 + 半径 1”。
    // shape：起点、缩放倒数、缩放后的线段、线段长平方、包围球半径平方；ray：每个方向缩放后的射线。
    var PROXIES = proxies.length, shape = new Float64Array(PROXIES * 11), ray = new Float64Array(PROXIES * OCC_STRIDE * 5);
    for (var p = 0; p < PROXIES; p++) {
      var q = proxies[p], k = p * 11, sx = 1 / q[7], sy = 1 / q[8], sz = 1 / q[9];
      var ex = (q[4] - q[1]) * sx, ey = (q[5] - q[2]) * sy, ez = (q[6] - q[3]) * sz, ee = ex * ex + ey * ey + ez * ez;
      // 包围球：球心是线段中点，半径 = 半长 + 1.2（过渡带外沿）。
      var bound = sqrt(ee) * .5 + 1.2;
      shape[k] = q[1]; shape[k + 1] = q[2]; shape[k + 2] = q[3]; shape[k + 3] = sx; shape[k + 4] = sy; shape[k + 5] = sz;
      shape[k + 6] = ex; shape[k + 7] = ey; shape[k + 8] = ez; shape[k + 9] = ee; shape[k + 10] = bound * bound;
      for (d = 0; d < OCC_STRIDE; d++) {
        var j = (p * OCC_STRIDE + d) * 5, rx = dirs[d * 4] * sx, ry = dirs[d * 4 + 1] * sy, rz = dirs[d * 4 + 2] * sz;
        ray[j] = rx; ray[j + 1] = ry; ray[j + 2] = rz; ray[j + 3] = rx * rx + ry * ry + rz * rz; ray[j + 4] = rx * ex + ry * ey + rz * ez;
      }
    }
    occlusion.fill(1); ambient.fill(1);
    for (var t = 0; t < TRIANGLES; t++) {
      if (t >= weaponTriangleStart && t < weaponTriangleEnd) continue;
      var a = vertices[triangles[t * 3]], b = vertices[triangles[t * 3 + 1]], c = vertices[triangles[t * 3 + 2]];
      var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, length = sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= length; ny /= length; nz /= length;
      var ox = (a[0] + b[0] + c[0]) / 3 + nx * .35, oy = (a[1] + b[1] + c[1]) / 3 + ny * .35, oz = (a[2] + b[2] + c[2]) / 3 + nz * .35;
      full.fill(1); near.fill(1);
      // 背向超过约 107° 的方向不会被任何光用到（插值最多跨 45°），直接跳过。
      for (d = 0; d < OCC_STRIDE; d++) away[d] = nx * dirs[d * 4] + ny * dirs[d * 4 + 1] + nz * dirs[d * 4 + 2] < -.3 ? 1 : 0;
      for (p = 0; p < PROXIES; p++) {
        if (proxies[p][0] === parts[t]) continue;
        k = p * 11;
        var wx = (ox - shape[k]) * shape[k + 3], wy = (oy - shape[k + 1]) * shape[k + 4], wz = (oz - shape[k + 2]) * shape[k + 5];
        ex = shape[k + 6]; ey = shape[k + 7]; ez = shape[k + 8]; ee = shape[k + 9];
        var bound2 = shape[k + 10], we = wx * ex + wy * ey + wz * ez;
        var u = ee > 1e-9 ? we / ee : 0;
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        var ix = wx - ex * u, iy = wy - ey * u, iz = wz - ez * u;
        if (ix * ix + iy * iy + iz * iz < 1) continue;       // 面嵌在这个部位里：不让它把自己全黑掉
        var qx = ex * .5 - wx, qy = ey * .5 - wy, qz = ez * .5 - wz, apart = qx * qx + qy * qy + qz * qz;
        for (d = 0; d < OCC_STRIDE; d++) {
          if (away[d]) continue;
          j = (p * OCC_STRIDE + d) * 5; rx = ray[j]; ry = ray[j + 1]; rz = ray[j + 2];
          var rr = ray[j + 3], re = ray[j + 4], rw = rx * wx + ry * wy + rz * wz;
          // 包围球粗筛：绝大多数方向在这里就排除了。
          var ahead = re * .5 - rw;
          if (apart > bound2 && (ahead < 0 || apart - ahead * ahead / rr > bound2)) continue;
          var den = rr * ee - re * re, along = den > 1e-9 ? (re * we - ee * rw) / den : 0;
          if (along < 0) along = 0;
          for (var pass = 0; pass < 2; pass++) {
            u = ee > 1e-9 ? (re * along + we) / ee : 0;
            u = u < 0 ? 0 : u > 1 ? 1 : u;
            along = (re * u - rw) / rr;
            if (along < 0) along = 0;
          }
          ix = wx + rx * along - ex * u; iy = wy + ry * along - ey * u; iz = wz + rz * along - ez * u;
          // 距离 0.8–1.2 个半径之间连续过渡：遮挡体是近似形状，硬边只会放大误差。
          var gap = (sqrt(ix * ix + iy * iy + iz * iz) - .8) / .4;
          if (gap >= 1) continue;
          var shade = gap <= 0 ? 1 : 1 - gap * gap * (3 - 2 * gap);
          full[d] *= 1 - shade;
          if (along < AO_RANGE) near[d] *= 1 - shade * (1 - along / AO_RANGE) * (1 - along / AO_RANGE);
        }
      }
      var open = 0, total = 0;
      for (d = 0; d < OCC_STRIDE; d++) {
        var dz = dirs[d * 4 + 2];
        if (dz < -.05) {
          // 地面只压环境光：离地 9 单位内朝下的方向按距离衰减。
          var reach = oz <= 0 ? 1 : 1 + oz / dz / AO_RANGE;
          if (reach > 0) near[d] *= 1 - reach * reach;
        }
        occlusion[t * OCC_STRIDE + d] = full[d] < .001 ? 0 : full[d];
        var cosine = nx * dirs[d * 4] + ny * dirs[d * 4 + 1] + nz * dz;
        if (cosine > 0) { open += cosine * dirs[d * 4 + 3] * near[d]; total += cosine * dirs[d * 4 + 3]; }
      }
      ambient[t] = total > 0 ? open / total : 1;
    }
  })();
  vertices = triangles = materials = parts = null;
  function makePose() {
    return { player: null, world: null, matrices: new Float64Array(COUNT * 12), positions: new Float64Array(VERTICES * 3),
      rotations: new Float64Array(COUNT * 3), capePose: new Float64Array(7), indices: indices, materials: materialIds,
      walkGait: new Float64Array(7), runGait: new Float64Array(7),
      occlusion: occlusion, ambient: ambient, occlusionStride: OCC_STRIDE,
      weaponTriangleStart: weaponTriangleStart, weaponTriangleEnd: weaponTriangleEnd, weaponVisible: false,
      sword: {}, move: 0, run: 0, air: 0, turn: 0, land: 0, attack: 0, hit: 0, time: 0, yaw: 0, rootYaw: 0, x: 0, y: 0, z: 0,
      attackClock: -1, attackAim: 0, facing: 0, phase: 0, vx: 0, vy: 0, grounded: true };
  }
  var active = makePose(), preview = makePose();
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function yawOf(p) { return Math.round(Math.atan2(p.dirY || 0, p.dirX === undefined ? 1 : p.dirX) / (Math.PI / 4)) * Math.PI / 4; }
  function angleDelta(a, b) { return Math.atan2(Math.sin(b - a), Math.cos(b - a)); }
  function set(r, bone, x, y, z) { var k = bone * 3; r[k] = x; r[k + 1] = y; r[k + 2] = z; }
  function runWeight(p, speed) {
    return G.Movement ? G.Movement.runWeight(p, speed) : clamp((speed / (p.speed || 140) - 1) / (200 / 140 - 1), 0, 1);
  }
  // 相位 0 从后方离地；先摆向前，再贴地回到后方。两个采样器输出脚位与重心，
  // 在同一相位混合后才解 IK，切换步态不会换脚，也不会把两套膝角混成过伸的腿。
  function walkGait(phase, out) {
    for (var side = 0; side < 2; side++) {
      var a = phase + side * Math.PI, swing = Math.max(0, Math.sin(a)), k = side * 3;
      out[k] = -Math.cos(a) * 5;
      out[k + 1] = swing * swing * 3;
      out[k + 2] = 0;
    }
    // 略降骨盆，为迈开的支撑腿留出长度，避免 IK 夹到最大腿长后鞋底悬空。
    out[6] = -1.05 + Math.sin(phase) * Math.sin(phase) * .5;
  }
  function runGait(phase, out) {
    for (var side = 0; side < 2; side++) {
      var cycle = phase / (Math.PI * 2) + side * .5;
      cycle -= Math.floor(cycle);
      // 60% 的周期用于抬膝收腿，40% 支撑，左右脚交替时有短暂腾空。
      var swing = cycle < .6, t = swing ? cycle / .6 : (cycle - .6) / .4;
      var lift = swing ? Math.pow(Math.sin(t * Math.PI), 2) : 0, k = side * 3;
      out[k] = (swing ? -1 : 1) * Math.cos(t * Math.PI) * 6;
      out[k + 1] = lift * 6.6;
      out[k + 2] = lift * .28;
    }
    out[6] = -1.8 + .45 * Math.cos(phase * 2 - Math.PI * .2);
  }
  // 两段式腿部 IK：限制腿长，支撑脚保持水平；腾空时才允许脚尖下压。
  function leg(r, thigh, x, lift, pitch, move, air, rootBob) {
    x = x * move + air * 1.8; lift = lift * move + air * 4.2;
    var down = LEG + rootBob - lift, distance = clamp(Math.hypot(x, down), 2, LEG * .997);
    var hip = Math.atan2(-x, down) - Math.acos(clamp((THIGH * THIGH + distance * distance - SHIN * SHIN) / (2 * THIGH * distance), -1, 1));
    var knee = Math.PI - Math.acos(clamp((THIGH * THIGH + SHIN * SHIN - distance * distance) / (2 * THIGH * SHIN), -1, 1));
    set(r, thigh, 0, hip, 0); set(r, thigh + 1, 0, knee, 0); set(r, thigh + 2, 0, -hip - knee + pitch * move * (1 - air), 0);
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
    var dx=hx-sx,dy=hy-sy,dz=hz-sz,raw=Math.hypot(dx,dy,dz);
    var distance=clamp(raw,UPPER_ARM-FOREARM+.01,UPPER_ARM+FOREARM-.01);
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
    var along=(UPPER_ARM*UPPER_ARM-FOREARM*FOREARM+distance*distance)/(2*distance);
    var lift=Math.sqrt(Math.max(0,UPPER_ARM*UPPER_ARM-along*along));
    var ex=sx+dx*along+bx*lift,ey=sy+dy*along+by*lift,ez=sz+dz*along+bz*lift;
    limb(m,11,sx,sy,sz,ex,ey,ez,pose.yaw);
    limb(m,12,ex,ey,ez,hx,hy,hz,pose.yaw);
    var handYaw=Math.atan2(m[h+4],m[h]),handPitch=Math.asin(clamp(-m[h+8],-1,1)),handRoll=Math.atan2(m[h+9],m[h+10]);
    compose(m,13,-1,hx,hy,hz,handRoll*(1-w),handPitch+(pose.pitch-handPitch)*w,
      handYaw+angleDelta(handYaw,pose.angle)*w);
    // 剑的朝向始终取共享轨迹（与命中判定同一份数据），不随手臂权重回落；
    // 握点仍刚性固定在手骨的 [2,0,-.1] 处。权重为 1 时与手骨子级完全一致。
    compose(m,20,-1,0,0,0,0,pose.pitch,pose.angle);
    var g=20*12;
    m[g+3]=hx+m[g]*2-m[g+2]*.1;m[g+7]=hy+m[g+4]*2-m[g+6]*.1;m[g+11]=hz+m[g+8]*2-m[g+10]*.1;
  }
  function evaluate(s, p, time) {
    var r = s.rotations, yaw = s.facing, phase = p.walkPhase || 0;
    s.weaponVisible = p.attacking > 0;
    var attackClock=G.PlayerAttack?G.PlayerAttack.elapsed(p):0;
    if(s.weaponVisible && G.PlayerAttack) G.PlayerAttack.pose(p,s.sword);
    var attackWeight=s.weaponVisible&&G.PlayerAttack?s.sword.weight:0;
    if (attackWeight) yaw += angleDelta(yaw, s.sword.yaw) * attackWeight;
    var twist=attackWeight?s.sword.body:0;
    var run = s.run * (1 - s.air) * (1 - attackWeight), move = s.move * (1 - s.air);
    var stride = -Math.cos(phase), runStride = -Math.cos(phase - Math.PI * .1);
    var arm = stride + (runStride - stride) * run, breath = Math.sin(time * 1.8) * .07;
    walkGait(phase, s.walkGait); runGait(phase, s.runGait);
    var bob = (s.walkGait[6] + (s.runGait[6] - s.walkGait[6]) * run) * move - s.land * .8;
    // 出剑的手位在腰线上下，是与命中判定共用的数据；肩比手高出一截，
    // 所以挥砍时屈膝压低重心并前倾上身，把肩送到够得着的位置。
    var crouch = attackWeight * 2.2;
    r.fill(0);
    set(r, 0, 0, 0, yaw);
    set(r, 2, 0, .045 * move + .20 * run - .07 * s.hit + .17 * attackWeight, -.06 * arm * move);
    set(r, 3, .025 * arm * move*(1-attackWeight*.75), .14 * run + .15 * attackWeight,
      -.13 * s.turn*(1-attackWeight) - .045 * arm * run + twist);
    set(r, 4, 0, -.025 * move - .12 * run - .12 * attackWeight, .06 * s.turn - twist*.45);
    set(r, 5, 0, -.11 * run - .14 * attackWeight, .035 * s.turn);
    var speed=Math.hypot(p.vx||0,p.vy||0)||1;
    var forward=1+(((p.vx||0)*Math.cos(yaw)+(p.vy||0)*Math.sin(yaw))/speed-1)*attackWeight;
    for (var side = 0; side < 2; side++) {
      var k = side * 3, walk = s.walkGait, running = s.runGait;
      leg(r, side ? 17 : 14, (walk[k] + (running[k] - walk[k]) * run) * forward,
        walk[k + 1] + (running[k + 1] - walk[k + 1]) * run, running[k + 2] * run,
        move, s.air, bob + breath - crouch);
    }
    if(attackWeight) {
      var lateral=(-(p.vx||0)*Math.sin(yaw)+(p.vy||0)*Math.cos(yaw))/speed*attackWeight;
      r[14*3]=lateral*stride*.28*move;r[17*3]=-lateral*stride*.28*move;
      r[16*3]=-r[14*3];r[19*3]=-r[17*3];
    }
    set(r, 6, 0, 0, .035 * s.turn); set(r, 10, 0, 0, -.035 * s.turn);
    // 屈肘的大幅反向摆臂；略微外展让护腕和手套避开胸甲、腰包与提灯。
    set(r, 7, .08 + run * .16, arm * (.32 + .48 * run) * move*(1-attackWeight*.7)-attackWeight*.25, .035+twist*.35);
    set(r, 8, 0, -.16 - .94 * run - Math.max(0, -arm) * (.16 + .08 * run) * move-attackWeight*.32, 0);
    set(r, 9, 0, .06, 0);
    set(r, 11, -.08 - run * .16, -arm * (.27 + .53 * run) * move, -.035);
    set(r, 12, 0, -.2 - .9 * run - Math.max(0, arm) * .24 * run * move, 0);
    set(r, 13, 0, .08, 0);
    set(r, 20, 0, 0, -.55);
    for (var bone = 0; bone < COUNT; bone++) {
      var b = bones[bone], k = bone * 3;
      compose(s.matrices, bone, b[1], bone ? b[2] : p.x, bone ? b[3] : p.y,
        // 渲染石板位于 z=.5：整体抬高半单位，保留待机比例并让鞋底贴住实际表面。
        bone ? b[4] : (p.z || 0) + .5 + bob + breath - crouch, r[k], r[k + 1], r[k + 2]);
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
    s.phase = phase; s.vx = p.vx || 0; s.vy = p.vy || 0; s.grounded = p.grounded !== false;
    // 遮蔽表在模型空间里烘焙；渲染层按根骨骼的实际朝向把光的方向转回来。
    s.rootYaw = yaw;
    s.attackClock=attackClock;s.attackAim=p.facing;
  }
  function sample(p) {
    if (!p || !isFinite(p.x + p.y + (p.z || 0))) return null;
    if (active.player === p && active.x === p.x && active.y === p.y && active.z === (p.z || 0) && active.yaw === yawOf(p) &&
        active.phase === (p.walkPhase || 0) && active.vx === (p.vx || 0) && active.vy === (p.vy || 0) &&
        active.grounded === (p.grounded !== false) && active.weaponVisible === (p.attacking>0) && active.attackAim === p.facing &&
        (!G.PlayerAttack || active.attackClock === G.PlayerAttack.elapsed(p))) return active;
    var speed = Math.hypot(p.vx || 0, p.vy || 0);
    preview.move = clamp(speed / (p.speed || 140), 0, 1);
    preview.run = runWeight(p, speed); preview.air = p.grounded === false ? 1 : 0; preview.turn = preview.land = preview.hit = 0;
    preview.facing = yawOf(p);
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
        s.air = p.grounded === false ? 1 : 0; s.yaw = s.facing = yaw;
      }
      var speed = Math.hypot(p.vx || 0, p.vy || 0), response = 1 - Math.exp(-14 * frame);
      s.move += (clamp(speed / (p.speed || 140), 0, 1) - s.move) * response;
      s.run += (runWeight(p, speed) - s.run) * response;
      s.air += ((p.grounded === false ? 1 : 0) - s.air) * response;
      var turn = clamp(angleDelta(s.facing, yaw) * (1 - Math.exp(-18 * frame)), -10 * frame, 10 * frame);
      s.facing += turn;
      s.turn += (clamp(turn / frame / 12, -1, 1) - s.turn) * (1 - Math.exp(-10 * frame));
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
    // 方向遮蔽表的布局与数据（只读）：每个三角形 azimuths × rings + 天顶 + 地底。
    occlusion: function () { return { azimuths: OCC_AZIMUTHS, rings: OCC_RINGS.slice(), stride: OCC_STRIDE,
      range: AO_RANGE, table: occlusion, ambient: ambient }; },
    reset: function () { active.player = null; }
  };
})(window);
