/* ============================================================
   chapter1-data.js —— 第一章《逆灯》的剧本

   分工：
     map-data.js      栖灯庄园的四张图，以及门、箱子、灯这些"场景自带"的交互
     quest-data.js    阿衡、青禾两位 NPC，和他们的三件支线委托
     本文件           第一章的全部剧情：开场 → 空宅调查 → 地窖收灯 → 回城复命 → 拾遗斋
                      外加白汀城的三张图、主线委托、城里的 NPC、本章的三个结局

   这一章的骨架（旗标都以 ch1_ 开头，跨章要带走的以 残魂_ 开头）：
     序    hall.awake → hall.briefing  醒在门厅，阿衡交代来龙去脉     → ch1_序章
     一    hall / courtyard / forest 里的调查点，每处一条线索          → ch1_线索 +1
     二    cellar.altar → cellar.rite（一战）→ 陆廷舟（说服或二战）
           → cellar.rite.decide（收灯的次序）→ cellar.possess（附身）  → ch1_逆灯已收 / ch1_附身
     三    forest.north 回城 → office.report（两次抉择）               → ch1_已复命
           → antique.appraise                                         → ch1_来历已明
           → town.north-gate 出发                                     → 结局 ch1_clear

   庄园里除了开场和原有的几处调查，其余事件都挂着 ch1_序章 这道闸：
   开场的交代没听完之前，这一章的东西一件都不会冒出来。
   （白汀城要收了灯才去得了，所以城里的事件不用再挂闸。）

   ------------------------------------------------------------
   写法约定
     下面几个小函数只是省掉重复的字段，产物仍是 story-data.js 顶部说明的那种指令对象：
       N 旁白   D 文书/碑文   SYS 系统提示   T 主角心里话   Y 主角开口
       S(角色, 台词) 其他人说话   Q / R 残魂（起名之前 / 之后）
       ASK(提示, 选项, 附加字段)  主角心里的抉择
       clue(旗标)  记一条线索：置旗标，并给 ch1_线索 加一（只加一次）

   这一章用到的新指令（实现见 story.js / game.js）：
     { t:'quest', id, action:'accept'|'complete' }   剧情直接接取 / 结清委托
     { t:'spawn', tag, flag, list:[{kind, at, hp, dmg, speed, r}] }
                                                     刷一波敌人；清空时把 flag 置 1
     { t:'heal', amt | full:true }                   回血；amt 为负就是剧情伤害（最少留 1 点）
     trigger: 'when'                                 条件一成立就播，不看位置
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G || !G.Story) return;

  var PI = Math.PI;
  var TILE = G.TILE || 32;

  /* ---------------- 台词小工具 ---------------- */
  var WHO = {
    keeper: '守灯人 · 阿衡',
    gardener: '园丁 · 青禾',
    master: '陆廷舟',
    chief: '都长 · 沈鹤亭',
    antiquarian: '拾遗斋 · 岑九',
    gatekeeper: '更夫 · 老冯',
    mother: '杜婶'
  };

  function N(text) { return { t: 'say', dialogueType: 'narration', speakerId: null, text: text }; }
  function D(text) { return { t: 'say', dialogueType: 'document', speakerId: null, text: text }; }
  function SYS(text) { return { t: 'say', dialogueType: 'system', speakerId: null, text: text }; }
  function T(text) { return { t: 'say', dialogueType: 'thought', speakerId: 'wanderer', text: text }; }
  function Y(text) { return { t: 'say', dialogueType: 'speech', speakerId: 'wanderer', who: '你', text: text }; }
  function S(id, text, who) {
    return { t: 'say', dialogueType: 'speech', speakerId: id, who: who || WHO[id] || '', text: text };
  }
  /* 残魂：身份没有揭开，名字先是问号；主角给它起了"残魂"这个叫法之后改用 R */
  function Q(text) { return S('remnant', text, '？？？'); }
  function R(text) { return S('remnant', text, '残魂'); }

  function ASK(text, options, extra) {
    var cmd = { t: 'choice', dialogueType: 'thought', speakerId: 'wanderer', text: text, options: options };
    if (extra) for (var key in extra) if (Object.prototype.hasOwnProperty.call(extra, key)) cmd[key] = extra[key];
    return cmd;
  }
  function set(flag, value) { return { t: 'set', flag: flag, value: value === undefined ? 1 : value }; }
  function add(flag, value) { return { t: 'add', flag: flag, value: value === undefined ? 1 : value }; }
  function ifs(cond, then, otherwise) { return { t: 'if', cond: cond, then: then || [], else: otherwise || [] }; }
  function clue(flag) {
    return ifs('!' + flag, [set(flag), add('ch1_线索'), { t: 'play', sfx: 'coin' }]);
  }
  function quest(id, action, silent) {
    var cmd = { t: 'quest', id: id, action: action || 'accept' };
    if (silent) cmd.silent = true;
    return cmd;
  }
  /* 格坐标 → 格心的世界坐标。地图不必为每个调查点都加一个标记。 */
  function tile(tx, ty) { return { x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 }; }
  /* 这一章的闸：开场播完（ch1_序章）之前不触发 */
  function gated(def) {
    def.cond = def.cond ? 'ch1_序章 && (' + def.cond + ')' : 'ch1_序章';
    return def;
  }

  /* ============================================================
     白汀城的三张图
     栖灯庄园在城南：林路北端通到城的南门，北门外是去苇渡镇的驿道。
     门的规格照抄庭院那一对：南北城门是三格宽的铁质双扇门，店铺是单扇木门。
     ============================================================ */
  if (G.Map) {
    G.Map.define('ch1.town', {
      name: '白汀城 · 署前街',
      floor: 1,
      seed: 5107,
      light: 1.1,
      tint: [1.04, 0.99, 0.93],     // 天快亮了：比庄园的暮色暖一点
      outdoors: true,
      weather: 'after-rain',
      gate: false,
      legend: {
        g: { surface: 'grass', name: '墙根荒草' },
        w: { surface: 'puddle', name: '石板积水' }
      },
      tiles: [
        '######.########...#######.######',
        '#gg.BBBBB....gEEEEEg...CCCCC.gg#',
        '#gg.BBBBB....gEEEEEg...CCCCC.gg#',
        '#gg.BBBBB....gEEEEEg...CCCCC.gg#',
        '#g............................g#',
        '#g............................g#',
        '#...........AAAAAAAAA..........#',
        '#...........AAAAAAAAA..........#',
        '#..gg.......AAAAAAAAA.......gg.#',
        '#..gg.......AAAAAAAAA.......gg.#',
        '#...........AAAAAAAAA..........#',
        '#...........AAAAAAAAA...ww.....#',
        '#...........AAAAAAAAA...w......#',
        '#..............................#',
        '#.....ww.......................#',
        '#g...........DDDDDDD..........g#',
        '#g...........DDDDDDD..........g#',
        '#gg..........DDDDDDD.........gg#',
        '#gg..........DDDDDDD.........gg#',
        '###############...##############'
      ],
      rooms: { A: '老槐广场', B: '都署门前', C: '拾遗斋门前', D: '南门内', E: '北门内' },
      markers: {
        出生点: [16, 17.5],
        出口: [16, 19],
        南门: [16, 19],
        南门来向: [16, 17.5],
        北门: [16, 0],
        北门来向: [16, 1.5],
        都署门: [6, 0],
        都署来向: [6, 1.5],
        拾遗斋门: [25, 0],
        拾遗斋来向: [25, 1.5],
        老槐: [16, 9],
        告示: [10.5, 1],
        街灯: [8, 6.5]
      },
      props: [
        { kind: 'door', at: '南门', label: '通往南郊林路', doorway: true, solid: true, pad: 0, rot: PI,
          doorStyle: 'iron-double', tw: 3, h: 60, doorSwing: -1 },
        { kind: 'door', at: '北门', label: '北驿道', doorway: true, solid: true, pad: 0, rot: 0,
          doorStyle: 'iron-double', tw: 3, h: 60, doorSwing: 1 },
        { kind: 'door', at: '都署门', label: '都署', doorway: true, solid: true, pad: 0 },
        { kind: 'door', at: '拾遗斋门', label: '拾遗斋', doorway: true, solid: true, pad: 0 },

        // 门面沿原北墙 y=32 对齐，屋身向墙后延伸，门洞交给已有的场景门。
        { kind: 'house', at: '都署门', dy: -48, tw: 8, th: 4, h: 112,
          houseStyle: 'office', houseEntrance: true, solid: false, label: '都署正屋' },
        { kind: 'house', at: '拾遗斋门', dy: -40, tw: 7, th: 3.5, h: 102,
          houseStyle: 'antique', houseEntrance: true, solid: false, label: '拾遗斋店屋' },
        // 街边民居有完整实体占地；为街井、老槐、门前和南北主路留下通行空间。
        { kind: 'house', at: [2.5, 5], tw: 4, th: 3, h: 90, pad: 0, label: '西街瓦舍' },
        { kind: 'house', at: [2.5, 11.2], tw: 4, th: 3, h: 85, pad: 0, label: '井边民居' },
        { kind: 'house', at: [28.5, 5], tw: 4, th: 3, h: 94, pad: 0, label: '东街木作坊' },
        { kind: 'house', at: [28.5, 12], tw: 4, th: 3, h: 87, pad: 0, label: '槐南民居' },

        // 都署门面：两面署旗、一对门灯、一张告示
        { kind: 'banner', at: [4.9, 1], dy: -12.1, solid: false, label: '都署署旗' },
        { kind: 'banner', at: [7.1, 1], dy: -12.1, solid: false },
        { kind: 'banner', at: '告示', dy: -15.1, solid: false, label: '都署告示' },
        { kind: 'lamp', at: [3.6, 1.7], lit: true, tw: .75, th: .75, pad: 6, label: '都署门灯' },
        { kind: 'lamp', at: [8.4, 1.7], lit: true, tw: .75, th: .75, pad: 6, label: '都署门灯' },

        // 北门：门灯与值更的木凳。天快亮了，这一对已经熄了
        { kind: 'lamp', at: [13.6, 1.7], tw: .75, th: .75, pad: 6, label: '北门旧灯' },
        { kind: 'lamp', at: [18.4, 1.7], tw: .75, th: .75, pad: 6, label: '北门旧灯' },
        { kind: 'bench', at: [19.4, 3.3], tw: 1.4, th: .8, pad: 3, rot: PI, label: '更夫的木凳' },

        // 拾遗斋门面：收来的旧货堆到了街上
        { kind: 'planter', at: [22.6, 1.6], tw: .85, th: .85, pad: 6 },
        { kind: 'urn', at: [23.5, 1.5], tw: .8, th: .8, pad: 6, rot: .3 },
        { kind: 'lamp', at: [27.2, 1.7], lit: true, tw: .75, th: .75, pad: 6, label: '拾遗斋门灯' },
        { kind: 'crate', at: [28.3, 2.5], tw: 1, th: 1, label: '旧货箱' },
        { kind: 'books', at: [27, 2.9], tw: .7, th: .7, solid: false, rot: .25 },

        // 署前老槐：送行的小灯都从这棵树下出发
        { kind: 'tree', at: '老槐', tw: 2.2, th: 2.2, h: 72, pad: 16, label: '署前老槐' },
        { kind: 'bench', at: [12.6, 10.4], tw: 1.8, th: .8, pad: 3, label: '树下长椅' },
        { kind: 'bench', at: [19.6, 7.4], tw: 1.6, th: .8, pad: 3, rot: PI },
        { kind: 'crate', at: [10.2, 11.9], tw: 1.2, th: .8, h: 14, label: '针线摊' },
        { kind: 'sack', at: [9.2, 12.6], tw: .8, th: .8, pad: 4.5, rot: .3 },

        /* 街灯：灯署的人正一盏一盏地熄，只剩都署门前这一盏还亮着（town.streetlamp 看的就是它）。
           整条街亮着的灯一共四盏：两盏都署门灯、这一盏、拾遗斋门灯。
           光源预算：每张新图的静态光源（亮着的灯 + 室内墙上自动挂的火把）不超过现有最重的地窖（5 个），
           chapter1.test.cjs 按 G.Render3D.emitters 的个数卡着这条线。
           这张图最初十一盏全亮：同一页面里把灯全部熄掉对比，每帧渲染相差约 7–11 毫秒
           （本机无头 Edge 的粗测，只说明量级）。要加灯，先熄一盏。 */
        { kind: 'lamp', at: '街灯', lit: true, tw: .75, th: .75, pad: 6, label: '署前街灯' },
        { kind: 'lamp', at: [24, 6.5], tw: .75, th: .75, pad: 6, label: '熄了的街灯' },
        { kind: 'lamp', at: [8, 13.5], tw: .75, th: .75, pad: 6, label: '熄了的街灯' },
        { kind: 'lamp', at: [24, 13.5], tw: .75, th: .75, pad: 6, label: '熄了的街灯' },

        // 街井与收了摊的货
        { kind: 'well', at: [4, 8.5], tw: 1.5, th: 1.5, pad: 4, label: '街井' },
        { kind: 'crate', at: [3, 14.2], tw: 1.1, th: 1.1 },
        { kind: 'crate', at: [4.4, 14.9], tw: .9, th: .9, rot: .2 },
        { kind: 'sack', at: [5.3, 13.6], tw: .85, th: .85, pad: 4.5, rot: -.3 },
        { kind: 'sack', at: [2.6, 15.6], tw: .85, th: .85, pad: 4.5 },
        { kind: 'urn', at: [28.6, 14.6], tw: .85, th: .85, pad: 6 },
        { kind: 'urn', at: [29.5, 15.4], tw: .7, th: .7, h: 17, pad: 5, rot: .5 },

        // 南门：照庭院门廊的样子摆。门刚开，灯已经熄了
        { kind: 'lamp', at: [13, 17.7], tw: .75, th: .75, pad: 6, label: '南门旧灯' },
        { kind: 'lamp', at: [19, 17.7], tw: .75, th: .75, pad: 6, label: '南门旧灯' },
        { kind: 'planter', at: [11.8, 17.8], tw: .8, th: .8, pad: 6 },
        { kind: 'planter', at: [20.2, 17.8], tw: .8, th: .8, pad: 6 },

        // 墙根的树与草
        { kind: 'tree', at: [28.9, 8.9], tw: 1.7, th: 1.7, h: 60, pad: 16, rot: .3 },
        { kind: 'tree', at: [1.9, 17.2], tw: 1.6, th: 1.6, h: 58, pad: 16 },
        { kind: 'tree', at: [29.7, 17.3], tw: 1.6, th: 1.6, h: 62, pad: 16, rot: -.4 },
        { kind: 'bush', at: [1.8, 7.4], tw: 1.2, th: 1.1, h: 14, pad: 4 },
        { kind: 'bush', at: [29.8, 7.2], tw: 1.2, th: 1.1, h: 15, pad: 4, rot: .4 },
        { kind: 'bush', at: [1.9, 2.4], tw: 1.1, th: 1, h: 13, pad: 4 },
        { kind: 'bush', at: [29.9, 2.3], tw: 1.1, th: 1, h: 13, pad: 4 }
      ],
      spawns: []
    });

    G.Map.define('ch1.office', {
      name: '白汀城 · 都署',
      floor: 1,
      seed: 5113,
      light: 1.0,
      tint: [1.04, 0.98, 0.90],
      gate: false,
      tiles: [
        '####################',
        '#..................#',
        '#..BBBBBBBBBBBBBB..#',
        '#..BBBBBBBBBBBBBB..#',
        '#..BBBBBBBBBBBBBB..#',
        '#..BBBBBBBBBBBBBB..#',
        '#..................#',
        '#..AAAAAAAAAAAAAA..#',
        '#..AAAAAAAAAAAAAA..#',
        '#..AAAAAAAAAAAAAA..#',
        '#..AAAAAAAAAAAAAA..#',
        '#..................#',
        '#########.##########'
      ],
      rooms: { A: '候见处', B: '签押房' },
      markers: {
        出生点: [9, 10.5],
        出口: [9, 12],
        街门: [9, 12],
        街门来向: [9, 10.5],
        签押案: [9.5, 3],
        验灯: [12, 10.6]
      },
      props: [
        { kind: 'door', at: '街门', label: '返回署前街', doorway: true, solid: true, pad: 0, rot: PI },
        // 签押案做得窄、碰撞收到和桌面一样大（pad 5）：都长站在案后，人在案前隔着桌面就够得着说话（交谈半径 58）
        { kind: 'desk', at: '签押案', tw: 2.4, th: .7, pad: 5, label: '签押案' },
        { kind: 'shelf', at: [3, 1] },
        { kind: 'shelf', at: [5, 1] },
        { kind: 'shelf', at: [14, 1] },
        { kind: 'shelf', at: [16, 1] },
        { kind: 'banner', at: [7.5, 1], dy: -15.1, solid: false, label: '白汀城舆图' },
        { kind: 'banner', at: [11.5, 1], dy: -15.1, solid: false },
        // 亮着的灯只有两盏：签押案旁的立灯，和门口的验灯。其余照明是墙上的火把（见署前街的"光源预算"）
        { kind: 'lamp', at: [7.7, 3], lit: true, tw: .75, th: .75, pad: 6, label: '签押房的灯' },
        { kind: 'lamp', at: '验灯', lit: true, tw: .75, th: .75, pad: 6, label: '验灯' },
        { kind: 'rug', at: [9.5, 6.6], tw: 4.2, th: 2.4, solid: false, label: '签押房旧毯' },
        { kind: 'bench', at: [4.6, 10.7], tw: 1.8, th: .8, pad: 3, label: '候见长凳' },
        { kind: 'planter', at: [2, 11], tw: .85, th: .85, pad: 6 },
        { kind: 'planter', at: [17, 11], tw: .85, th: .85, pad: 6, rot: .6 },
        { kind: 'urn', at: [17, 1.6], tw: .8, th: .8, pad: 6 },
        { kind: 'books', at: [12.4, 4.3], tw: .7, th: .7, solid: false, rot: .2 },
        { kind: 'books', at: [15, 2.6], tw: .65, th: .65, solid: false, rot: -.3 }
      ],
      spawns: []
    });

    G.Map.define('ch1.antique', {
      name: '白汀城 · 拾遗斋',
      floor: 1,
      seed: 5119,
      light: 0.96,
      tint: [1.03, 0.97, 0.88],
      gate: false,
      tiles: [
        '##################',
        '#................#',
        '#..AAAAAAAAAAAA..#',
        '#..AAAAAAAAAAAA..#',
        '#..AAAAAAAAAAAA..#',
        '#................#',
        '#..BBBBBBBBBBBB..#',
        '#..BBBBBBBBBBBB..#',
        '#..BBBBBBBBBBBB..#',
        '#..BBBBBBBBBBBB..#',
        '#................#',
        '########.#########'
      ],
      rooms: { A: '柜台前', B: '货架间' },
      markers: {
        出生点: [8, 9.5],
        出口: [8, 11],
        街门: [8, 11],
        街门来向: [8, 9.5],
        柜台: [8.5, 3],
        旧灯架: [14, 7]
      },
      props: [
        { kind: 'door', at: '街门', label: '返回署前街', doorway: true, solid: true, pad: 0, rot: PI },
        { kind: 'desk', at: '柜台', tw: 3, th: .7, pad: 5, label: '柜台' },   // 同签押案：窄柜台，岑九站在后面
        { kind: 'shelf', at: [2, 1] },
        { kind: 'shelf', at: [4, 1] },
        { kind: 'shelf', at: [6, 1] },
        { kind: 'shelf', at: [11, 1] },
        { kind: 'shelf', at: [13, 1] },
        { kind: 'shelf', at: [15, 1] },
        { kind: 'banner', at: [8.5, 1], dy: -15.1, solid: false, label: '拾遗斋旧匾' },
        { kind: 'shelf', at: [3, 7], label: '旧书架' },
        { kind: 'shelf', at: '旧灯架', label: '旧灯架' },
        { kind: 'lamp', at: [5, 2.3], lit: true, tw: .75, th: .75, pad: 6, label: '柜台的灯' },
        { kind: 'lamp', at: [13, 2.4], lit: true, tw: .75, th: .75, pad: 6, label: '柜台的灯' },
        { kind: 'rug', at: [8.5, 7.2], tw: 3.4, th: 2.2, solid: false, label: '拾遗斋旧毯' },
        { kind: 'urn', at: [2, 4.6], tw: .8, th: .8, pad: 6 },
        { kind: 'urn', at: [15.5, 4.6], tw: .8, th: .8, pad: 6, rot: .4 },
        { kind: 'urn', at: [5.6, 9.7], tw: .7, th: .7, h: 17, pad: 5 },
        { kind: 'crate', at: [1.9, 9.8], tw: 1, th: 1 },
        { kind: 'crate', at: [15.2, 9.8], tw: 1, th: 1 },
        { kind: 'books', at: [10.6, 4.5], tw: .7, th: .7, solid: false, rot: .3 },
        { kind: 'books', at: [12.2, 8.7], tw: .65, th: .65, solid: false, rot: -.2 },
        { kind: 'books', at: [4.8, 5.6], tw: .65, th: .65, solid: false, rot: .15 },
        { kind: 'sack', at: [15.6, 2.7], tw: .8, th: .8, pad: 4.5, rot: .2 }
      ],
      spawns: []
    });
  }

  /* ============================================================
     收灯那一段要用到的两波敌人
     兵种还是那三种，头目用倍率捏：陆廷舟的残影是一只放大了的"浮火"。
     ============================================================ */
  var WAVE_RESIDUE = { t: 'spawn', tag: 'ch1.rite.residue', flag: 'ch1_守影已清', list: [
    { kind: 'slime', at: { room: '祭坛', dx: -150, dy: 24 } },
    { kind: 'slime', at: { room: '祭坛', dx: 20, dy: 112 } },
    { kind: 'crawler', at: { room: '祭坛', dx: 140, dy: -70 } }
  ] };
  var WAVE_MASTER = { t: 'spawn', tag: 'ch1.rite.master', flag: 'ch1_灯主已清', list: [
    { kind: 'shooter', at: { room: '祭坛', dx: 10, dy: -78 }, hp: 6, dmg: 1.5, speed: 1.15, r: 1.4 },
    { kind: 'crawler', at: { room: '祭坛', dx: -150, dy: 70 }, hp: 1.3 },
    { kind: 'crawler', at: { room: '祭坛', dx: 150, dy: 70 }, hp: 1.3 }
  ] };
  var WAVE_FOREST = { t: 'spawn', tag: 'ch1.forest.residue', flag: 'ch1_林路已清', list: [
    { kind: 'slime', at: { marker: '林路中段', dx: 0, dy: -96 } },
    { kind: 'slime', at: { marker: '林路中段', dx: 0, dy: 96 } },
    { kind: 'crawler', at: { marker: '林路中段', dx: -90, dy: 30 } },
    { kind: 'crawler', at: { marker: '林路中段', dx: 96, dy: 30 } }
  ] };

  var NAMES = '「许伯安。顾谨言。文澹。周桂枝。\n何秀莲。陈福。秦大川。来喜。\n春桃。杜小满。鲁长庚。鲁石头。」';

  G.Story.define([

    /* ==========================================================
       序 · 门厅
       ========================================================== */
    {
      id: 'hall.awake',
      map: 'ch1.hall',
      trigger: 'auto',
      cmds: [
        { t: 'flash', color: '0,0,0', dur: 1.1 },
        { t: 'log', text: '第一章 · 逆灯' },
        T('……地板是凉的。'),
        { t: 'wait', sec: 0.5 },
        T('灯灭了。\n守灯人的灯，不该自己灭。'),
        N('你记得都署的调令，记得南郊的林路，记得栖灯庄园那扇敲不应的门。\n再往后，只剩门在身后合上的那一声。'),
        { t: 'shake', amt: 5 },
        { t: 'play', sfx: 'thud' },
        N('头顶传来一声闷响，像是什么很重的东西被拖过地板。'),
        S('keeper', '醒了就别躺着。这宅子的地，凉得不对。', '苍老的声音'),
        N('门厅西南角亮着一盏旧提灯。灯后坐着个灰袍老人，腰间挂着和你一样的铜灯牌。'),
        S('keeper', '南驿灯站，阿衡。七天前往都署递急报的就是我。\n你迈过门槛，灯一灭，人就倒了。是我把你拖到灯底下的。'),
        ASK('（先说什么？）', [
          { label: '灯署，林砚。奉调令来查栖灯庄园。', cmds: [
            S('keeper', '调令上写的是「查」。\n等你往里走两步就明白了，该写的是「收」。')
          ] },
          { label: '我的灯是怎么灭的？', cmds: [
            S('keeper', '这宅子现在只认一种火，不是你我点的这一种。\n我这盏是四十年的老灯芯，才撑得住。你的，回头自己再点。')
          ] },
          { label: '宅里的人呢？', cmds: [
            S('keeper', '我要是知道，就不用往都署递那封急报了。')
          ] }
        ]),
        { t: 'call', id: 'hall.briefing' },
        SYS('（WASD 移动，E 交互，J 挥砍，Q 查看任务日志）')
      ]
    },

    /* 阿衡交代来龙去脉，主线从这里交到玩家手上。
       单独成一个事件，是因为它有两个入口：新开局由上面的开场调用；
       旧存档早就播过旧开场（hall.awake 记在 seen 里，不会重播），改由阿衡的对话选项
       「这宅子出了什么事？」调用 —— 否则那些存档永远拿不到 ch1_序章，整章都不会开始。 */
    {
      id: 'hall.briefing', once: false,
      cmds: [
        ifs('ch1_序章', [{ t: 'end' }]),
        S('keeper', '栖灯庄园，陆家。白汀城一半的灯油出自这里。\n连主带仆十三口——七天前的夜里起，没有一盏灯亮过，没有一个人应过门。'),
        S('keeper', '头一个发现的是园丁青禾，她不住宅里。她来找我，我递了报，然后在这门厅里守了七天。\n没敢往里走。里头有东西，怕灯，不怕人。'),
        S('keeper', '你腿脚好，剑也在。去查：十二个下人，一个主家，都去了哪里。\n查到了，回来告诉我一声。我好知道这盏灯是该接着守，还是该剪了。'),
        quest('ch1.main.house'),
        quest('ch1.side.traces', 'accept', true),
        set('ch1_序章')
      ]
    },

    /* ---- 门房桌：值夜簿与访客簿。本章第一处抉择：留不留名 ---- */
    gated({
      id: 'hall.duty-log', map: 'ch1.hall', trigger: 'interact', at: tile(5, 8), radius: 54,
      label: '门房桌', prompt: '按 E 查看', once: false, interactedIf: 'ch1_线索_值夜簿',
      cmds: [
        ifs('ch1_留名已定', [
          N('值夜簿停在七天前那一页。访客簿合着，笔搁回了砚边。'),
          ifs('ch1_附身 && ch1_留名 == 1', [R('你在这上面留过名字。\n下回记着：簿子比人记性好。')]),
          { t: 'end' }
        ]),
        N('桌上摊着两本簿子。上面一本是值夜簿，墨迹停在七天前。'),
        D('「十月十九。小姐周年。\n老爷吩咐：入夜后阖宅下地窖听灯，门房不留人，各处灯火一概不点。\n——陈福 记」'),
        T('阖宅。\n十二个人，一个不留，全下了地窖。'),
        clue('ch1_线索_值夜簿'),
        set('ch1_去向'),
        N('底下那本是访客簿。最后一页空着，笔搁在砚边——墨却没有干透。'),
        ASK('按灯署的规矩，守灯人入宅查事，要在主家的簿子上留名。', [
          { label: '签下「林砚」', tag: '照规矩', cmds: [
            set('ch1_留名', 1),
            N('你写下名字。\n墨一落纸就渗了进去，像是被纸喝掉了。'),
            T('……错觉。')
          ] },
          { label: '只写两个字：「过客」', tag: '留一手', cmds: [
            set('ch1_留名', 2),
            N('你提笔写了「过客」。\n墨迹慢慢洇成一团，像是纸不肯认。')
          ] },
          { label: '不留名', cmds: [
            set('ch1_留名', 0),
            T('主家都不在了。这名，留给谁看。')
          ] }
        ], { record: true, branchId: 'ch1_sign' }),
        set('ch1_留名已定')
      ]
    }),

    /* ---- 门厅书架：工钱簿，十二个名字 ---- */
    gated({
      id: 'hall.ledger', map: 'ch1.hall', trigger: 'interact', at: tile(6, 2), radius: 56,
      label: '门厅书架', prompt: '按 E 翻找', once: false, interactedIf: 'ch1_线索_工钱簿',
      cmds: [
        ifs('ch1_线索_工钱簿', [
          N('工钱簿还插在原处。十二个名字，十二枚红指印。')
        ], [
          N('架上是陆家的往来账。你抽出最厚的一本：工钱簿。'),
          D('「许伯安　管家　　顾谨言　账房\n文澹　西席　　周桂枝　乳母\n何秀莲　厨下　　陈福　门房\n秦大川　车马　　来喜　春桃　杜小满　内宅使唤\n鲁长庚　鲁石头　灯油坊」'),
          T('十二个名字。\n上月底刚发过工钱，每个名字后面都按着红指印。'),
          clue('ch1_线索_工钱簿'),
          set('ch1_知名录'),
          N('末页夹着一张花圃的订单：白菊，十三株。'),
          T('十二个人，十三株花。')
        ])
      ]
    }),

    /* ---- 走廊上的深色痕迹：不是血 ---- */
    gated({
      id: 'hall.oil-trail', map: 'ch1.hall', trigger: 'interact', at: tile(9, 15), radius: 44,
      label: '地上的深色痕迹', prompt: '按 E 调查', once: false, interactedIf: 'ch1_线索_灯油',
      cmds: [
        ifs('ch1_线索_灯油', [
          N('灯油和灰的痕迹，十几道并排着，都朝东南：地窖的方向。')
        ], [
          N('深色的痕迹从走廊一路拖向东南。你蹲下去，用指腹捻了一点。'),
          T('不是血。\n是灯油，掺了灰——烧透以后才有的那种细灰。'),
          N('痕迹不止一道。十几道并排着，全都朝着同一个方向：地窖。'),
          clue('ch1_线索_灯油')
        ])
      ]
    }),
    gated({
      id: 'hall.oil-trail-back', map: 'ch1.hall', trigger: 'interact', at: tile(16, 10), radius: 44,
      label: '另一道痕迹', prompt: '按 E 调查', once: false, interactedIf: 'ch1_见回痕',
      cmds: [
        set('ch1_见回痕'),
        N('这一道和别处不一样：是从地窖那头往回拖的。\n只有一道，很窄，到门厅中央就断了。'),
        ifs('ch1_附身', [
          R('那是烧剩的渣，自己爬上来的。\n名字烧没了，剩下的东西还记得回屋的路。')
        ], [
          T('有什么东西上来过。\n或者说——有什么东西，一直没下去。')
        ])
      ]
    }),

    /* ---- 纹章挂毯：栖灯这个名字的来历 ---- */
    gated({
      id: 'hall.crest', map: 'ch1.hall', trigger: 'interact', at: { x: 400, y: 62 }, radius: 46,
      label: '旧宅纹章挂毯', prompt: '按 E 查看', once: false, interactedIf: 'ch1_见纹章',
      cmds: [
        set('ch1_见纹章'),
        N('陆氏的家纹：一盏灯，灯下栖着一只鸟。\n绣线是新补的。只补了灯，没有补鸟。'),
        ifs('ch1_附身', [
          R('栖灯。灯在，魂才有处落脚。\n这规矩我那会儿就有了。绣成花样，倒是头一回见。')
        ])
      ]
    }),

    /* ---- 书房书桌：钥匙，和那封只有一句话的信（沿用原事件 id）。
       钥匙和信分开记：旧存档里钥匙早就拿走了，回来再看一眼，照样读得到信。 ---- */
    {
      id: 'hall.desk', map: 'ch1.hall', trigger: 'interact', at: 'marker:书桌', radius: 58,
      label: '书桌', interactedIf: 'ch1_钥匙', prompt: '按 E 查看', once: false,
      cmds: [
        ifs('ch1_钥匙', [
          N('桌上只剩一圈灰印，钥匙已经不在了。\n信纸还压在原处，同一句话一行一行排到了纸边。')
        ], [
          N('信纸压着一把生锈的钥匙。\n纸上是同一句话，重复了很多遍。'),
          set('ch1_钥匙'),
          { t: 'play', sfx: 'pickup' },
          SYS('（获得：生锈的钥匙）')
        ]),
        ifs('!ch1_线索_信纸', [
          D('「绾绾说，明天见。」\n「绾绾说，明天见。」\n「绾绾说，明天见。」'),
          clue('ch1_线索_信纸')
        ])
      ]
    },

    /* ---- 书房书架：陆廷舟的手记。末页要点亮书房立灯才读得出来 ---- */
    gated({
      id: 'hall.diary', map: 'ch1.hall', trigger: 'interact', at: tile(23, 11), radius: 54,
      label: '书房书架', prompt: '按 E 翻找', once: false, interactedIf: 'ch1_线索_手记',
      cmds: [
        ifs('ch1_线索_手记', [
          N('手记还摊在那一页：「阖宅上下，正好十二。」')
        ], [
          N('书架最上层，一摞账本后面塞着一册手记。封皮上没有字。'),
          D('「去年，十月十九。绾绾烧了三日。\n夜里她攥着我的手说：爹，明天见。\n没有明天。」'),
          D('「开春。栖灯所的碑，我擦了一遍又一遍。\n送灯的规矩我比谁都熟：刻名，留证，送灯出宅。\n规矩既能送人走，倒过来，就该能接人回。」'),
          D('「七月初三。于城中拾遗斋得残卷三页。\n卷上说，一盏灯要十二个同檐人的名字作油。\n阖宅上下，正好十二。」'),
          T('……他数过。'),
          clue('ch1_线索_手记'),
          set('ch1_知拾遗斋')
        ]),
        ifs('ch1_知收灯法', [
          N('末页那几行荧盐小字，你已经记熟了：先开途，再还名，后熄灯。')
        ], [
          ifs('ch1_书房灯已点亮', [
            N('立灯的光斜着照上纸面。末页的空白处，浮出几行用荧盐写的小字。'),
            D('「卷末另有收灯之法。恐日后反悔，录于此：\n先开途，再还名，后熄灯。次序不可乱。\n乱则灯不肯灭，另寻人烧。」'),
            T('开途，还名，熄灯。\n他知道怎么停下来。他把停下来的法子，藏在了最后一页。'),
            clue('ch1_知收灯法')
          ], [
            N('末页是空的。纸面上有细小的反光，像撒过一层盐。\n这里太暗，看不清。'),
            SYS('（书房里那盏立灯，也许还能点亮。）')
          ])
        ])
      ]
    }),

    /* ---- 塌掉的楼梯：开场那声闷响的去处 ---- */
    gated({
      id: 'hall.stairs', map: 'ch1.hall', trigger: 'interact', at: tile(14, 16), radius: 50,
      label: '塌落的梁木', prompt: '按 E 查看', once: false, interactedIf: 'ch1_见楼梯',
      cmds: [
        set('ch1_见楼梯'),
        N('通往二层的楼梯被塌下来的梁木封死了。断口上的灰是新的。'),
        ifs('ch1_附身', [
          R('上面什么也没有。你听见的是下面的回声。\n这宅子的墙是空的——灯油走的，就是墙里的管。')
        ], [
          T('拖东西的声音就是从上面来的。\n可上面，没有路能上去。')
        ])
      ]
    }),

    /* ---- 从地窖上来：阿衡在等 ---- */
    gated({
      id: 'hall.after-cellar', map: 'ch1.hall', trigger: 'when', cond: 'ch1_附身 && !ch1_出窖',
      cmds: [
        set('ch1_出窖'),
        N('门厅还是那个门厅。可你发现自己看得清每一处暗角了——不用灯。'),
        R('借你一双眼。算房钱。'),
        N('西南角，阿衡的灯晃了一下。他在等你。')
      ]
    }),

    /* ---- 向阿衡说明地窖里的事（由阿衡对话树的选项调用） ---- */
    {
      id: 'hall.keeper.report', once: false,
      cmds: [
        Y('逆灯。陆廷舟点的。阖宅十二口，名字全烧在灯里了。'),
        N('老人半天没有说话。他取出灯剪，把自己的灯芯剪短了一截——守灯人给亡人让光的礼数。'),
        S('keeper', '灯呢？'),
        ifs("ch1_收灯方式 == '正礼'", [
          Y('按正礼收的。开途，还名，熄灯。'),
          S('keeper', '好。名字还回去了，人就不算白没。')
        ], [
          Y('砸了。'),
          S('keeper', '……砸了也算收。只是那十二个名字，往后没处找了。')
        ]),
        S('keeper', '你过来。让我看看你的灯。'),
        N('你的提灯不知什么时候自己亮了。火苗是正的，只是芯子里缠着一丝灰白。'),
        S('keeper', '守灯四十年，这样的火苗我见过两回。\n孩子，你下去的时候是一个人。上来的时候，是几个？'),
        ASK('（他看出来了。）', [
          { label: '两个。', tag: '坦白', cmds: [
            set('ch1_对阿衡', '坦白'),
            S('keeper', '……肯说，就还有救。'),
            S('keeper', '照灯署的章程，被附了身的守灯人要「封灯」：缴灯，收剑，关进署底下的静室，等它自己熬干。\n我见过的那两回都是这么办的。没有一个熬得过它。'),
            R('听见了？你们自己人的章程。'),
            S('keeper', '所以听我一句：回城以后，这事只对都长一个人说。别进卷宗，别过书吏的手。\n沈鹤亭欠过守灯人的情。他会给你留一条路。'),
            S('keeper', '这个带上。老灯站封的火，压得住它一时。'),
            add('ch1_瓶装火焰'),
            set('ch1_阿衡荐言')
          ] },
          { label: '一个。火苗是让逆灯熏的。', tag: '隐瞒', cmds: [
            set('ch1_对阿衡', '隐瞒'),
            R('答得好。'),
            S('keeper', '……是吗。'),
            N('他没有再问，只是把自己的灯往你这边推了半尺。'),
            S('keeper', '那就当我老眼昏花。\n回城的路上别吹灯。它怕不怕我不知道——你得让自己，看得见自己的影子。')
          ] }
        ], { record: true, branchId: 'ch1_keeper_truth' }),
        S('keeper', '去吧，回城复命。庄园我替你守到都署来人。')
      ]
    },

    /* ==========================================================
       一 · 庭院与林路
       ========================================================== */
    {
      id: 'courtyard.well', map: 'ch1.courtyard', trigger: 'interact', at: 'marker:老石井',
      radius: 60, label: '老石井', prompt: '按 E 调查', once: false, interactedIf: 'ch1_庭院井痕',
      cmds: [
        set('ch1_庭院井痕'),
        N('井沿还带着雨水，绳槽里有一道新鲜的磨痕。\n水面比井壁上的旧水线，低了足足一人高。'),
        ifs('ch1_附身', [
          R('不是谁喝的。是漏。\n你们那位陆老爷凿穿了我头顶的石板，水就顺着缝往下走。')
        ], [
          ifs('ch1_序章', [T('七天，一口井不会干成这样。\n像是地底下有什么，把水喝走了。')])
        ]),
        ifs('ch1_序章', [clue('ch1_线索_井')])
      ]
    },

    gated({
      id: 'courtyard.flowerbed', map: 'ch1.courtyard', trigger: 'interact', at: { x: 224, y: 176 }, radius: 50,
      label: '新翻的花圃', prompt: '按 E 调查', once: false, interactedIf: 'ch1_线索_花圃',
      cmds: [
        ifs('ch1_青禾知情', [
          N('十三株白菊栽齐了。排尾那一株最矮，土是新压的。')
        ], [
          N('花圃是新翻的。十二株白菊栽成一排，根土还松。\n排尾多挖了一个坑，空着，坑沿的土已经被雨拍实了。'),
          T('订的是十三株。\n第十三个坑，是给谁留的？')
        ]),
        clue('ch1_线索_花圃')
      ]
    }),

    gated({
      id: 'courtyard.oldtree', map: 'ch1.courtyard', trigger: 'interact', at: tile(16, 8), radius: 62,
      label: '庭院老树', prompt: '按 E 查看', once: false, interactedIf: 'ch1_见身高线',
      cmds: [
        N('老树的树皮上刻着身高线，一道比一道高。\n最高的一道旁边写着：绾绾，九岁。往上再没有了。'),
        ifs('ch1_附身', [
          R('树比人记得久。\n……别看我。我只是说树。')
        ], [
          T('刀口很深。\n刻的人，舍不得让它长平。')
        ]),
        clue('ch1_见身高线')
      ]
    }),

    /* ---- 青禾的证词（由青禾对话树的选项调用） ---- */
    {
      id: 'courtyard.gardener.testimony', once: false,
      cmds: [
        S('gardener', '七天前，傍晚。我收了工具要走，许管家在廊下点人头，说夜里阖宅下地窖听灯，叫我这个不住宅里的早些回去。'),
        S('gardener', '小满追到门口，塞给我两块桂花糕。\n……第二天一早我再来，门就叫不开了。'),
        Y('你不住在宅里？'),
        S('gardener', '我家在林子东头的花圃。陆老爷雇我只管白天的园子，天黑前就得走。\n他说过一句怪话：「不同檐，不相干。」我当时没听懂。'),
        ifs('ch1_序章', [
          T('同檐。\n他要的十二个人，是同一片屋檐底下的十二个人。'),
          clue('ch1_线索_同檐')
        ]),
        ifs('ch1_线索_脚印', [
          Y('林路上有雨后的新鞋印，往北去的。是你的吗？'),
          S('gardener', '我走东边的田埂，不走林路。\n……除了我和阿衡师傅，这七天还有人来过？')
        ])
      ]
    },

    /* ---- 把宅里的事告诉青禾（由青禾对话树的选项调用） ---- */
    {
      id: 'courtyard.gardener.truth', once: false,
      cmds: [
        Y('宅里的人，不会回来了。'),
        S('gardener', '……一个都？'),
        ifs("ch1_收灯方式 == '正礼'", [
          Y('十二个。名字都在地窖的碑上。')
        ], [
          Y('十二个。都留在地窖里了。')
        ]),
        N('青禾没有哭。她低头看着自己的手，手上还沾着花圃的泥。'),
        S('gardener', '小满呢。杜小满，十六岁，爱吃桂花糕的那个。'),
        ifs("ch1_收灯方式 == '正礼'", [
          Y('我念过她的名字。她是被好好送走的。'),
          S('gardener', '……那就好。那就好。')
        ], [
          Y('她的名字……没能留下来。'),
          S('gardener', '那我记着。我一个一个记着。')
        ]),
        S('gardener', '第十三个坑，陆老爷是留给小姐的。他说等人回来，让她自己栽。\n我把它栽上吧。不为他——为那个被叫了七天、却没法答应的孩子。'),
        set('ch1_青禾知情'),
        // 先进过城、已经见过杜婶的人，回来再说这件事：不再派这份委托
        ifs('ch1_杜婶已答', [
          S('gardener', '小满的娘在城里，署前街老槐树下摆针线摊，姓杜。你若见着她……'),
          Y('见过了。'),
          S('gardener', '……那就不问你是怎么说的了。哪一句，都不好说。')
        ], [
          S('gardener', '小满的娘在城里，署前街老槐树下摆针线摊，姓杜。\n你若见着她……算了。这话谁说都不好说。你看着办吧。'),
          quest('ch1.side.mother')
        ])
      ]
    },

    {
      id: 'forest.traces', map: 'ch1.forest', trigger: 'interact', at: 'marker:林中雨痕',
      radius: 46, label: '带泥的卵石', prompt: '按 E 调查', once: false, interactedIf: 'ch1_林路雨痕',
      cmds: [
        set('ch1_林路雨痕'),
        N('几块卵石翻出了颜色更深的一面，湿泥上留有新鲜的鞋印。\n脚印沿小路转向北面，只有去的，没有回的。'),
        ifs('ch1_序章', [
          T('雨是昨夜才停的。\n这七天里，除了阿衡和园丁，还有人来过这座庄园。'),
          clue('ch1_线索_脚印')
        ])
      ]
    },

    /* ---- 林路北端：收灯之前走不出去，收灯之后通向白汀城 ---- */
    {
      id: 'forest.north', map: 'ch1.forest', trigger: 'interact', at: 'marker:林路尽头',
      radius: 50, label: '北面的树影', prompt: '按 E 察看', once: false, interactedIf: 'ch1_北侧密林',
      cmds: [
        set('ch1_北侧密林'),
        ifs('ch1_逆灯已收', [
          N('小路在盘根间收窄。再往北，树影第一次让出了一条看得见尽头的路。'),
          ASK('沿林路向北，天亮前能到白汀城。', [
            { label: '回白汀城', cmds: [
              { t: 'door', map: 'ch1.town', entryDoor: 'marker:南门', to: 'marker:南门来向', face: [0, -1] }
            ] },
            { label: '再留一会儿' }
          ])
        ], [
          N('小路在盘根间收窄，北面的树冠层层叠入暮色。\n你记得来时走的就是这条路。可每往前一步，林子就把你送回原地。'),
          ifs('ch1_序章', [T('这是送灯出宅的路。有什么东西把它闭上了。\n你的灯在门槛上灭过一回——事情不了结，这条路不认你。')])
        ])
      ]
    },

    /* ---- 回城路上：残魂第一次开口要"借手"。借与不借，是这一章留给后面的账 ---- */
    gated({
      id: 'forest.ambush', map: 'ch1.forest', trigger: 'touch', at: 'marker:林路中段', radius: 176,
      cond: 'ch1_附身 && !ch1_林路伏击',
      cmds: [
        set('ch1_林路伏击'),
        N('林路中段，歇脚处的旧灯还亮着，灯影却比来时短了一截。\n路面上的积水在动——不是风。'),
        R('逆灯灭了，可它烧剩的渣还没散干净。\n闻着你身上的味道，跟过来了。'),
        R('把右手借我一息。我替你打发。'),
        ASK('（借，还是不借？）', [
          { label: '不借。我自己有剑', tag: '守住', cmds: [
            add('残魂_抗拒'),
            R('有骨气。\n可别死——你死了，我没处搬。'),
            WAVE_FOREST,
            SYS('（击散围上来的淤影；也可以直接向北甩开它们。）')
          ] },
          { label: '……只这一次', tag: '侵蚀加深', tone: 'danger', cmds: [
            add('残魂_侵蚀'),
            N('右手自己抬了起来。五指一收——\n路面上的积水同时炸开，又同时落下，再也不动了。'),
            { t: 'shake', amt: 10 },
            { t: 'flash', color: '150,190,205', dur: 0.4 },
            R('好用。\n你也觉得好用，是不是？'),
            N('指尖那两道灰白的印子，长了一个指节。'),
            set('ch1_林路已清'),
            set('ch1_林路清场已述')
          ] }
        ], { record: true, branchId: 'ch1_borrow_hand' })
      ]
    }),
    gated({
      id: 'forest.ambush.clear', map: 'ch1.forest', trigger: 'when', cond: 'ch1_林路已清 && !ch1_林路清场已述',
      cmds: [
        set('ch1_林路清场已述'),
        R('剑使得不坏。就是慢。\n下回嫌慢了，记得我在。')
      ]
    }),

    /* ==========================================================
       二 · 地窖
       ========================================================== */
    {
      id: 'cellar.enter',
      map: 'ch1.cellar',
      trigger: 'auto',
      cmds: [
        { t: 'flash', color: '10,16,28', dur: 0.9 },
        T('比楼上冷得多。'),
        N('石壁在渗水，脚步声回来的时候\n总比你以为的慢半拍。')
      ]
    },
    /* 下到地窖：主线的第一段在这里交割。
       用 when 而不是塞进上面的 cellar.enter：那是只播一次的开场，
       旧存档里早就播过了，交割写在里面的话，那些存档的日志会永远停在第一段。 */
    gated({
      id: 'cellar.arrive', map: 'ch1.cellar', trigger: 'when', cond: '!ch1_到地窖',
      cmds: [
        N('台阶下的积灰里全是脚印。大的，小的，布鞋，草鞋。\n每一双都朝下走。没有一双朝上。'),
        set('ch1_去向'),
        set('ch1_到地窖'),
        quest('ch1.main.house', 'complete'),
        quest('ch1.main.rite')
      ]
    }),

    gated({
      id: 'cellar.cell', map: 'ch1.cellar', trigger: 'interact', at: { room: '囚室' }, radius: 52,
      label: '墙角的矮箱', prompt: '按 E 调查', once: false, interactedIf: 'ch1_线索_鞋',
      cmds: [
        ifs('ch1_线索_鞋', [
          N('十二双鞋还摆在箱脚边，鞋尖都朝着石室。')
        ], [
          N('墙角的矮箱上叠着十二件外衣。箱脚边，十二双鞋摆成一排。\n鞋尖都朝着石室。'),
          T('听灯要净足。他们是自己脱了鞋，走进去的。\n没有一个人知道，那盏灯要烧的是什么。'),
          N('最小的一双是孩子的布鞋，鞋帮上用红线绣着两个字：石头。'),
          clue('ch1_线索_鞋')
        ])
      ]
    }),

    /* ---- 石碑（沿用原事件 id）。收灯前是十二行名字加一行空白；收灯后，空白被填上了 ---- */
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
        add('读过石碑'),
        ifs('ch1_附身', [
          ifs("ch1_收灯方式 == '正礼'", [
            D('十二行名字还在，刻痕里的灰却没有了，干干净净，像一块寻常的栖灯碑。\n最后一行，不再是空的。')
          ], [
            D('碑从正中裂开，十二行名字碎成了粉，一个也认不出来。\n只有最后一行完好——那一行，不再是空的。')
          ]),
          N('多出来的那行字，笔画的走势你从没见过。'),
          R('别念。你念不对。'),
          T('笔画很新。'),
          { t: 'end' }
        ]),
        ifs('读过石碑 >= 3 && (ch1_推断_名单 || !ch1_线索_工钱簿)', [
          N('再看下去也没有新的字了。\n你已经把它背下来了。'),
          { t: 'end' }
        ]),
        D('碑是老碑，石面被擦得发亮。上面刻着名字，一行又一行：\n许伯安　顾谨言　文澹　周桂枝\n何秀莲　陈福　秦大川　来喜\n春桃　杜小满　鲁长庚　鲁石头\n最后一行是空着的。'),
        N('笔画很新。'),
        // 名录：看过工钱簿、读过完好的碑、或按正礼念过名字，才算"知道那十二个名字"
        set('ch1_知名录'),
        ifs('ch1_序章', [
          ASK('十二行名字，一行空白。', [
            { label: '对照工钱簿上的名字', cond: '!ch1_推断_名单', clueCond: 'ch1_线索_工钱簿', cmds: [
              T('一字不差。\n工钱簿上按过红指印的十二个人，全在这块碑上。'),
              N('栖灯所的碑，只刻亡人的名字。'),
              clue('ch1_推断_名单')
            ] },
            { label: '摸一摸刻痕', cmds: [
              N('刻痕里嵌着一层细灰。你捻了捻——是烧过的。\n每一行名字，都被从里面点着过。'),
              N('碑前的地上刻着一圈栖灯纹。纹路你认得，只是每一笔都是反着走的。')
            ] },
            { label: '（离开）' }
          ])
        ])
      ]
    },

    /* ---- 祭坛（沿用原事件 id）：第一次走近。留没留名，在这里第一次有了回响 ---- */
    {
      id: 'cellar.altar',
      map: 'ch1.cellar',
      trigger: 'touch',
      at: { room: '祭坛' },
      radius: 80,   // 盖住祭坛四周能按 E 的全部站位：走到能收灯的地方之前，一定先看过它
      cmds: [
        N('祭坛是干的，却有一股很淡的血腥味。'),
        N('坛上供着一盏旧铜灯。灯是亮的——火苗朝下烧，冷得发青，把灯油一点一点往上逼。'),
        ifs('ch1_序章', [T('逆灯。\n灯署的卷宗里只有两行字：见之即收，不可久视。')]),
        { t: 'shake', amt: 11 },
        { t: 'flash', color: '120,20,24', dur: 0.45 },
        ifs('ch1_留名 == 1', [
          N('身后有人叫了你的名字。「林砚。」\n你回头，走廊是空的。')
        ], [
          N('身后有人在叫一个名字。不是你的，你却差一点答应。\n你回头，走廊是空的。')
        ]),
        set('ch1_祭坛触发')
      ]
    },

    /* ---- 收灯：同一个祭坛上按状态分流的几个互斥事件。
       各自带 interactionId：标记的"已交互"按阶段分开记，进了下一阶段会重新亮起来。 ---- */
    gated({
      id: 'cellar.rite', map: 'ch1.cellar', trigger: 'interact', at: tile(25, 12), radius: 58,
      interactionId: 'cellar.rite',
      label: '祭坛上的逆灯', prompt: '按 E 收灯', once: false, hintStatus: '尚未收灯',
      cond: 'ch1_祭坛触发 && !ch1_守影在场 && !ch1_守影已清',
      cmds: [
        T('收灯礼的起手式，你做过上百回。\n这一回，灯不想被收。'),
        ASK('（动手之前，再确认一次。）', [
          { label: '开始收灯', cmds: [
            N('你把提灯搁在坛前，伸手去够那盏铜灯。\n指尖离灯罩还有一寸，四面的灯油痕同时动了。'),
            set('ch1_守影在场'),
            WAVE_RESIDUE,
            SYS('（击散围上来的淤影。）')
          ] },
          { label: '再准备一下' }
        ])
      ]
    }),
    gated({
      id: 'cellar.rite.residue', map: 'ch1.cellar', trigger: 'interact', at: tile(25, 12), radius: 58,
      interactionId: 'cellar.rite.residue',
      label: '祭坛上的逆灯', prompt: '按 E 收灯', once: false, hintStatus: '被淤影围住',
      cond: 'ch1_守影在场 && !ch1_守影已清',
      cmds: [
        N('灯油聚成的东西还围着祭坛。\n先清开它们，才腾得出手。'),
        WAVE_RESIDUE
      ]
    }),
    gated({
      id: 'cellar.rite.master', map: 'ch1.cellar', trigger: 'interact', at: tile(25, 12), radius: 58,
      interactionId: 'cellar.rite.master',
      label: '祭坛后的人影', prompt: '按 E 开口', once: false, hintStatus: '他在等你答话',
      cond: 'ch1_灯主已见 && !ch1_灯主在场 && !ch1_灯主已清',
      cmds: [{ t: 'goto', id: 'cellar.master.talk' }]
    }),
    gated({
      id: 'cellar.rite.shade', map: 'ch1.cellar', trigger: 'interact', at: tile(25, 12), radius: 58,
      interactionId: 'cellar.rite.shade',
      label: '祭坛上的逆灯', prompt: '按 E 收灯', once: false, hintStatus: '灯影未散',
      cond: 'ch1_灯主在场 && !ch1_灯主已清',
      cmds: [
        N('灯影里那团冷火还没有散。\n它不让你碰灯。'),
        WAVE_MASTER
      ]
    }),
    gated({
      id: 'cellar.rite.close', map: 'ch1.cellar', trigger: 'interact', at: tile(25, 12), radius: 58,
      interactionId: 'cellar.rite.close',
      label: '祭坛上的逆灯', prompt: '按 E 收灯', once: false, hintStatus: '可以收灯',
      cond: 'ch1_灯主已清 && !ch1_逆灯已收',
      cmds: [{ t: 'goto', id: 'cellar.rite.decide' }]
    }),
    gated({
      id: 'cellar.rite.done', map: 'ch1.cellar', trigger: 'interact', at: tile(25, 12), radius: 58,
      interactionId: 'cellar.rite.done',
      label: '空了的祭坛', prompt: '按 E 查看', once: false, hintStatus: '已收灯',
      cond: 'ch1_逆灯已收',
      cmds: [
        N('祭坛空了。铜灯的残片还摆在原处，冷得像一块河底的石头。'),
        R('别摸了。那是我住了不知多少年的地方，没什么好看的。')
      ]
    }),

    /* ---- 第一波清完：陆廷舟（或者说他剩下的那一部分）开口 ---- */
    gated({
      id: 'cellar.master', map: 'ch1.cellar', trigger: 'when', cond: 'ch1_守影已清 && !ch1_灯主已见',
      cmds: [
        set('ch1_灯主已见'),
        N('最后一团淤影散在地上，又变回一滩掺灰的灯油。'),
        N('祭坛后面，有人咳了一声。\n那里一直站着一个人。只是火苗朝下烧的时候，照不见他。'),
        S('master', '……别碰那盏灯。\n还差一个名字。只差一个。', '？？？'),
        N('他的衣襟烧没了半幅。露出来的不是皮肉，是和地上一样的东西：灯油，和灰。'),
        T('陆廷舟。\n或者说，逆灯烧剩下的那一部分。'),
        { t: 'goto', id: 'cellar.master.talk' }
      ]
    }),

    /* 问话的枢纽：问过的不再出现，问完回到这里。"身高线"那一句要先在庭院见过才问得出口 */
    {
      id: 'cellar.master.talk', once: false,
      cmds: [
        { t: 'choice', dialogueType: 'speech', speakerId: 'master', who: WHO.master,
          text: '你是守灯人。你懂规矩。\n规矩既然能送人走，倒过来，就该能接人回——你告诉我，我哪一步做错了？',
          options: [
            { label: '十二个人在哪里？', cond: '!ch1_问过十二人', cmds: [
              set('ch1_问过十二人'),
              S('master', '在灯里。'),
              S('master', '许伯安跟了我三十年。周妈把绾绾从襁褓带到九岁。石头前一晚还问我，听灯的时候能不能不脱鞋。\n我都记得。我是一个名字一个名字，亲手刻上去的。'),
              T('他说「记得」的口气，像在报一笔账。'),
              { t: 'goto', id: 'cellar.master.talk' }
            ] },
            { label: '你女儿回来了吗？', cond: '!ch1_知非其女', cmds: [
              set('ch1_知非其女'),
              S('master', '灯应了。有东西顺着灯芯往上来——我听见了。'),
              S('master', '我叫她。她不答。\n我再叫，底下答了。……不是绾绾的声音。'),
              N('他第一次把目光从灯上移开。'),
              S('master', '所以是油不够。一定是油不够。\n再添一个名字，上来的就该是她了。'),
              { t: 'goto', id: 'cellar.master.talk' }
            ] },
            { label: '老树上的身高线，只刻到九岁。', cond: '!ch1_灯主动摇', clueCond: 'ch1_见身高线', cmds: [
              set('ch1_灯主动摇'),
              S('master', '……九岁零四个月。'),
              S('master', '量的时候她踮了脚。我看见了，没有说破。'),
              N('朝下烧的火苗晃了一下。有那么一瞬，它差一点正过来。'),
              { t: 'goto', id: 'cellar.master.talk' }
            ] },
            { label: '我是来收灯的。', cmds: [{ t: 'goto', id: 'cellar.master.demand' }] },
            { label: '（先退开）' }
          ] }
      ]
    },

    /* 本章的分歧点：推回刻刀（二战）、点破那句"明天见"（免战）、或者真的刻下名字（坏结局） */
    {
      id: 'cellar.master.demand', once: false,
      cmds: [
        S('master', '收？'),
        S('master', '收了灯，这十二个名字就白烧了。绾绾就真的——'),
        N('他没有说完。他从袖子里摸出一把刻刀，刀柄朝你，递了过来。'),
        S('master', '碑上还空着一行。卷上说，归来的人要自己落名。她不肯落，是因为油不够。\n你叫什么名字，守灯人？'),
        ASK('（刻刀的柄是温的。）', [
          { label: '把刀推回去', tag: '守灯人的规矩', cmds: [
            Y('灯署的规矩只有六个字：逆灯，见之即收。'),
            S('master', '……那就别怪陆某，不讲主客之礼。'),
            N('他往后退了一步，退进了灯影里。\n再出来的已经不是人形：一团倒悬的冷火，拖着整座地窖的灯油痕，朝祭坛倒流。'),
            set('ch1_灯主在场'),
            WAVE_MASTER,
            SYS('（击溃灯影。）')
          ] },
          { label: '绾绾说的是「明天见」。不是「叫我回来」。', cond: 'ch1_灯主动摇', clueCond: 'ch1_线索_信纸', tone: 'truth', cmds: [
            N('刻刀停在了半空。'),
            S('master', '……'),
            S('master', '她说，爹，明天见。'),
            S('master', '我让她等了三百六十五个明天。\n我让十二个人，替我去等。'),
            N('朝下烧的火苗一点一点矮下去。不是灭，是累了。'),
            S('master', '收吧，守灯人。\n许伯安他们……别让他们跟我一样，留在这里。'),
            N('他把刻刀放在祭坛上，退到了碑后。\n等你再看时，那里只剩一件烧了半幅的外衣。'),
            set('ch1_灯主让路'),
            set('ch1_灯主已清'),
            { t: 'goto', id: 'cellar.rite.decide' }
          ] },
          { label: '在空行上刻下自己的名字', tag: '不可挽回', tone: 'danger', cmds: [
            N('你接过刻刀，走到碑前。\n空着的那一行，高度正好齐着你的眼睛。'),
            N('第一笔落下去的时候，你听见身后的火苗长长地吸了一口气。'),
            { t: 'ending', id: 'ch1_end_thirteenth' }
          ] }
        ], { record: true, branchId: 'ch1_blank_line' })
      ]
    },

    gated({
      id: 'cellar.master.fall', map: 'ch1.cellar', trigger: 'when',
      cond: 'ch1_灯主已清 && !ch1_灯主让路 && !ch1_灯主已倒',
      cmds: [
        set('ch1_灯主已倒'),
        N('冷火散了。灯影里滚出一把刻刀，刀柄上还缠着半截烧焦的袖口。'),
        N('没有人再拦你。祭坛上的铜灯还在烧，火苗朝下，冷得发青。'),
        { t: 'goto', id: 'cellar.rite.decide' }
      ]
    }),

    /* 收灯的次序。读过手记末页的人，正确的那一项排在最前、带"手记所载"的徽标；
       没读过的人看到的是不带徽标的三种次序，正确的夹在中间，要靠上面那句心里话去推。 */
    {
      id: 'cellar.rite.decide', once: false,
      cmds: [
        T('灯里还烧着十二个名字。\n火一灭，名字去哪儿？门不开，名字又往哪儿走？'),
        ASK('（按什么次序收？）', [
          { label: '先开途，再还名，后熄灯', cond: 'ch1_知收灯法', tag: '手记所载', tone: 'truth',
            cmds: [{ t: 'goto', id: 'cellar.rite.proper' }] },
          { label: '先还名，再开途，后熄灯', cmds: [
            N('你念出第一个名字。火苗一跳——名字出来了，却没有路可走，又一头撞回了灯里。'),
            { t: 'goto', id: 'cellar.rite.backlash' }
          ] },
          { label: '先开途，再还名，后熄灯', cond: '!ch1_知收灯法',
            cmds: [{ t: 'goto', id: 'cellar.rite.proper' }] },
          { label: '先熄灯，再还名，后开途', cmds: [
            N('你去捏灯芯。火苗在你指间缩成一点，随即从十二处同时炸开。'),
            { t: 'goto', id: 'cellar.rite.backlash' }
          ] },
          { label: '不讲次序了。砸了它', tag: '名字会一并毁掉', tone: 'danger',
            cmds: [{ t: 'goto', id: 'cellar.rite.smash' }] },
          { label: '（再想想）' }
        ], { record: true, branchId: 'ch1_rite_method' })
      ]
    },
    {
      id: 'cellar.rite.backlash', once: false,
      cmds: [
        { t: 'shake', amt: 12 },
        { t: 'flash', color: '120,180,200', dur: 0.4 },
        { t: 'play', sfx: 'hurt' },
        { t: 'heal', amt: -18 },
        N('冷火顺着你的手臂爬上来，一直爬到肩膀才退。'),
        T('次序错了。\n灯不肯灭，反倒在找下一个能烧的名字。'),
        add('ch1_收灯失误'),
        { t: 'goto', id: 'cellar.rite.decide' }
      ]
    },
    {
      id: 'cellar.rite.proper', once: false,
      cmds: [
        N('你先回到梯口，把地窖的门推到最开，让楼上的夜气灌下来。\n「开途。」'),
        N('再走到碑前，一行一行念过去。'),
        // 没读过碑的人，在这里也算读过了：还名本来就得照着碑念。
        ifs('!读过石碑', [add('读过石碑')]),
        set('ch1_知名录'),
        D(NAMES),
        N('每念一个名字，祭坛上的火苗就矮一分。\n念到「鲁石头」，你听见很轻的一声，像是谁终于把鞋穿上了。'),
        N('「还名。」'),
        N('最后，你用两指捏住了灯芯。\n「熄——」'),
        set('ch1_收灯方式', '正礼'),
        { t: 'goto', id: 'cellar.possess' }
      ]
    },
    {
      id: 'cellar.rite.smash', once: false,
      cmds: [
        N('你拔出短剑，一剑劈在灯罩上。'),
        { t: 'shake', amt: 14 },
        { t: 'flash', color: '200,230,255', dur: 0.35 },
        { t: 'play', sfx: 'crit' },
        N('铜灯裂成两半。冷火没有灭，而是泼了出去，沿着地上的灯油痕烧了整整一圈。'),
        N('石室那边，传来十二声极轻的裂响。'),
        T('碑上的名字——'),
        set('ch1_收灯方式', '砸灯'),
        { t: 'goto', id: 'cellar.possess' }
      ]
    },

    /* ---- 附身。三次抉择里，前两次只记账（侵蚀 / 抗拒），最后一次松手就是坏结局 ---- */
    {
      id: 'cellar.possess', once: false,
      cmds: [
        N('火灭的一瞬，你看清了灯油底下沉着的东西。\n不是孩子的遗物。是一截比这座宅子老得多的灯芯，黑得像一小段烧过的骨头。'),
        N('灯罩内壁上刻着字。不是陆廷舟的笔迹，不是本朝的字，也不是前朝的。'),
        { t: 'shake', amt: 9 },
        { t: 'flash', color: '8,10,16', dur: 0.6 },
        { t: 'play', sfx: 'whisper' },
        Q('——总算。'),
        N('声音不是从耳朵进来的。'),
        Q('十二个名字烧了七天，烧掉的是压着我的封。\n那个当爹的想往上接一个人，够着的却是我。可惜他备下的壳子太小，装不下。'),
        Q('你就不一样了。\n提灯的手，守灯的身子。再合用不过。'),
        N('有什么东西顺着你捏过灯芯的两根手指，往上爬。\n冷的。不急的。'),
        { t: 'heal', amt: -12 },
        ASK('（它在往里走。）', [
          { label: '咬破舌尖，默念收灯诀', tag: '抗拒', cmds: [
            add('残魂_抗拒'),
            N('血腥味让你清醒了一息。那东西停在了手肘。')
          ] },
          { label: '先听听它要什么', tag: '侵蚀加深', cmds: [
            add('残魂_侵蚀'),
            N('你只松了一口气的工夫，它就又进了一尺。')
          ] }
        ], { record: true, branchId: 'ch1_possess_first' }),
        Q('你叫什么名字？'),
        ifs('ch1_留名 == 1', [
          Q('……不必说了。你在楼上的簿子里写过。\n林砚。磨墨的石头。好名字，经用。'),
          add('残魂_侵蚀')
        ], [
          ifs('ch1_留名 == 2', [Q('簿子上那两个字是假的。聪明——只聪明了一半。')]),
          ASK('（守灯人的规矩：不问名，不答名。）', [
            { label: '不答', tag: '抗拒', cmds: [
              add('残魂_抗拒'),
              Q('规矩倒是没丢。\n不要紧。名字这种东西，我有的是工夫等。')
            ] },
            { label: '林砚。', tag: '侵蚀加深', cmds: [
              add('残魂_侵蚀'),
              Q('林砚。\n……我记下了。')
            ] }
          ], { record: true, branchId: 'ch1_possess_name' })
        ]),
        N('它到了肩膀。\n你的右手自己抬了起来，摸了摸你的脸——像裁缝在量一件衣裳。'),
        ASK('（右手已经不是你的了。）', [
          { label: '用左手抓起提灯，按在自己胸口', tag: '守住', cmds: [
            add('残魂_抗拒'),
            N('提灯是灭的。可它毕竟是一盏守灯人的灯。\n那东西像被烫了一下，停住了。')
          ] },
          { label: '……太累了。让它来吧', tag: '不可挽回', tone: 'danger', cmds: [
            N('你松开了手。\n很轻，像放下一盏提了太久的灯。'),
            { t: 'ending', id: 'ch1_end_vessel' }
          ] }
        ], { record: true, branchId: 'ch1_possess_last' }),
        Q('……行。'),
        Q('你不肯给，我眼下也拿不动。封烧没了，我只剩这么一口气，离了你这副身子就散。'),
        Q('所以听好，小守灯的：你活着，我住着。你死了，我搬不走，只能跟着灭。\n这笔账对你我都不划算——可它偏偏就是这么一笔账。'),
        Y('你是什么东西。'),
        Q('问得好。等你找到一个还认得那行字的人，替我也问一句。\n睡得太久，有些事，我自己也得想一想。'),
        Y('我会把你赶出去。'),
        Q('你尽管试。\n在那之前，这副身子——我要定了。不急。我最不缺的就是耐心。'),
        N('右手的知觉回来了。指尖多了两道灰白的印子，像被冷火烫过。'),
        set('ch1_附身'),
        set('ch1_逆灯已收'),
        { t: 'goto', id: 'cellar.aftermath' }
      ]
    },

    {
      id: 'cellar.aftermath', once: false,
      cmds: [
        N('地窖安静下来。朝下烧了七天的火没了，石壁也不再渗水。'),
        ifs('ch1_灯主让路', [
          N('祭坛后面，那件烧了半幅的外衣叠得整整齐齐，像是有人临走前自己叠的。')
        ], [
          N('祭坛后面空了。灰和灯油混在一起，分不出哪些是他。')
        ]),
        N('石室那边有一点光。你走过去。'),
        add('读过石碑'),
        ifs("ch1_收灯方式 == '正礼'", [
          D('十二行名字还在，刻痕里的灰却没有了，干干净净，像一块寻常的栖灯碑。\n最后一行，不再是空的。')
        ], [
          D('碑从正中裂开，十二行名字碎成了粉，一个也认不出来。\n只有最后一行完好——那一行，不再是空的。')
        ]),
        N('多出来的那行字，笔画的走势你从没见过。和灯罩内壁上的，是同一种。'),
        T('归来的人，要自己落名。\n——落名的，不是陆绾。'),
        Q('别念。你念不对。'),
        N('你撕下调令的背面，就着灯灰，把那一行拓了下来。'),
        set('ch1_拓片'),
        { t: 'play', sfx: 'pickup' },
        SYS('（线索已记下：碑上末行的拓片）'),
        Q('拓它做什么？'),
        Y('找人认。'),
        Q('……随你。那几个字别人怎么念，我倒也想听听。'),
        Q('顺便——你这身伤，我替你捂上了。别谢。我住的地方，不许漏风。'),
        { t: 'heal', full: true },
        { t: 'play', sfx: 'heal' },
        T('残魂。\n灯署的卷宗里，管这种东西叫残魂。'),
        R('残魂？……呵。随你叫。'),
        quest('ch1.main.rite', 'complete'),
        quest('ch1.main.report'),
        T('调令上要的「查明」，查明了。剩下的，得回城去说。\n——如果它肯让你把话说完的话。')
      ]
    },

    /* ==========================================================
       三 · 白汀城
       ========================================================== */
    {
      id: 'town.arrive', map: 'ch1.town', trigger: 'auto',
      cmds: [
        { t: 'flash', color: '255,236,200', dur: 0.8 },
        N('回城的路，你走了大半夜。\n白汀城的南门刚开，守门的更夫还在打哈欠。'),
        N('署前街的石板是湿的。灯署的人正踩着梯子，一盏一盏熄掉街灯。'),
        R('这么多灯。\n……你们还在用灯送人。倒是没断。'),
        T('先去都署复命。\n然后，找一个认得老字的人。'),
        set('ch1_到城')
      ]
    },

    /* ---- 城里的门 ---- */
    {
      id: 'town.to-office', map: 'ch1.town', trigger: 'interact', at: 'marker:都署门',
      radius: 58, interactSide: [0, 1], interactWidth: 48, hintZ: 52,
      label: '都署', prompt: '按 E 进入', once: false, hintStatus: '可往返',
      cmds: [{ t: 'door', map: 'ch1.office', from: 'marker:都署门', entryDoor: 'marker:街门',
        to: 'marker:街门来向', face: [0, -1] }]
    },
    {
      id: 'office.to-town', map: 'ch1.office', trigger: 'interact', at: 'marker:街门',
      radius: 58, interactSide: [0, -1], interactWidth: 48, hintZ: 52,
      label: '署前街', prompt: '按 E 返回', once: false, hintStatus: '可往返',
      cmds: [{ t: 'door', map: 'ch1.town', from: 'marker:街门', entryDoor: 'marker:都署门',
        to: 'marker:都署来向', face: [0, 1] }]
    },
    {
      id: 'town.to-antique', map: 'ch1.town', trigger: 'interact', at: 'marker:拾遗斋门',
      radius: 58, interactSide: [0, 1], interactWidth: 48, hintZ: 52,
      label: '拾遗斋', prompt: '按 E 进入', once: false, hintStatus: '可往返',
      cmds: [{ t: 'door', map: 'ch1.antique', from: 'marker:拾遗斋门', entryDoor: 'marker:街门',
        to: 'marker:街门来向', face: [0, -1] }]
    },
    {
      id: 'antique.to-town', map: 'ch1.antique', trigger: 'interact', at: 'marker:街门',
      radius: 58, interactSide: [0, -1], interactWidth: 48, hintZ: 52,
      label: '署前街', prompt: '按 E 返回', once: false, hintStatus: '可往返',
      cmds: [{ t: 'door', map: 'ch1.town', from: 'marker:街门', entryDoor: 'marker:拾遗斋门',
        to: 'marker:拾遗斋来向', face: [0, 1] }]
    },
    {
      id: 'town.south-gate', map: 'ch1.town', trigger: 'interact', at: 'marker:南门',
      radius: 58, interactSide: [0, -1], interactWidth: 72, hintZ: 70,
      label: '南郊林路', prompt: '按 E 出城', once: false, hintStatus: '通往栖灯庄园',
      cmds: [
        ASK('出南门沿林路往南，就是栖灯庄园。', [
          { label: '回栖灯庄园', cmds: [
            { t: 'door', map: 'ch1.forest', from: 'marker:南门', to: 'marker:林路尽头', face: [0, 1] }
          ] },
          { label: '留在城里' }
        ])
      ]
    },

    /* ---- 北门：本章的出口 ---- */
    {
      id: 'town.north-gate', map: 'ch1.town', trigger: 'interact', at: 'marker:北门',
      radius: 58, interactSide: [0, 1], interactWidth: 72, hintZ: 70,
      label: '北驿道', prompt: '按 E 查看', once: false,
      cmds: [
        ifs('!ch1_已复命', [
          N('北驿道的门还落着闩。'),
          T('差事没交，哪儿也去不了。\n先去都署。'),
          { t: 'end' }
        ]),
        ifs('!ch1_来历已明', [
          N('北驿道的门还落着闩。门外是去苇渡镇的路。'),
          T('去哪里，找谁，眼下都还不知道。\n先去拾遗斋。'),
          { t: 'end' }
        ]),
        N('北驿道的门闩抬起来了。晨雾从门缝里漫进来，带着很远的水汽。'),
        ASK('北驿道通往苇渡镇，三日路程。\n出了这道门，白汀城的事就留在身后了。', [
          { label: '出发', cmds: [{ t: 'goto', id: 'town.depart' }] },
          { label: '再留一会儿' }
        ])
      ]
    },
    {
      id: 'town.depart', once: false,
      cmds: [
        ifs("ch1_对都长 == '坦白'", [
          N('你怀里揣着两张纸：一张不落事由的外勤条，一封岑九的荐信。')
        ], [
          N('你怀里揣着岑九的荐信。销假的事，你没有去。')
        ]),
        R('三天路。够我把你这副身子的脾气摸熟了。'),
        Y('也够我想明白，怎么把你请出去。'),
        R('那就看谁先。'),
        N('你提起灯。火苗是正的，芯子里那一丝灰白，比昨夜又长了一点。'),
        set('ch1_出发'),
        quest('ch1.main.north', 'complete', true),
        ifs("ch1_对都长 == '坦白'", [
          { t: 'ending', id: 'ch1_clear', epilogue: [
            '栖灯庄园的逆灯收了。十二个名字，有的留在碑上，有的留在卷宗里，有的只留在一个母亲的嘴边。',
            '你带回白汀城的，除了一纸复命，还有一个住进身体里的声音。它说这副身子它要定了；它又说，不急。',
            '都长没有摇那只铃。他给了你一张不落事由的外勤条，和一句话：弄不出来，别回白汀。',
            '北驿道通往苇渡镇，三日路程。那里有一块沉过水的碑，和一个认得烛文的拓碑人。',
            '——第一章 完。'
          ] }
        ], [
          { t: 'ending', id: 'ch1_clear', epilogue: [
            '栖灯庄园的逆灯收了。十二个名字，有的留在碑上，有的留在卷宗里，有的只留在一个母亲的嘴边。',
            '你带回白汀城的，除了一纸复命，还有一个住进身体里的声音。它说这副身子它要定了；它又说，不急。',
            '都长没有追问。他只是说：歇好了，亲自来销假。你没有去。',
            '北驿道通往苇渡镇，三日路程。那里有一块沉过水的碑，和一个认得烛文的拓碑人。',
            '——第一章 完。'
          ] }
        ])
      ]
    },

    /* ---- 街上的几处闲笔。告示会跟着"照实 / 封卷"的抉择换内容 ---- */
    {
      id: 'town.notice', map: 'ch1.town', trigger: 'interact', at: { x: 352, y: 62 }, radius: 44,
      label: '都署告示', prompt: '按 E 查看', once: false,
      cmds: [
        ifs("ch1_告示 == '照实'", [
          D('「都署告示：南郊栖灯庄园出逆灯案，亡十二人，名录附后。\n今夜举城熄灯一刻。陆氏灯油由灯署代售，价照旧。」'),
          N('名录底下已经有人供了一小碟桂花糕。')
        ], [
          ifs("ch1_告示 == '封卷'", [
            D('「都署告示：南郊栖灯庄园走水，阖宅迁居，闲人勿近。\n陆氏灯油由灯署代售，价照旧。」'),
            R('走水。迁居。\n你们活人写字，比我那会儿客气多了。')
          ], [
            N('告示牌上贴着隔年的灯油价目，墨都淡了。')
          ])
        ])
      ]
    },
    {
      id: 'town.oldtree', map: 'ch1.town', trigger: 'interact', at: 'marker:老槐', radius: 62,
      label: '署前老槐', prompt: '按 E 查看', once: false,
      cmds: [
        N('老槐的枝杈上系满了细麻绳。每一根底下，都曾挂过一盏送行的小灯。'),
        R('刻名，留证，送灯出宅。\n……一步都没改。是该夸你们守规矩，还是该笑你们不长进？')
      ]
    },
    {
      id: 'town.streetlamp', map: 'ch1.town', trigger: 'interact', at: 'marker:街灯', radius: 46,
      label: '署前街灯', prompt: '按 E 查看', once: false,
      cmds: [
        N('街灯的油盏里浮着一层松脂。火苗很稳，照得见十步外的石板缝。'),
        R('灯油里掺松脂，是我那会儿的方子。\n……原来传下来了。')
      ]
    },

    /* ---- 杜婶（由她的对话树调用）。三种回答，没有哪一种是对的 ---- */
    {
      id: 'town.mother.answer', once: false,
      cmds: [
        ifs('ch1_知名录', [
          T('（杜小满。名录上的第十个名字。）')
        ], [
          T('（栖灯庄园的丫鬟。十二个人里的一个。）')
        ]),
        ASK('（她在等你开口。）', [
          { label: '她不在了。七天前的夜里，和宅里其他人一起', tag: '实情', cmds: [
            set('ch1_对杜婶', '实情'),
            N('杜婶手里的针线笸箩翻在了地上。'),
            ifs("ch1_收灯方式 == '正礼'", [
              Y('我在碑前念过她的名字。她走的时候有灯，有名字，有人送。'),
              S('mother', '……有人送就好。有人送就好。')
            ], [
              Y('我没能把她的名字带回来。对不住。'),
              S('mother', '名字我有。我给她起的，我记得。')
            ]),
            S('mother', '差爷，她爱吃桂花糕。你若再去那边……'),
            N('她没有说完。'),
            ifs("ch1_告示 == '封卷'", [
              T('都长要的是「走水，阖宅迁居」。\n你刚才说的每一个字，都不在卷宗里。'),
              set('ch1_违令')
            ])
          ] },
          { label: '庄园出了事。都署会给个说法，你再等一等', tag: '半句', cmds: [
            set('ch1_对杜婶', '半句'),
            S('mother', '出了事……什么事？差爷，是什么事？'),
            N('你没有再答。她攥着你的袖子，攥了很久才松开。')
          ] },
          { label: '没见着她。兴许是主家迁居，走得急', tag: '谎话', cmds: [
            set('ch1_对杜婶', '谎话'),
            S('mother', '迁居……也不捎个信。这孩子。'),
            N('她笑了一下，重新坐回摊子后面，朝南门的方向望着。'),
            S('mother', '那我再等等。她说过的，忙完这一阵就回来——\n「娘，明天见。」'),
            R('……你们活人，也爱说这一句。')
          ] }
        ], { record: true, branchId: 'ch1_mother' }),
        set('ch1_杜婶已答'),
        quest('ch1.side.mother', 'complete')
      ]
    },

    /* ---- 都署：复命（由都长的对话树调用）。两次抉择：案子怎么往外说；自己的事说不说 ---- */
    {
      id: 'office.report', once: false,
      cmds: [
        Y('栖灯庄园，逆灯案。主家陆廷舟为召回亡女，以阖宅十二人之名点灯。十二人无一生还。逆灯已收。'),
        N('沈鹤亭把凉茶放下，很久没有再端起来。'),
        S('chief', '十二个。……名录。'),
        ifs('ch1_知名录', [
          Y('许伯安，顾谨言，文澹，周桂枝，何秀莲，陈福，秦大川，来喜，春桃，杜小满，鲁长庚，鲁石头。'),
          N('他提笔，一个一个记下。记到「鲁石头，十三岁」，笔尖在纸上停了很久。')
        ], [
          Y('名字……碑毁了。我没能带回来。'),
          S('chief', '工钱簿总还在。我让人去抄。\n十二个人，不能连名字都没有。')
        ]),
        S('chief', '陆廷舟呢？'),
        ifs('ch1_灯主让路', [
          Y('最后是他自己让开的。'),
          S('chief', '……让开了。晚了一年，到底是让开了。')
        ], [
          Y('烧在自己的灯里了。'),
          S('chief', '他给灯署送了十几年的灯油。\n没想到最后一盏，是这么点的。')
        ]),
        ifs('ch1_线索_脚印', [
          Y('还有一事。林路上有雨后的新鞋印，只往北，不见回。不是阿衡，也不是园丁。'),
          S('chief', '第三个人。……记下了，另查。')
        ]),
        S('chief', '林砚，这桩案子怎么往外说，我想了一夜。'),
        S('chief', '照实贴告示，「逆灯」两个字明天就传遍全城。城里每十户有三户刚送过人——\n你猜有多少人会去打听，灯是怎么倒着点的？'),
        S('chief', '我的意思：对外只说走水，阖宅迁居。十二户的抚恤，都署暗里发。卷宗封存，等这阵风过去。'),
        ASK('（他在等你点头。）', [
          { label: '十二个名字，不该是一句「迁居」', tag: '照实', cmds: [
            set('ch1_告示', '照实'),
            S('chief', '……你们守灯人，总是这一句。'),
            S('chief', '好。名录贴出去，举城熄灯一刻。\n「怎么点的」一个字不许写——这一条，你得依我。')
          ] },
          { label: '听都长的', tag: '封卷', cmds: [
            set('ch1_告示', '封卷'),
            S('chief', '委屈那十二户了。\n这笔账记在我头上，不记在你头上。')
          ] }
        ], { record: true, branchId: 'ch1_seal' }),
        N('他终于端起了那杯凉茶，又放下。'),
        S('chief', '还有一件。你进门的时候，门口那盏验灯矮了一分。\n它从不为活人矮。'),
        R('……有意思。这个人，比那老头还难缠。'),
        ASK('（说，还是不说？）', [
          { label: '地窖里有东西跟我上来了。在我身上', tag: '坦白', cmds: [
            set('ch1_对都长', '坦白'),
            N('沈鹤亭没有后退。他只是把签押案上的铜铃往自己手边挪了一寸——又挪了回去。'),
            S('chief', '照章程，我现在该摇这个铃。\n静室就在这间屋子底下。进去的守灯人，我任上送过一个。没有接出来。'),
            S('chief', '所以我不摇。'),
            S('chief', '我给你写一张「外勤查访」的条子，不落事由，不限归期。\n你去把它弄出来。弄不出来——别回白汀。别让我有摇铃的那一天。'),
            ifs('ch1_阿衡荐言', [S('chief', '是阿衡教你只对我一个人说的吧。……那老东西。')]),
            set('ch1_外勤条')
          ] },
          { label: '逆灯熏的。歇两天就好', tag: '隐瞒', cmds: [
            set('ch1_对都长', '隐瞒'),
            S('chief', '……是吗。'),
            N('他看了你很久，久到你以为他要去摇案上的铜铃。'),
            S('chief', '那就歇两天。歇好了来销假——亲自来。别让人代。'),
            R('他知道。他只是给你留了面子。\n——也给他自己，留了个「不知道」的由头。')
          ] }
        ], { record: true, branchId: 'ch1_chief_truth' }),
        S('chief', '你拓回来的那行字，署里没人认得。\n城里只有一个人敢说认得老字：署前街东头，拾遗斋，岑九。'),
        ifs('ch1_知拾遗斋', [
          Y('陆廷舟的残卷，也是从那里买的。'),
          S('chief', '那你更该去。问清楚——他卖出去的，到底是什么。')
        ]),
        set('ch1_已复命'),
        quest('ch1.main.report', 'complete'),
        quest('ch1.side.traces', 'complete'),
        quest('ch1.main.origin')
      ]
    },
    {
      id: 'office.checklamp', map: 'ch1.office', trigger: 'interact', at: 'marker:验灯', radius: 44,
      label: '验灯', prompt: '按 E 查看', once: false,
      cmds: [
        N('门口这盏灯叫「验灯」，灯油里掺了只有灯署才知道的东西。\n你走近，火苗矮了一分。'),
        R('它认得我。\n……不。它认得的是我这一类。看来这些年，你们没少遇上。')
      ]
    },

    /* ---- 拾遗斋：认字（由岑九的对话树调用）。读过手记的人，可以选怎么提那三页残卷 ---- */
    {
      id: 'antique.appraise', once: false,
      cmds: [
        N('你把拓片摊在柜台上。岑九戴上水晶片，只看了一眼，就去把店门的闩落下了。'),
        S('antiquarian', '这东西哪来的？'),
        Y('栖灯庄园的地窖。一块碑的最后一行。'),
        S('antiquarian', '……陆老爷家的那块。'),
        ifs('ch1_知拾遗斋', [
          ASK('（陆廷舟的手记里，写着这间铺子的名字。）', [
            { label: '逆灯的残卷是你卖给他的。十二条人命', tag: '问罪', cmds: [
              set('ch1_对岑', '问罪'),
              N('岑九摘了水晶片，用袖口擦了很久。'),
              S('antiquarian', '……是我卖的。三页纸，二两银子。我当它是前人编的志怪。'),
              S('antiquarian', '卷不是我收来的，是有人寄卖。留的住址是假的，钱到今天也没人来取。\n我要早知道有人会拿它当真——'),
              S('antiquarian', '你要拿我见官，我跟你走。走之前，先让我把这行字替你认完。')
            ] },
            { label: '那三页残卷，我不是来问罪的。我要知道它是哪来的', tag: '体谅', cmds: [
              set('ch1_对岑', '体谅'),
              S('antiquarian', '……寄卖的。留的住址是假的，钱至今没人来取。'),
              S('antiquarian', '陆老爷来的那天，在这柜台前站了两个时辰，只问一句话：「上面写的，是真的吗？」\n我说：志怪罢了。'),
              S('antiquarian', '这一句，我欠着十二条命。你既不问罪，我便把知道的都给你。')
            ] }
          ], { record: true, branchId: 'ch1_dealer' })
        ]),
        S('antiquarian', '这是烛文。比本朝老，比前朝老，比白汀有城还老。\n我这辈子只在三样东西上见过：灯座底，油罐底，还有苇渡镇一块沉在水里的碑。'),
        S('antiquarian', '整行我认不全。只认得头两个字——'),
        D('「司　烛」'),
        S('antiquarian', '司烛。老话里管灯火的官。\n传说最早的一位司烛定下了送灯的规矩：刻名，留证，送灯出宅。也传说，倒着点灯的法子，同样出自他手。'),
        T('它没有出声。\n从地窖上来到现在，这是它头一回，一个字都不说。'),
        S('antiquarian', '后面的字是一个名字。我念不出，也不敢乱念。'),
        Y('这种东西，要怎么从它不该待的地方……请出去？'),
        N('岑九抬起眼，看了看你的右手，又看了看你的影子。'),
        S('antiquarian', '客人，我是卖旧货的，不是驱邪的。'),
        S('antiquarian', '但我有个老朋友，苇渡镇的邬柏年。拓了一辈子碑，那块沉水碑就是他捞上来的。\n烛文他认得比我全。司烛的事，世上要是还有人知道该怎么了结，就是他。'),
        S('antiquarian', '我写封信，你带着。出北门走北驿道，三天，见着芦苇荡就到了。'),
        ifs("ch1_对岑 == '问罪'", [
          S('antiquarian', '信封上我不落名字。他见了这行拓片，自然知道是谁叫你去的。')
        ], [
          ifs("ch1_对岑 == '体谅'", [
            S('antiquarian', '这个也带上。夜路用得着——算我还陆家的债。')
          ], [
            S('antiquarian', '这个也带上。北驿道夜里起雾，用得着。')
          ]),
          add('ch1_瓶装萤火虫', 2)
        ]),
        set('ch1_荐信'),
        set('ch1_来历已明'),
        { t: 'play', sfx: 'pickup' },
        SYS('（已收好：岑九的荐信）'),
        quest('ch1.main.origin', 'complete'),
        quest('ch1.main.north'),
        R('司烛。'),
        R('……这两个字，我有很久没听人念过了。'),
        Y('是你的官名？'),
        R('是。也可能不是。\n睡了这么久，我只记得灯，不记得点灯的人。'),
        R('去苇渡。那块碑，我也想看一看。'),
        T('它想去。\n这是你第一次，不确定该不该顺着它。')
      ]
    },
    {
      id: 'antique.lamprack', map: 'ch1.antique', trigger: 'interact', at: { marker: '旧灯架', dy: 30 }, radius: 44,
      label: '旧灯架', prompt: '按 E 查看', once: false,
      cmds: [
        N('架上的灯没有两盏是一样的：宫灯，船灯，孩子提的兔儿灯。\n最底下一排没有来历，只有年头。'),
        R('第三排，左数第二盏。灯嘴朝下的那个。\n那是我那会儿的样式——它接的不是油，是名字。')
      ]
    }
  ]);

  /* ============================================================
     委托
     scripted:true 的委托由上面的 quest 指令接取和结清：
     日志里接到之前看不见，也不能放弃。
     ============================================================ */
  if (G.Quests && G.Dialogue && G.NPCs) {
    var questsOk = G.Quests.define([
      { id: 'ch1.main.house', scripted: true, title: '主线 · 无人应门', giver: '白汀城灯署',
        description: '栖灯庄园七夜无灯，无人应门。连主带仆十三口，一个也不见。查明宅里的人去了哪里。',
        objectives: [
          { id: 'whereabouts', type: 'flag', target: 'ch1_去向', count: 1, label: '查明宅中人的去向' },
          { id: 'cellar', type: 'flag', target: 'ch1_到地窖', count: 1, label: '找到办法，下到地窖' }
        ],
        rewards: { coins: 10 } },
      { id: 'ch1.main.rite', scripted: true, title: '主线 · 逆灯', giver: '白汀城灯署',
        description: '所有脚印都朝地窖走，没有一双回来。弄清石室和祭坛上发生过什么，把那盏倒着烧的灯收掉。',
        objectives: [
          { id: 'stele', type: 'flag', target: '读过石碑', count: 1, label: '查看石室里的碑' },
          { id: 'altar', type: 'flag', target: 'ch1_祭坛触发', count: 1, label: '查看祭坛' },
          { id: 'close', type: 'flag', target: 'ch1_逆灯已收', count: 1, label: '收掉祭坛上的逆灯' }
        ],
        rewards: { coins: 25, reputation: 1 } },
      { id: 'ch1.main.report', scripted: true, title: '主线 · 回城复命', giver: '白汀城灯署',
        description: '逆灯收了，身体里却多了一个声音。沿林路向北回白汀城，到都署向都长沈鹤亭复命。',
        objectives: [
          { id: 'town', type: 'flag', target: 'ch1_到城', count: 1, label: '沿林路向北，回到白汀城' },
          { id: 'chief', type: 'talk', target: 'chief', count: 1, label: '到都署面见都长' },
          { id: 'report', type: 'flag', target: 'ch1_已复命', count: 1, label: '禀明栖灯庄园的案子' }
        ],
        rewards: { coins: 40, reputation: 1 } },
      { id: 'ch1.main.origin', scripted: true, title: '主线 · 来历', giver: '都长 · 沈鹤亭',
        description: '碑上多出来的那行字，灯署没人认得。带着拓片去署前街东头的拾遗斋，问清它的来历，和把它请出去的办法。',
        objectives: [
          { id: 'dealer', type: 'talk', target: 'antiquarian', count: 1, label: '去拾遗斋找岑九' },
          { id: 'origin', type: 'flag', target: 'ch1_来历已明', count: 1, label: '请他辨认拓片上的字' }
        ],
        rewards: { coins: 20 } },
      { id: 'ch1.main.north', scripted: true, title: '主线 · 北行', giver: '拾遗斋 · 岑九',
        description: '苇渡镇的邬柏年认得烛文，也许知道该怎么了结。带上荐信，从北门出城。',
        objectives: [
          { id: 'depart', type: 'flag', target: 'ch1_出发', count: 1, label: '从北门出发，前往苇渡镇' }
        ] },
      { id: 'ch1.side.traces', scripted: true, title: '空宅里的十二个人', giver: '灯署卷宗',
        description: '卷宗要写得住人。把栖灯庄园里留下的痕迹都看一遍：簿册、手记、花圃、水井、林路、地窖。复命时一并呈上。',
        objectives: [
          { id: 'clues', type: 'flag', target: 'ch1_线索', count: 8, label: '记下庄园里的痕迹' }
        ],
        rewards: { coins: 30, reputation: 1 } },
      { id: 'ch1.side.mother', scripted: true, title: '捎给杜婶的话', giver: '园丁 · 青禾',
        description: '小满的母亲在白汀城署前街的老槐树下摆针线摊。青禾没有说该怎么开口。',
        objectives: [
          { id: 'answer', type: 'flag', target: 'ch1_杜婶已答', count: 1, label: '回答杜婶的问话' }
        ],
        rewards: { reputation: 1 } }
    ]);
    if (!questsOk && window.console && window.console.warn) {
      window.console.warn('[chapter1] 委托定义未通过校验：' + G.Quests.lastError());
    }

    /* ---------------- 城里的四位 ---------------- */
    var dialoguesOk = G.Dialogue.define([
      { id: 'chief', npc: 'chief', name: WHO.chief, start: 'root',
        entries: [
          { condition: "ch1_已复命 && ch1_对都长 == '坦白'", node: 'afterTruth' },
          { condition: 'ch1_已复命', node: 'afterHide' }
        ],
        nodes: {
          root: { dialogueType: 'speech', speakerId: 'chief',
            text: '南郊的灯，七夜没亮。\n我等你的信，等了一夜。', choices: [
              { label: '复命：栖灯庄园的案子', tag: '主线', actions: [{ type: 'call', event: 'office.report' }] },
              { label: '容我再理一理。' }
            ] },
          afterTruth: { dialogueType: 'speech', speakerId: 'chief',
            text: '条子在你怀里，铃在我案上。\n……去吧。趁我还管得住自己的手。', choices: [
              { label: '补呈卷宗：庄园里的痕迹', condition: { quest: 'ch1.side.traces', status: 'ready' }, hideWhenLocked: true,
                actions: [{ type: 'complete', quest: 'ch1.side.traces' }], next: 'filed' },
              { label: '请教：封灯的章程', next: 'sealing' },
              { label: '拾遗斋怎么走？', next: 'shop' },
              { label: '告辞。' }
            ] },
          afterHide: { dialogueType: 'speech', speakerId: 'chief',
            text: '歇好了，亲自来销假。\n——还有事？', choices: [
              { label: '补呈卷宗：庄园里的痕迹', condition: { quest: 'ch1.side.traces', status: 'ready' }, hideWhenLocked: true,
                actions: [{ type: 'complete', quest: 'ch1.side.traces' }], next: 'filed' },
              { label: '拾遗斋怎么走？', next: 'shop' },
              { label: '告辞。' }
            ] },
          sealing: { dialogueType: 'speech', speakerId: 'chief',
            text: '被附了身的守灯人，缴灯，收剑，入静室。不审，不问，不见人。\n章程是六十年前定的。定它的那位都长，自己的儿子就在静室里。', choices: [
              { label: '拾遗斋怎么走？', next: 'shop' },
              { label: '告辞。' }
            ] },
          // 复命时卷宗还太薄、后来回庄园补齐了痕迹的人，在这里补交
          filed: { dialogueType: 'speech', speakerId: 'chief',
            text: '……这回，卷宗写得住人了。\n我亲手封。十二户的抚恤，就照这上面的名目发。', choices: [
              { label: '告辞。' }
            ] },
          shop: { dialogueType: 'speech', speakerId: 'chief',
            text: '出了署门往东走到头，门口堆着旧灯座的那家。\n岑九那个人，嘴上不饶人，眼睛倒是白汀城最毒的。', choices: [
              { label: '告辞。' }
            ] }
        } },

      { id: 'antiquarian', npc: 'antiquarian', name: WHO.antiquarian, start: 'root',
        entries: [{ condition: 'ch1_来历已明', node: 'after' }],
        nodes: {
          root: { dialogueType: 'speech', speakerId: 'antiquarian',
            text: '拾遗斋不卖新东西，也不问旧东西的来路。\n——客人身上这股灯油味，倒有些年头了。', choices: [
              { label: '请他看拓片', condition: 'ch1_已复命', hideWhenLocked: true, tag: '主线',
                actions: [{ type: 'call', event: 'antique.appraise' }] },
              { label: '我有一样东西，想请你认一认。', condition: '!ch1_已复命', hideWhenLocked: true, next: 'early' },
              { label: '看看店里的旧灯', next: 'lamps' },
              { label: '告辞。' }
            ] },
          early: { dialogueType: 'speech', speakerId: 'antiquarian',
            text: '灯署的差爷，这个时辰上门，总不是来买东西的。\n先把你的差事交了吧。都署的灯亮了一夜，等的总不会是我。', choices: [
              { label: '告辞。' }
            ] },
          lamps: { dialogueType: 'speech', speakerId: 'antiquarian',
            text: '左手那架是前朝的宫灯，右手是白汀开埠时的船灯。\n最底下一排没有来历，只有年头。——别摸。', choices: [
              { label: '返回', next: 'root' },
              { label: '告辞。' }
            ] },
          after: { dialogueType: 'speech', speakerId: 'antiquarian',
            text: '信揣好了？出北门，走北驿道，三天。\n见了邬柏年，替我带一句话：那块碑，当年就不该捞。', choices: [
              { label: '那三页残卷，寄卖的是什么人？', condition: 'ch1_对岑', hideWhenLocked: true, next: 'consignor' },
              { label: '告辞。' }
            ] },
          consignor: { dialogueType: 'speech', speakerId: 'antiquarian',
            text: '没见着脸。伙计收的货，只记得那人戴着斗笠。\n押的名字叫「归客」。——你听听，这像个真名字吗？', choices: [
              { label: '告辞。' }
            ] }
        } },

      { id: 'gatekeeper', npc: 'gatekeeper', name: WHO.gatekeeper, start: 'root',
        entries: [
          { condition: 'ch1_来历已明', node: 'send' },
          { condition: 'ch1_已复命', node: 'waiting' }
        ],
        nodes: {
          root: { dialogueType: 'speech', speakerId: 'gatekeeper',
            text: '南门是我开的。这么早从南郊回来的，这个月就你一个。', choices: [
              { label: '北驿道什么时候开？', next: 'north' },
              { label: '城里有什么动静？', next: 'rumor' },
              { label: '告辞。' }
            ] },
          north: { dialogueType: 'speech', speakerId: 'gatekeeper',
            text: '平日卯时开。今天都署传了话：南郊回来的人，先去见都长，再说别的。\n都署就在西头，门口挂署旗的那家。', choices: [
              { label: '返回', next: 'root' },
              { label: '告辞。' }
            ] },
          rumor: { dialogueType: 'speech', speakerId: 'gatekeeper',
            text: '陆家的灯油车，七天没进城了。油价涨了两成，大家只当是秋汛。\n——差爷，是秋汛吧？', choices: [
              { label: '是秋汛。' },
              { label: '不是。', next: 'notRain' }
            ] },
          notRain: { dialogueType: 'speech', speakerId: 'gatekeeper',
            text: '……那我就当没问过。\n我这把年纪，夜里还得打更呢。', choices: [
              { label: '告辞。' }
            ] },
          waiting: { dialogueType: 'speech', speakerId: 'gatekeeper',
            text: '见过都长了？那就只差东头那一趟。\n都署传的话是两句：先见都长，再去拾遗斋。闩我替你看着。', choices: [
              { label: '城里有什么动静？', next: 'rumor' },
              { label: '告辞。' }
            ] },
          send: { dialogueType: 'speech', speakerId: 'gatekeeper',
            text: '北驿道的闩给你抬了。\n雾大，灯别灭。', choices: [
              { label: '多谢。' }
            ] }
        } },

      { id: 'mother', npc: 'mother', name: WHO.mother, start: 'root',
        entries: [
          { condition: "ch1_对杜婶 == '实情'", node: 'truth' },
          { condition: "ch1_对杜婶 == '半句'", node: 'half' },
          { condition: "ch1_对杜婶 == '谎话'", node: 'lie' }
        ],
        nodes: {
          root: { dialogueType: 'speech', speakerId: 'mother',
            text: '这位差爷……你是从南郊回来的吧？靴子上是林路的泥。\n我家小满在栖灯庄园帮工，七天没捎信了。她……她还好吗？', choices: [
              { label: '（回答她）', actions: [{ type: 'call', event: 'town.mother.answer' }] },
              { label: '抱歉，我有差事在身。' }
            ] },
          truth: { dialogueType: 'speech', speakerId: 'mother',
            text: '……差爷走好。\n桂花糕我今天蒸多了。你拿两块路上吃吧——她爱吃的。', choices: [
              { label: '（收下）' }
            ] },
          half: { dialogueType: 'speech', speakerId: 'mother',
            text: '差爷，都署的说法，哪天给？\n我就在这儿等。哪儿也不去。', choices: [
              { label: '……' }
            ] },
          lie: { dialogueType: 'speech', speakerId: 'mother',
            text: '迁居……也该捎个信的。\n没事，我等。她说过明天见的。', choices: [
              { label: '……' }
            ] }
        } }
    ]);
    if (!dialoguesOk && window.console && window.console.warn) {
      window.console.warn('[chapter1] 对话树未通过校验：' + G.Dialogue.lastError());
    }

    /* 都长和岑九都站在各自的桌子后面（桌心往北 16），人从桌前隔着桌面交谈；
       更夫守在北门东侧的木凳旁，杜婶站在老槐西南的针线摊边。 */
    G.NPCs.define([
      { id: 'chief', name: WHO.chief, dialogue: 'chief', map: 'ch1.office',
        at: { x: 320, y: 96 }, robe: [66, 78, 104], yaw: .1 },
      { id: 'antiquarian', name: WHO.antiquarian, dialogue: 'antiquarian', map: 'ch1.antique',
        at: { x: 288, y: 96 }, robe: [122, 96, 70], yaw: -.2 },
      { id: 'gatekeeper', name: WHO.gatekeeper, dialogue: 'gatekeeper', map: 'ch1.town',
        at: { x: 594, y: 132 }, robe: [86, 98, 92], yaw: .3 },
      { id: 'mother', name: WHO.mother, dialogue: 'mother', map: 'ch1.town',
        at: { x: 384, y: 386 }, robe: [128, 92, 84], yaw: -.15 }
    ]);
  }

  /* ============================================================
     没有地图站位的两个"人"
     陆廷舟只在地窖现身；残魂只有声音，身份也还没有揭开。
     两人的素材均在 portrait.js 按角色 ID 登记，陆廷舟现身说话时使用自己的立绘。
     残魂仍保留声音演出：等剧情揭开身份并安排可见形象，再打开 identityPublic / visualized。
     ============================================================ */
  if (G.Portrait && G.Portrait.define) {
    G.Portrait.define({ characters: {
      master: { identityPublic: true, map: 'ch1.cellar', portraitId: 'master' },
      remnant: { identityPublic: false, visualized: false, portraitId: 'remnant' }
    } });
  }

  /* ============================================================
     本章的三个结局
     ch1_clear 是"本章通关"的结算页：第二章接上之后，把 town.depart 里的 ending
     换成通往下一张图的 door，这一条就可以从图鉴里撤掉。
     ============================================================ */
  if (G.Endings && G.Endings.define) {
    G.Endings.define([
      { id: 'ch1_clear', code: 'CHAPTER 01', category: 'normal', order: 10,
        title: '第一章 · 逆灯', lockedTitle: '第一章 · ？？？',
        subtitle: '灯还亮着。只是芯子里，多了一丝不属于你的灰白。',
        epilogue: [
          '栖灯庄园的逆灯收了。十二个名字，有的留在碑上，有的留在卷宗里，有的只留在一个母亲的嘴边。',
          '你带回白汀城的，除了一纸复命，还有一个住进身体里的声音。它说这副身子它要定了；它又说，不急。',
          '北驿道通往苇渡镇，三日路程。那里有一块沉过水的碑，和一个认得烛文的拓碑人。',
          '——第一章 完。'
        ],
        hint: '了结栖灯庄园的案子，回城复命，带着拓片从北门出发。' },
      { id: 'ch1_end_thirteenth', code: 'CH1 · BAD A', category: 'bad', order: 11,
        title: '第十三行', subtitle: '碑上再没有空着的地方。',
        epilogue: [
          '刻刀很稳。你在空行上落下了自己的名字，最后一笔收得干干净净，像你签过的每一张调令。',
          '逆灯的火苗跳了一下，终于够高了。祭坛底下，有东西顺着灯芯爬了上来。它没有去找那个等了七天的父亲。',
          '七天以后，南驿灯站的老守灯人往都署递了第二封急报：栖灯庄园的灯又亮了。倒着亮的。',
          '碑上有十三行名字。笔画都很新。'
        ],
        hint: '在地窖里，把自己的名字落在不该落的地方。' },
      { id: 'ch1_end_vessel', code: 'CH1 · BAD B', category: 'bad', order: 12,
        title: '易主', subtitle: '提灯的手，还是那只手。',
        epilogue: [
          '你松开了手。',
          '那天夜里，有个守灯人走出了栖灯庄园。门厅里的老人举起灯照了照他，看见火苗是正的，就没有再问。',
          '他回城复了命，字迹和往日一样工整。只是从那以后，白汀城的街灯总在他经过时矮下去一分——像是认得，又像是怕。',
          '再没有人叫得应「林砚」这个名字。答应的那个，只是借用它。'
        ],
        hint: '在最累的时候，把手松开。' }
    ]);
  }
})(window);
