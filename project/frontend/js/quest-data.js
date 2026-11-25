/* First-chapter NPCs, quests and dialogue trees. Plain data: extend these lists
   to author new content without changing the interpreters.
   这里是栖灯庄园里的两位活人和阿衡的三件支线委托；
   主线委托、白汀城的 NPC 与第一章的剧情事件在 chapter1-data.js。
   两棵对话树里 actions: [{ type: 'call', event: '…' }] 的选项，会在对话结束后
   接着播 chapter1-data.js 里的同名剧情事件。 */
(function (window) {
  'use strict';
  var G = window.G;
  if (!G || !G.Quests || !G.Dialogue || !G.NPCs) return;
  G.Quests.define([
    { id: 'keeper.embers', title: '留一簇火', giver: '守灯人 · 阿衡',
      description: '门厅西南的阿衡守了七天，灯油将尽，缺引火的东西。到储藏间的引火用品箱取一根火柴，回到他身边交付。',
      objectives: [{ id: 'matches', type: 'collect', target: 'match', count: 1, consume: true, label: '收集火柴（交付消耗 1 根）' }],
      rewards: { coins: 12, reputation: 1, items: [{ id: 'bottled-fireflies', count: 1 }] } },
    { id: 'keeper.patrol', title: '廊下的异响', giver: '守灯人 · 阿衡',
      description: '击散一只在宅里游荡的「淤影」，随后返回门厅向阿衡报告。此前击散的也会计入；门厅和地窖都能找到它们。',
      objectives: [{ id: 'slime', type: 'kill', target: '*', count: 1, retroactive: true, label: '击散游荡的淤影（含此前击杀）' }],
      rewards: { coins: 18, reputation: 1, items: [{ id: 'match', count: 2 }] } },
    { id: 'keeper.message', title: '雨后的口信', giver: '守灯人 · 阿衡', prerequisites: ['keeper.embers'],
      condition: { reputation: 1 },
      description: '穿过门厅北门，到庭院长椅东侧找到园丁青禾。告诉她灯火还亮着，再回来向阿衡交差。',
      objectives: [{ id: 'gardener', type: 'talk', target: 'gardener', count: 1, label: '与庭院的园丁青禾交谈' }],
      rewards: { coins: 20, reputation: 1 } }
  ]);

  var dialogues = [
    { id: 'keeper', npc: 'keeper', name: '守灯人 · 阿衡', start: 'root', nodes: {
      root: { dialogueType: 'speech', speakerId: 'keeper', text: '灯还亮着。只要它亮着，门厅里那些东西就不敢近前。\n要我搭把手，或者要我说点什么，都行。按 Q 能看你手上的差事。', choices: [
        { label: '我能做些什么？', next: 'work' },
        { label: '交付「留一簇火」', condition: { quest: 'keeper.embers', status: 'ready' }, disabledText: '需要接取任务并持有 1 根火柴', actions: [{ type: 'complete', quest: 'keeper.embers' }], next: 'embersDone' },
        { label: '报告：怪物已被击败', condition: { quest: 'keeper.patrol', status: 'ready' }, disabledText: '需要接取任务并击败 1 只怪物', actions: [{ type: 'complete', quest: 'keeper.patrol' }], next: 'patrolDone' },
        { label: '报告：口信已经带到', condition: { quest: 'keeper.message', status: 'ready' }, disabledText: '需要接取任务并与园丁交谈', actions: [{ type: 'complete', quest: 'keeper.message' }], next: 'messageDone' },
        { label: '询问旧宅的秘密', condition: { all: [{ reputation: 2 }, { item: 'rust-key', count: 1 }] }, disabledText: '需要声望 2，并持有生锈的钥匙', next: 'secret', actions: [{ type: 'emit', event: 'keeper.secret', payload: { npc: 'keeper' } }] },
        { label: '栖灯庄园是什么地方？', next: 'manor' },
        { label: '宅里游荡的是什么东西？', next: 'shades' },
        // 没听过开场交代的人（旧存档、或跳过了开场）从这里接上主线；听过之后这一项就不再出现
        { label: '这宅子出了什么事？', condition: '!ch1_序章', hideWhenLocked: true, tag: '主线', actions: [{ type: 'call', event: 'hall.briefing' }] },
        { label: '（说说地窖里的事）', condition: 'ch1_附身 && !ch1_对阿衡', hideWhenLocked: true, tag: '主线', actions: [{ type: 'call', event: 'hall.keeper.report' }] },
        { label: '再会。' }
      ] },
      work: { dialogueType: 'speech', speakerId: 'keeper', text: '引火物在西侧储藏间；那些灯油聚成的「淤影」，门厅北侧和地窖都有。\n先领下委托，再出发。', choices: [
        { label: '接取「留一簇火」', condition: { any: [{ quest: 'keeper.embers', status: 'available' }, { quest: 'keeper.embers', status: 'abandoned' }] }, disabledText: '已接取或已完成', actions: [{ type: 'accept', quest: 'keeper.embers' }], next: 'accepted' },
        { label: '接取「廊下的异响」', condition: { any: [{ quest: 'keeper.patrol', status: 'available' }, { quest: 'keeper.patrol', status: 'abandoned' }] }, disabledText: '已接取或已完成', actions: [{ type: 'accept', quest: 'keeper.patrol' }], next: 'accepted' },
        { label: '接取「雨后的口信」', condition: { all: [{ quest: 'keeper.embers', status: 'completed' }, { reputation: 1 }, { any: [{ quest: 'keeper.message', status: 'available' }, { quest: 'keeper.message', status: 'abandoned' }] }] }, disabledText: '完成「留一簇火」，声望达到 1，且未接取或完成', actions: [{ type: 'accept', quest: 'keeper.message' }], next: 'accepted' },
        { label: '火柴用完了，哪里还能找到？', next: 'supplies' },
        { label: '返回', next: 'root' }, { label: '我这就去。' }
      ] },
      accepted: { dialogueType: 'speech', speakerId: 'keeper', text: '记下了。办妥后回来找我，报酬会替你留着。\nQ 打开任务日志；可追踪目标，也可放弃后重新接取。', choices: [
        { label: '还有别的委托吗？', next: 'work' }, { label: '出发。' }
      ] },
      supplies: { dialogueType: 'speech', speakerId: 'keeper', text: '庭院东北角的园具箱也有火柴。替我清掉一只淤影，还能得到两根。点灯时用打火石就能省下它们。', choices: [{ label: '明白了。', next: 'work' }] },
      embersDone: { dialogueType: 'speech', speakerId: 'keeper', text: '有了这根火柴，灯就不会熄灭。这瓶萤火虫和金币归你。\n现在，我还想托你给庭院的青禾带一句话。', choices: [{ label: '听听新委托', next: 'work' }, { label: '收下报酬，告辞。' }] },
      patrolDone: { dialogueType: 'speech', speakerId: 'keeper', text: '这下终于能安心守灯了。金币和两根火柴，请收好。', choices: [{ label: '继续交谈', next: 'root' }, { label: '告辞。' }] },
      messageDone: { dialogueType: 'speech', speakerId: 'keeper', text: '她知道就好。雨再大，只要有人守着，灯总会亮着。\n这是说好的报酬。', choices: [{ label: '继续交谈', next: 'root' }, { label: '告辞。' }] },
      secret: { dialogueType: 'speech', speakerId: 'keeper', text: '那把钥匙是陆老爷贴身带的，开的是地窖——陆家祖上的栖灯所。\n石室里那块碑，从前只刻陆家先人的名字。……从前。', choices: [{ label: '我会去看看。', next: 'root' }, { label: '告辞。' }] },
      manor: { dialogueType: 'speech', speakerId: 'keeper', text: '陆家祖上是送灯的。白汀城还没有灯署的时候，城里人过世，都抬到这儿来「栖灯」：刻名，留证，送灯出宅。\n地窖底下那间石室，就是当年的栖灯所。', choices: [
        { label: '陆家现在的主人呢？', next: 'master' }, { label: '返回', next: 'root' }, { label: '明白了。' }
      ] },
      master: { dialogueType: 'speech', speakerId: 'keeper', text: '陆廷舟。卖灯油的，为人不坏，逢年节还给灯站送油。\n去年秋天他闺女没了，才九岁。打那以后我再没见他笑过，也再没见他家的灯在子时前熄过。', choices: [
        { label: '返回', next: 'root' }, { label: '明白了。' }
      ] },
      shades: { dialogueType: 'speech', speakerId: 'keeper', text: '灯油聚成的。我管它们叫「淤影」：软的贴着地走，硬壳的会扑，飘着的会吐冷火。\n怕灯，怕剑，不怕喊。别问我它们原先是什么——我不敢往那头想。', choices: [
        { label: '返回', next: 'root' }, { label: '明白了。' }
      ] }
    } },
    { id: 'gardener', npc: 'gardener', name: '园丁 · 青禾', start: 'root',
      entries: [{ condition: { any: [{ quest: 'keeper.message', status: 'active' }, { quest: 'keeper.message', status: 'ready' }] }, node: 'message' }],
      nodes: {
        root: { dialogueType: 'speech', speakerId: 'gardener', text: '雨停了。花还活着，宅里的人却一个都不见。\n门厅西南的阿衡师傅守了七天灯，他或许用得上你。', choices: [
          { label: '问问庭院的路', next: 'directions' },
          { label: '你最后一次见到宅里的人，是什么时候？', actions: [{ type: 'call', event: 'courtyard.gardener.testimony' }] },
          { label: '花圃里的第十三个坑', condition: 'ch1_线索_花圃 && !ch1_青禾知情', hideWhenLocked: true, next: 'thirteen' },
          { label: '（告诉她宅里的事）', condition: 'ch1_附身 && !ch1_青禾知情', hideWhenLocked: true, tag: '支线', actions: [{ type: 'call', event: 'courtyard.gardener.truth' }] },
          { label: '祝你平安。' }
        ] },
        message: { dialogueType: 'speech', speakerId: 'gardener', text: '阿衡的灯还亮着？……谢谢你特地来告诉我。\n回去替我说一声：等花开了，我会带一束过去。', choices: [
          { label: '我会转告他。' }, { label: '问问庭院的路', next: 'directions' }
        ] },
        directions: { dialogueType: 'speech', speakerId: 'gardener', text: '南门回旧宅，北门通往林路。东北角的园具箱留着些物资，需要就拿去吧。', choices: [{ label: '谢谢，再会。' }] },
        thirteen: { dialogueType: 'speech', speakerId: 'gardener', text: '订单是陆老爷亲手写的：白菊十三株，周年那天栽齐。\n我栽了十二株，问他第十三株栽哪儿。他说先留着坑，「等人回来，让她自己栽」。……我当他说的是哪位远客。', choices: [
          { label: '返回', next: 'root' }, { label: '谢谢。' }
        ] }
      }
    }
  ];

  // 保留 root / work 的选项下标：旧存档中的 dialogue-select 仍可安全结算。
  // 新交谈进入独立菜单；所有“返回”都指向该菜单，不会再次展开旧的长列表。
  function page(source, text, choices) {
    return Object.assign({}, source, { text: text, choices: choices });
  }
  function visibleChoice(option) {
    return Object.assign({}, option, { hideWhenLocked: true });
  }
  var keeper = dialogues[0], k = keeper.nodes, root = k.root.choices, work = k.work.choices;
  k.menu = page(k.root, '灯还亮着。有什么事，慢慢说。', [
    { label: '我能做什么？', next: 'tasks' },
    { label: '聊聊这座宅子', next: 'topics' },
    root[7], root[8], root[9]
  ]);
  k.tasks = page(k.work, '有能接下的差事，或已经办妥的，就在这里告诉我。\n手上还没办完的委托，记在任务日志里。', [
    visibleChoice(root[1]), visibleChoice(root[2]), visibleChoice(root[3]),
    visibleChoice(work[0]), visibleChoice(work[1]), visibleChoice(work[2]),
    { label: '返回主菜单', next: 'menu' }, { label: '我这就去。' }
  ]);
  k.topics = page(k.root, '这宅子里的事，你想问哪一桩？', [
    root[5], root[6], root[4], work[3],
    { label: '返回主菜单', next: 'menu' }, { label: '再会。' }
  ]);
  k.accepted.choices = [
    { label: '返回主菜单', next: 'menu' },
    { label: '还有别的委托吗？', next: 'tasks' }, { label: '出发。' }
  ];
  k.embersDone.choices = [
    { label: '返回主菜单', next: 'menu' },
    { label: '听听新委托', next: 'tasks' }, { label: '收下报酬，告辞。' }
  ];
  k.supplies.choices = [{ label: '返回主菜单', next: 'menu' }, { label: '我这就去。' }];
  keeper.start = 'menu';

  var gardener = dialogues[1], q = gardener.nodes, garden = q.root.choices;
  q.menu = page(q.root, q.root.text, [
    { label: '打听庭院的事', next: 'topics' }, garden[3], garden[4]
  ]);
  q.topics = page(q.root, '庭院的路我熟。宅里的人……你想知道什么？', [
    garden[0], garden[1], garden[2],
    { label: '返回主菜单', next: 'menu' }, { label: '祝你平安。' }
  ]);
  q.message.choices.push({ label: '继续交谈', next: 'menu' });
  q.directions.choices = [{ label: '返回主菜单', next: 'menu' }, { label: '谢谢，再会。' }];
  gardener.start = 'menu';

  dialogues.forEach(function (tree) {
    Object.keys(tree.nodes).forEach(function (key) {
      (tree.nodes[key].choices || []).forEach(function (option) {
        if (option.next === 'root') option.next = 'menu';
        if (option.next === 'work') option.next = 'tasks';
        if (option.label === '返回') option.label = '返回主菜单';
      });
    });
  });
  G.Dialogue.define(dialogues);
  G.NPCs.define([
    { id: 'keeper', name: '守灯人 · 阿衡', dialogue: 'keeper', map: 'ch1.hall', at: { x: 112, y: 496 }, robe: [94, 107, 119], yaw: .25,
      quests: ['keeper.embers', 'keeper.patrol', 'keeper.message'] },
    { id: 'gardener', name: '园丁 · 青禾', dialogue: 'gardener', map: 'ch1.courtyard', at: { x: 496, y: 400 }, robe: [92, 119, 81], yaw: -.3 }
  ]);
})(window);
