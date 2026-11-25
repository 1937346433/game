/* ============================================================
   endings-data.js —— 多结局数据模板（纯数据，后续可直接替换正文）
   ------------------------------------------------------------
   每一条结局只是一份纯 JSON 风格的配置对象：
     id          唯一标识（在剧情指令 { t: 'ending', id: '...' } 中引用）
     code        显示编号（如 'END 01'）
     category    分类：'true' 真结局 | 'normal' 普通结局 | 'bad' 坏结局 | 'hidden' 隐藏结局
     title       解锁后显示的结局标题
     lockedTitle 未解锁时在图鉴中显示的占位标题（默认 '？？？'）
     subtitle    副标题 / 一句话概括（可留空）
     epilogue    结局正文段落数组（可先留空，后续自行填写）
     hint        未解锁时在图鉴右侧展示的“达成条件提示”
     secret      设为 true 时，未解锁前隐藏真实分类（统一显示为“隐藏结局”）
     order       图鉴排序序号

   使用方式：
     在任意剧情事件（map-data.js / story-data.js）或 NPC 对话树（dialogue.js）的分支末尾，
     写入指令 { t: 'ending', id: 'end_normal_template' } 即可进入结局结算并自动解锁图鉴。
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G || !G.Endings) return;

  G.Endings.define([
    {
      id: 'end_normal_01',
      code: 'END 01',
      category: 'normal',
      order: 1,
      title: '结局槽位 01（普通结局模板）',
      lockedTitle: '？？？',
      subtitle: '（占位副标题：后续可在此填写普通结局概要）',
      epilogue: [
        '【占位文本】这是普通结局的结算正文区域，支持多段展示与滚动阅读。',
        '你可以直接在 project/frontend/js/endings-data.js 中修改标题、正文与图鉴提示。'
      ],
      hint: '达成条件提示占位：推进主线并在最终分歧中做出常规选择。'
    },
    {
      id: 'end_bad_01',
      code: 'END 02',
      category: 'bad',
      order: 2,
      title: '结局槽位 02（坏结局模板）',
      lockedTitle: '？？？',
      subtitle: '（占位副标题：后续可在此填写坏结局概要）',
      epilogue: [
        '【占位文本】这是坏结局的结算正文区域。'
      ],
      hint: '达成条件提示占位：在线索不足或贸然行事时触发关键失误选项。'
    },
    {
      id: 'end_true_01',
      code: 'END 03',
      category: 'true',
      order: 3,
      title: '结局槽位 03（真结局模板）',
      lockedTitle: '？？？',
      subtitle: '（占位副标题：后续可在此填写核心真相结局概要）',
      epilogue: [
        '【占位文本】这是真结局的结算正文区域，通常需要探索收集关键线索后解锁隐藏选项。'
      ],
      hint: '达成条件提示占位：探索场景收集全部关键线索，在最终对峙中触发“线索解锁”分支。'
    },
    {
      id: 'end_hidden_01',
      code: 'END 04',
      category: 'hidden',
      order: 4,
      secret: true,
      title: '结局槽位 04（隐藏结局模板）',
      lockedTitle: '？？？',
      subtitle: '（占位副标题：后续可在此填写隐藏结局概要）',
      epilogue: [
        '【占位文本】这是隐藏结局的结算正文区域；在解锁前图鉴会保留其神秘感。'
      ],
      hint: '达成条件提示占位：满足特殊隐藏条件后解锁。'
    }
  ]);

  /* ------------------------------------------------------------
     可选测试/示例剧本工厂（不会自动注入任何地图，仅作写法参考或测试调用）
     展示：
       1) 普通选项（推进到普通结局）
       2) 线索解锁的隐藏选项（clueCond，未拿到线索前不显示；拿到后带“线索解锁”徽标）
       3) 可见但锁定的线索选项（clueCond + lockedHint，提示缺什么线索）
       4) 记录关键分支选择（record: true）并在结局结算画面回显
     ------------------------------------------------------------ */
  G.EndingsData = {
    demoEvent: function () {
      return {
        id: 'demo.galgame_branch',
        once: false,
        cmds: [
          { t: 'say', dialogueType: 'system', speakerId: null, who: '系统测试', text: '这是一段分支剧情测试占位，用来演示线索选项与多结局结算。' },
          {
            t: 'choice', dialogueType: 'system', speakerId: null,
            who: '系统测试',
            text: '面对眼前的分歧，你决定怎么做？',
            record: true,
            branchId: 'demo_climax',
            options: [
              {
                label: '沿着常规线索离开旧宅',
                tag: '常规分支',
                tone: 'branch',
                cmds: [
                  { t: 'say', dialogueType: 'system', speakerId: null, who: '系统测试', text: '你选择了常规路线，即将进入普通结局结算。' },
                  { t: 'ending', id: 'end_normal_01' }
                ]
              },
              {
                label: '出示探索获得的真相线索',
                clueCond: 'demo_clue_truth',
                hint: '已持有关键物证，可揭开隐藏真相',
                cmds: [
                  { t: 'say', dialogueType: 'system', speakerId: null, who: '系统测试', text: '你亮出了探索找到的关键线索，真相分支已开启。' },
                  { t: 'ending', id: 'end_true_01' }
                ]
              },
              {
                label: '打开禁忌密室的暗门',
                clueCond: 'demo_clue_secret',
                lockedHint: '需要线索：demo_clue_secret',
                cmds: [
                  { t: 'ending', id: 'end_hidden_01' }
                ]
              },
              {
                label: '不顾警告贸然前行',
                tag: '高危选择',
                tone: 'danger',
                cmds: [
                  { t: 'ending', id: 'end_bad_01' }
                ]
              }
            ]
          }
        ]
      };
    }
  };
})(window);
