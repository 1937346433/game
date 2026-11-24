/* ============================================================
   map-data.js —— 第一章的手工地图 + 绑定在这些地图上的剧情

   为什么要和 story-data.js 分开：
     story-data.js 是"无尽回廊"那套随机地牢的示例剧本，用来验证剧情层本身；
     这一份才是正片 —— 地图是画出来的，所以房间名、道具位置、事件触发点
     都是确定的，剧本可以指着"书房那张桌子"说话，而不是"第 3 号房间"。

   事件用 map 字段绑图（e.map = 'ch1.hall'），不绑图的事件会在任何地图上触发，
   所以各张地图上的事件必须各写各的。

   ------------------------------------------------------------------
   地图数据速查（详见 map.js 顶部注释）
     tiles   一行一个字符串。'#' 墙  '.' 地  ' ' 虚空（挡路但不画出来）
             'A'-'Z' 地面，且属于同名区域 —— 区域就是房间，包围盒自动算
     rooms   给区域字母起名：{ A: '门厅' }
     markers 命名点：{ 出生点: [4, 16] }（格坐标）/ {room,dx,dy}
     props   道具：[{ kind:'desk', at:[25,12], tw:1, th:1 }]
             solidIf 用剧情的条件表达式写"什么时候挡路"（锁着的门）
     spawns  敌人出生点：[{ kind:'crawler', at:[10,10], cond:'!已清场' }]
     next    走出口去哪张图；不写 = 本章到此为止
     gate    true = 清光敌人才放行；默认 false（解谜图不该逼人清怪）
     light   环境光倍率，0.7 左右就明显暗下来了
     tint    [r,g,b] 色调乘子，用来给整张图定冷暖
     outdoors true = 使用室外漫射天光，weather:'after-rain' = 雨停后的微风落叶
     legend  自定义地面可写 surface:'grass' / 'soil' / 'puddle'
   ============================================================ */

(function (window) {
  'use strict';

  var G = window.G;
  if (!G.Map) return;

  /* ============================================================
     一层 · 门厅
     门厅(A) → 书房(B，桌上有钥匙) → 储藏间(C)
     南边走廊尽头的门可自由往返地窖，切换落在对侧门前。
     ============================================================ */
  G.Map.define('ch1.hall', {
    name: '一层 · 门厅',
    label: '进入第一章',
    floor: 1,
    seed: 1013,
    light: 0.92,
    tint: [1.02, 0.96, 0.90],     // 壁灯下的暖调
    gate: false,

    tiles: [
      '################.###############',
      '#..............................#',
      '#..AAAAAAA.....................#',
      '#..AAAAAAA.....................#',
      '#..AAAAAAA.....................#',
      '#..AAAAAAA.....................#',
      '#..AAAAAAA.....................#',
      '#.................##...........#',
      '#.................##...........#',
      '#..............................#',
      '#..CCCCC.......................#',
      '#..CCCCC..............#BBBBBBB.#',
      '#..CCCCC..............#BBBBBBB.#',
      '#..CCCCC..............BBBBBBB..#',
      '#..............................#',
      '#..............................#',
      '#..............................#',
      '#........................#.#####',
      '#........................#.....#',
      '################################'
    ],

    rooms: { A: '门厅', B: '书房', C: '储藏间' },

    /* 标记点：地图数据和剧本都靠名字指这里，改坐标只改一处。
       剧本写 at:'marker:书桌'，道具写 at:'书桌' —— 两种写法都认（见 map.js）。 */
    markers: {
      出生点: [4, 16],
      出口: [26, 17],
      书房门口: [26, 14],
      储藏间门口: [5, 9],
      书桌: [25, 12],
      工具箱: [4, 11],
      引火用品箱: [6, 12],
      萤火虫匣: [5, 13],
      书房立灯: [27, 13],
      地窖门: [26, 17],
      地窖来向: [26, 15.5],
      庭院门: [16, 0],
      庭院来向: [16, 1.5]
    },

    props: [
      // 门厅：靠北墙两排书架，中间留出通道
      { kind: 'shelf', at: [4, 2] },
      { kind: 'shelf', at: [6, 2] },
      { kind: 'shelf', at: [8, 2] },
      { kind: 'desk', at: [5, 8], rot: 0.2 },
      { kind: 'lamp', at: [10, 9] },
      { kind: 'barrel', at: [2, 9], tw: .8, th: .8, h: 18 },
      { kind: 'barrel', at: [6, 16], tw: .8, th: .8, h: 18, label: '破旧小木桶' },
      { kind: 'barrel', at: [7, 17], tw: .8, th: .8, h: 18, label: '破旧小木桶' },
      { kind: 'pillar', at: [12, 7] },
      { kind: 'pillar', at: [12, 8] },
      { kind: 'rubble', at: [14, 16] },

      // 书房：书桌是钥匙所在，两侧书架把它围成一个"角落"
      { kind: 'desk', at: '书桌', label: '书桌' },
      { kind: 'shelf', at: [23, 11] },
      { kind: 'shelf', at: [29, 12] },
      { kind: 'lamp', at: '书房立灯', label: '书房立灯', litIf: 'ch1_书房灯已点亮' },

      // 储藏间：堆满箱子，留一条能侧身过的缝
      { kind: 'chest', chestStyle: 'oak', at: '工具箱', label: '工具箱', emptyIf: 'ch1_工具箱已取' },
      { kind: 'chest', chestStyle: 'oak', at: '引火用品箱', label: '引火用品箱', emptyIf: 'ch1_引火用品已取' },
      { kind: 'chest', chestStyle: 'oak', at: '萤火虫匣', label: '萤火虫匣', tw: 1.4, th: 1.4, emptyIf: 'ch1_萤火虫已取' },
      { kind: 'barrel', at: [7, 10], tw: .8, th: .8, h: 18 },

      // 走廊：血迹是纯装饰，不挡路
      { kind: 'blood', at: [9, 15], tw: 1.6, th: 1.6, solid: false },
      { kind: 'blood', at: [16, 10], tw: 1.2, th: 1.2, solid: false, rot: 0.6 },
      { kind: 'lamp', at: [20, 14] },

      // 实体门嵌入东南墙的缺口；关门挡住移动，按 E 自由切图。
      { kind: 'door', at: '地窖门', label: '通往地窖', doorway: true, solid: true, pad: 0, rot: 3.141592653589793 },
      { kind: 'door', at: '庭院门', label: '通往雨后庭院', doorway: true, solid: true, pad: 0 },

      // 旧宅陈设：成组靠墙，地毯与书堆可通行，保留门口和调查点的空间。
      { kind: 'rug', at: [5.5, 15.4], tw: 2.6, th: 1.45, solid: false, label: '褪色门厅地毯' },
      { kind: 'planter', at: [2, 15.2], tw: .9, th: .9, pad: 6, label: '门边盆栽' },
      { kind: 'urn', at: [2, 17], tw: .82, th: .82, pad: 6, rot: .2 },
      { kind: 'sack', at: [9, 17], tw: .9, th: .9, pad: 4.5, rot: -.2 },
      { kind: 'books', at: [8.8, 15.5], tw: .65, th: .65, solid: false, rot: .3 },
      { kind: 'rug', at: [5.8, 4.6], tw: 3.7, th: 2.2, solid: false, label: '旧会客毯' },
      { kind: 'planter', at: [2, 2], tw: .85, th: .85, pad: 6 },
      { kind: 'planter', at: [10, 2], tw: .85, th: .85, pad: 6, rot: .7 },
      { kind: 'banner', at: [12, 1], dy: -15.1, solid: false, label: '旧宅纹章挂毯' },
      { kind: 'banner', at: [18, 1], dy: -15.1, solid: false },
      { kind: 'urn', at: [10.5, 7.5], tw: .9, th: .9, pad: 6, rot: .4 },
      { kind: 'books', at: [8, 2.8], tw: .75, th: .75, solid: false, rot: -.15 },
      { kind: 'sack', at: [3, 13], tw: .9, th: .9, pad: 4.5, rot: .3 },
      { kind: 'sack', at: [7, 13.7], tw: .85, th: .85, pad: 4.5, rot: -.4 },
      { kind: 'urn', at: [2, 11.5], tw: .85, th: .85, pad: 6 },
      { kind: 'rug', at: [25.8, 12.5], tw: 2.7, th: 2.3, solid: false, label: '书房旧地毯' },
      { kind: 'planter', at: [29.5, 10.3], tw: .85, th: .85, pad: 6, rot: .4 },
      { kind: 'books', at: [28, 12.5], tw: .65, th: .65, solid: false, rot: .25 },
      { kind: 'banner', at: [30, 10], dx: 15.1, rot: 1.5707963267948966, solid: false }
    ],

    spawns: [
      { kind: 'slime', at: [16, 5] },
      { kind: 'slime', at: [8, 14] },
      { kind: 'crawler', at: [26, 9] }
    ]
  });

  /* ============================================================
     一层 · 地窖
     回字结构：外圈走廊 → 南面石门 → 内室石柱 → 东侧祭坛
     这张图更暗更冷，color 和 light 一起把情绪压下来。
     ============================================================ */
  G.Map.define('ch1.cellar', {
    name: '一层 · 地窖',
    floor: 1,
    seed: 2027,
    light: 0.70,
    tint: [0.84, 0.94, 1.16],     // 冷色，和门厅的暖调对着
    gate: false,

    tiles: [
      '####.###########################',
      '#..............................#',
      '#..AAAAA.......................#',
      '#..AAAAA.......###########.....#',
      '#..AAAAA.......#.........#.....#',
      '#..............#..BBBB...#.....#',
      '#..............#..BBBB...#.....#',
      '#..............#..BBBB...#.....#',
      '#..............#.........#.....#',
      '#..............####...####.....#',
      '#..............................#',
      '#..CCCC................DDDD....#',
      '#..CCCC................DDDD....#',
      '#..CCCC................DDDD....#',
      '#..............................#',
      '#..............................#',
      '#..............................#',
      '#..............................#',
      '#..............................#',
      '################################'
    ],

    rooms: { A: '梯口', B: '石室', C: '囚室', D: '祭坛' },

    markers: {
      出生点: [4, 1.5],
      出口: [4, 0],
      门厅门: [4, 0],
      门厅来向: [4, 1.5],
      石门: [20, 10],
      封火匣: [12, 16],
      石柱: [20, 6]
    },

    props: [
      // 北墙开一格真实门洞，门框填满墙厚，落点位于室内一侧。
      { kind: 'door', at: '门厅门', label: '返回门厅', doorway: true, solid: true, pad: 0 },
      { kind: 'stele', at: '石柱', h: 52 },
      { kind: 'pillar', at: [17, 5] },
      { kind: 'pillar', at: [22, 5] },
      { kind: 'pillar', at: [17, 7] },
      { kind: 'pillar', at: [22, 7] },
      { kind: 'sigil', at: [20, 8], tw: 1.6, th: 1.6, solid: false },

      { kind: 'rubble', at: [8, 4], tw: 1.6, th: 1.6 },
      { kind: 'barrel', at: [11, 15], tw: .8, th: .8, h: 18 },
      { kind: 'barrel', at: [6, 2], tw: .8, th: .8, h: 18, label: '破旧小木桶' },
      { kind: 'barrel', at: [3, 5], tw: .8, th: .8, h: 18, label: '破旧小木桶' },
      { kind: 'chest', chestStyle: 'oak', at: '封火匣', label: '封火匣', emptyIf: 'ch1_瓶装火焰已取' },

      // 囚室：铁栏换成矮箱 + 血迹，够读就行
      { kind: 'crate', at: [3, 12], tw: 1.2, th: 1.2 },
      { kind: 'blood', at: [5, 13], tw: 1.6, th: 1.6, solid: false },
      { kind: 'blood', at: [6, 12], tw: 1.1, th: 1.1, solid: false, rot: 1.2 },

      // 祭坛
      { kind: 'altar', at: [25, 12] },
      { kind: 'lamp', at: [23, 11] },
      { kind: 'lamp', at: [27, 13] },
      { kind: 'lamp', at: [12, 10] },
      { kind: 'lamp', at: [26, 16] },

      // 地窖保留大块战斗地面；陶罐、麻袋与旧书落在储物角，旧织物标示石室和祭坛。
      { kind: 'urn', at: [2, 2], tw: .9, th: .9, pad: 6, rot: .1 },
      { kind: 'urn', at: [2, 3.5], tw: .65, th: .65, h: 16, pad: 5 },
      { kind: 'sack', at: [7, 2], tw: .8, th: .8, pad: 4, rot: .25 },
      { kind: 'rug', at: [4, 1.7], tw: 1.6, th: 1.1, solid: false, label: '梯口旧地毯' },
      { kind: 'urn', at: [14, 6.5], tw: .9, th: .9, pad: 6 },
      { kind: 'sack', at: [13, 7.7], tw: .85, th: .85, pad: 4, rot: -.3 },
      { kind: 'banner', at: [19, 4], dy: -15.1, solid: false, label: '石室挂毯' },
      { kind: 'urn', at: [23, 4], tw: .85, th: .85, pad: 6, rot: .5 },
      { kind: 'books', at: [23, 8], tw: .7, th: .7, solid: false, rot: -.2 },
      { kind: 'rug', at: [20, 6.4], tw: 2.6, th: 1.4, solid: false, label: '石柱前旧毯' },
      { kind: 'banner', at: [1, 11], dx: -15.1, rot: -1.5707963267948966, solid: false },
      { kind: 'sack', at: [3, 11], tw: .85, th: .85, pad: 4, rot: .2 },
      { kind: 'urn', at: [7, 13.5], tw: .7, th: .7, h: 18, pad: 5 },
      { kind: 'rug', at: [25, 12], tw: 3.8, th: 2.6, solid: false, label: '祭坛旧织毯' },
      { kind: 'urn', at: [28.5, 11], tw: .95, th: .95, pad: 6, rot: -.2 },
      { kind: 'urn', at: [28.5, 13], tw: .75, th: .75, h: 18, pad: 5 },
      { kind: 'books', at: [23, 13.7], tw: .65, th: .65, solid: false, rot: -.3 }
    ],

    spawns: [
      { kind: 'shooter', at: [16, 4] },
      { kind: 'crawler', at: [10, 10] },
      { kind: 'crawler', at: [26, 15] }
    ]
  });

  /* ============================================================
     旧宅 · 雨后庭院
     与室内保持 32×20 格、32 单位瓦片。门廊 → 中央老树 → 西井 / 东侧园具角。
     草地与浅积水可走，树根、石井和灌木挡路；不设置强制战斗。
     ============================================================ */
  G.Map.define('ch1.courtyard', {
    name: '旧宅 · 雨后庭院',
    floor: 1,
    seed: 3061,
    light: 1.08,
    tint: [0.91, 1.0, 1.04],
    outdoors: true,
    weather: 'after-rain',
    gate: false,
    legend: {
      g: { surface: 'grass', name: '荒草地' },
      m: { surface: 'soil', name: '潮湿花圃' },
      w: { surface: 'puddle', name: '雨后浅积水' }
    },
    tiles: [
      '###############...##############',
      '#gggggggggggggg...ggggggggggggg#',
      '#gggmmmmmmggggg...ggggggggggggg#',
      '#gggmmmmmmggggg...ggggggggggggg#',
      '#gggmmmmmmggggg...ggggggggggggg#',
      '#gggggggggggggg...ggggggCCCCCgg#',
      '#gggggggggggAAAAAAAAAgggCCCCCgg#',
      '#gggBBBBBgggAAAAAAAAAgggCCCCCgg#',
      '#gggBBBBB...AAAAAAAAA...CCCCCgg#',
      '#gggBBBBB...AAAAAAAAA........gg#',
      '#gggBBBBB...AAAAAAAAA........gg#',
      '#gggBBBBBgggAAAAAAAAAgwwggggggg#',
      '#gggggggggggAAAAAAAAAgwgggggggg#',
      '#gggggggggggggg...gggggmmmmmggg#',
      '#gggggggggwwggg...gggggmmmmmggg#',
      '#gggggggggwgggg...gggggmmmmmggg#',
      '#gggggggggggDDDDDDDDDgggggggggg#',
      '#gggggggggggDDDDDDDDDgggggggggg#',
      '#gggggggggggDDDDDDDDDgggggggggg#',
      '################.###############'
    ],
    rooms: { A: '老树广场', B: '石井角', C: '园具角', D: '旧宅门廊' },
    markers: {
      出生点: [16, 17.5],
      出口: [16, 19],
      门厅门: [16, 19],
      门厅来向: [16, 17.5],
      老石井: [6, 9],
      园丁长椅: [13.5, 11.5],
      园具箱: [26, 6.5],
      庭院灯: [23, 9.5],
      森林门: [16, 0],
      森林来向: [16, 1.5]
    },
    props: [
      { kind: 'door', at: '门厅门', label: '返回门厅', doorway: true, solid: true, pad: 0, rot: 3.141592653589793 },
      { kind: 'lamp', at: [13, 17.7], lit: true, label: '门廊旧灯', tw: .75, th: .75, pad: 6 },
      { kind: 'lamp', at: [19, 17.7], lit: true, label: '门廊旧灯', tw: .75, th: .75, pad: 6 },
      { kind: 'planter', at: [11.8, 17.8], tw: .8, th: .8, pad: 6 },
      { kind: 'planter', at: [20.2, 17.8], tw: .8, th: .8, pad: 6 },

      { kind: 'tree', at: [16, 8], tw: 2.2, th: 2.2, h: 72, pad: 16, label: '庭院老树' },
      { kind: 'tree', at: [3, 4.8], tw: 1.8, th: 1.8, h: 62, pad: 16, rot: .4 },
      { kind: 'tree', at: [27.5, 3], tw: 1.6, th: 1.6, h: 57, pad: 16, rot: -.35 },
      { kind: 'tree', at: [28, 16.5], tw: 1.6, th: 1.6, h: 60, pad: 16 },
      { kind: 'bush', at: [5, 3], tw: 1.2, th: 1.2, h: 13, pad: 4 },
      { kind: 'bush', at: [7.2, 3.2], tw: 1.4, th: 1, h: 16, pad: 4, rot: .2 },
      { kind: 'bush', at: [9, 4.3], tw: 1.3, th: 1.2, h: 14, pad: 4 },
      { kind: 'bush', at: [24, 14], tw: 1.3, th: 1.2, h: 16, pad: 4 },
      { kind: 'bush', at: [26, 14.6], tw: 1.2, th: 1.1, h: 13, pad: 4 },
      { kind: 'bush', at: [3, 13.5], tw: 1.4, th: 1.2, h: 15, pad: 4 },
      { kind: 'bush', at: [8, 16.7], tw: 1.2, th: 1.2, h: 13, pad: 4 },

      { kind: 'well', at: '老石井', label: '老石井', tw: 1.5, th: 1.5, pad: 4 },
      { kind: 'bench', at: '园丁长椅', label: '园丁长椅', tw: 1.8, th: .8, pad: 3 },
      { kind: 'bench', at: [20, 5], tw: 1.6, th: .8, pad: 3, rot: 3.141592653589793 },
      { kind: 'chest', chestStyle: 'oak', at: '园具箱', label: '园具箱', emptyIf: 'ch1_庭院箱已取' },
      { kind: 'lamp', at: '庭院灯', label: '庭院灯', litIf: 'ch1_庭院灯已点亮', tw: .8, th: .8, pad: 6 },
      { kind: 'barrel', at: [28.5, 7.5], tw: .8, th: .8, h: 18, label: '园丁旧木桶' },
      { kind: 'sack', at: [27.5, 5], tw: .8, th: .8, pad: 4, rot: .3 },
      { kind: 'urn', at: [24.5, 5], tw: .75, th: .75, pad: 5 },
      { kind: 'rubble', at: [9, 6], tw: 1.2, th: 1.2, h: 7, pad: 6 },
      { kind: 'rubble', at: [22, 16.8], tw: 1.1, th: 1.1, h: 7, pad: 6 },
      { kind: 'door', at: '森林门', label: '通往林间小路', doorway: true, solid: true, pad: 0, rot: 0,
        doorStyle: 'iron-double', tw: 3, h: 60, doorSwing: 1 }
    ],
    spawns: []
  });

  /* ============================================================
     旧宅北侧 · 林间小路
     32×56 格，含北侧八行密林背景；从庭院北门进入南端，沿湿土小路持续向北。
     f 为有草地材质的不可通行密林；树与灌木标示边界，不围成石墙。
     ============================================================ */
  G.Map.define('ch1.forest', {
    name: '旧宅北侧 · 林间小路',
    floor: 1,
    seed: 4093,
    light: 0.98,
    tint: [0.89,0.98,1.01],
    outdoors: true,
    weather: 'after-rain',
    gate: false,
    showExit: false,
    legend: {
      f: {"solid":true,"wall":false,"surface":"grass","name":"密林根丛"},
      g: {"surface":"grass","name":"林缘荒草"},
      m: {"surface":"soil","region":"B","name":"潮湿林路"},
      w: {"surface":"puddle","name":"林间浅积水"}
    },
    tiles: [
      "ffffffffffffffffffffffffffffffff",
      "ffffffffffffffffffffffffffffffff",
      "ffffffffffffffffffffffffffffffff",
      "ffffffffffffffffffffffffffffffff",
      "ffffffffffffffffffffffffffffffff",
      "ffffffffffffffffffffffffffffffff",
      "ffffffffffffffffffffffffffffffff",
      "ffffffffffffffffffffffffffffffff",
      "ffffffffffffffffffffffffffffffff",
      "ffffffffffffffffffffffffffffffff",
      "ffffffffffffgggmmmgggfffffffffff",
      "ffffffffffffgggmmmgggfffffffffff",
      "ffffffffffffgggmmmgggfffffffffff",
      "fffffffffffffgggmmmgggffffffffff",
      "fffffffffffffgggmmmgggffffffffff",
      "ffffffffffffffgggmmmmggfffffffff",
      "ffffffffffffffggmmmmgggfffffffff",
      "ffffffffffffffgggmmmgggfffffffff",
      "ffffffffffffffgggmmmwggfffffffff",
      "ffffffffffffffgggmmmwggfffffffff",
      "ffffffffffffffgggmmmgggfffffffff",
      "ffffffffffffffgggmmmgggfffffffff",
      "ffffffffffffffggAmmmgggfffffffff",
      "fffffffffffffgggmmmgggffffffffff",
      "fffffffffffffgggmmmgggffffffffff",
      "fffffffffffffgggmmmgggffffffffff",
      "ffffffffffffggmmmmgggfffffffffff",
      "ffffffffffffgggmmmmggfffffffffff",
      "fffffffffffgggmmmgggffffffffffff",
      "fffffffffffgggmmmgggffffffffffff",
      "ffffffffffggAmmmgggfffffffffffff",
      "ffffffffffgggmmmgggfffffffffffff",
      "ffffffffggggmmmggggfffffffffffff",
      "ffffffffggggmmmggggfffffffffffff",
      "ffffffffggggmmmggggfffffffffffff",
      "ffffffffggggmmmggggfffffffffffff",
      "ffffffffggggmmmggggfffffffffffff",
      "fffffffffgggmmmgggffffffffffffff",
      "fffffffffgggmmmwggffffffffffffff",
      "ffffffffffgggmmmwggfffffffffffff",
      "ffffffffffggmmmmgggfffffffffffff",
      "ffffffffffgggmmmmggfffffffffffff",
      "ffffffffffgggmmmgggfffffffffffff",
      "ffffffffffggAmmmgggfffffffffffff",
      "fffffffffffgggmmmgggffffffffffff",
      "fffffffffffgggmmmgggffffffffffff",
      "fffffffffffgggmmmgggffffffffffff",
      "ffffffffffffgggmAmgggfffffffffff",
      "ffffffffffffgggAAmgggfffffffffff",
      "ffffffffffffgggmAmgggfffffffffff",
      "ffffffffffffgggAAAgggfffffffffff",
      "ffffffffffffgggAAAgggfffffffffff",
      "ffffffffffffgggAAAgggfffffffffff",
      "ffffffffffffgggAAAgggfffffffffff",
      "ffffffffffffgggAAAgggfffffffffff",
      "###############...##############"
    ],
    rooms: {"A":"庭院外旧石路","B":"向北的林间小路"},
    markers: {
      出生点: [16,53.5],
      出口: [16,55],
      庭院门: [16,55],
      庭院来向: [16,53.5],
      林间长椅: [10.7,34],
      林中雨痕: [18.5,22.2],
      林路尽头: [16,11],
      南段转弯: [14,42],
      林路中段: [13,32],
      北段转弯: [18,18]
    },
    props: [
      {"kind":"door","at":"庭院门","label":"返回雨后庭院","doorway":true,"solid":true,"pad":0,"rot":3.141592653589793,"doorStyle":"iron-double","tw":3,"h":60,"doorSwing":-1},
      {"kind":"lamp","at":[18.6,52.6],"tw":0.72,"th":0.72,"pad":6,"lit":true,"label":"庭院后门旧灯"},
      {"kind":"bench","at":"林间长椅","tw":1.65,"th":0.72,"h":23,"pad":3,"rot":1.5707963267948966,"label":"林间旧长椅"},
      {"kind":"lamp","at":[10.4,32.5],"tw":0.68,"th":0.68,"pad":6,"lit":true,"label":"歇脚处旧灯"},
      {"kind":"rubble","at":"林中雨痕","tw":0.86,"th":0.7,"h":3,"pad":6,"solid":false,"label":"带泥的卵石"},
      {"kind":"rubble","at":[15.8,10.4],"tw":1.1,"th":0.65,"h":5,"pad":6,"solid":false},
      {"kind":"tree","at":[11.3,11.72],"tw":1.65,"th":1.65,"h":65,"pad":16,"rot":-0.18},
      {"kind":"tree","at":[20.7,12.42],"tw":1.65,"th":1.65,"h":65,"pad":16,"rot":0.18},
      {"kind":"tree","at":[13.16,15.72],"tw":1.77,"th":1.79,"h":69,"pad":16,"rot":-0.07},
      {"kind":"tree","at":[22.84,16.42],"tw":1.77,"th":1.79,"h":69,"pad":16,"rot":0.29},
      {"kind":"tree","at":[13.02,19.72],"tw":1.89,"th":1.65,"h":73,"pad":16,"rot":0.04},
      {"kind":"tree","at":[22.98,20.42],"tw":1.89,"th":1.65,"h":73,"pad":16,"rot":0.4},
      {"kind":"tree","at":[12.3,23.72],"tw":1.65,"th":1.79,"h":77,"pad":16,"rot":0.15},
      {"kind":"tree","at":[21.7,24.42],"tw":1.65,"th":1.79,"h":77,"pad":16,"rot":0.51},
      {"kind":"tree","at":[10.16,27.72],"tw":1.77,"th":1.65,"h":65,"pad":16,"rot":0.26},
      {"kind":"tree","at":[19.84,28.42],"tw":1.77,"th":1.65,"h":65,"pad":16,"rot":0.62},
      {"kind":"tree","at":[7.2,31.72],"tw":1.89,"th":1.79,"h":69,"pad":16,"rot":0.37},
      {"kind":"tree","at":[17.98,32.42],"tw":1.89,"th":1.79,"h":69,"pad":16,"rot":0.73},
      {"kind":"tree","at":[8.1,35.72],"tw":1.65,"th":1.65,"h":73,"pad":16,"rot":0.48},
      {"kind":"tree","at":[17.7,36.42],"tw":1.65,"th":1.65,"h":73,"pad":16,"rot":0.84},
      {"kind":"tree","at":[9.16,39.72],"tw":1.77,"th":1.79,"h":77,"pad":16,"rot":0.59},
      {"kind":"tree","at":[18.84,40.42],"tw":1.77,"th":1.79,"h":77,"pad":16,"rot":0.95},
      {"kind":"tree","at":[10.02,43.72],"tw":1.89,"th":1.65,"h":65,"pad":16,"rot":0.7},
      {"kind":"tree","at":[19.98,44.42],"tw":1.89,"th":1.65,"h":65,"pad":16,"rot":1.06},
      {"kind":"tree","at":[11.3,47.72],"tw":1.65,"th":1.79,"h":69,"pad":16,"rot":0.81},
      {"kind":"tree","at":[20.7,48.42],"tw":1.65,"th":1.79,"h":69,"pad":16,"rot":1.17},
      {"kind":"tree","at":[11.16,51.72],"tw":1.77,"th":1.65,"h":73,"pad":16,"rot":0.92},
      {"kind":"tree","at":[20.84,52.42],"tw":1.77,"th":1.65,"h":73,"pad":16,"rot":1.28},
      {"kind":"tree","at":[10.5,17.6],"tw":1.95,"th":1.85,"h":78,"pad":16,"rot":-0.34},
      {"kind":"tree","at":[25.5,17.6],"tw":1.95,"th":1.85,"h":78,"pad":16,"rot":0.34},
      {"kind":"tree","at":[9.5,25.6],"tw":1.95,"th":1.85,"h":83,"pad":16,"rot":-0.17},
      {"kind":"tree","at":[24.5,25.6],"tw":1.95,"th":1.85,"h":83,"pad":16,"rot":0.51},
      {"kind":"tree","at":[5.5,33.6],"tw":1.95,"th":1.85,"h":78,"pad":16,"rot":0},
      {"kind":"tree","at":[20.5,33.6],"tw":1.95,"th":1.85,"h":78,"pad":16,"rot":0.68},
      {"kind":"tree","at":[6.5,41.6],"tw":1.95,"th":1.85,"h":83,"pad":16,"rot":0.17},
      {"kind":"tree","at":[21.5,41.6],"tw":1.95,"th":1.85,"h":83,"pad":16,"rot":0.85},
      {"kind":"tree","at":[8.5,49.6],"tw":1.95,"th":1.85,"h":78,"pad":16,"rot":0.34},
      {"kind":"tree","at":[23.5,49.6],"tw":1.95,"th":1.85,"h":78,"pad":16,"rot":1.02},
      {"kind":"tree","at":[12.4,9.2],"tw":1.9,"th":1.9,"h":76,"pad":16},
      {"kind":"tree","at":[16.2,8.3],"tw":2.1,"th":2.1,"h":84,"pad":16},
      {"kind":"tree","at":[20.1,9],"tw":1.9,"th":1.9,"h":79,"pad":16},
      {"kind":"bush","at":[12.35,10.7],"tw":1.25,"th":1.1,"h":13,"pad":4,"rot":-0.14},
      {"kind":"bush","at":[19.65,10.18],"tw":1.25,"th":1.1,"h":13,"pad":4,"rot":0.14},
      {"kind":"bush","at":[13.12,14.7],"tw":1.34,"th":1.1,"h":15,"pad":4,"rot":0.05},
      {"kind":"bush","at":[20.88,14.18],"tw":1.34,"th":1.1,"h":15,"pad":4,"rot":0.33},
      {"kind":"bush","at":[14.35,18.7],"tw":1.43,"th":1.1,"h":17,"pad":4,"rot":0.24},
      {"kind":"bush","at":[21.65,18.18],"tw":1.43,"th":1.1,"h":17,"pad":4,"rot":0.52},
      {"kind":"bush","at":[14.12,22.7],"tw":1.25,"th":1.1,"h":13,"pad":4,"rot":0.43},
      {"kind":"bush","at":[21.88,22.18],"tw":1.25,"th":1.1,"h":13,"pad":4,"rot":0.71},
      {"kind":"bush","at":[12.35,26.7],"tw":1.34,"th":1.1,"h":15,"pad":4,"rot":0.62},
      {"kind":"bush","at":[19.65,26.18],"tw":1.34,"th":1.1,"h":15,"pad":4,"rot":0.9},
      {"kind":"bush","at":[10.12,30.7],"tw":1.43,"th":1.1,"h":17,"pad":4,"rot":0.81},
      {"kind":"bush","at":[17.88,30.18],"tw":1.43,"th":1.1,"h":17,"pad":4,"rot":1.09},
      {"kind":"bush","at":[8.3,34.7],"tw":1.25,"th":1.1,"h":13,"pad":4,"rot":1},
      {"kind":"bush","at":[16.65,34.18],"tw":1.25,"th":1.1,"h":13,"pad":4,"rot":1.28},
      {"kind":"bush","at":[9.12,38.7],"tw":1.34,"th":1.1,"h":15,"pad":4,"rot":1.19},
      {"kind":"bush","at":[16.88,38.18],"tw":1.34,"th":1.1,"h":15,"pad":4,"rot":1.47},
      {"kind":"bush","at":[10.35,42.7],"tw":1.43,"th":1.1,"h":17,"pad":4,"rot":1.38},
      {"kind":"bush","at":[17.65,42.18],"tw":1.43,"th":1.1,"h":17,"pad":4,"rot":1.66},
      {"kind":"bush","at":[11.12,46.7],"tw":1.25,"th":1.1,"h":13,"pad":4,"rot":1.57},
      {"kind":"bush","at":[18.88,46.18],"tw":1.25,"th":1.1,"h":13,"pad":4,"rot":1.85},
      {"kind":"bush","at":[12.35,50.7],"tw":1.34,"th":1.1,"h":15,"pad":4,"rot":1.76},
      {"kind":"bush","at":[19.65,50.18],"tw":1.34,"th":1.1,"h":15,"pad":4,"rot":2.04},
      {"kind":"bush","at":[14.4,9.3],"tw":1.6,"th":1.25,"h":18,"pad":4},
      {"kind":"bush","at":[16,9.3],"tw":1.6,"th":1.25,"h":18,"pad":4},
      {"kind":"bush","at":[17.6,9.3],"tw":1.6,"th":1.25,"h":18,"pad":4},
      {"kind":"rubble","at":[19.7,44.3],"tw":1.4,"th":0.85,"h":8,"pad":7},
      {"kind":"rubble","at":[10.5,26.4],"tw":1.25,"th":0.9,"h":7,"pad":7},
      {"kind":"tree","at":[7.2,4.5],"tw":2.15,"th":2.05,"h":83,"pad":16,"rot":0.27},
      {"kind":"tree","at":[11.1,2.7],"tw":2.3,"th":2.1999999999999997,"h":86,"pad":16,"rot":0.27},
      {"kind":"tree","at":[14.2,5.5],"tw":2.15,"th":2.05,"h":82,"pad":16,"rot":0.27},
      {"kind":"tree","at":[18.3,3.6],"tw":2.25,"th":2.15,"h":89,"pad":16,"rot":0.27},
      {"kind":"tree","at":[22.4,6],"tw":2.2,"th":2.1,"h":85,"pad":16,"rot":0.27},
      {"kind":"tree","at":[25.2,3.5],"tw":2.15,"th":2.05,"h":80,"pad":16,"rot":0.27},
      {"kind":"tree","at":[10.3,6.8],"tw":2.05,"th":1.9499999999999997,"h":81,"pad":16,"rot":0.27},
      {"kind":"tree","at":[20.9,1.4],"tw":2.35,"th":2.25,"h":88,"pad":16,"rot":0.27}
    ],
    spawns: []
  });

  /* ============================================================
     第一章的剧本 —— 全部用 map 字段绑在手工地图上
     ============================================================ */
  G.Story.define([

    /* ---- 庭院北门 → 纵向森林支路 ---- */
    {
      id: 'courtyard.to-forest', map: 'ch1.courtyard', trigger: 'interact', at: 'marker:森林门',
      radius: 58, interactSide: [0, 1], interactWidth: 72, hintZ: 70,
      label: '林间小路', prompt: '按 E 前往', once: false, hintStatus: '向北 · 可往返',
      cmds: [{ t: 'door', map: 'ch1.forest', from: 'marker:森林门', entryDoor: 'marker:庭院门',
        to: 'marker:庭院来向', face: [0, -1] }]
    },
    {
      id: 'forest.to-courtyard', map: 'ch1.forest', trigger: 'interact', at: 'marker:庭院门',
      radius: 58, interactSide: [0, -1], interactWidth: 72, hintZ: 70,
      label: '雨后庭院', prompt: '按 E 返回', once: false, hintStatus: '向南 · 可往返',
      cmds: [{ t: 'door', map: 'ch1.courtyard', from: 'marker:庭院门', entryDoor: 'marker:森林门',
        to: 'marker:森林来向', face: [0, 1] }]
    },
    {
      id: 'forest.bench', map: 'ch1.forest', trigger: 'interact', at: 'marker:林间长椅',
      radius: 62, label: '林间旧长椅', prompt: '按 E 查看', once: false, interactedIf: 'ch1_林间留言',
      cmds: [{ t: 'set', flag: 'ch1_林间留言', value: 1 },
        { t: 'say', text: '长椅的木缝里还存着雨水。扶手下刻着一行浅字：\n“沿土路向北走，别踏进两旁的根丛。回程看见旧灯，就是庭院。”', portrait: false }]
    },
    {
      id: 'forest.traces', map: 'ch1.forest', trigger: 'interact', at: 'marker:林中雨痕',
      radius: 46, label: '带泥的卵石', prompt: '按 E 调查', once: false, interactedIf: 'ch1_林路雨痕',
      cmds: [{ t: 'set', flag: 'ch1_林路雨痕', value: 1 },
        { t: 'say', text: '几块卵石翻出了颜色更深的一面，湿泥上留有新鲜的鞋印。\n脚印沿小路转向北面，在更密的树影下变得模糊。', portrait: false }]
    },
    {
      id: 'forest.north', map: 'ch1.forest', trigger: 'interact', at: 'marker:林路尽头',
      radius: 50, label: '北面的树影', prompt: '按 E 察看', once: false, interactedIf: 'ch1_北侧密林',
      cmds: [{ t: 'set', flag: 'ch1_北侧密林', value: 1 },
        { t: 'say', text: '小路在盘根间收窄，北面的树冠层层叠入暮色。\n眼前的根丛已经连成一片，暂时无法继续穿行。回头仍能循着湿土路找到庭院。', portrait: false }]
    },

    /* ---- 庭院支路：沿用实体门、独立落点与场景缓存 ---- */
    {
      id: 'hall.to-courtyard', map: 'ch1.hall', trigger: 'interact', at: 'marker:庭院门',
      radius: 58, interactSide: [0, 1], interactWidth: 48, hintZ: 52,
      label: '雨后庭院', prompt: '按 E 前往', once: false, hintStatus: '可往返',
      cmds: [{ t: 'door', map: 'ch1.courtyard', from: 'marker:庭院门', entryDoor: 'marker:门厅门',
        to: 'marker:门厅来向', face: [0, -1] }]
    },
    {
      id: 'courtyard.to-hall', map: 'ch1.courtyard', trigger: 'interact', at: 'marker:门厅门',
      radius: 58, interactSide: [0, -1], interactWidth: 48, hintZ: 52,
      label: '门厅', prompt: '按 E 返回', once: false, hintStatus: '可往返',
      cmds: [{ t: 'door', map: 'ch1.hall', from: 'marker:门厅门', entryDoor: 'marker:庭院门',
        to: 'marker:庭院来向', face: [0, 1] }]
    },
    {
      id: 'courtyard.well', map: 'ch1.courtyard', trigger: 'interact', at: 'marker:老石井',
      radius: 60, label: '老石井', prompt: '按 E 调查', once: false, interactedIf: 'ch1_庭院井痕',
      cmds: [{ t: 'set', flag: 'ch1_庭院井痕', value: 1 },
        { t: 'say', text: '井沿还带着雨水。绳槽里却有一道新鲜的磨痕。\n井下传来缓慢的滴水声，像是通向旧宅更深的地方。', portrait: false }]
    },
    {
      id: 'courtyard.bench', map: 'ch1.courtyard', trigger: 'interact', at: 'marker:园丁长椅',
      radius: 55, label: '园丁长椅', prompt: '按 E 查看', once: false, interactedIf: 'ch1_庭院留言',
      cmds: [{ t: 'set', flag: 'ch1_庭院留言', value: 1 },
        { t: 'say', text: '椅背内侧刻着一行小字：\n“井水退去后，别独自下楼。备用的微光放在东边园具箱里。”', portrait: false }]
    },
    {
      id: 'courtyard.supplies', map: 'ch1.courtyard', trigger: 'interact', at: { marker: '园具箱', dy: 18 },
      radius: 38, label: '园具箱', prompt: '按 E 查看', once: false, interactedIf: 'ch1_庭院箱已取',
      cmds: [{ t: 'if', cond: 'ch1_庭院箱已取',
        then: [{ t: 'say', text: '箱中只剩潮湿的麻布，备用的微光已被取走。', portrait: false }],
        else: [{ t: 'if', cond: 'ch1_瓶装萤火虫 >= 9',
          then: [{ t: 'say', text: '麻布下有一瓶萤火虫。\n同类最多携带九瓶，先用掉一瓶再来拿吧。', portrait: false }],
          else: [{ t: 'set', flag: 'ch1_庭院箱已取', value: 1 },
            { t: 'add', flag: 'ch1_瓶装萤火虫', value: 1 }, { t: 'play', sfx: 'pickup' },
            { t: 'say', text: '你从干燥的麻布下取出一瓶萤火虫。\n细小的绿光在玻璃里缓慢游动。', portrait: false }]
        }]
      }]
    },
    {
      id: 'courtyard.lamp', map: 'ch1.courtyard', trigger: 'interact', at: 'marker:庭院灯',
      radius: 50, label: '庭院灯', once: false, cond: '!ch1_庭院灯已点亮',
      itemChoices: [
        { item: 'match', consume: 1, use: '划燃火柴，点亮庭院灯。' },
        { item: 'flint', use: '用打火石重新点燃灯芯。' },
        { item: 'fire-charm', consume: 1, use: '用引火符点亮庭院灯。' }
      ],
      cmds: [{ t: 'set', flag: 'ch1_庭院灯已点亮', value: 1 }, { t: 'play', sfx: 'pickup' },
        { t: 'say', text: '灯罩挡住了风，旧灯又亮了。暖光落在湿石路上，标出了返回门廊的方向。', portrait: false }]
    },
    {
      id: 'courtyard.lamp-lit', map: 'ch1.courtyard', trigger: 'interact', at: 'marker:庭院灯',
      radius: 50, label: '庭院灯', prompt: '按 E 查看', once: false, cond: 'ch1_庭院灯已点亮',
      interactedIf: 'ch1_庭院灯已点亮', hintStatus: '已点亮',
      cmds: [{ t: 'say', text: '灯芯安静地烧着。雨已经停了，灯罩上还留着水珠。', portrait: false }]
    },

    /* ---- 门厅：开场 ---- */
    {
      id: 'hall.awake',
      map: 'ch1.hall',
      trigger: 'auto',
      cmds: [
        { t: 'flash', color: '0,0,0', dur: 1.1 },
        { t: 'log', text: '第一章 · 门厅' },
        { t: 'say', text: '……地板是凉的。' },
        { t: 'wait', sec: 0.5 },
        { t: 'say', text: '你不记得自己是怎么进来的。\n只记得那扇门在身后合上了。' },
        { t: 'shake', amt: 5 },
        { t: 'play', sfx: 'thud' },
        { t: 'say', text: '楼上传来一声闷响，像是什么很重的东西被拖过地板。' },
        { t: 'say', text: '（WASD 移动，E 交互，J 挥砍）' }
      ]
    },

    /* ---- 门厅：书桌上的钥匙 ---- */
    /* once:false —— 反复调查要有反馈，但第二次不该再给一把钥匙。
       这就是 if 分支存在的意义，也是"物品即计数 flag"这个约定的用法。 */
    {
      id: 'hall.desk',
      map: 'ch1.hall',
      trigger: 'interact',
      at: 'marker:书桌',
      radius: 58,
      label: '书桌',
      interactedIf: 'ch1_钥匙',
      prompt: '按 E 查看',
      once: false,
      cmds: [
        {
          t: 'if',
          cond: 'ch1_钥匙',
          then: [{ t: 'say', text: '桌上只剩一圈灰印，钥匙已经不在了。' }],
          else: [
            { t: 'say', text: '信纸压着一把生锈的钥匙。\n纸上是同一句话，重复了很多遍。' },
            { t: 'set', flag: 'ch1_钥匙', value: 1 },
            { t: 'play', sfx: 'pickup' },
            { t: 'say', text: '（获得：生锈的钥匙）' }
          ]
        }
      ]
    },

    /* ---- 双向场景门：首次确认道具后解锁，之后自由往返 ---- */
    {
      id: 'hall.door_already_open',
      map: 'ch1.hall',
      trigger: 'interact',
      at: 'marker:地窖门',
      radius: 58,
      interactSide: [0, -1],
      interactWidth: 48,
      label: '地窖',
      prompt: '按 E 前往',
      once: false,
      cond: 'ch1_开门次数',
      interactedIf: 'ch1_开门次数',
      hintStatus: '已解锁',
      hintZ: 52,
      cmds: [
        { t: 'door', map: 'ch1.cellar', from: 'marker:地窖门', entryDoor: 'marker:门厅门', to: 'marker:门厅来向', face: [0, 1] }
      ]
    },
    {
      id: 'hall.door_open',
      map: 'ch1.hall',
      trigger: 'interact',
      at: 'marker:地窖门',
      radius: 58,
      interactSide: [0, -1],
      interactWidth: 48,
      label: '地窖门',
      prompt: '按 E 使用道具',
      once: false,
      cond: '!ch1_开门次数',
      interactedIf: 'ch1_开门次数',
      hintStatus: '需要开锁',
      hintZ: 52,
      itemChoices: [
        { item: 'rust-key', use: '将钥匙插入锁孔，转动后打开地窖门。钥匙保留。' },
        { item: 'lockpick', consume: 1, use: '挑开锁舌。开锁器的细齿会折断，消耗一件。' },
        { item: 'prybar', use: '撬开锈蚀的锁扣。撬棍保留。' }
      ],
      cmds: [
        { t: 'set', flag: 'ch1_开门次数', value: 1 },
        { t: 'say', text: '锁扣松开了。\n你推开地窖门，下面有风，带着铁锈味。', portrait: false },
        { t: 'door', map: 'ch1.cellar', from: 'marker:地窖门', entryDoor: 'marker:门厅门', to: 'marker:门厅来向', face: [0, 1] }
      ]
    },
    {
      id: 'cellar.return-hall',
      map: 'ch1.cellar',
      trigger: 'interact',
      at: 'marker:门厅门',
      radius: 58,
      interactSide: [0, 1],
      interactWidth: 48,
      label: '门厅',
      prompt: '按 E 返回',
      once: false,
      hintStatus: '可往返',
      hintZ: 52,
      cmds: [
        // 旧版直接进入地窖的存档也可返回；不因此补写解锁标记。
        { t: 'door', map: 'ch1.hall', from: 'marker:门厅门', entryDoor: 'marker:地窖门', to: 'marker:地窖来向', face: [0, -1] }
      ]
    },

    {
      id: 'hall.tools', map: 'ch1.hall', trigger: 'interact', at: 'marker:工具箱',
      radius: 50, label: '工具箱', prompt: '按 E 查看', once: false,
      interactedIf: 'ch1_工具箱已取',
      cmds: [{ t: 'if', cond: 'ch1_工具箱已取',
        then: [{ t: 'say', text: '工具箱已经空了。' }],
        else: [
          { t: 'set', flag: 'ch1_工具箱已取', value: 1 },
          { t: 'add', flag: 'ch1_开锁器', value: 2 },
          { t: 'add', flag: 'ch1_撬棍', value: 1 },
          { t: 'play', sfx: 'pickup' },
          { t: 'say', text: '箱子里有两件细齿开锁器和一根旧铜撬棍。\n这些东西也许能对付锈蚀的锁扣。' }
        ]
      }]
    },
    {
      id: 'hall.fire-supplies', map: 'ch1.hall', trigger: 'interact', at: 'marker:引火用品箱',
      radius: 50, label: '引火用品箱', prompt: '按 E 查看', once: false,
      interactedIf: 'ch1_引火用品已取',
      cmds: [{ t: 'if', cond: 'ch1_引火用品已取',
        then: [{ t: 'say', text: '引火用品已经收进了行囊，箱子里没有别的东西。' }],
        else: [
          { t: 'set', flag: 'ch1_引火用品已取', value: 1 },
          { t: 'add', flag: 'ch1_火柴', value: 2 },
          { t: 'add', flag: 'ch1_打火石', value: 1 },
          { t: 'add', flag: 'ch1_引火符', value: 1 },
          { t: 'play', sfx: 'pickup' },
          { t: 'say', text: '你收起了火柴、打火石和一张引火符。\n书房里那盏熄灭的灯，也许还能点亮。' }
        ]
      }]
    },
    {
      // 从箱体前沿查看，避免在相邻引火用品箱前抢走 E 交互。
      id: 'hall.fireflies', map: 'ch1.hall', trigger: 'interact', at: { marker: '萤火虫匣', dy: 24 },
      radius: 32, label: '萤火虫匣', prompt: '按 E 查看', once: false,
      interactedIf: 'ch1_萤火虫已取',
      cmds: [{ t: 'if', cond: 'ch1_萤火虫已取',
        then: [{ t: 'say', text: '匣子里只剩几圈玻璃瓶压出的灰印。三瓶萤火虫已经被你取走了。' }],
        else: [{ t: 'if', cond: 'ch1_瓶装萤火虫 > 6',
          then: [{ t: 'say', text: '匣子里还有三瓶萤火虫。\n同类最多叠放九瓶，请先留出三瓶的容量，再来领取。' }],
          else: [
            { t: 'set', flag: 'ch1_萤火虫已取', value: 1 },
            { t: 'add', flag: 'ch1_瓶装萤火虫', value: 3 },
            { t: 'play', sfx: 'pickup' },
            { t: 'say', text: '你收起三瓶萤火虫。瓶里的光像轻轻闪动的呼吸。\n在背包中右键瓶子，选择“使用”，每瓶释放五只萤火虫，随身提供六十秒微光。\n同类最多叠放九瓶、占一格；萤火虫还在飞舞时不能重复使用。' }
          ]
        }]
      }]
    },
    {
      id: 'hall.lamp', map: 'ch1.hall', trigger: 'interact', at: 'marker:书房立灯',
      radius: 55, label: '书房立灯', once: false, cond: '!ch1_书房灯已点亮',
      itemChoices: [
        { item: 'match', consume: 1, use: '划燃一根火柴，点亮书房立灯。' },
        { item: 'flint', use: '用打火石敲出火星，点燃灯芯。' },
        { item: 'fire-charm', consume: 1, use: '让引火符化作微火，点亮书房立灯。' }
      ],
      cmds: [
        { t: 'set', flag: 'ch1_书房灯已点亮', value: 1 },
        { t: 'play', sfx: 'pickup' },
        { t: 'say', text: '灯芯亮了起来。暖光照亮了桌沿，也照见了纸上的灰。' }
      ]
    },
    {
      id: 'hall.lamp_lit', map: 'ch1.hall', trigger: 'interact', at: 'marker:书房立灯',
      radius: 55, label: '书房立灯', once: false, cond: 'ch1_书房灯已点亮', hintStatus: '已点亮',
      interactedIf: 'ch1_书房灯已点亮',
      cmds: [{ t: 'say', text: '书房立灯正安静地亮着，不需要再使用引火道具。' }]
    },

    /* ---- 地窖：第一次下来 ---- */
    {
      id: 'cellar.enter',
      map: 'ch1.cellar',
      trigger: 'auto',
      cmds: [
        { t: 'flash', color: '10,16,28', dur: 0.9 },
        { t: 'say', text: '比楼上冷得多。' },
        { t: 'say', text: '石壁在渗水，脚步声回来的时候\n总比你以为的慢半拍。' }
      ]
    },

    {
      id: 'cellar.bottled-flame', map: 'ch1.cellar', trigger: 'interact', at: { marker: '封火匣', dy: 18 },
      radius: 36, label: '封火匣', prompt: '按 E 查看', once: false, interactedIf: 'ch1_瓶装火焰已取',
      cmds: [{ t: 'if', cond: 'ch1_瓶装火焰已取',
        then: [{ t: 'say', text: '封火匣已空，两只琥珀瓶都已被你取走。' }],
        else: [{ t: 'if', cond: 'ch1_瓶装火焰 > 3',
          then: [{ t: 'say', text: '匣中还封着两瓶火焰。\n同类最多堆叠五瓶，请先留出两瓶的容量再领取。' }],
          else: [
            { t: 'set', flag: 'ch1_瓶装火焰已取', value: 1 },
            { t: 'add', flag: 'ch1_瓶装火焰', value: 2 },
            { t: 'play', sfx: 'pickup' },
            { t: 'say', text: '你收起两瓶封存的火焰。\n按 B 打开背包，右键瓶子并选择“使用”，消耗 1 瓶，在右侧唤出随身火球，照明持续 120 秒。\n同类最多五瓶、占一格；火球未熄灭时不能重复使用。' }
          ]
        }]
      }]
    },

    /* ---- 地窖：石柱。反复读，读数会累积到一个分支 ---- */
    {
      id: 'cellar.stele',
      map: 'ch1.cellar',
      trigger: 'interact',
      at: 'marker:石柱',
      radius: 62,
      label: '石碑',
      interactedIf: '读过石碑 > 0',
      once: false,
      cmds: [
        { t: 'add', flag: '读过石碑', value: 1 },
        {
          t: 'if',
          cond: '读过石碑 >= 3',
          then: [{ t: 'say', text: '再看下去也没有新的字了。\n你已经把它背下来了。' }],
          else: [
            { t: 'say', text: '碑面上刻着名字，一行又一行。\n最后一行是空着的。' },
            { t: 'say', text: '笔画很新。' }
          ]
        }
      ]
    },

    /* ---- 地窖：祭坛。touch 型 —— 走过去就触发，不需要按键 ---- */
    {
      id: 'cellar.altar',
      map: 'ch1.cellar',
      trigger: 'touch',
      at: { room: '祭坛' },
      radius: 52,
      cmds: [
        { t: 'say', text: '祭坛是干的，却有一股很淡的血腥味。' },
        { t: 'shake', amt: 11 },
        { t: 'flash', color: '120,20,24', dur: 0.45 },
        { t: 'say', text: '身后有人叫了你的名字。\n你回头，走廊是空的。' },
        { t: 'set', flag: 'ch1_祭坛触发', value: 1 }
      ]
    }
  ]);

  /* 第一章从门厅开始 */
  G.Map.config({ entry: 'ch1.hall' });
})(window);
