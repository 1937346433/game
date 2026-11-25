/* ============================================================
   story-data.js —— "无尽回廊"的示例剧本（纯数据，不含任何逻辑）

   注意分工：
     这一份绑在程序化地牢上（map: '__procedural'），用来验证剧情层本身；
     正片的第一章在 chapter1-data.js 里，绑在手工地图上（地图本身在 map-data.js）。
     两边互不打扰 —— 事件写了 map 就只在那张图上触发。

   这个文件是你以后 90% 的时间会待的地方。改剧情不需要碰引擎：
   加一个对象 = 加一段剧情。

   ┌─ 事件对象字段 ──────────────────────────────────────────┐
   │ id      唯一标识，goto / call 靠它互相引用               │
   │ map     绑在哪张地图上（手工地图的 id，或 '__procedural'）│
   │ floor   属于第几层；不写 = 任何层都能触发（库事件）      │
   │ trigger 'auto'    进入该层时自动播                       │
   │         'touch'   走进半径内自动播（惊吓/旁白常用）      │
   │         'interact' 站在半径内按 E 才播                   │
   │         'when'    cond 一成立就播，不看位置（清场之后）  │
   │         不写 = 只能被 call / goto 调用（当函数用）       │
   │ once    默认 true；写 false 表示可以反复触发             │
   │ cond    触发条件，不满足就不触发（表达式见 story.js）    │
   │ at      锚点：'spawn' | 'portal' | {room:'门厅'} |       │
   │              'marker:书桌' | {x,y}                       │
   │ radius  触发/提示半径（像素），默认 interact 62 / touch 46│
   │ label   交互标记旁的名字（会出现在"按 E 交互：石碑"里）  │
   │ prompt  自定义提示文案，默认"按 E 交互"                  │
   │ interactionId 可选；同地图的事件可显式共用交互记录      │
   │ interactedIf  可选；旧存档迁移时证明曾交互的条件        │
   │ cmds    指令数组，见下                                   │
   └─────────────────────────────────────────────────────────┘

   ┌─ 指令一览 ──────────────────────────────────────────────┐
   │ {t:'say', who, text}          一句对白（逐字显示，\n 换行）│
   │ {t:'choice', who, text, options:[{label, cond, cmds}]}   │
   │ {t:'set', flag, value}        赋值（也是个"拿物品"）      │
   │ {t:'add', flag, value}        增减（计数/金币/钥匙数）    │
   │ {t:'if', cond, then:[], else:[]}                         │
   │ {t:'wait', sec}               停顿若干秒                 │
   │ {t:'play', sfx}               播内置音效（见 core.js）    │
   │ {t:'shake', amt}              镜头震动                   │
   │ {t:'flash', color:'255,0,0', dur}  全屏闪色              │
   │ {t:'call', id}                调用另一事件后返回         │
   │ {t:'goto', id}                尾跳转（不返回）           │
   │ {t:'tp', to, map}             传送玩家；写了 map 就先换图 │
   │ {t:'door', map, to, face:[x,y]} 门间淡入淡出，保留场景状态 │
   │ {t:'quest', id, action}       接取/结清委托（accept|complete）│
   │ {t:'spawn', tag, flag, list}  刷一波敌人，清空时 flag 置 1 │
   │ {t:'heal', amt} / {full:true} 回血；amt 为负是剧情伤害    │
   │ {t:'ending', id}              进入结局结算               │
   │ {t:'end'}                     立刻结束本事件             │
   │ {t:'log', text}               控制台输出（调试用）        │
   └─────────────────────────────────────────────────────────┘

   条件表达式支持：flag 名（中文也行）、数字、'字符串'、
   !  &&  ||  >  <  >=  <=  ==  != 和括号。
   flag 未定义时按 0 处理 —— 所以 "读过碑文 >= 3" 在没读过时就是假。
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G || !G.Story) return;

  G.Story.define([

    /* ==========================================================
       开场：auto —— 进第 1 层自动播，只播一次
       演示：flash / say / shake / choice / wait / add / log
       ========================================================== */
    {
      id: 'ch1.awake',
      map: '__procedural',
      floor: 1,
      trigger: 'auto',
      cmds: [
        { t: 'flash', color: '255, 244, 214', dur: 0.55 },
        { t: 'say', dialogueType: 'narration', speakerId: null, who: '旁白', text: '你在潮湿的石地上醒来。' },
        { t: 'say', dialogueType: 'narration', speakerId: null, who: '旁白', text: '空气里有铁锈味。\n还有别的什么，比铁锈更近。' },
        { t: 'shake', amt: 9 },
        { t: 'play', sfx: 'over' },
        { t: 'wait', sec: 0.35 },
        { t: 'say', dialogueType: 'narration', speakerId: null, who: '旁白', text: '——远处有水滴。很近的地方，有呼吸。' },

        { t: 'choice', dialogueType: 'thought', speakerId: 'wanderer', who: '你', text: '先做什么？', options: [
          {
            label: '摸黑往前走',
            cmds: [
              { t: 'set', flag: 'ch1_brave', value: 1 },
              { t: 'say', dialogueType: 'thought', speakerId: 'wanderer', who: '你', text: '（你握紧手里那截断掉的剑柄。）' }
            ]
          },
          {
            label: '蹲下来听',
            cmds: [
              { t: 'set', flag: 'ch1_listen', value: 1 },
              { t: 'play', sfx: 'whisper' },
              { t: 'add', flag: '恐惧', value: 1 },
              { t: 'say', dialogueType: 'narration', speakerId: null, who: '旁白', text: '石壁在震。像有什么东西，正贴着墙的另一面爬。' }
            ]
          }
        ]},

        { t: 'wait', sec: 0.3 },
        { t: 'say', dialogueType: 'system', speakerId: null, who: '旁白', text: '（WASD 移动。发光的符文可以按 E 查看，选择用 ↑↓ 加回车。）' },
        { t: 'log', text: '第一章开场播完' }
      ]
    },

    /* ==========================================================
       石柱：interact —— 反复可读，读得越多说法越不一样
       演示：call / add / if-else / end / goto
       ========================================================== */
    {
      id: 'ch1.stele',
      map: '__procedural',
      floor: 1,
      trigger: 'interact',
      at: { room: 2 },
      radius: 70,
      label: '刻字的石柱',
      prompt: '按 E 查看',
      once: false,          // 反复可读，用来演示计数分支
      cmds: [
        // 内容拆到库里：一种很常用的写法 —— 触发器只管"什么时候播"，
        // 正文放在可复用的事件里，一场戏可以有几个入口。
        { t: 'call', id: 'ch1.stele.read' }
      ]
    },

    {
      id: 'ch1.stele.read',
      map: '__procedural',
      once: false,
      cmds: [
        { t: 'add', flag: '读过石柱', value: 1 },

        { t: 'if', cond: '读过石柱 >= 3', then: [
          { t: 'say', dialogueType: 'narration', speakerId: null, who: '石柱', text: '……你已经读够了。\n（再读下去它也只会重复同一句话。）' },
          { t: 'end' }        // 提前结束，后面的指令不再执行
        ]},

        { t: 'play', sfx: 'coin' },
        { t: 'say', dialogueType: 'document', speakerId: null, who: '石柱', text: '「第三层之下，灯已经熄了很久。」' },

        // 开场如果选了"蹲下来听"，这里能对上暗号 —— 分支剧情的骨架就在这里
        { t: 'if', cond: 'ch1_listen', then: [
          { t: 'say', dialogueType: 'narration', speakerId: null, who: '石柱', text: '（你听过那面墙。刻痕的节奏，和墙里的声音一模一样。）' },
          { t: 'set', flag: '懂石柱', value: 1 }
        ], else: [
          { t: 'say', dialogueType: 'narration', speakerId: null, who: '石柱', text: '（后半句是某种更古老的字，你看不懂。）' }
        ]},

        { t: 'set', flag: '可读碑文', value: 1 },
        { t: 'say', dialogueType: 'narration', speakerId: null, who: '旁白', text: '（石柱背面刻着一条通向深处石门的路。）' }
      ]
    },

    /* ==========================================================
       低语：touch —— 走进区域就触发，一次性的惊吓
       演示：trigger=touch + 演出指令组合
       ========================================================== */
    {
      id: 'ch1.whisper',
      map: '__procedural',
      floor: 1,
      trigger: 'touch',
      at: { room: 4 },
      radius: 56,
      cmds: [
        { t: 'play', sfx: 'hurt' },
        { t: 'flash', color: '178, 38, 34', dur: 0.28 },
        { t: 'shake', amt: 15 },
        { t: 'say', dialogueType: 'speech', speakerId: 'unknown', who: '???', text: '「别回头。」' },
        { t: 'add', flag: '恐惧', value: 1 },
        { t: 'set', flag: '听过低语', value: 1 }
      ]
    },

    /* ==========================================================
       石门：同一个锚点上放两个互斥的事件
       靠 cond 分流，永远只有一个满足条件 —— 这就是"锁与钥匙"
       最省事的写法，不需要任何专门的锁系统。
       ========================================================== */
    {
      id: 'ch1.gate',
      map: '__procedural',
      floor: 1,
      trigger: 'interact',
      at: 'portal',
      radius: 84,
      label: '门楣上的刻痕',
      prompt: '按 E 查看',
      cond: '可读碑文',        // 读过石柱才看得到
      cmds: [
        { t: 'say', dialogueType: 'narration', speakerId: null, who: '旁白', text: '门楣上刻着和石柱一样的话。这次你读得懂。' },
        { t: 'set', flag: 'ch1_done', value: 1 },
        { t: 'play', sfx: 'portal' },
        { t: 'say', dialogueType: 'system', speakerId: null, who: '旁白', text: '（按 E 进入门。深处还有东西在等。）' }
      ]
    },

    {
      id: 'ch1.gate_locked',
      map: '__procedural',
      floor: 1,
      trigger: 'interact',
      at: 'portal',
      radius: 84,
      label: '石门',
      prompt: '按 E 查看',
      cond: '!可读碑文',
      once: false,
      cmds: [
        { t: 'say', dialogueType: 'narration', speakerId: null, who: '旁白', text: '门框上有一排刻痕，但你读不出意思。' },
        { t: 'say', dialogueType: 'narration', speakerId: null, who: '旁白', text: '这地牢里，也许还有别的东西写着同样的字。' }
      ]
    },

    /* ==========================================================
       第二层开场：演示"跨层记住选择"
       ========================================================== */
    {
      id: 'ch2.awake',
      map: '__procedural',
      floor: 2,
      trigger: 'auto',
      cmds: [
        { t: 'if', cond: '听过低语', then: [
          { t: 'play', sfx: 'hurt' },
          { t: 'say', dialogueType: 'speech', speakerId: 'unknown', who: '???', text: '「你还是回头了。」' }
        ], else: [
          { t: 'say', dialogueType: 'narration', speakerId: null, who: '旁白', text: '第二层更冷。这里的火把，烧不出暖色。' }
        ]},

        { t: 'if', cond: '懂石柱', then: [
          { t: 'say', dialogueType: 'narration', speakerId: null, who: '旁白', text: '（你知道灯是什么了。你希望自己不知道。）' }
        ]},

        { t: 'say', dialogueType: 'system', speakerId: null, who: '旁白', text: '（第一章示例到此为止。往下的房间，归你写。）' }
      ]
    }

  ]);

  // 打字机速度：字/秒。中文 32 左右读起来接近正常朗读，想更急就调大
  G.Story.config({ textSpeed: 32 });

})(window);
