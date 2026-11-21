/* ============================================================
   map-data.js —— 第一章的手工地图 + 绑定在这些地图上的剧情

   为什么要和 story-data.js 分开：
     story-data.js 是"无尽回廊"那套随机地牢的示例剧本，用来验证剧情层本身；
     这一份才是正片 —— 地图是画出来的，所以房间名、道具位置、事件触发点
     都是确定的，剧本可以指着"书房那张桌子"说话，而不是"第 3 号房间"。

   事件用 map 字段绑图（e.map = 'ch1.hall'），不绑图的事件会在任何地图上触发，
   所以两张地图上的事件必须各写各的。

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
   ============================================================ */

(function (window) {
  'use strict';

  var G = window.G;
  if (!G.Map) return;

  /* ============================================================
     一层 · 门厅
     门厅(A) → 书房(B，桌上有钥匙) → 储藏间(C)
     南边走廊尽头是上锁的地窖门，拿到钥匙才推得开 → 地窖
     ============================================================ */
  G.Map.define('ch1.hall', {
    name: '一层 · 门厅',
    label: '进入第一章',
    floor: 1,
    seed: 1013,
    light: 0.92,
    tint: [1.02, 0.96, 0.90],     // 壁灯下的暖调
    next: 'ch1.cellar',
    healHp: 10,

    tiles: [
      '################################',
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
      出口: [28, 18],
      书房门口: [26, 14],
      储藏间门口: [5, 9],
      书桌: [25, 12],
      工具箱: [4, 11],
      引火用品箱: [6, 12],
      书房立灯: [27, 13],
      地窖门: [26, 17]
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
      { kind: 'crate', at: '工具箱', label: '工具箱' },
      { kind: 'crate', at: '引火用品箱', label: '引火用品箱' },
      { kind: 'crate', at: [5, 13], tw: 1.4, th: 1.4 },
      { kind: 'barrel', at: [7, 10], tw: .8, th: .8, h: 18 },

      // 走廊：血迹是纯装饰，不挡路
      { kind: 'blood', at: [9, 15], tw: 1.6, th: 1.6, solid: false },
      { kind: 'blood', at: [16, 10], tw: 1.2, th: 1.2, solid: false, rot: 0.6 },
      { kind: 'lamp', at: [20, 14] },

      // 地窖门：只有玩家带着钥匙实际交互过之后才推开。
      // 钥匙只给"能不能开"的资格，开门次数才是碰撞状态本身；
      // 位置卡在凹口的唯一入口上，所以它是真的挡路，而不只是好看。
      { kind: 'door', at: '地窖门', label: '地窖门', solidIf: '!ch1_开门次数' }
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
    next: 'ch1.hall',             // 原路返回：演示双向连接

    tiles: [
      '################################',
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
      出生点: [4, 2],
      出口: [28, 2],
      石门: [20, 10],
      石柱: [20, 6]
    },

    props: [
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
      { kind: 'crate', at: [12, 16] },

      // 囚室：铁栏换成矮箱 + 血迹，够读就行
      { kind: 'crate', at: [3, 12], tw: 1.2, th: 1.2 },
      { kind: 'blood', at: [5, 13], tw: 1.6, th: 1.6, solid: false },
      { kind: 'blood', at: [6, 12], tw: 1.1, th: 1.1, solid: false, rot: 1.2 },

      // 祭坛
      { kind: 'altar', at: [25, 12] },
      { kind: 'lamp', at: [23, 11] },
      { kind: 'lamp', at: [27, 13] },
      { kind: 'lamp', at: [12, 10] },
      { kind: 'lamp', at: [26, 16] }
    ],

    spawns: [
      { kind: 'shooter', at: [16, 4] },
      { kind: 'crawler', at: [10, 10] },
      { kind: 'crawler', at: [26, 15] }
    ]
  });

  /* ============================================================
     第一章的剧本 —— 全部用 map 字段绑在手工地图上
     ============================================================ */
  G.Story.define([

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

    /* ---- 已开启的门可复查，不再使用道具或累加开门次数 ---- */
    {
      id: 'hall.door_already_open',
      map: 'ch1.hall',
      trigger: 'interact',
      at: 'marker:地窖门',
      radius: 54,
      label: '地窖门',
      once: false,
      cond: 'ch1_开门次数',
      hintStatus: '已开启',
      cmds: [
        { t: 'say', text: '地窖门已经开了。下面有风，带着铁锈味。' }
      ]
    },

    /* ---- 持有道具只取得选择资格；确认之前不执行任何指令 ---- */
    {
      id: 'hall.door_open',
      map: 'ch1.hall',
      trigger: 'interact',
      at: 'marker:地窖门',
      radius: 54,
      label: '地窖门',
      once: false,
      cond: '!ch1_开门次数',
      itemChoices: [
        { item: 'rust-key', use: '将钥匙插入锁孔，转动后推开地窖门。' },
        { item: 'lockpick', consume: 1, use: '挑开锁舌。开锁器的细齿会折断，消耗一件。' },
        { item: 'prybar', use: '撬开锈蚀的锁扣，推开地窖门。' }
      ],
      cmds: [
        { t: 'set', flag: 'ch1_开门次数', value: 1 },
        { t: 'play', sfx: 'door' },
        { t: 'say', text: '锁扣松动，门往里开了一条缝。\n下面有风，带着铁锈味。' }
      ]
    },

    {
      id: 'hall.tools', map: 'ch1.hall', trigger: 'interact', at: 'marker:工具箱',
      radius: 50, label: '工具箱', prompt: '按 E 查看', once: false,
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

    /* ---- 地窖：石柱。反复读，读数会累积到一个分支 ---- */
    {
      id: 'cellar.stele',
      map: 'ch1.cellar',
      trigger: 'interact',
      at: 'marker:石柱',
      radius: 62,
      label: '石碑',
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
