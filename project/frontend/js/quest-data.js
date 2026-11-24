/* First-chapter NPCs, quests and dialogue trees. Plain data: extend these lists
   to author new content without changing the interpreters. */
(function (window) {
  'use strict';
  var G = window.G;
  if (!G || !G.Quests || !G.Dialogue || !G.NPCs) return;
  G.Quests.define([
    { id: 'keeper.embers', title: '留一簇火', giver: '守灯人 · 阿衡',
      description: '门厅西南的守灯人缺少引火物。到储藏间的引火用品箱取一根火柴，回到他身边交付。',
      objectives: [{ id: 'matches', type: 'collect', target: 'match', count: 1, consume: true, label: '收集火柴（交付消耗 1 根）' }],
      rewards: { coins: 12, reputation: 1, items: [{ id: 'bottled-fireflies', count: 1 }] } },
    { id: 'keeper.patrol', title: '廊下的异响', giver: '守灯人 · 阿衡',
      description: '击败一只旧宅里的怪物，随后返回门厅向守灯人报告。此前的击杀也会计入；门厅和地窖都能找到怪物。',
      objectives: [{ id: 'slime', type: 'kill', target: '*', count: 1, retroactive: true, label: '击败旧宅怪物（含此前击杀）' }],
      rewards: { coins: 18, reputation: 1, items: [{ id: 'match', count: 2 }] } },
    { id: 'keeper.message', title: '雨后的口信', giver: '守灯人 · 阿衡', prerequisites: ['keeper.embers'],
      condition: { reputation: 1 },
      description: '穿过门厅北门，到庭院长椅东侧找到园丁青禾。告诉她灯火还亮着，再回来向守灯人交差。',
      objectives: [{ id: 'gardener', type: 'talk', target: 'gardener', count: 1, label: '与庭院的园丁青禾交谈' }],
      rewards: { coins: 20, reputation: 1 } }
  ]);

  G.Dialogue.define([
    { id: 'keeper', npc: 'keeper', name: '守灯人 · 阿衡', start: 'root', nodes: {
      root: { text: '这座旧宅还需要一点光。你愿意帮忙吗？\n有委托的话，按 Q 可以查看进展。', choices: [
        { label: '我能做些什么？', next: 'work' },
        { label: '交付「留一簇火」', condition: { quest: 'keeper.embers', status: 'ready' }, disabledText: '需要接取任务并持有 1 根火柴', actions: [{ type: 'complete', quest: 'keeper.embers' }], next: 'embersDone' },
        { label: '报告：怪物已被击败', condition: { quest: 'keeper.patrol', status: 'ready' }, disabledText: '需要接取任务并击败 1 只怪物', actions: [{ type: 'complete', quest: 'keeper.patrol' }], next: 'patrolDone' },
        { label: '报告：口信已经带到', condition: { quest: 'keeper.message', status: 'ready' }, disabledText: '需要接取任务并与园丁交谈', actions: [{ type: 'complete', quest: 'keeper.message' }], next: 'messageDone' },
        { label: '询问旧宅的秘密', condition: { all: [{ reputation: 2 }, { item: 'rust-key', count: 1 }] }, disabledText: '需要声望 2，并持有生锈的钥匙', next: 'secret', actions: [{ type: 'emit', event: 'keeper.secret', payload: { npc: 'keeper' } }] },
        { label: '再会。' }
      ] },
      work: { text: '引火物在西侧储藏间；史莱姆在门厅北侧和地窖。\n先领下委托，再出发。', choices: [
        { label: '接取「留一簇火」', condition: { any: [{ quest: 'keeper.embers', status: 'available' }, { quest: 'keeper.embers', status: 'abandoned' }] }, disabledText: '已接取或已完成', actions: [{ type: 'accept', quest: 'keeper.embers' }], next: 'accepted' },
        { label: '接取「廊下的异响」', condition: { any: [{ quest: 'keeper.patrol', status: 'available' }, { quest: 'keeper.patrol', status: 'abandoned' }] }, disabledText: '已接取或已完成', actions: [{ type: 'accept', quest: 'keeper.patrol' }], next: 'accepted' },
        { label: '接取「雨后的口信」', condition: { all: [{ quest: 'keeper.embers', status: 'completed' }, { reputation: 1 }, { any: [{ quest: 'keeper.message', status: 'available' }, { quest: 'keeper.message', status: 'abandoned' }] }] }, disabledText: '完成「留一簇火」，声望达到 1，且未接取或完成', actions: [{ type: 'accept', quest: 'keeper.message' }], next: 'accepted' },
        { label: '火柴用完了，哪里还能找到？', next: 'supplies' },
        { label: '返回', next: 'root' }, { label: '我这就去。' }
      ] },
      accepted: { text: '记下了。办妥后回来找我，报酬会替你留着。\nQ 打开任务日志；可追踪目标，也可放弃后重新接取。', choices: [
        { label: '还有别的委托吗？', next: 'work' }, { label: '出发。' }
      ] },
      supplies: { text: '庭院东北角的园具箱也有火柴。替我清理史莱姆，还能得到两根。点灯时用打火石就能省下它们。', choices: [{ label: '明白了。', next: 'work' }] },
      embersDone: { text: '有了这根火柴，灯就不会熄灭。这瓶萤火虫和金币归你。\n现在，我还想托你给庭院的青禾带一句话。', choices: [{ label: '听听新委托', next: 'work' }, { label: '收下报酬，告辞。' }] },
      patrolDone: { text: '这下终于能安心守灯了。金币和两根火柴，请收好。', choices: [{ label: '继续交谈', next: 'root' }, { label: '告辞。' }] },
      messageDone: { text: '她知道就好。雨再大，只要有人守着，灯总会亮着。\n这是说好的报酬。', choices: [{ label: '继续交谈', next: 'root' }, { label: '告辞。' }] },
      secret: { text: '那把钥匙属于旧宅的主人。地窖深处的石柱还留着他的刻字。\n你已经赢得我们的信任，带着它继续走吧。', choices: [{ label: '我会去看看。', next: 'root' }, { label: '告辞。' }] }
    } },
    { id: 'gardener', npc: 'gardener', name: '园丁 · 青禾', start: 'root',
      entries: [{ condition: { any: [{ quest: 'keeper.message', status: 'active' }, { quest: 'keeper.message', status: 'ready' }] }, node: 'message' }],
      nodes: {
        root: { text: '雨停了，旧宅的花还活着。\n门厅西南的阿衡总是守着那盏灯，他或许需要你的帮助。', choices: [
          { label: '问问庭院的路', next: 'directions' }, { label: '祝你平安。' }
        ] },
        message: { text: '阿衡的灯还亮着？……谢谢你特地来告诉我。\n回去替我说一声：等花开了，我会带一束过去。', choices: [
          { label: '我会转告他。' }, { label: '问问庭院的路', next: 'directions' }
        ] },
        directions: { text: '南门回旧宅，北门通往森林。东北角的园具箱留着些物资，需要就拿去吧。', choices: [{ label: '谢谢，再会。' }] }
      }
    }
  ]);
  G.NPCs.define([
    { id: 'keeper', name: '守灯人 · 阿衡', dialogue: 'keeper', map: 'ch1.hall', at: { x: 112, y: 496 }, robe: [94, 107, 119], yaw: .25,
      quests: ['keeper.embers', 'keeper.patrol', 'keeper.message'] },
    { id: 'gardener', name: '园丁 · 青禾', dialogue: 'gardener', map: 'ch1.courtyard', at: { x: 496, y: 400 }, robe: [92, 119, 81], yaw: -.3 }
  ]);
})(window);
