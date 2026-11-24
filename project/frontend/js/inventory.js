/* 随身物品：物品定义在这里，拥有状态复用剧情 flag。
   第一章的钥匙来自 hall.desk 的 ch1_钥匙；不要复制一份 ownership，
   否则剧情、碰撞、背包三者会在读档后互相矛盾。 */
(function (window) {
  'use strict';
  var G = window.G;

  /* 每件物品固定占一格；图标的长宽比例只影响格内绘制，不参与布局。 */
  var ITEMS = [
    { id: 'rust-key', flag: 'ch1_钥匙', name: '生锈的钥匙', type: '任务物品',
      tier: 'quest', icon: 'key',
      description: '一把沉甸甸的铁钥匙。齿槽里积着细灰，握柄却像被人反复攥过。',
      note: '在书房的书桌上找到。可在地窖门前选择使用，打开门锁；使用后钥匙保留。' },
    { id: 'lockpick', flag: 'ch1_开锁器', name: '细齿开锁器', type: '开锁工具', icon: 'pick',
      description: '用细齿挑动锈锁里的锁舌。机关松开的同时，纤细的齿尖也会折断。',
      note: '在储藏间的工具箱里找到。可以开门，使用后消耗一件。' },
    { id: 'prybar', flag: 'ch1_撬棍', name: '铜撬棍', type: '工具', icon: 'pry',
      description: '一端扁平的旧铜撬棍。足够结实，能撬开锈蚀的锁扣。',
      note: '在储藏间的工具箱里找到。使用后仍可保留。' },
    { id: 'match', flag: 'ch1_火柴', name: '火柴', type: '消耗品', icon: 'match',
      description: '干燥的火柴。划亮一根，便能点燃灯芯。', note: '在储藏间的引火用品箱里找到。每次点灯消耗一根。' },
    { id: 'flint', flag: 'ch1_打火石', name: '打火石', type: '工具', icon: 'flint',
      description: '边角磨得光滑的打火石，敲击时会迸出细小的火星。', note: '在储藏间的引火用品箱里找到。使用后仍可保留。' },
    { id: 'fire-charm', flag: 'ch1_引火符', name: '引火符', type: '消耗品', icon: 'talisman',
      description: '一张写着朱红纹路的符纸。贴近灯芯后，会化作一簇微火。', note: '在储藏间的引火用品箱里找到。使用后消耗一张。' },
    { id: 'bottled-fireflies', flag: 'ch1_瓶装萤火虫', name: '瓶装萤火虫', type: '消耗品', icon: 'firefly-bottle',
      maxStack: 9, usable: true, effect: 'Fireflies', duration: 60,
      activeMessage: '萤火虫仍在飞舞，暂不能重复使用。', useMessage: '已放出 5 只萤火虫，微光持续 60 秒。',
      description: '打开瓶塞，5 只萤火虫会在身边约一格内飞舞，移动和奔跑时轻轻落后并平滑追随，最远不超过两格。提供微弱黄绿光，持续 60 秒，最后 3 秒逐渐消散。',
      note: '第一章储藏间的「萤火虫匣」首次调查可获得 3 瓶，不会重复补充。同类最多叠 9 瓶，占 1 格。每次消耗 1 瓶；效果存在期间不能重复使用。暂停、背包及对话时停止计时；切换地图、死亡或返回菜单时消散。' },
    { id: 'bottled-flame', flag: 'ch1_瓶装火焰', name: '瓶装火焰', type: '消耗品', icon: 'flame-bottle',
      maxStack: 5, usable: true, effect: 'BottledFlame', duration: 120,
      activeMessage: '火球仍在燃烧，暂不能重复使用。', useMessage: '瓶中火焰已释放，随身照明持续 120 秒。',
      description: '使用后打开瓶塞，立即释放一个燃烧的小火球。火球悬浮在身旁右侧，随移动、奔跑与跳跃带着惯性平滑跟随，照亮约 4.5 格内可照到的区域，持续 120 秒，最后 2 秒淡出。只提供照明，不造成伤害。',
      note: '第一章地窖南侧的「封火匣」首次调查可获得 2 瓶，不会重复补充。同类最多叠 5 瓶，占 1 格；每次消耗 1 瓶。同类效果不能叠加，可与萤火虫共存。暂停、背包及对话冻结计时；切图、死亡、回菜单或读档时熄灭，已用瓶子不退回。' }
  ];

  var COLS = 10, ROWS = 5;   // 格子数：横排的腰带式背包
  var CAPACITY = 8;          // 携带上限按种类计算，同类堆叠占一格

  /* Shared 48x64 inventory portraits: dark contours, upper-left warm light,
     cool metal shadows and restrained wear. All surfaces use the same cached
     transparent bitmap; no downloads, animation, RNG or per-frame painting. */
  var ICON_NAMES = ['key', 'pick', 'pry', 'match', 'flint', 'talisman', 'firefly-bottle', 'flame-bottle'];
  var ART = {
    ink: '#252d29', shade: '#3b443c', steelDark: '#4e605b', steel: '#81948b',
    steelLight: '#b8c6b3', glint: '#e6dfbd', copperDark: '#644730', copper: '#a16e43',
    copperLight: '#cb9d60', brass: '#e1bf7d', rustDark: '#703e2e', rust: '#ab6340',
    leatherDark: '#43352b', leather: '#705039', leatherLight: '#a47a4d',
    woodDark: '#806040', wood: '#b69360', woodLight: '#dfc28b',
    redDark: '#713b32', red: '#ac4d39', redLight: '#d47c52',
    paperDark: '#8e784f', paper: '#c1aa76', paperLight: '#e4ce98', paperEdge: '#f0dfaf',
    patina: '#577d6b', patinaLight: '#8ca58c'
  };
  var bitmapCache = Object.create(null);

  function bitmap(name) {
    if (ICON_NAMES.indexOf(name) < 0) return null;
    if (bitmapCache[name]) return bitmapCache[name];
    var width = 48, height = 64, pixels = new Array(width * height);
    var off = document.createElement('canvas'); off.width = width; off.height = height;
    var ctx = off.getContext && off.getContext('2d'); if (!ctx) return null;
    function dot(x, y, color) {
      if (x >= 0 && y >= 0 && x < width && y < height) pixels[y * width + x] = color;
    }
    function rect(x, y, w, h, color) {
      for (var py = y; py < y + h; py++) for (var px = x; px < x + w; px++) dot(px, py, color);
    }
    function line(x0, y0, x1, y1, color, size) {
      size = size || 1;
      var dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1, error = dx + dy;
      while (true) {
        rect(x0 - Math.floor(size / 2), y0 - Math.floor(size / 2), size, size, color);
        if (x0 === x1 && y0 === y1) break;
        var twice = error * 2;
        if (twice >= dy) { error += dy; x0 += sx; }
        if (twice <= dx) { error += dx; y0 += sy; }
      }
    }
    // Rasterize at integer pixel centres: authored edges stay crisp, with no
    // semi-transparent antialias fringe on either parchment or dark slots.
    function poly(points, color) {
      var low = height, high = 0;
      for (var n = 1; n < points.length; n += 2) { low = Math.min(low, points[n]); high = Math.max(high, points[n]); }
      for (var y = Math.max(0, Math.floor(low)); y < Math.min(height, Math.ceil(high)); y++) {
        var cuts = [];
        for (var i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
          var ay = points[i + 1], by = points[j + 1];
          if ((ay > y + .5) !== (by > y + .5)) cuts.push(points[i] + (y + .5 - ay) * (points[j] - points[i]) / (by - ay));
        }
        cuts.sort(function (a, b) { return a - b; });
        for (var k = 0; k + 1 < cuts.length; k += 2) {
          for (var x = Math.max(0, Math.ceil(cuts[k] - .5)); x < Math.min(width, Math.ceil(cuts[k + 1] - .5)); x++) dot(x, y, color);
        }
      }
    }
    var C = ART;
    if (name === 'key') {
      // Hollow iron bow, faceted collar and two square wards. The ring hole
      // and tooth gaps remain genuine transparency, visible at slot scale.
      poly([19,23, 26,22, 37,51, 43,50, 45,56, 39,58, 38,55, 34,56, 35,60, 28,61, 17,30], C.ink);
      poly([21,25, 25,25, 34,51, 32,57, 29,57, 20,30], C.steelDark);
      line(21,28,30,55,C.steel,3); line(20,28,28,51,C.steelLight);
      poly([29,43, 38,41, 40,47, 37,48, 36,46, 31,48],C.ink);
      poly([31,44, 37,43, 38,45, 32,47],C.copper);
      line(31,44,36,43,C.brass);line(34,53,42,52,C.steelLight,2);
      poly([13,4, 23,3, 31,9, 34,17, 30,25, 23,30, 14,28, 8,23, 5,14, 8,7],C.ink);
      poly([13,6, 23,5, 29,10, 32,17, 28,24, 22,28, 15,26, 10,21, 7,14, 10,8],C.steelDark);
      poly([12,7, 22,6, 28,11, 29,16, 26,12, 22,10, 15,11, 12,16, 14,23, 10,20, 9,13],C.steelLight);
      poly([15,10, 22,10, 27,14, 27,19, 23,24, 17,23, 13,18, 13,14],null);
      line(17,25,22,26,C.steel,2);line(27,21,30,16,C.rust,2);
      line(13,7,20,6,C.glint);rect(10,9,2,2,C.glint);
      line(18,28,26,26,C.copperDark,3);line(18,27,25,25,C.brass);
      rect(27,41,2,3,C.rust);rect(30,52,2,2,C.rustDark);
    } else if (name === 'pick') {
      // Thin steel rake with three teeth; a separate tension wrench creates
      // a recognisable paired-tool silhouette without resembling a crowbar.
      poly([29,22, 34,22, 34,51, 41,51, 41,56, 28,56],C.ink);
      rect(30,24,3,29,C.steelDark);rect(30,24,1,27,C.steelLight);
      rect(31,52,8,2,C.steel);rect(36,52,3,1,C.glint);
      poly([17,36, 18,13, 24,9, 25,5, 30,4, 33,7, 31,12, 28,13, 25,12, 22,16, 22,37],C.ink);
      poly([18,35, 20,14, 26,10, 27,6, 30,6, 30,9, 27,11, 21,16, 20,36],C.steel);
      line(20,16,19,34,C.steelLight);line(24,11,27,8,C.glint);
      rect(28,5,2,2,C.steelLight);rect(23,11,2,2,C.steelLight);rect(30,8,2,2,C.steelDark);
      poly([13,34, 22,34, 25,38, 23,57, 20,61, 12,60, 9,56, 11,39],C.ink);
      poly([14,36, 21,36, 23,40, 21,56, 18,59, 13,58, 11,55, 13,40],C.leather);
      poly([14,38, 17,37, 15,55, 17,58, 13,57, 12,54],C.leatherLight);
      poly([20,39, 22,40, 20,56, 18,58, 18,51],C.leatherDark);
      line(13,42,21,40,C.leatherDark);line(12,48,21,46,C.leatherDark);line(12,54,20,52,C.leatherDark);
      line(14,43,17,42,C.wood);line(13,49,16,48,C.wood);line(13,55,15,54,C.wood);
      rect(13,35,9,3,C.copperDark);rect(13,35,8,1,C.brass);
      rect(16,38,2,2,C.glint);rect(15,56,2,2,C.brass);
    } else if (name === 'pry') {
      // Thick bent copper stock, claw-shaped upper end and broad bevelled
      // lower wedge. Green oxidation sits in recesses, not over the highlight.
      poly([12,5, 23,3, 29,8, 28,16, 21,49, 30,52, 35,57, 33,61, 18,58, 13,53, 19,20, 16,17, 8,20, 6,16, 8,9],C.ink);
      poly([12,7, 22,5, 27,9, 25,17, 18,50, 22,54, 31,55, 33,58, 31,59, 19,56, 15,52, 21,19, 17,14, 9,17, 9,12],C.copper);
      poly([13,7, 22,6, 25,9, 23,12, 19,11, 13,13, 10,16, 9,13],C.copperLight);
      line(23,18,16,50,C.brass,2);line(26,17,19,51,C.copperDark,2);
      poly([17,51, 20,54, 30,56, 32,58, 22,56, 18,55],C.copperLight);
      line(20,55,31,58,C.brass);rect(31,58,2,1,C.glint);
      // Open claw notch and hammered wear on the bend.
      poly([9,15, 16,12, 17,14, 10,18, 8,18],null);
      line(11,9,16,7,C.glint);rect(21,8,3,1,C.brass);
      poly([23,24, 25,21, 24,29, 21,33],C.patina);
      rect(21,26,2,3,C.patinaLight);rect(18,43,2,4,C.patina);
      line(18,35,20,34,C.copperDark);line(17,40,19,39,C.copperDark);line(21,54,24,55,C.rustDark);
    } else if (name === 'match') {
      // A single unused match: broad red mineral head, pale square-cut wood
      // and a dark side plane. No flame, so it reads as an inventory item.
      poly([17,17, 25,15, 35,55, 34,60, 28,61, 25,58],C.ink);
      poly([19,18, 24,17, 33,56, 32,59, 29,59, 27,56],C.wood);
      poly([19,18, 21,18, 30,56, 29,59, 27,56],C.woodLight);
      line(24,23,31,53,C.woodDark);line(22,31,27,53,C.paper);
      poly([10,6, 16,3, 22,4, 26,8, 28,17, 25,23, 18,25, 12,21, 8,12],C.ink);
      poly([12,7, 16,5, 22,6, 25,10, 26,17, 23,21, 18,23, 13,19, 10,12],C.red);
      poly([12,8, 16,6, 21,7, 23,10, 18,9, 14,12, 14,17, 12,15, 11,11],C.redLight);
      poly([23,12, 25,12, 26,17, 23,21, 18,23, 16,20, 21,20],C.redDark);
      rect(14,7,3,2,C.woodLight);rect(12,12,2,2,C.paper);rect(17,13,2,2,C.redDark);
      rect(21,10,2,2,C.red);rect(16,18,2,2,C.redLight);rect(23,18,2,2,C.rustDark);
      line(29,58,31,58,C.paperEdge);rect(29,48,1,3,C.woodDark);
    } else if (name === 'flint') {
      // Asymmetric, chipped flint on a small leather rest. Broad cool facets
      // replace the old rectangular pebble; the chalky cortex gives a warm rim.
      poly([7,46, 29,38, 42,46, 39,56, 16,61, 6,55],C.ink);
      poly([9,47, 29,40, 40,47, 37,54, 16,59, 8,54],C.leather);
      line(10,52,17,57,C.leatherLight);line(18,57,35,53,C.leatherLight);
      rect(14,53,2,1,C.wood);rect(20,55,2,1,C.wood);rect(28,53,2,1,C.wood);
      poly([14,7, 26,4, 37,12, 42,26, 38,42, 29,53, 14,50, 5,39, 6,22],C.ink);
      poly([15,9, 26,6, 35,13, 40,26, 36,41, 28,51, 15,48, 7,38, 8,23],C.paperDark);
      poly([16,10, 26,8, 34,14, 38,27, 34,40, 27,48, 16,46, 9,37, 10,23],C.steelDark);
      poly([16,10, 26,8, 31,14, 22,22, 11,25],C.steelLight);
      poly([11,25, 22,22, 26,32, 17,41, 9,36],C.steel);
      poly([22,22, 31,14, 37,27, 26,32],C.steel);
      poly([26,32, 37,27, 34,40, 27,48, 17,41],C.shade);
      poly([17,41, 26,32, 23,42, 27,48, 16,46, 10,38],C.steelDark);
      line(16,11,24,9,C.glint);line(12,23,21,21,C.glint);
      line(22,23,25,29,C.steelLight);line(31,16,35,24,C.steelLight);
      poly([8,29, 13,27, 10,32],C.glint);poly([30,44, 34,39, 32,45],C.paper);
      line(17,29,14,34,C.steelDark);line(25,12,22,16,C.steel);rect(14,43,2,1,C.steelLight);
    } else if (name === 'flame-bottle') {
      // 窄颈圆底琥珀瓶，以一团橙红火焰区别于宽肩绿色萤火虫瓶。
      poly([19,4,29,4,31,9,28,13,28,25,36,32,40,42,38,52,31,59,17,59,10,52,8,42,12,32,20,25,20,13,17,9],C.ink);
      poly([22,13,26,13,26,27,34,34,38,42,36,51,30,57,18,57,12,51,10,42,14,34,22,27],'#a0693d');
      poly([23,18,25,18,25,29,32,35,35,43,33,50,28,54,20,54,15,49,13,42,17,35,23,29],'#4e3027');
      line(15,36,12,42,'#e4bb7b',2);line(12,43,15,50,'#cb995d');line(18,54,29,55,'#b78147',2);
      poly([18,6,29,6,29,9,26,11,20,11,19,9],C.copper);line(20,6,28,6,C.brass);
      rect(20,12,9,3,C.ink);line(21,13,27,13,C.brass);line(22,17,22,24,'#e1c89a');
      poly([25,29,27,37,31,34,33,41,32,48,28,52,21,52,17,48,16,42,20,36,21,42,24,38],'#c2512c');
      poly([25,34,27,41,30,40,30,47,27,50,22,50,19,46,21,41,23,44],'#f29439');
      poly([25,40,28,46,26,50,23,49,22,46],'#ffe4a0');
      rect(29,30,2,2,'#e9a951');dot(17,33,'#f3c76d');
    } else if (name === 'firefly-bottle') {
      // Corked glass jar with five yellow-green bodies. A narrow neck and
      // broad curved shoulders remain distinct from the existing tools.
      poly([16,12, 32,12, 32,19, 39,25, 41,33, 40,53, 36,59, 12,59, 8,53, 7,33, 9,25, 16,19],C.ink);
      poly([18,14, 30,14, 30,21, 37,27, 39,34, 38,52, 34,57, 14,57, 10,52, 9,34, 11,27, 18,21],'#527c70');
      poly([19,17, 29,17, 28,23, 35,29, 36,36, 35,51, 32,54, 16,54, 13,50, 12,35, 14,29, 21,23],'#263f37');
      poly([13,28, 18,24, 19,28, 15,33, 14,47, 11,43, 11,34],'#91b5a1');
      line(12,34,12,42,'#c4d7ba',2);line(15,29,18,26,'#dfe6c6');
      line(35,31,37,36,'#6f9b86');line(37,39,36,49,'#3c6156');
      poly([13,52, 18,55, 31,55, 35,52, 34,56, 14,56],'#90ab82');
      rect(16,10,16,5,C.ink);rect(18,11,12,3,C.copperDark);line(18,11,29,11,C.brass);
      poly([17,4, 30,4, 32,7, 30,11, 17,11, 15,7],C.ink);
      poly([18,5, 29,5, 30,7, 29,9, 18,9, 17,7],C.wood);line(18,5,28,5,C.woodLight);
      rect(20,6,1,2,C.woodDark);rect(26,7,2,1,C.woodDark);
      var bugs = [[20,31],[29,36],[20,43],[29,48],[25,25]];
      for (var bi = 0; bi < bugs.length; bi++) {
        var bx = bugs[bi][0], by = bugs[bi][1];
        rect(bx-2,by-2,5,5,'#4f653a');
        rect(bx-1,by-1,3,3,'#9cb85b');
        rect(bx,by,2,2,'#d8dd86');dot(bx,by,'#f1edb4');
        dot(bx-2,by-2,'#b1c7a1');dot(bx+2,by-2,'#b1c7a1');
      }
    } else {
      // Folded ochre paper, cinnabar seal and a branching flame sigil. Wide
      // red strokes survive the small slot; paper fibres stay sparse.
      poly([11,5, 32,3, 39,10, 37,53, 33,60, 27,57, 21,60, 17,56, 9,57, 7,48, 9,17],C.ink);
      poly([12,7, 31,5, 37,11, 35,52, 32,57, 27,55, 21,57, 17,54, 11,55, 9,47, 11,18],C.paper);
      poly([13,8, 29,6, 33,12, 31,52, 27,54, 21,56, 18,52, 12,53, 11,46],C.paperLight);
      poly([30,5, 37,11, 30,13],C.paperEdge);
      line(30,13,36,12,C.paperDark);line(12,10,11,43,C.paperEdge);
      line(34,16,33,47,C.paperDark);line(14,36,31,34,C.paper);line(14,37,30,35,C.paperEdge);
      rect(16,11,10,9,C.redDark);rect(17,12,8,7,C.red);rect(18,13,5,1,C.paper);
      rect(18,15,2,3,C.paperLight);rect(22,14,1,4,C.paperLight);
      // The motif is invented: an ember above a forked flame, not tiny text.
      poly([23,22, 27,25, 23,29, 20,26],C.red);
      line(23,28,22,43,C.red,3);line(17,30,29,29,C.red,2);
      line(18,33,16,39,C.red,2);line(16,39,21,41,C.red,2);
      line(28,33,30,39,C.redDark,2);line(29,40,24,43,C.red,2);
      line(22,43,17,49,C.red,2);line(23,44,27,49,C.red,2);
      rect(16,50,13,2,C.redDark);rect(16,50,7,1,C.redLight);
      rect(13,24,2,1,C.paperDark);rect(29,17,1,3,C.paper);rect(31,42,1,4,C.paperDark);
      line(12,49,15,48,C.paperDark);rect(29,53,2,1,C.paperDark);
    }
    // Horizontal runs keep construction cheap; eight cached 48x64 canvases
    // occupy 96 KiB RGBA total. Transparent holes are never filled.
    for (var y = 0; y < height; y++) for (var x = 0; x < width;) {
      var color = pixels[y * width + x], end = x + 1;
      while (end < width && pixels[y * width + end] === color) end++;
      if (color) { ctx.fillStyle = color; ctx.fillRect(x, y, end - x, 1); }
      x = end;
    }
    bitmapCache[name] = { canvas: off, w: width, h: height };
    return bitmapCache[name];
  }

  /* DOM 画像统一复制缓存；格子、详情和获得提示由现有 CSS 等比缩放。 */
  function icon(name) {
    var bm = bitmap(name);
    if (!bm) return null;
    var el = document.createElement('canvas');
    el.width = bm.w;
    el.height = bm.h;
    el.className = 'inventory-sprite';
    el.setAttribute('aria-hidden', 'true');
    el.style.setProperty('--sw', String(bm.w));
    el.style.setProperty('--sh', String(bm.h));
    var context = el.getContext('2d');
    context.imageSmoothingEnabled = false;
    context.drawImage(bm.canvas, 0, 0);
    return el;
  }

  var root, grid, place, art, type, name, description, note, page, closeButton;
  var detail, space, use, sortButton;
  var laid = [];      // [{ it, x, y }]，本帧的排布结果
  var tiles = [];     // 与 laid 同序的 DOM 按钮
  var cells = [];     // 每个占用格独立显示原始格子或选中素材。
  var selected = -1, hovered = -1, selectedId = null, previousFocus = null;
  var hoveredCell = -1;
  var detailId = null;
  var itemSource = null;
  var sourceRevision = 0, inventorySession = null;
  var contextMenu = null, contextButton = null, contextStatus = null, contextItem = null, contextOrigin = null;
  var storySlots = [], sourceSlots = [], layoutRevision = 0;
  var drag = null, dragFrame = 0, suppressClick = false, dragStatus = null;

  function normalizeQuantity(flag, value) {
    var item = byFlag(flag);
    if (!item || !item.maxStack) return value;
    var count = Number(value);
    return isFinite(count) ? Math.max(0, Math.min(item.maxStack, Math.floor(count))) : 0;
  }

  function storyItems() {
    var found = [];
    // 旧存档没有格位记录时，用 flag 的写入顺序迁移；后续获得在写入时立即登记。
    var keys = G.Story && G.Story.vars ? Object.keys(G.Story.vars()) : ITEMS.map(function (it) { return it.flag; });
    for (var i = 0; i < keys.length; i++) {
      var item = byFlag(keys[i]);
      if (!item) continue;
      var quantity = G.Story && Math.max(0, Math.floor(Number(normalizeQuantity(item.flag, G.Story.flag(item.flag))) || 0));
      if (quantity) found.push(Object.assign({}, item, { quantity: quantity }));
    }
    return found.slice(0, CAPACITY);
  }

  function appendSlot(slots, id) {
    while (slots.length && slots[slots.length - 1] === null) slots.pop();
    if (slots.length < COLS * ROWS) slots.push(id);
    else { var empty = slots.indexOf(null); if (empty >= 0) slots[empty] = id; }
  }

  function reconcileSlots(saved, list) {
    var slots = [], used = Object.create(null), known = Object.create(null);
    list.forEach(function (item) { known[item.id] = true; });
    for (var i = 0; i < Math.min(Array.isArray(saved) ? saved.length : 0, COLS * ROWS); i++) {
      var id = saved[i], valid = typeof id === 'string' && known[id] && !used[id];
      slots.push(valid ? id : null); if (valid) used[id] = true;
    }
    list.forEach(function (item) { if (!used[item.id]) { appendSlot(slots, item.id); used[item.id] = true; } });
    while (slots.length && slots[slots.length - 1] === null) slots.pop();
    return slots;
  }

  function layoutState(scope) {
    var custom = scope !== 'story' && !!itemSource;
    var list = custom ? itemSource().slice(0, CAPACITY) : storyItems();
    var slots = reconcileSlots(custom ? sourceSlots : storySlots, list);
    if (custom) sourceSlots = slots; else storySlots = slots;
    return { custom: custom, list: list, slots: slots };
  }

  function captureLayout(scope) { return layoutState(scope).slots.slice(); }

  function restoreLayout(saved, scope) {
    cancelDrag(false); layoutRevision++;
    if (scope !== 'story' && itemSource) sourceSlots = Array.isArray(saved) ? saved.slice(0, COLS * ROWS) : [];
    else storySlots = Array.isArray(saved) ? saved.slice(0, COLS * ROWS) : [];
    layoutState(scope);
  }

  function quantityChanged(flag, before, after) {
    var item = byFlag(flag); if (!item) return;
    var had = Math.floor(Number(before) || 0) > 0, has = Math.floor(Number(after) || 0) > 0;
    if (had === has) return; // 补充同一堆叠保持原格，清空后再次获得才重新入包。
    cancelDrag(false); layoutRevision++;
    var old = storySlots.indexOf(item.id);
    if (old >= 0) storySlots[old] = null;
    if (has) appendSlot(storySlots, item.id);
  }

  function owned() {
    var state = layoutState(), byId = Object.create(null);
    state.list.forEach(function (item) { byId[item.id] = item; });
    return state.slots.filter(function (id) { return id !== null; }).map(function (id) { return byId[id]; });
  }

  /* 剧情 flag → 物品定义。剧情只认 flag，弹窗要的是名字、说明和点阵图标；
     这张表是它们之间唯一的桥，别在剧情脚本里再抄一份名字。 */
  function byFlag(flag) {
    for (var i = 0; i < ITEMS.length; i++) {
      if (ITEMS[i].flag === flag) return ITEMS[i];
    }
    return null;
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function sign(n) { return n > 0 ? 1 : (n < 0 ? -1 : 0); }

  function layoutSessionValid(game) {
    return !!(game && game.state === 'inventory' && root && !root.classList.contains('hidden') &&
      inventorySession && inventorySession.game === game && inventorySession.world === game.world &&
      inventorySession.player === game.player && inventorySession.sourceRevision === sourceRevision &&
      game.player && game.player.hp > 0);
  }

  function sessionValid(game) { return layoutSessionValid(game) && !itemSource && !game.mode; }

  function hideContext(focus) {
    if (contextMenu) contextMenu.hidden = true;
    var origin = contextOrigin;
    contextItem = contextOrigin = null;
    if (focus && origin && origin.isConnected && origin.focus) origin.focus();
  }

  function useItem(game, id) {
    if (!sessionValid(game)) { hideContext(false); return false; }
    var item = ITEMS.find(function (it) { return it.id === id && it.usable; });
    var effect = item && G[item.effect];
    if (!item || !G.Story || !effect || !effect.canUse(game)) {
      if (item && effect && effect.remaining(game) > 0 && game.toast) game.toast(item.activeMessage);
      hideContext(true); return false;
    }
    var quantity = normalizeQuantity(item.flag, G.Story.flag(item.flag));
    if (quantity < 1 || !effect.start(game)) { hideContext(true); return false; }
    // The effect accepts the use before consumption; Story remains the single
    // quantity/save source. Closing the session prevents a second queued click.
    G.Story.setFlag(item.flag, quantity - 1);
    close(game);
    if (game.toast) game.toast(item.useMessage);
    return true;
  }

  function showContext(game, button, x, y) {
    hideContext(false);
    if (!sessionValid(game) || !button) return false;
    var index = Number(button.getAttribute('data-slot')), spot = laid[index];
    if (!spot || !spot.it.usable) return false;
    select(game, index, false);
    var item = spot.it, count = normalizeQuantity(item.flag, G.Story.flag(item.flag));
    if (count < 1) return false;
    contextItem = item.id; contextOrigin = button;
    var effect = G[item.effect], allowed = !!(effect && effect.canUse(game));
    contextButton.disabled = !allowed;
    contextButton.setAttribute('aria-disabled', allowed ? 'false' : 'true');
    contextStatus.textContent = allowed ? '消耗 1 瓶 · 持续 ' + item.duration + ' 秒' :
      effect && effect.remaining(game) > 0 ? item.activeMessage : '当前无法使用。';
    contextMenu.hidden = false;
    var bounds = contextMenu.getBoundingClientRect();
    var width = window.innerWidth || document.documentElement.clientWidth;
    var height = window.innerHeight || document.documentElement.clientHeight;
    contextMenu.style.left = Math.max(8, Math.min(x, width - bounds.width - 8)) + 'px';
    contextMenu.style.top = Math.max(8, Math.min(y, height - bounds.height - 8)) + 'px';
    if (allowed) contextButton.focus(); else contextMenu.focus();
    return true;
  }

  /* 按保存的格位摆放；每种物品仍只占一个格，空位不会被自动压缩。 */
  function pack(list) {
    var slots = captureLayout();
    return list.slice(0, COLS * ROWS).map(function (item) {
      var at = slots.indexOf(item.id);
      return { it: item, x: at % COLS, y: at / COLS | 0 };
    });
  }

  function paint() {
    var index = hovered >= 0 ? hovered : selected;
    var item = index >= 0 && laid[index] ? laid[index].it : null;
    var nextDetail = item ? item.id : null;
    if (detailId !== nextDetail) {
      var textPanel = root.querySelector('.inventory-tip-text');
      if (textPanel) textPanel.scrollTop = 0;
      detailId = nextDetail;
    }
    art.className = 'inventory-tip-art' + (item ? ' has-item' : '');
    art.textContent = '';
    var big = item ? icon(item.icon) : null;
    if (big) art.appendChild(big);
    if (detail) detail.className = 'inventory-tip' + (item ? ' tier-' + (item.tier || 'normal') : '');
    type.textContent = item ? item.type : '行囊';
    name.textContent = item ? item.name : '还没有物品';
    name.title = name.textContent;
    name.className = 'inventory-tip-name';
    description.textContent = item ? item.description : '调查房间里的东西，线索会留在这里。';
    note.textContent = item ? item.note : '';
    if (use) use.textContent = item ? item.usable
      ? '携带 ' + item.quantity + ' / ' + item.maxStack + ' 瓶。右键点击物品，选择「使用」；键盘可按菜单键或 Shift + F10。'
      : '携带 ' + (item.quantity || 1) + ' 件。靠近对应物件，按 E 选择道具并确认使用。' : '';
    page.textContent = item ? '物品 ' + pad(index + 1) + ' / ' + pad(laid.length) : '尚未收纳物品';
    for (var i = 0; i < tiles.length; i++) tiles[i].classList.toggle('previewed', i === hovered);
    for (var c = 0; c < cells.length; c++) {
      var x = c % COLS, y = c / COLS | 0;
      var chosen = selected >= 0 ? laid[selected] : null;
      var chosenCell = chosen && x === chosen.x && y === chosen.y;
      cells[c].classList.toggle('selected', !!chosenCell);
      cells[c].classList.toggle('previewed', c === hoveredCell);
    }
  }

  function render(game) {
    cancelDrag(false);
    hideContext(false);
    var list = owned();
    laid = pack(list);
    selected = -1;
    hovered = -1;
    hoveredCell = -1;
    for (var k = 0; k < laid.length; k++) {
      if (laid[k].it.id === selectedId) selected = k;
    }
    if (selected < 0 && laid.length) selected = 0;
    selectedId = selected >= 0 ? laid[selected].it.id : null;

    place.textContent = game.world ? (game.world.mapName || '无尽回廊') : '无尽回廊';
    if (space) space.textContent = '已占 ' + laid.length + ' / ' + (COLS * ROWS) + ' 格 · 拖动整理';
    if (sortButton) sortButton.disabled = !laid.length;

    grid.textContent = '';
    tiles = [];
    cells = [];

    /* 空格要显式定位。自动排布会绕开下面那些"写死了行列"的物品块，
       空格子于是挤到剩下的位置上去，凭空多出几行。 */
    var i, cell;
    for (i = 0; i < COLS * ROWS; i++) {
      cell = document.createElement('div');
      cell.className = 'inventory-cell';
      cell.setAttribute('aria-hidden', 'true');
      cell.setAttribute('data-cell', i);
      cell.style.gridColumn = String(i % COLS + 1);
      cell.style.gridRow = String((i / COLS | 0) + 1);
      grid.appendChild(cell);
      cells.push(cell);
    }

    for (i = 0; i < laid.length; i++) {
      var spot = laid[i], it = spot.it;
      var tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'inventory-item tier-' + (it.tier || 'normal') + (i === selected ? ' selected' : '');
      tile.style.gridColumn = (spot.x + 1) + ' / span 1';
      tile.style.gridRow = (spot.y + 1) + ' / span 1';
      tile.setAttribute('data-slot', i);
      tile.setAttribute('data-item-id', it.id);
      tile.setAttribute('aria-pressed', i === selected ? 'true' : 'false');
      tile.setAttribute('aria-label', it.name + '，' + it.type + '，数量 ' + (it.quantity || 1) +
        '，第 ' + (spot.y + 1) + ' 行第 ' + (spot.x + 1) + ' 格。可拖动，或按 Alt 加方向键移动。');
      tile.setAttribute('draggable', 'false');
      if (it.usable) tile.setAttribute('aria-haspopup', 'menu');
      var sprite = icon(it.icon);
      if (sprite) tile.appendChild(sprite);
      if (it.quantity > 1 || it.maxStack) {
        var quantity = document.createElement('span');
        quantity.className = 'inventory-quantity'; quantity.textContent = String(it.quantity || 1);
        quantity.setAttribute('aria-hidden', 'true'); tile.appendChild(quantity);
      }
      grid.appendChild(tile);
      tiles.push(tile);
    }

    paint();
  }

  function select(game, i, focus) {
    if (!laid.length) return;
    if (i < 0) i = laid.length - 1;
    if (i >= laid.length) i = 0;
    hovered = -1;
    hoveredCell = -1;
    if (i === selected) { paint(); if (focus && tiles[i]) tiles[i].focus(); return; }
    selected = i;
    selectedId = laid[i].it.id;
    for (var k = 0; k < tiles.length; k++) {
      var on = k === i;
      tiles[k].classList.toggle('selected', on);
      tiles[k].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    paint();
    if (focus && tiles[i]) tiles[i].focus();
  }

  /* 方向键按"摆在哪"走，不按数组顺序走：物品是按占格摆的，
     视觉上的左右上下才是玩家脑子里的顺序。 */
  function move(game, dx, dy) {
    if (laid.length < 2) return;
    var cur = laid[selected], best = -1, bestScore = 1e9;
    for (var i = 0; i < laid.length; i++) {
      if (i === selected) continue;
      var ox = laid[i].x - cur.x, oy = laid[i].y - cur.y;
      if (dx && sign(ox) !== dx) continue;
      if (dy && sign(oy) !== dy) continue;
      var score = Math.abs(ox) + Math.abs(oy) * 2;   // 竖向更贵：优先同排
      if (score < bestScore) { bestScore = score; best = i; }
    }
    if (best >= 0) select(game, best, true);
  }

  function moveItem(game, id, target) {
    if (!layoutSessionValid(game) || !Number.isInteger(target) || target < 0 || target >= COLS * ROWS) return false;
    var state = layoutState(), slots = state.slots, from = slots.indexOf(id);
    if (from < 0 || from === target) return false;
    while (slots.length <= target) slots.push(null);
    var displaced = slots[target]; slots[target] = id; slots[from] = displaced;
    layoutRevision++;
    selectedId = id; render(game);
    if (tiles[selected]) tiles[selected].focus({ preventScroll: true });
    if (dragStatus) dragStatus.textContent = '已移至第 ' + ((target / COLS | 0) + 1) + ' 行，第 ' + (target % COLS + 1) + ' 格' + (displaced ? '，已交换物品。' : '。');
    if (game.persist) game.persist();
    return true;
  }

  function sortItems(game) {
    if (!layoutSessionValid(game)) return false;
    cancelDrag(false); hideContext(false);
    var list = owned(), categories = ['任务物品', '开锁工具', '工具', '消耗品'];
    if (!list.length) return false;
    var next = list.map(function (item, index) {
      var category = item.type || '其他', rank = categories.indexOf(category);
      // 自定义背包的其他分类按首次出现的顺序接在末尾，同类仍聚在一起。
      if (rank < 0) { rank = categories.length; categories.push(category); }
      return { id: item.id, rank: rank, index: index };
    }).sort(function (a, b) { return a.rank - b.rank || a.index - b.index; })
      .map(function (item) { return item.id; });
    var current = captureLayout(), changed = current.length !== next.length || current.some(function (id, i) { return id !== next[i]; });
    if (changed) {
      if (itemSource) sourceSlots = next; else storySlots = next;
      layoutRevision++;
      render(game);
      if (game.persist) game.persist();
    }
    if (dragStatus) dragStatus.textContent = changed ? '已按物品分类整理背包，同类物品保持原顺序。' : '背包已按分类排列。';
    return changed;
  }

  function cancelDrag(focus) {
    if (!drag) return;
    var old = drag; drag = null;
    if (dragFrame) { window.cancelAnimationFrame(dragFrame); dragFrame = 0; }
    if (old.ghost) old.ghost.remove();
    old.button.classList.remove('is-dragging');
    if (old.target >= 0 && cells[old.target]) cells[old.target].classList.remove('drop-target');
    grid.classList.remove('is-dragging');
    if (grid.hasPointerCapture && grid.hasPointerCapture(old.pointer)) grid.releasePointerCapture(old.pointer);
    if (old.active) suppressClick = true;
    if (focus && old.button.isConnected) old.button.focus({ preventScroll: true });
  }

  function dragValid(game) {
    return drag && layoutSessionValid(game) && drag.revision === layoutRevision && drag.button.isConnected &&
      owned().some(function (item) { return item.id === drag.id; });
  }

  function drawDrag(game) {
    dragFrame = 0;
    if (!dragValid(game)) { cancelDrag(false); return; }
    if (!drag.active) return;
    var body = root.querySelector('.inventory-body'), area = grid.getBoundingClientRect(), viewport = body.getBoundingClientRect();
    var now = performance.now(), step = Math.min(.04, Math.max(0, (now - drag.lastTick) / 1000));
    drag.lastTick = now;
    var scrolling = false;
    if (body.scrollHeight > body.clientHeight && drag.x >= area.left && drag.x < area.right && drag.y >= viewport.top && drag.y < viewport.bottom) {
      var edge = Math.min(24, viewport.height * .22), speed = 0;
      if (drag.y < viewport.top + edge) speed = -220 * (1 - (drag.y - viewport.top) / edge);
      else if (drag.y > viewport.bottom - edge) speed = 220 * (1 - (viewport.bottom - drag.y) / edge);
      var oldScroll = body.scrollTop;
      // 只卷动到网格末行，不能将拖动带入下方的物品说明区域。
      var limit = Math.min(body.scrollHeight - body.clientHeight, oldScroll + Math.max(0, area.bottom - viewport.bottom));
      body.scrollTop = Math.max(0, Math.min(limit, oldScroll + speed * step));
      scrolling = Math.abs(body.scrollTop - oldScroll) > .01;
      if (scrolling) area = grid.getBoundingClientRect();
    }
    var left = Math.max(area.left, viewport.left), right = Math.min(area.right, viewport.right);
    var top = Math.max(area.top, viewport.top), bottom = Math.min(area.bottom, viewport.bottom);
    var target = -1;
    if (drag.x >= left && drag.x < right && drag.y >= top && drag.y < bottom) {
      // 真实格子边界包含 CSS 间距、缩放和窄屏滚动，不依赖逻辑画布分辨率。
      for (var i = 0; i < cells.length; i++) {
        var r = cells[i].getBoundingClientRect();
        if (drag.x >= r.left && drag.x < r.right && drag.y >= r.top && drag.y < r.bottom) { target = i; break; }
      }
    }
    if (drag.target !== target) {
      if (drag.target >= 0) cells[drag.target].classList.remove('drop-target');
      if (target >= 0) cells[target].classList.add('drop-target');
      drag.target = target;
    }
    var x = Math.max(left, Math.min(drag.x - drag.width / 2, right - drag.width));
    var y = Math.max(top, Math.min(drag.y - drag.height / 2, bottom - drag.height));
    drag.ghost.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
    drag.ghost.classList.toggle('outside', target < 0);
    if (scrolling && !dragFrame) dragFrame = window.requestAnimationFrame(function () { drawDrag(game); });
  }

  function pointerDown(game, event) {
    if (event.button !== 0 || event.isPrimary === false || !layoutSessionValid(game)) return;
    var button = event.target.closest && event.target.closest('[data-slot]');
    if (!button || !grid.contains(button)) return;
    cancelDrag(false); hideContext(false); suppressClick = false;
    var index = Number(button.getAttribute('data-slot')), spot = laid[index];
    if (!spot) return;
    select(game, index, false);
    drag = { id: spot.it.id, button: button, pointer: event.pointerId, revision: layoutRevision,
      startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, active: false, target: -1 };
    if (grid.setPointerCapture) grid.setPointerCapture(event.pointerId);
  }

  function pointerMove(game, event) {
    if (!drag || drag.pointer !== event.pointerId) return;
    if (!dragValid(game)) { cancelDrag(false); return; }
    drag.x = event.clientX; drag.y = event.clientY;
    if (!drag.active && Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 5) return;
    event.preventDefault();
    if (!drag.active) {
      drag.active = true;
      drag.lastTick = performance.now();
      var rect = drag.button.getBoundingClientRect(), ghost = document.createElement('div');
      ghost.className = 'inventory-drag-ghost'; ghost.setAttribute('aria-hidden', 'true');
      ghost.style.width = rect.width + 'px'; ghost.style.height = rect.height + 'px';
      var item = laid.find(function (spot) { return spot.it.id === drag.id; }).it, sprite = icon(item.icon);
      if (sprite) ghost.appendChild(sprite);
      if (item.quantity > 1) { var count = document.createElement('span'); count.className = 'inventory-quantity'; count.textContent = item.quantity; ghost.appendChild(count); }
      document.body.appendChild(ghost);
      drag.ghost = ghost; drag.width = rect.width; drag.height = rect.height;
      drag.button.classList.add('is-dragging'); grid.classList.add('is-dragging');
      hovered = -1; hoveredCell = -1;
      if (dragStatus) dragStatus.textContent = '正在移动' + item.name + '，拖出背包松手或按 Esc 取消。';
    }
    // 只移动一个预览层，每帧最多写一次位置；松手才更新真实格位和存档。
    if (!dragFrame) dragFrame = window.requestAnimationFrame(function () { drawDrag(game); });
  }

  function pointerUp(game, event) {
    if (!drag || drag.pointer !== event.pointerId) return;
    var valid = dragValid(game), id = drag.id, active = drag.active, button = drag.button;
    if (valid && active) {
      if (dragFrame) { window.cancelAnimationFrame(dragFrame); dragFrame = 0; }
      drag.x = event.clientX; drag.y = event.clientY; drawDrag(game);
    }
    var target = drag ? drag.target : -1;
    cancelDrag(false);
    if (valid && active) {
      event.preventDefault();
      if (target >= 0) moveItem(game, id, target);
      else if (dragStatus) dragStatus.textContent = '已取消移动，物品保留原位置。';
    } else if (valid) button.focus({ preventScroll: true });
  }

  function init(game) {
    root = document.getElementById('inventory');
    grid = document.getElementById('inventory-grid');
    place = document.getElementById('inventory-place');
    art = document.getElementById('inventory-art');
    type = document.getElementById('inventory-type');
    name = document.getElementById('inventory-name');
    description = document.getElementById('inventory-description');
    note = document.getElementById('inventory-note');
    page = document.getElementById('inventory-page');
    closeButton = document.getElementById('inventory-close');
    detail = document.getElementById('inventory-detail');
    space = document.getElementById('inventory-space');
    use = document.getElementById('inventory-use');
    dragStatus = document.getElementById('inventory-drag-status');
    sortButton = document.getElementById('inventory-sort');
    if (!root || !grid || !closeButton) return;

    // Keep the menu outside the inventory template: ItemChoice clones the
    // inventory DOM and must not acquire a second usable-item menu.
    contextMenu = document.createElement('div');
    contextMenu.id = 'inventory-context-menu'; contextMenu.className = 'inventory-context-menu';
    contextMenu.hidden = true; contextMenu.tabIndex = -1;
    contextMenu.setAttribute('role', 'menu'); contextMenu.setAttribute('aria-label', '物品操作');
    contextMenu.setAttribute('aria-describedby', 'inventory-context-status');
    // Nine viewports share the original bitmap: fixed-ratio corners, stretched
    // edges and a proportionally scaled centre. Artwork never changes layout.
    var contextArt = document.createElement('div');
    contextArt.className = 'inventory-context-art'; contextArt.setAttribute('aria-hidden', 'true');
    var sourceX = [26, 346, 1324], sourceY = [150, 390, 500];
    var sourceWidth = [320, 978, 320], sourceHeight = [240, 110, 240], slices = '';
    for (var row = 0; row < 3; row++) for (var col = 0; col < 3; col++) {
      slices += '<svg viewBox="' + sourceX[col] + ' ' + sourceY[row] + ' ' + sourceWidth[col] + ' ' + sourceHeight[row] +
        '" preserveAspectRatio="' + (row === 1 && col === 1 ? 'xMidYMid slice' : 'none') + '" focusable="false">' +
        '<image href="assets/ui/inventory-context-frame.png" width="1672" height="941" /></svg>';
    }
    contextArt.innerHTML = slices; contextMenu.appendChild(contextArt);
    contextButton = document.createElement('button'); contextButton.type = 'button';
    contextButton.id = 'inventory-context-use'; contextButton.setAttribute('role', 'menuitem'); contextButton.textContent = '使用';
    contextStatus = document.createElement('p'); contextStatus.id = 'inventory-context-status';
    contextStatus.setAttribute('role', 'status');
    contextMenu.appendChild(contextButton); contextMenu.appendChild(contextStatus); document.body.appendChild(contextMenu);
    contextButton.addEventListener('click', function () {
      var id = contextItem;
      if (id) useItem(game, id);
    });
    contextMenu.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        // The game's confirm binding prevents the native button click.
        // Commit here once, before the key can reach the world input handler.
        e.preventDefault(); e.stopPropagation();
        if (!e.repeat && !contextButton.disabled && contextItem) useItem(game, contextItem);
        G.Input.clear();
      } else if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault(); e.stopPropagation(); hideContext(true); G.Input.clear();
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault(); e.stopPropagation(); close(game);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault(); e.stopPropagation(); if (!contextButton.disabled) contextButton.focus();
      }
    });
    document.addEventListener('pointerdown', function (e) {
      if (contextMenu.hidden || contextMenu.contains(e.target)) return;
      hideContext(false);
    });
    window.addEventListener('resize', function () { cancelDrag(false); hideContext(true); });
    window.addEventListener('blur', function () { cancelDrag(false); });
    document.addEventListener('visibilitychange', function () { if (document.hidden) cancelDrag(false); });
    root.addEventListener('scroll', function (event) {
      if (drag && drag.active && event.target === root.querySelector('.inventory-body')) {
        if (!dragFrame) dragFrame = window.requestAnimationFrame(function () { drawDrag(game); });
      } else cancelDrag(false);
      hideContext(false);
    }, true);

    grid.addEventListener('pointerdown', function (e) { pointerDown(game, e); });
    grid.addEventListener('pointermove', function (e) { pointerMove(game, e); });
    grid.addEventListener('pointerup', function (e) { pointerUp(game, e); });
    grid.addEventListener('pointercancel', function () { cancelDrag(true); });
    grid.addEventListener('lostpointercapture', function () { cancelDrag(false); });
    grid.addEventListener('dragstart', function (e) { e.preventDefault(); });

    closeButton.addEventListener('click', function () { close(game); });
    if (sortButton) {
      sortButton.addEventListener('click', function () { sortItems(game); });
      sortButton.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault(); e.stopPropagation();
        if (!e.repeat && !sortButton.disabled) sortItems(game);
        G.Input.clear();
      });
    }

    grid.addEventListener('click', function (e) {
      if (suppressClick) { suppressClick = false; e.preventDefault(); e.stopPropagation(); return; }
      hideContext(false);
      var button = e.target.closest ? e.target.closest('[data-slot]') : null;
      if (!button) return;
      select(game, Number(button.getAttribute('data-slot')), true);
    });
    grid.addEventListener('contextmenu', function (e) {
      if (game.state !== 'inventory') return;
      e.preventDefault();
      if (drag && drag.active) { cancelDrag(true); return; }
      cancelDrag(false);
      var button = e.target.closest ? e.target.closest('[data-slot]') : null;
      showContext(game, button, e.clientX, e.clientY);
    });

    grid.addEventListener('pointerover', function (e) {
      if (drag || e.pointerType === 'touch') return;
      var button = e.target.closest ? e.target.closest('[data-slot]') : null;
      var cell = e.target.closest ? e.target.closest('[data-cell]') : null;
      var next = button ? Number(button.getAttribute('data-slot')) : -1;
      var spot = next >= 0 ? laid[next] : null;
      var nextCell = spot ? spot.y * COLS + spot.x : cell ? Number(cell.getAttribute('data-cell')) : -1;
      if (next === hovered && nextCell === hoveredCell) return;
      hovered = next;
      hoveredCell = nextCell;
      paint();
    });
    grid.addEventListener('pointerleave', function () {
      if (drag) return;
      if (hovered < 0 && hoveredCell < 0) return;
      hovered = -1;
      hoveredCell = -1;
      paint();
    });
    grid.addEventListener('focusin', function (e) {
      if (drag && drag.active) return;
      var button = e.target.closest ? e.target.closest('[data-slot]') : null;
      if (button) select(game, Number(button.getAttribute('data-slot')), false);
    });

    root.addEventListener('keydown', function (e) {
      if (game.state !== 'inventory') return;
      if (drag) {
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Escape') { cancelDrag(true); G.Input.clear(); }
        return;
      }
      if (e.key === 'ContextMenu' || e.key === 'F10' && e.shiftKey) {
        e.preventDefault(); e.stopPropagation();
        var button = e.target.closest ? e.target.closest('[data-slot]') : null;
        if (button) { var rect = button.getBoundingClientRect(); showContext(game, button, rect.right, rect.bottom); }
        return;
      }
      if (hovered >= 0 || hoveredCell >= 0) { hovered = -1; hoveredCell = -1; paint(); }
      if (e.key === 'PageDown' || e.key === 'PageUp' || e.key === 'Home' || e.key === 'End') {
        var body = root.querySelector('.inventory-body');
        var text = root.querySelector('.inventory-tip-text');
        if (body.scrollHeight <= body.clientHeight && text) body = text;
        e.preventDefault();
        if (e.key === 'Home') body.scrollTop = 0;
        else if (e.key === 'End') body.scrollTop = body.scrollHeight;
        else body.scrollTop += (e.key === 'PageDown' ? 1 : -1) * body.clientHeight * 0.85;
        return;
      }
      if (e.key === 'Tab') {
        var ring = tiles.concat(sortButton && !sortButton.disabled ? [sortButton, closeButton] : [closeButton]);
        var at = ring.indexOf(document.activeElement);
        var next = at < 0 ? (e.shiftKey ? ring.length - 1 : 0) :
          (at + (e.shiftKey ? -1 : 1) + ring.length) % ring.length;
        e.preventDefault();
        ring[next].focus();
        return;
      }
      var dx = e.key === 'ArrowRight' ? 1 : (e.key === 'ArrowLeft' ? -1 : 0);
      var dy = e.key === 'ArrowDown' ? 1 : (e.key === 'ArrowUp' ? -1 : 0);
      if ((dx || dy) && e.altKey && laid[selected]) {
        e.preventDefault(); e.stopPropagation();
        var spot = laid[selected], x = spot.x + dx, y = spot.y + dy;
        if (x >= 0 && x < COLS && y >= 0 && y < ROWS) moveItem(game, spot.it.id, y * COLS + x);
        return;
      }
      if (dx || dy) { e.preventDefault(); move(game, dx, dy); }
    });
  }

  function open(game) {
    if (!root || game.state !== 'playing' || game.doorTransition) return false;
    previousFocus = document.activeElement;
    render(game);
    inventorySession = { game: game, world: game.world, player: game.player, sourceRevision: sourceRevision };
    game.state = 'inventory';
    root.classList.remove('hidden');
    root.setAttribute('aria-hidden', 'false');
    var body = root.querySelector('.inventory-body');
    if (body) body.scrollTop = 0;
    var text = root.querySelector('.inventory-tip-text');
    if (text) text.scrollTop = 0;
    G.Input.clear();
    // 空背包时格子里没有可聚焦的东西，焦点要给关闭键，不能留在画布上
    if (tiles[selected]) tiles[selected].focus();
    else if (closeButton) closeButton.focus();
    return true;
  }

  function close(game) {
    cancelDrag(false);
    hideContext(false);
    inventorySession = null;
    if (!root || game.state !== 'inventory') return false;
    root.classList.add('hidden');
    root.setAttribute('aria-hidden', 'true');
    game.state = 'playing';
    G.Input.clear();
    game.lastTs = performance.now();
    if (previousFocus && previousFocus.focus) previousFocus.focus();
    previousFocus = null;
    return true;
  }

  G.Inventory = { init: init, open: open, close: close, owned: owned,
    setSource: function (source) {
      cancelDrag(false); hideContext(false); inventorySession = null; sourceRevision++; sourceSlots = [];
      itemSource = typeof source === 'function' ? source : null; selectedId = null;
    },
    quantityChanged: quantityChanged, captureLayout: captureLayout, restoreLayout: restoreLayout, move: moveItem, sort: sortItems,
    byFlag: byFlag,
    byId: function (id) { for (var i = 0; i < ITEMS.length; i++) if (ITEMS[i].id === id) return Object.assign({}, ITEMS[i]); return null; },
    all: function () { return ITEMS.map(function (item) { return Object.assign({}, item); }); },
    capacity: function () { return CAPACITY; },
    icon: icon, use: useItem, normalizeQuantity: normalizeQuantity,
    isOpen: function () { return !!root && !root.classList.contains('hidden'); } };
})(window);
