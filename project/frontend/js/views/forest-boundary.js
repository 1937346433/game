/* 密林边界：从不可通行草地的真实轮廓生成多层次树林与灌丛，地图/碰撞/存档数据不变。 */
(function (window) {
  'use strict';
  var G = window.G, P = null, cache = null, builds = 0;
  var meshes = Object.create(null), meshBytes = 0;
  var drawnTrees = 0, drawnShrubs = 0, triangles = 0;
  var MAX_SEGMENTS = 2048, MAX_TREES = 2048;

  // 自然林地色彩谱系：深幽松绿、苔藓橡绿、雾杉青绿、微暖林梢橄榄绿。
  var FOLIAGE_SPECIES = [
    [0.83, 0.96, 0.93],
    [0.98, 1.05, 0.89],
    [0.86, 0.98, 1.04],
    [1.09, 1.02, 0.80]
  ];
  // 树皮材质色偏：潮湿胡桃深褐、风化灰褐、暖旧杉木褐、苔渍古木色。
  var BARK_SPECIES = [
    [0.86, 0.83, 0.80],
    [1.00, 0.98, 0.95],
    [1.10, 0.99, 0.86],
    [0.89, 0.97, 0.83]
  ];

  // 四种树形骨架：主干弯势、主枝/次枝端点与多层次冠层叶垫坐标严格对齐，突出枝叶疏密层次。
  var TREE_ARCHETYPES = [
    // 0: 古橡展冠 —— 宽阔稳健，低侧枝舒展，云团状叶簇错落且留有枝间空隙
    {
      trunk: [[0, 0, 0, .152], [.024, -.015, .14, .106], [.012, .018, .34, .076], [-.012, .010, .54, .042]],
      branches: [
        [[.016, .008, .30], [-.36, -.10, .50], .046, .018, [-.55, -.22, .60], .011],
        [[.008, .014, .34], [.38, .12, .53], .044, .017, [.56, .02, .63], .010],
        [[-.004, .012, .41], [-.07, -.35, .60], .036, .015, [-.18, -.47, .68], .009],
        [[-.010, .010, .49], [.11, .18, .70], .034, .014, [.24, .30, .77], .009]
      ],
      lobes: [
        [-.06, -.02, .52, .50, .00, .46, 0],
        [-.44, -.12, .56, .52, .10, .52, 1],
        [.44, .12, .58, .54, .14, .56, 2],
        [-.10, -.36, .50, .46, .22, .52, 1],
        [.08, .12, .56, .54, .38, .58, 3],
        [-.36, .28, .36, .34, .30, .42, 2],
        [.34, -.26, .34, .32, .36, .42, 3]
      ],
      coarseLobes: [
        [-.36, -.10, .62, .60, .04, .68, 1],
        [.36, .12, .64, .62, .10, .74, 2],
        [-.02, -.14, .56, .54, .30, .68, 3]
      ]
    },
    // 1: 临路斜木 —— 树干优雅微倾，长枝向路侧舒展，树冠下透出清晰曲干与暗枝
    {
      trunk: [[0, 0, 0, .146], [.045, .019, .15, .100], [.108, .044, .35, .069], [.154, .062, .55, .038]],
      branches: [
        [[.092, .038, .30], [-.26, -.15, .49], .038, .016, [-.42, -.28, .58], .010],
        [[.114, .046, .36], [.46, .16, .52], .044, .017, [.63, .24, .61], .011],
        [[.134, .054, .44], [.19, -.30, .60], .034, .014, [.30, -.42, .68], .009],
        [[.150, .060, .51], [.04, .29, .69], .031, .013, [-.08, .40, .76], .008]
      ],
      lobes: [
        [.08, .02, .46, .44, .02, .44, 0],
        [-.32, -.16, .48, .46, .12, .50, 1],
        [.48, .16, .58, .52, .14, .54, 2],
        [.18, -.30, .48, .44, .24, .52, 1],
        [.14, .18, .54, .50, .40, .56, 3],
        [.48, -.12, .34, .32, .36, .42, 3],
        [-.14, .30, .34, .32, .32, .40, 2]
      ],
      coarseLobes: [
        [-.24, -.14, .56, .54, .06, .64, 1],
        [.42, .14, .64, .60, .10, .74, 2],
        [.12, .04, .56, .54, .32, .66, 3]
      ]
    },
    // 2: 叠冠乔木 —— 上下两层叶冠明显错开，中段疏朗可见深色枝干穿插
    {
      trunk: [[0, 0, 0, .144], [-.018, .016, .16, .098], [-.024, -.008, .38, .068], [.008, -.016, .60, .036]],
      branches: [
        [[-.022, -.004, .29], [-.40, .12, .45], .041, .016, [-.57, .20, .53], .010],
        [[-.016, -.010, .35], [.40, -.12, .49], .041, .016, [.55, -.22, .57], .010],
        [[-.002, -.014, .47], [-.20, -.30, .65], .032, .014, [-.32, -.40, .72], .009],
        [[.008, -.016, .55], [.18, .24, .74], .030, .013, null, 0]
      ],
      lobes: [
        [-.40, .12, .54, .50, .00, .40, 0],
        [.40, -.12, .54, .50, .06, .42, 1],
        [.02, .06, .46, .44, .12, .38, 0],
        [-.22, -.28, .48, .46, .34, .48, 2],
        [.22, .22, .50, .46, .40, .50, 2],
        [-.28, .26, .34, .32, .42, .38, 3],
        [.00, -.04, .46, .44, .54, .44, 3]
      ],
      coarseLobes: [
        [-.34, .10, .60, .56, .00, .56, 1],
        [.34, -.10, .60, .56, .08, .60, 1],
        [.00, .00, .56, .54, .38, .60, 3]
      ]
    },
    // 3: 双叉老木 —— 中部裂为两支粗壮主干，形成自然 V 形树冠与幽深中谷
    {
      trunk: [[0, 0, 0, .156], [.016, -.018, .14, .112], [.004, -.008, .29, .088], [-.024, .010, .42, .056]],
      branches: [
        [[.004, -.008, .27], [-.32, -.16, .55], .052, .020, [-.50, -.28, .65], .011],
        [[.008, -.006, .29], [.32, .16, .57], .050, .019, [.50, .28, .67], .011],
        [[-.19, -.10, .45], [-.28, .24, .63], .032, .014, [-.40, .34, .70], .009],
        [[.19, .10, .47], [.26, -.26, .65], .032, .014, [.38, -.36, .72], .009]
      ],
      lobes: [
        [.00, .00, .44, .42, .04, .38, 0],
        [-.38, -.18, .56, .52, .18, .56, 1],
        [.38, .18, .58, .54, .22, .58, 2],
        [-.30, .24, .44, .42, .32, .48, 2],
        [.28, -.26, .44, .42, .36, .48, 1],
        [-.18, -.12, .38, .36, .50, .44, 3],
        [.20, .16, .42, .40, .52, .46, 3]
      ],
      coarseLobes: [
        [-.34, -.16, .62, .58, .12, .70, 1],
        [.34, .16, .64, .60, .16, .74, 2],
        [.04, .02, .52, .50, .34, .64, 3]
      ]
    }
  ];

  // 冠层色阶：每档四级（冠底阴影 → 内层 → 中层 → 受光梢头），暗部偏冷青、亮部偏暖黄绿。
  // 0 冠底幽暗、1 深林叶、2 饱满林叶、3 林梢受光；4 为少量枯黄橄榄色叶簇，打破整片同色。
  var LOBE_PALETTES = [
    [[33, 54, 46], [47, 72, 53], [63, 90, 58], [81, 106, 63]],
    [[39, 62, 49], [56, 83, 56], [75, 103, 61], [96, 120, 67]],
    [[45, 70, 51], [65, 94, 58], [87, 115, 64], [110, 132, 70]],
    [[52, 78, 52], [75, 103, 60], [99, 124, 66], [125, 142, 74]],
    [[62, 71, 45], [88, 95, 53], [114, 115, 59], [139, 133, 69]]
  ];
  // 叶团剖面 [高度比例, 半径比例]：主叶团四环饱满穹顶、次叶团三环、梢头小簇两环、灌丛沿用旧云枕。
  var PAD_FULL = [[0, .46], [.20, .90], [.52, 1.0], [.82, .64]];
  var PAD_MID = [[0, .50], [.34, 1.0], [.78, .70]];
  var PAD_TUFT = [[0, .60], [.46, 1.0]];
  var PAD_SHRUB = [[0, .54], [.32, 1.0], [.78, .82]];
  // 树皮分段色 [棱脊, 沟壑]：根颈湿苔 → 下干深褐 → 中干风化灰褐 → 上干细枝褐。
  var BARK_BANDS = [
    [[84, 74, 54], [52, 61, 40]],
    [[100, 87, 65], [58, 50, 38]],
    [[114, 99, 78], [68, 57, 44]],
    [[96, 82, 62], [57, 48, 37]]
  ];
  var BARK_LICHEN = [124, 131, 101], BARK_HEART = [138, 117, 84];
  var LIMB_RIDGE = [96, 81, 60], LIMB_FURROW = [59, 49, 37], TWIG_RIDGE = [104, 89, 65], TWIG_FURROW = [64, 54, 40];

  function noise(a, b) { return G.hash2(a, b, 1879); }
  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function dense(world, x, y) {
    return x >= 0 && y >= 0 && x < world.W && y < world.H && world.grid[y * world.W + x] === 2 && world.terrainGrid[y * world.W + x] === 1;
  }
  function open(world, x, y) {
    return x >= 0 && y >= 0 && x < world.W && y < world.H && world.grid[y * world.W + x] === 0;
  }

  function build(world) {
    var result = { world: world, grid: world && world.grid, terrain: world && world.terrainGrid, props: world && world.props,
      trees: [], shrubs: [], segments: [], bytes: 0 };
    cache = result; builds++;
    if (!world || !world.outdoors || !world.grid || !world.terrainGrid) return result;
    var T = G.TILE, seed = world.seed || 1, starts = Object.create(null), edges = result.segments;
    function edge(ax, ay, bx, by, nx, ny) {
      if (edges.length >= MAX_SEGMENTS) return;
      var e = { ax: ax * T, ay: ay * T, bx: bx * T, by: by * T, nx: nx, ny: ny, index: edges.length };
      edges.push(e); (starts[ax + ',' + ay] || (starts[ax + ',' + ay] = [])).push(e);
    }
    for (var y = 0; y < world.H; y++) for (var x = 0; x < world.W; x++) {
      if (!dense(world, x, y)) continue;
      if (open(world, x, y - 1)) edge(x, y, x + 1, y, 0, 1);
      if (open(world, x + 1, y)) edge(x + 1, y, x + 1, y + 1, -1, 0);
      if (open(world, x, y + 1)) edge(x + 1, y + 1, x, y + 1, 0, -1);
      if (open(world, x - 1, y)) edge(x, y + 1, x, y, 1, 0);
    }
    // 每段轮廓都有贴地灌丛。正面距真实阻挡边最多2像素，转角由相邻灌丛重叠包住。
    for (var i = 0; i < edges.length; i++) {
      var e = edges[i], n = noise(i, seed), tangentX = (e.bx - e.ax) / T, tangentY = (e.by - e.ay) / T;
      var along = .42 + n * .16, depth = 12 + noise(i, seed + 1) * 4;
      result.shrubs.push({ x: e.ax + (e.bx - e.ax) * along + e.nx * (depth + .6),
        y: e.ay + (e.by - e.ay) * along + e.ny * (depth + .6),
        rx: 23 + noise(i, seed + 2) * 5.5, ry: depth, h: 18 + noise(i, seed + 3) * 11,
        yaw: Math.atan2(tangentY, tangentX), tone: .84 + noise(i, seed + 4) * .20,
        species: Math.floor(noise(i, seed + 5) * 4), variant: i % 4, segment: i });
    }
    var used = new Uint8Array(edges.length), ends = Object.create(null), order = [];
    edges.forEach(function (e) { ends[e.bx + ',' + e.by] = true; });
    edges.forEach(function (e) { if (!ends[e.ax + ',' + e.ay]) order.push(e.index); });
    edges.forEach(function (e) { order.push(e.index); });
    function sample(chain, at) {
      var e = chain[Math.min(chain.length - 1, Math.floor(at / T))], t = Math.min(.999, (at % T) / T);
      return { x: e.ax + (e.bx - e.ax) * t, y: e.ay + (e.by - e.ay) * t, nx: e.nx, ny: e.ny, segment: e.index };
    }
    function trunkClear(x, y, minDist) {
      var gap = minDist || 17, props = world.props || [];
      for (var p = 0; p < props.length; p++) if (props[p].kind === 'tree' && Math.hypot(x - props[p].x, y - props[p].y) < gap) return false;
      for (var k = 0; k < result.trees.length; k++) if (Math.hypot(x - result.trees[k].x, y - result.trees[k].y) < gap) return false;
      return true;
    }
    function rootInside(x, y, radius) {
      for (var k = 0; k < 8; k++) {
        var a = k * Math.PI / 4;
        if (!dense(world, Math.floor((x + Math.cos(a) * radius) / T), Math.floor((y + Math.sin(a) * radius) / T))) return false;
      }
      return dense(world, Math.floor(x / T), Math.floor(y / T));
    }
    // tier：2 高大乔木 / 1 矮树 / 0 林下幼树。幼树枝下高比例更大，显得纤细挺拔。
    function pushTree(px, py, radius, height, tier, salt, segment, depthScale) {
      var zFrac = tier === 2 ? (.33 + noise(salt, seed + 13) * .07) :
        tier === 1 ? (.25 + noise(salt, seed + 13) * .06) : (.40 + noise(salt, seed + 13) * .06);
      var species = Math.floor(noise(salt, seed + 41) * 4);
      var barkSpecies = Math.floor(noise(salt, seed + 43) * 4);
      result.trees.push({
        index: result.trees.length, x: px, y: py, z0: height * zFrac, h: height,
        rx: radius, ry: radius * (.84 + noise(salt, seed + 19) * .17),
        yaw: noise(salt, seed + 23) * Math.PI * 2,
        tone: (.85 + noise(salt, seed + 29) * .21) * depthScale,
        barkTone: (.86 + noise(salt, seed + 47) * .20) * depthScale,
        species: species, barkSpecies: barkSpecies,
        variant: Math.floor(noise(salt, seed + 31) * 4), large: tier === 2, sapling: tier === 0,
        segment: segment
      });
    }
    // 沿轮廓法线退入林地；根域越界或与邻树过近时再向内让 8 单位，最多 4 次。
    function plant(spot, radius, height, tier, salt, inset, minGap, depthScale) {
      var px = spot.x + spot.nx * inset, py = spot.y + spot.ny * inset;
      for (var shift = 0; shift < 4; shift++) {
        if (rootInside(px, py, radius * .32 + 1) && trunkClear(px, py, minGap)) break;
        px += spot.nx * 8; py += spot.ny * 8;
      }
      if (!rootInside(px, py, radius * .32 + 1) || !trunkClear(px, py, minGap)) return false;
      pushTree(px, py, radius, height, tier, salt, spot.segment, depthScale);
      return true;
    }
    var chains = [];
    for (var chainIndex = 0; chainIndex < order.length; chainIndex++) {
      var first = order[chainIndex];
      if (used[first]) continue;
      var chain = [], current = edges[first];
      while (current && !used[current.index]) {
        used[current.index] = 1; chain.push(current);
        var next = starts[current.bx / T + ',' + current.by / T] || [];
        current = null;
        for (var j = 0; j < next.length; j++) if (!used[next[j].index]) { current = next[j]; break; }
      }
      chains.push({ first: first, chain: chain });
      // 第一排沿路林缘：以「树丛 + 林窗」的节奏代替等距排布。
      // 每丛 2–4 棵紧靠（株距 22–33），其中一棵主树必为高树并多退 5–16 单位，树冠压在同伴之上；
      // 丛与丛之间留 30–64 单位林窗，约六成林窗里补一棵贴近林缘的幼树，透出后排林木与灌丛。
      var total = chain.length * T, at = 8 + noise(first, seed) * 12, ordinal = 0, grove = 0;
      while (at < total && result.trees.length < MAX_TREES) {
        var gSalt = first * 131 + grove * 7 + 17;
        var members = 2 + Math.min(2, Math.floor(noise(gSalt, seed + 61) * 3));
        var lead = Math.min(members - 1, Math.floor(noise(gSalt, seed + 67) * members));
        for (var member = 0; member < members && at < total && result.trees.length < MAX_TREES; member++, ordinal++) {
          var spot = sample(chain, at), salt = first * 109 + ordinal;
          var large = member === lead || noise(salt, seed + 5) > .70;
          var radius = large ? 34 + noise(salt, seed + 7) * 10 : 23 + noise(salt, seed + 7) * 7.5;
          var height = large ? 82 + noise(salt, seed + 11) * 28 : 49 + noise(salt, seed + 11) * 17;
          var inset = radius * (.60 + noise(salt, seed + 15) * .14) + 7 + noise(salt, seed + 17) * 8 +
            (member === lead ? 5 + noise(salt, seed + 71) * 11 : 0);
          plant(spot, radius, height, large ? 2 : 1, salt, inset, 18, 1.0);
          at += 22 + noise(salt, seed + 37) * 11;
        }
        var gap = 30 + noise(gSalt, seed + 73) * 34;
        if (noise(gSalt, seed + 79) > .42 && at + gap * .45 < total && result.trees.length < MAX_TREES) {
          var sSalt = gSalt * 3 + 911, sRadius = 15 + noise(sSalt, seed + 7) * 5;
          plant(sample(chain, at + gap * .45 - 11), sRadius, 33 + noise(sSalt, seed + 11) * 12, 0, sSalt,
            sRadius * .55 + 5 + noise(sSalt, seed + 17) * 6, 15, 1.0);
        }
        at += gap; grove++;
      }
    }
    // 第二排纵深林带：退入密林深处补齐视域空隙；越深越暗、越偏冷，形成由近及远的空气层次。
    var deepCap = Math.min(MAX_TREES, 182);
    for (var ci = 0; ci < chains.length && result.trees.length < deepCap; ci++) {
      var entry = chains[ci], cChain = entry.chain, cFirst = entry.first;
      for (var dat = 18 + noise(cFirst + 307, seed) * 20, dOrd = 0; dat < cChain.length * T && result.trees.length < deepCap; dOrd++) {
        var dSpot = sample(cChain, dat), dSalt = cFirst * 211 + dOrd * 17 + 701;
        var dLarge = noise(dSalt, seed + 5) > .46;
        var dRadius = dLarge ? 37 + noise(dSalt, seed + 7) * 9 : 25 + noise(dSalt, seed + 7) * 6.5;
        var dHeight = dLarge ? 86 + noise(dSalt, seed + 11) * 25 : 51 + noise(dSalt, seed + 11) * 15;
        var dInset = 58 + noise(dSalt, seed + 17) * 72;
        var dx = dSpot.x + dSpot.nx * dInset + (noise(dSalt, seed + 53) - .5) * 28;
        var dy = dSpot.y + dSpot.ny * dInset + (noise(dSalt, seed + 59) - .5) * 28;
        if (rootInside(dx, dy, dRadius * .32 + 1) && trunkClear(dx, dy, 25)) {
          pushTree(dx, dy, dRadius, dHeight, dLarge ? 2 : 1, dSalt, dSpot.segment, .97 - (dInset - 58) / 72 * .12);
        }
        dat += 44 + noise(dSalt, seed + 37) * 22;
      }
    }
    result.bytes = edges.length * 7 * 8 + result.shrubs.length * 11 * 8 + result.trees.length * 17 * 8;
    return result;
  }
  function data(world) {
    return !cache || cache.world !== world || cache.grid !== (world && world.grid) || cache.terrain !== (world && world.terrainGrid) ||
      cache.props !== (world && world.props) ? build(world) : cache;
  }

  function Mesh() { this.a = []; }
  Mesh.prototype.tri = function (a, b, c, r, g, blue) {
    var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, length = Math.hypot(nx, ny, nz);
    if (length < 1e-9) return;
    this.a.push(nx / length, ny / length, nz / length, r, g, blue, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  Mesh.prototype.quad = function (a, b, c, d, r, g, blue) {
    this.tri(a, b, c, r, g, blue); this.tri(a, c, d, r, g, blue);
  };

  function ramp(palette, u) {
    var at = u < 0 ? 0 : (u > 3 ? 3 : u), low = Math.floor(at), high = Math.min(3, low + 1), f = at - low;
    return [palette[low][0] + (palette[high][0] - palette[low][0]) * f,
      palette[low][1] + (palette[high][1] - palette[low][1]) * f,
      palette[low][2] + (palette[high][2] - palette[low][2]) * f];
  }

  // 有机叶团：按剖面逐环堆出不规则穹顶，边缘波形起伏、底面闭合，自下而上由冷暗过渡到暖亮。
  // lean 让上层环向外偏移（叶团朝光伸展）并使下缘参差；rough 控制轮廓凹凸幅度。
  // 每个侧面拆成两片明暗略异的三角面，不加面数即可得到碎叶斑驳感。
  function foliagePad(mesh, cx, cy, rx, ry, base, height, sides, seed, palette, profile, lean, rough) {
    var rows = profile.length, rings = [], lx = lean ? lean[0] : 0, ly = lean ? lean[1] : 0;
    var amp = rough === undefined ? .18 : rough;
    for (var row = 0; row < rows; row++) {
      var ring = [], t = profile[row][0];
      for (var i = 0; i < sides; i++) {
        var angle = i * Math.PI * 2 / sides + Math.sin(i * 2.1 + row * 1.4 + seed) * .12;
        var wave = 1 + Math.sin(angle * 2 + seed) * .10 + Math.cos(angle * 3 - seed * 1.3) * .07;
        var scale = profile[row][1] * wave * (1 - amp * .61 + noise(i + row * sides, seed) * amp);
        var zOff = row === 0 ? (lean ? noise(i, seed + 5) * .10 : 0) : (noise(i, seed + row * 7) - .5) * .05;
        var z = clamp01(base + height * clamp01(t + zOff));
        ring.push([cx + lx * t + Math.cos(angle) * rx * scale, cy + ly * t + Math.sin(angle) * ry * scale, z]);
      }
      rings.push(ring);
    }
    var apex = [cx + lx + (noise(1, seed + 31) - .5) * rx * .16, cy + ly + (noise(2, seed + 31) - .5) * ry * .16,
      clamp01(base + height * .96)];
    for (var band = 0; band < rows - 1; band++) {
      var col = ramp(palette, (band + .4) * 3 / (rows - 1));
      for (var side = 0; side < sides; side++) {
        var j = (side + 1) % sides;
        var dapple = .90 + noise(side + band * sides, seed + 13) * .20;
        var fleck = dapple * (.92 + noise(side + band * sides, seed + 17) * .14);
        mesh.tri(rings[band][side], rings[band][j], rings[band + 1][j], col[0] * dapple, col[1] * dapple, col[2] * dapple);
        mesh.tri(rings[band][side], rings[band + 1][j], rings[band + 1][side], col[0] * fleck, col[1] * fleck, col[2] * fleck);
      }
    }
    var topCol = palette[3], lowCol = palette[0], last = rows - 1;
    for (var top = 0; top < sides; top++) {
      var tj = (top + 1) % sides, tipTone = .93 + noise(top, seed + 23) * .15;
      mesh.tri(rings[last][top], rings[last][tj], apex,
        topCol[0] * tipTone, topCol[1] * tipTone, topCol[2] * tipTone);
    }
    var bottomCenter = [cx, cy, clamp01(base + (lean ? height * .06 : 0))];
    for (var cap = 0; cap < sides; cap++) {
      mesh.tri(bottomCenter, rings[0][(cap + 1) % sides], rings[0][cap],
        lowCol[0] * .74, lowCol[1] * .80, lowCol[2] * .83);
    }
  }

  // 外缘折叶簇：细微打散冠层轮廓，增加手绘林木的枝梢呼吸感。
  function leafSprig(mesh, x, y, z, angle, len, wid, col) {
    var c = Math.cos(angle), s = Math.sin(angle);
    var p0 = [x, y, clamp01(z)];
    var tip = [x + c * len, y + s * len, clamp01(z - len * .08)];
    var left = [x + c * len * .48 - s * wid, y + s * len * .48 + c * wid, clamp01(z + wid * .42)];
    var right = [x + c * len * .52 + s * wid, y + s * len * .52 - c * wid, clamp01(z + wid * .16)];
    mesh.tri(p0, tip, left, col[0] * 1.07, col[1] * 1.05, col[2] * .94);
    mesh.tri(p0, right, tip, col[0] * .91, col[1] * .94, col[2] * .88);
  }

  // 真实三维收细枝干：截面带深浅树皮沟壑交替。
  function buildLimb(mesh, a, b, r0, r1, sides, ridgeCol, furrowCol, cap) {
    var dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return;
    dx /= len; dy /= len; dz /= len;
    var ux = -dy, uy = dx, uz = 0, ul = Math.hypot(ux, uy);
    if (ul < .01) { ux = 1; uy = 0; ul = 1; }
    ux /= ul; uy /= ul;
    var vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
    var low = [], high = [];
    for (var i = 0; i < sides; i++) {
      var ang = i * Math.PI * 2 / sides, ca = Math.cos(ang), sa = Math.sin(ang);
      var ox = ux * ca + vx * sa, oy = uy * ca + vy * sa, oz = uz * ca + vz * sa;
      low.push([a[0] + ox * r0, a[1] + oy * r0, clamp01(a[2] + oz * r0)]);
      high.push([b[0] + ox * r1, b[1] + oy * r1, clamp01(b[2] + oz * r1)]);
    }
    for (var s = 0; s < sides; s++) {
      var next = (s + 1) % sides, col = s % 2 ? furrowCol : ridgeCol;
      mesh.quad(low[s], low[next], high[next], high[s], col[0], col[1], col[2]);
    }
    if (cap) {
      var capCol = cap === true ? furrowCol : cap;
      for (var k = 0; k < sides; k++) {
        mesh.tri(b, high[k], high[(k + 1) % sides], capCol[0], capCol[1], capCol[2]);
      }
    }
  }

  // 两段微弯枝：中点上拱并略向一侧偏，下段四棱粗枝、上段三棱细枝，避免直棍感。返回弯折点供分叉使用。
  function bentLimb(mesh, a, b, r0, r1, seed, ridgeCol, furrowCol) {
    var dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    var sway = (noise(1, seed) - .5) * .09, lift = .020 + noise(2, seed) * .030, rm = (r0 + r1) * .5;
    var mid = [(a[0] + b[0]) * .5 - dy / len * sway, (a[1] + b[1]) * .5 + dx / len * sway, (a[2] + b[2]) * .5 + lift];
    buildLimb(mesh, a, mid, r0, rm, 4, ridgeCol, furrowCol, false);
    buildLimb(mesh, mid, b, rm, r1, 3, ridgeCol, furrowCol, false);
    return mid;
  }

  // 近景盘根：根脊自根颈下探，中段转折后贴地收尖，两侧裙面落到 z=0，外缘染湿苔。
  function buildRootFine(mesh, bx, by, angle, reach, baseZ, width, bend, barkCol, mossCol) {
    var c = Math.cos(angle), s = Math.sin(angle), m = reach * .55;
    function at(along, side, z) { return [bx + c * along - s * side, by + s * along + c * side, z]; }
    var pTop = at(.09, 0, baseZ), pMid = at(m, bend, baseZ * .40), tip = at(reach * 1.08, bend * 1.6, 0);
    var l0 = at(.07, width, baseZ * .38), l1 = at(m, width * .7, 0);
    var r0 = at(.07, -width, baseZ * .38), r1 = at(m, -width * .7, 0);
    mesh.tri(pTop, r0, r1, barkCol[0] * .88, barkCol[1] * .88, barkCol[2] * .88);
    mesh.tri(pTop, r1, pMid, barkCol[0], barkCol[1], barkCol[2]);
    mesh.tri(pMid, r1, tip, mossCol[0], mossCol[1], mossCol[2]);
    mesh.tri(pTop, pMid, l1, barkCol[0] * 1.10, barkCol[1] * 1.08, barkCol[2] * 1.03);
    mesh.tri(pTop, l1, l0, barkCol[0] * .96, barkCol[1] * .96, barkCol[2] * .94);
    mesh.tri(pMid, tip, l1, mossCol[0] * .90, mossCol[1] * .95, mossCol[2] * .90);
  }

  // 立体盘根：贴合地面 z=0 向树干基部收拢，根隙染有湿苔色。
  function buildRoot(mesh, bx, by, angle, reach, baseZ, width, barkCol, mossCol) {
    var c = Math.cos(angle), s = Math.sin(angle);
    var pTop = [bx + c * .09, by + s * .09, baseZ];
    var pLeft = [bx + c * .08 - s * width, by + s * .08 + c * width, baseZ * .42];
    var pRight = [bx + c * .08 + s * width, by + s * .08 - c * width, baseZ * .42];
    var gLeft = [bx + c * reach - s * (width * .42), by + s * reach + c * (width * .42), 0];
    var gRight = [bx + c * reach + s * (width * .42), by + s * reach - c * (width * .42), 0];
    var gTip = [bx + c * (reach * 1.08), by + s * (reach * 1.08), 0];
    mesh.tri(pTop, pRight, gTip, barkCol[0], barkCol[1], barkCol[2]);
    mesh.tri(pTop, gTip, pLeft, barkCol[0] * 1.09, barkCol[1] * 1.07, barkCol[2] * 1.02);
    mesh.tri(pRight, gRight, gTip, mossCol[0], mossCol[1], mossCol[2]);
    mesh.tri(pLeft, gTip, gLeft, mossCol[0] * .90, mossCol[1] * .95, mossCol[2] * .90);
  }

  // 树干骨架。精细档：六棱弯曲主干（根颈外扩、棱脊/沟壑交替、斑驳树皮、地衣与断枝桩）+
  // 5 条带转折的盘根 + 两段微弯主枝 + 次级分叉 + 细梢；简化档：五棱主干 + 直主枝，供远景与低画质使用。
  function buildTrunk(m, v, coarse) {
    var arch = TREE_ARCHETYPES[v], prof = arch.trunk, seed = v * 37 + 61, sides = coarse ? 5 : 6;
    var spine = [[prof[0][0], prof[0][1], 0, prof[0][3] * 1.30]], bands = coarse ? [0, 2, 3] : [0, 1, 2, 3];
    if (!coarse) {
      spine.push([prof[0][0] + (prof[1][0] - prof[0][0]) * .32, prof[0][1] + (prof[1][1] - prof[0][1]) * .32,
        prof[1][2] * .34, prof[0][3] * .98]);
    }
    spine.push(prof[1], prof[2], prof[3]);
    var rings = [];
    for (var row = 0; row < spine.length; row++) {
      var ring = [], pt = spine[row];
      for (var k = 0; k < sides; k++) {
        var a = k * Math.PI * 2 / sides + row * .17 + v * .2;
        var bump = 1 + (coarse ? 0 : (k % 2 ? -.075 : .06)) + (noise(k + row * 7, seed + 5) - .5) * .16;
        ring.push([pt[0] + Math.cos(a) * pt[3] * bump, pt[1] + Math.sin(a) * pt[3] * bump, pt[2]]);
      }
      rings.push(ring);
    }
    for (var band = 0; band < rings.length - 1; band++) {
      var pair = BARK_BANDS[bands[band]];
      for (var side = 0; side < sides; side++) {
        var next = (side + 1) % sides, shade = side % 2 === 0 ? pair[0] : pair[1];
        // 根颈一圈约半数棱面爬苔；中干偶有浅灰绿地衣斑块。
        if (band === 0 && side % 2 === 0 && noise(side, seed + 29) > .5) shade = BARK_BANDS[0][1];
        var jitter = .92 + noise(side + band * sides, seed + 11) * .16;
        var plate = jitter * (.90 + noise(side + band * sides, seed + 12) * .17);
        var patch = !coarse && bands[band] === 2 && noise(side, seed + 31) > .68 ? BARK_LICHEN : shade;
        m.tri(rings[band][side], rings[band][next], rings[band + 1][next], shade[0] * jitter, shade[1] * jitter, shade[2] * jitter);
        m.tri(rings[band][side], rings[band + 1][next], rings[band + 1][side], patch[0] * plate, patch[1] * plate, patch[2] * plate);
      }
    }
    // 5 条立体盘根，最大伸展（含根尖）< 0.30，严守根域不越界约定。
    for (var r = 0; r < 5; r++) {
      var ra = r * Math.PI * .4 + v * .33 + (noise(r, seed + 41) - .5) * .30;
      var reach = .205 + noise(r, seed + 43) * .060, width = .042 + noise(r, seed + 45) * .018;
      if (coarse) buildRoot(m, prof[0][0], prof[0][1], ra, reach, .14, width, [96, 80, 58], [60, 74, 48]);
      else buildRootFine(m, prof[0][0], prof[0][1], ra, reach, .15, width, (noise(r, seed + 47) - .5) * .022,
        [98, 82, 59], [58, 74, 46]);
    }
    for (var bi = 0; bi < arch.branches.length; bi++) {
      var br = arch.branches[bi];
      if (coarse) { buildLimb(m, br[0], br[1], br[2], br[3], 3, LIMB_RIDGE, LIMB_FURROW, false); continue; }
      var mid = bentLimb(m, br[0], br[1], br[2], br[3], seed + bi * 13, LIMB_RIDGE, LIMB_FURROW);
      if (br[4]) buildLimb(m, br[1], br[4], br[3] * .92, br[5], 3, TWIG_RIDGE, TWIG_FURROW, false);
      if (bi < 2) {
        // 自弯折点斜出的细梢，从叶团间隙探出。
        var ta = Math.atan2(br[1][1] - br[0][1], br[1][0] - br[0][0]) + (bi ? 1 : -1) * (.85 + noise(bi, seed + 53) * .45);
        buildLimb(m, mid, [mid[0] + Math.cos(ta) * .15, mid[1] + Math.sin(ta) * .15, mid[2] + .085 + noise(bi, seed + 57) * .03],
          (br[2] + br[3]) * .26, .007, 3, TWIG_RIDGE, TWIG_FURROW, false);
      }
    }
    if (!coarse) {
      // 中干一截折断的旧枝桩，断面露出浅色心材。
      var sp = prof[2], sa = v * 1.7 + 2.1 + noise(3, seed + 59) * 1.2, sz = sp[2] * .70;
      var from = [sp[0] + (prof[1][0] - sp[0]) * .30, sp[1] + (prof[1][1] - sp[1]) * .30, sz];
      buildLimb(m, from, [from[0] + Math.cos(sa) * .135, from[1] + Math.sin(sa) * .135, sz + .045], .034, .024, 3,
        LIMB_RIDGE, LIMB_FURROW, BARK_HEART);
    }
  }

  // 冠层。精细档：2 个四环主叶团 + 5 个三环次叶团（整体收 7%，露出枝间空隙）+
  // 5 个梢头/垂枝小叶簇（高低交替、其一染枯黄）+ 12 片外缘折叶；简化档：3 个叶团 + 1 个小簇保住轮廓。
  function buildCrown(m, v, coarse) {
    var arch = TREE_ARCHETYPES[v], seed = v * 37 + 61, list = coarse ? arch.coarseLobes : arch.lobes;
    var shrink = coarse ? 1 : .93;
    for (var li = 0; li < list.length; li++) {
      var lb = list[li], major = !coarse && (li === 1 || li === 2);
      foliagePad(m, lb[0], lb[1], lb[2] * shrink, lb[3] * shrink, lb[4], lb[5], major ? 6 : 5, seed + li * 17,
        LOBE_PALETTES[lb[6]], major ? PAD_FULL : PAD_MID, [lb[0] * .10, lb[1] * .10], .26);
    }
    var tufts = coarse ? 1 : 5, placed = [];
    for (var t = 0; t < tufts; t++) {
      var host = list[coarse ? 1 : 1 + (t * 5 + v) % (list.length - 1)];
      var out = Math.atan2(host[1], host[0]) + (noise(t, seed + 91) - .5) * 1.7, high = t % 2 === 0;
      var dist = host[2] * (.80 + noise(t, seed + 93) * .22);
      var tr = .17 + noise(t, seed + 95) * .07, th = .20 + noise(t, seed + 97) * .08;
      var tx = host[0] + Math.cos(out) * dist, ty = host[1] + Math.sin(out) * dist;
      var far = Math.hypot(tx, ty), limit = 1.02 - tr;
      if (far > limit) { tx *= limit / far; ty *= limit / far; }
      var tz = high ? Math.min(.98 - th, host[4] + host[5] * (.50 + noise(t, seed + 99) * .20)) :
        Math.max(0, host[4] - .03 + noise(t, seed + 99) * .08);
      var tone = !coarse && t === (v + 1) % tufts ? 4 : (high ? Math.min(3, host[6] + 1) : Math.max(0, host[6] - 1));
      foliagePad(m, tx, ty, tr, tr * .90, tz, th, 4, seed + 211 + t * 13, LOBE_PALETTES[tone], PAD_TUFT,
        [Math.cos(out) * .04, Math.sin(out) * .04], .30);
      placed.push([tx, ty, tr, tr * .90, tz, th, Math.min(3, tone)]);
    }
    if (coarse) return;
    // 折叶点在叶团与小簇的外缘，长短不一，打散冠层轮廓并增强疏密过渡。
    for (var sp = 0; sp < 12; sp++) {
      var owner = sp % 3 === 2 ? placed[(sp / 3 | 0) % placed.length] : list[1 + (sp % (list.length - 1))];
      var ang = sp * .87 + v * .7 + noise(sp, seed + 71) * .45;
      var sx = owner[0] + Math.cos(ang) * owner[2] * .84;
      var sy = owner[1] + Math.sin(ang) * owner[3] * .84;
      var sz = owner[4] + owner[5] * (.40 + noise(sp, seed + 73) * .34);
      leafSprig(m, sx, sy, sz, ang, .16 + noise(sp, seed + 75) * .10, .075 + noise(sp, seed + 77) * .035,
        LOBE_PALETTES[Math.min(3, owner[6] + 1)][3]);
    }
  }

  function mesh(kind, variant, coarse) {
    // 网格缓存总量严格 <= 21：8 树干(4变体×2细节) + 8 冠层(4变体×2细节) + 5 灌丛(4精+1简)。
    var v = kind === 'shrub' && coarse ? 0 : (variant & 3);
    var cFlag = !!coarse;
    var key = kind + v + ':' + cFlag;
    if (meshes[key]) return meshes[key];
    var m = new Mesh(), seed = v * 37 + 61;
    if (kind === 'crown') {
      buildCrown(m, v, cFlag);
    } else if (kind === 'shrub') {
      if (cFlag) {
        foliagePad(m, -.28, 0, .70, .94, 0, .86, 4, seed, LOBE_PALETTES[0], PAD_SHRUB);
        foliagePad(m, .30, .04, .68, .92, .02, .96, 4, seed + 17, LOBE_PALETTES[1], PAD_SHRUB);
      } else {
        var shift = (v - 1.5) * .06;
        foliagePad(m, -.32 + shift, -.04, .64, .92, 0, .76, 5, seed, LOBE_PALETTES[0], PAD_SHRUB);
        foliagePad(m, .30 + shift, .05, .64, .90, 0, .88, 5, seed + 19, LOBE_PALETTES[1], PAD_SHRUB);
        foliagePad(m, -.02 + shift * .5, .02, .50, .68, .18, .78, 5, seed + 37, LOBE_PALETTES[2], PAD_SHRUB);
        buildLimb(m, [-.18, 0, 0], [-.38, -.08, .54], .042, .016, 3, [84, 70, 52], [58, 48, 36], false);
        buildLimb(m, [.14, .02, 0], [.36, .10, .58], .040, .015, 3, [84, 70, 52], [58, 48, 36], false);
        leafSprig(m, -.48, .12, .54, 2.6 + v * .2, .28, .13, LOBE_PALETTES[3][3]);
        leafSprig(m, .46, -.10, .62, -.4 + v * .2, .28, .13, LOBE_PALETTES[3][3]);
      }
    } else {
      buildTrunk(m, v, cFlag);
    }
    var value = new Float32Array(m.a); meshes[key] = value; meshBytes += value.byteLength; return value;
  }

  function submit(vertices, node, z, height, mr, mg, mb) {
    var c = Math.cos(node.yaw), s = Math.sin(node.yaw), rx = node.rx, ry = node.ry;
    for (var i = 0; i < vertices.length; i += 15) {
      var nx = vertices[i] / rx, ny = vertices[i + 1] / ry, nz = vertices[i + 2] / height, length = Math.hypot(nx, ny, nz);
      var ax = vertices[i + 6] * rx, ay = vertices[i + 7] * ry, bx = vertices[i + 9] * rx, by = vertices[i + 10] * ry, cx = vertices[i + 12] * rx, cy = vertices[i + 13] * ry;
      P.tri((nx * c - ny * s) / length, (nx * s + ny * c) / length, nz / length,
        vertices[i + 3] * mr, vertices[i + 4] * mg, vertices[i + 5] * mb,
        node.x + ax * c - ay * s, node.y + ax * s + ay * c, z + vertices[i + 8] * height,
        node.x + bx * c - by * s, node.y + bx * s + by * c, z + vertices[i + 11] * height,
        node.x + cx * c - cy * s, node.y + cx * s + cy * c, z + vertices[i + 14] * height);
      triangles++;
    }
  }

  function visible(node) {
    var r = Math.max(node.rx, node.ry) * 1.12, cam = P.camera();
    if (Math.abs(node.x - cam.x) > 510 + r || node.y < cam.y - 500 - r || node.y > cam.y + 300 + r) return false;
    return !P.boundsVisible || P.boundsVisible(node.x - r, node.y - r, 0, node.x + r, node.y + r, node.h);
  }

  function draw(world, faded) {
    if (!P) return;
    var d = data(world), level = P.qualityLevel ? P.qualityLevel() : 2, cam = P.camera();
    if (!faded) {
      drawnTrees = drawnShrubs = triangles = 0;
      for (var b = 0; b < d.shrubs.length; b++) {
        var shrub = d.shrubs[b]; if (!visible(shrub)) continue;
        var far = Math.hypot(shrub.x - cam.x, shrub.y - cam.y) > 210;
        var sp = FOLIAGE_SPECIES[shrub.species & 3];
        submit(mesh('shrub', shrub.variant, far || level < 2), shrub, 0, shrub.h,
          shrub.tone * sp[0], shrub.tone * sp[1], shrub.tone * sp[2]);
        drawnShrubs++;
      }
    }
    for (var i = 0; i < d.trees.length; i++) {
      var tree = d.trees[i]; if (!visible(tree)) continue;
      var alpha = P.boundaryFade ? P.boundaryFade(tree.index) : 1;
      // 235 单位内且精细画质才用精细树干/树冠；远景与低画质换简化网格，轮廓与位置不变。
      var simple = level < 2 || Math.hypot(tree.x - cam.x, tree.y - cam.y) > 235;
      if (!faded) {
        var bp = BARK_SPECIES[tree.barkSpecies & 3];
        submit(mesh('trunk', tree.variant, simple), tree, 0, tree.h,
          tree.barkTone * bp[0], tree.barkTone * bp[1], tree.barkTone * bp[2]);
        drawnTrees++;
      }
      if (faded ? (alpha >= .995) : (alpha < .995)) continue;
      if (faded) P.beginCover(alpha);
      var fp = FOLIAGE_SPECIES[tree.species & 3];
      submit(mesh('crown', tree.variant, simple), tree, tree.z0, tree.h - tree.z0,
        tree.tone * fp[0], tree.tone * fp[1], tree.tone * fp[2]);
      if (faded) P.endCover();
    }
  }

  G.Views = G.Views || {};
  G.Views.forestBoundary = {
    init: function (port) { P = port; },
    items: function (world) { return data(world).trees; },
    draw: draw,
    distribution: function (world) { var d = data(world); return { trees: d.trees, shrubs: d.shrubs, segments: d.segments }; },
    stats: function () {
      return {
        trees: cache ? cache.trees.length : 0, shrubs: cache ? cache.shrubs.length : 0, segments: cache ? cache.segments.length : 0,
        drawnTrees: drawnTrees, drawnShrubs: drawnShrubs, triangles: triangles,
        bytes: (cache ? cache.bytes : 0) + meshBytes, builds: builds, meshes: Object.keys(meshes).length
      };
    }
  };
})(window);
