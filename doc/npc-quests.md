# NPC 对话与任务系统

运行平台沿用现有 Windows 桌面编辑器预览与现代 Chromium 浏览器；全部逻辑是本地 JavaScript，无框架、网络请求或新依赖。`file://` 与本地 HTTP 服务共用同一套脚本，存档仍使用现有浏览器本地存储。控制器、多人同步与服务器存档不在本次实现范围。

## 玩家操作与显示

- 靠近 NPC 后按 **E** 交谈。对话沿用现有逐字文本和选择面板；鼠标点击选项或使用方向键、确认键选择。未满足条件的分支显示锁定原因；每个选择节点都有结束对话的退路。
- 阿衡的主菜单将委托收进“我能做什么？”，背景与补给询问收进“聊聊这座宅子”；青禾的常规询问收进“打听庭院的事”。当前可推进的主线、支线交谈仍保留直接入口。任务页优先显示可交付的委托，随后显示可接取的委托；已接取但未完成、未解锁及已完成的接取/交付按钮隐藏，进行中的目标仍在任务日志查看。
- 子菜单与任务完成后的“返回主菜单”会替换当前选项列表；再次开始交谈也从收起的主菜单进入。菜单切换不重复计入交谈目标、不接取任务或发放奖励；任务页可随对话存档恢复。旧 `root / work` 节点保留原有任务动作下标，以兼容更新前停在选项上的存档，后续返回进入新菜单。
- 按 **Q** 或点击右上角“任务日志”打开日志。**J 保持原有攻击操作**。对话、背包等其他模态界面打开时不能叠加打开任务日志。
- 日志按“进行中 / 待接取 / 已完成 / 全部”筛选，左侧选择委托、右侧查看内容。目标展示当前进度、数量和进度条；收集目标标明提交时是否交付物品。
- 接取与提交均通过 NPC 对话。任务达成时显示“可提交”，不会在目标达成瞬间自动发奖。日志中可追踪或放弃任务；放弃须在面板内再次确认，**Esc** 可先取消确认。
- 最多追踪三项委托。右上角显示委托名、前两个未完成目标；全部目标达成后显示返回提示。窄屏仅显示第一项追踪摘要，完整内容仍在日志中。
- **Q / Esc** 关闭日志，**Tab / Shift+Tab** 在日志内部循环焦点。打开日志暂停战斗和世界计时；关闭时清空残留输入，避免按钮确认误触攻击。
- 日志使用深绿底、旧金色边线和像素字体。宽屏采用左右两栏；640px 以下通常改为横向滚动委托列表与下方详情，详情独立滚动，关闭按钮始终可达。500–640px 宽、500px 高以内的横屏保留紧凑两栏，给详情留出阅读空间。
- NPC 对话在 700px 以下窗口使用可滚动的全屏蒙层，沿用原有纸面对话框与选项框，不再受游戏画面 16:9 高度限制。退出时恢复原场景节点位置，普通剧情对话布局不变。

## 任务日志图片素材

七张用户提供的 PNG 已原样复制到 `project/frontend/assets/ui/`，源文件与工程文件的 SHA256 一致：

| 来源文件 | 工程文件 | 原始尺寸 | 用途 |
| --- | --- | --- | --- |
| 桌面 `任务面板.png` | `quest-panel-frame.png` | 1448×1086 | 任务日志主框、绿绒底面、金属边角与苔叶 |
| 桌面 `标题UI.png` | `quest-header.png` | 2115×744 | “任务日志”文字后的提灯装饰底片 |
| 桌面 `追踪卡片.png` | `quest-tracker-frame.png` | 1895×830 | 右上角任务追踪卡底板 |
| 桌面 `暂无任务纹章.png` | `quest-empty-emblem.png` | 1254×1254 | 当前分类没有任务时的日志与羽毛纹章 |
| 桌面 `分类标签普通.png` | `quest-tab-normal.png` | 2123×741 | 未选中分类的普通底板 |
| 桌面 `分类标签悬停.png` | `quest-tab-hover.png` | 2103×748 | 未选中分类的悬停及键盘焦点底板 |
| 桌面 `分类标签选中.png` | `quest-tab-selected.png` | 2138×736 | 当前分类的选中底板 |

`ui-frames.js` 为动态创建的日志提供 `G.UIFrames.mount`：主框通过 SVG 视口做九宫格显示，四角等比缩放，直边延展；标题底片裁去外围透明留白后等比显示，保持提灯形状。透明度清理仅作用于显示层，PNG 不重编码。装饰层不接收鼠标事件，标题、任务内容和按钮继续由 DOM 排版。

追踪卡采用九宫格，随目标数量调整高度，点击仍打开对应委托。空状态纹章等比显示，低矮横屏缩小至 68×75 显示区域。分类标签通过各自 SVG 视口对齐透明留白，以左右端头和中段三段显示；固定按钮尺寸及文字位置，状态变化只切换装饰层，选中态优先于悬停态。标签计数只更新文字节点，不移除素材；键盘焦点有独立轮廓。

`quests.css` 为桌面、窄屏和低矮横屏分别设置内容安全边距与标题尺寸；任务详情在主框内滚动，窄屏分类栏可横向滚动。所有图片在 `index.html` 中预加载。现有 HUD 素材 `hud-chip-frame.png` 继续使用独立原图。游戏区域很矮且玩家正在接近 NPC 时，沿用 NPC 提示的优先规则暂时隐藏追踪卡，离开后恢复。

## 代码职责

| 文件 | 职责 |
| --- | --- |
| `project/frontend/js/quests.js` | 任务定义校验、条件求值、生命周期、目标进度、奖励事务与事件 |
| `project/frontend/js/dialogue.js` | 对话树定义、条件入口、选项动作、事件回调，生成 Story 数据指令 |
| `project/frontend/js/npcs.js` | NPC 定义、可见场景角色与地图交互绑定 |
| `project/frontend/js/quest-data.js` | 栖灯庄园两位 NPC（阿衡、青禾）、阿衡的三件委托与分支对话数据 |
| `project/frontend/js/chapter1-data.js` | 第一章的剧情事件、剧情委托与白汀城的四位 NPC，见 [chapter1.md](chapter1.md) |
| `project/frontend/js/story.js` | 继续承担文本、选项、世界交互和暂停中的指令运行时 |
| `project/frontend/js/quest-ui.js` | 日志、筛选、追踪 HUD、放弃确认与键盘焦点管理 |
| `project/frontend/css/quests.css` | 日志与 HUD 的响应式布局 |

配置数据与运行时状态分离。定义返回副本，不允许 UI 直接修改真实进度；目标刷新通过库存变更、击杀及对话事件驱动。UI 订阅 `change` 标记脏数据，仅在状态或数据改变时重绘，不在每帧重建任务 DOM。

第一章可直接体验：门厅西南的守灯人阿衡（世界坐标 112, 496）提供“留一簇火”“廊下的异响”及前置委托“雨后的口信”；庭院长椅东侧的园丁青禾（496, 400）用于口信目标。守灯人的秘密分支同时检查声望与生锈的钥匙。

## 任务配置

```js
G.Quests.define([{
  id: 'supply',
  title: '夜巡补给',
  description: '为守夜人准备照明用品，并确认院落安全。',
  giver: '守夜人',
  objectives: [
    { id: 'matches', type: 'collect', target: 'match', count: 2,
      label: '收集两根火柴', consume: true },
    { id: 'slimes', type: 'kill', target: 'slime', count: 2,
      label: '击败两只史莱姆' },
    { id: 'report', type: 'talk', target: 'watcher', count: 1,
      label: '与守夜人交谈' }
  ],
  rewards: { coins: 20, reputation: 1,
    items: [{ id: 'bottled-fireflies', count: 1 }] }
}, {
  id: 'trusted',
  title: '信任之托',
  prerequisites: ['supply'],
  condition: { reputation: 1 },
  objectives: [{ id: 'talk', type: 'talk', target: 'watcher', count: 1 }],
  rewards: { coins: 10 }
}]);
```

`id`、每个目标的 `id` 必须唯一。前置任务必须存在，不能形成循环。类型为 `collect / kill / talk / flag`，数量必须为正整数。任务可附加 `completionCondition` 限制提交条件；普通 `condition` 只限制接取。

`flag` 目标的 `target` 是剧情变量名，进度实时读取该变量（布尔真与非数字文字按 1，数字取整），与 `collect` 读库存同理，变量回退时进度也回退。

**剧情委托**：定义里写 `scripted: true` 的委托由剧情指令 `{ t: 'quest', id, action: 'accept' | 'complete' }` 接取与结清，不经过 NPC 的接取 / 交付选项。它们不能放弃；接到之前不出现在任务日志的任何分类里；目标达成后日志显示"随剧情推进自动结清"。第一章的五段主线和两件支线用的就是这种委托，见 [chapter1.md](chapter1.md)。

状态流转：

```text
locked ──满足前置/条件──→ available
available / abandoned ──接取──→ active
active ──全部目标达成──→ ready ──NPC提交、发奖成功──→ completed
ready ──收集物品数量减少──→ active
active / ready ──确认放弃──→ abandoned
```

收集进度取当前背包持有量，因此接任务前已有的物品也算数；消耗物品后进度会回退。`consume: true` 的目标在提交时扣除对应物品；同一物品的多个交付目标分配可用数量，不能重复使用同一份库存。击杀与对话默认仅统计接取后的事件，放弃后清空，再接取从零累计；收集目标仍按真实库存计算。为击杀或对话目标指定 `retroactive: true` 可计入已记录的历史事件，放弃后重接也会恢复相应历史进度；`target: '*'` 匹配任意目标。示例“廊下的异响”使用这两个设置，避免玩家先清空怪物后接取任务无法完成。

奖励提交先检查全部目标、提交条件、物品定义、物品堆叠上限与背包容量，再一次性完成交付及奖励。空间不足时保留任务与物品。完成记录和奖励共同保存；重复提交与读档都不再发奖。

## 通用条件

对话树、入口、选项及任务共用 `G.Quests.test(condition)`：

```js
{ item: 'match', count: 2 }                // 当前持有量 >= 2
{ reputation: 3 }                         // npc_reputation >= 3
{ quest: 'supply', status: 'completed' }   // 默认 status 也是 completed
{ flag: 'opened', op: '==', value: 1 }    // == != > >= < <=
{ all: [{ reputation: 1 }, { item: 'rust-key' }] }
{ any: [{ item: 'lockpick' }, { item: 'rust-key' }] }
{ not: { quest: 'supply', status: 'completed' } }
```

兼容现有 Story 字符串条件，但配置中建议使用以上结构化形式。条件深度有限制，未知结构返回不满足，不执行 `eval` 或配置中提供的任意代码。

## 对话树配置

```js
G.Dialogue.define([{
  id: 'watcher.chat', npc: 'watcher', name: '守夜人', start: 'greeting',
  entries: [
    { condition: { quest: 'supply', status: 'ready' }, node: 'turnin' },
    { condition: { quest: 'supply', status: 'completed' }, node: 'thanks' }
  ],
  nodes: {
    greeting: { text: '天色不早了，愿意帮我准备夜巡吗？', choices: [
      { label: '夜巡需要准备什么？', next: 'details' },
      { label: '我来帮忙。', condition: { quest: 'supply', status: 'available' },
        disabledText: '已经接取了这份委托',
        actions: [{ type: 'accept', quest: 'supply' }], next: 'accepted' },
      { label: '以后再说。' }
    ] },
    details: { text: '两根火柴，清理附近的史莱姆，再回来告诉我。', next: 'greeting' },
    accepted: { text: '多谢。按 Q 可以查看目标进度。' },
    turnin: { text: '准备妥当了吗？', choices: [
      { label: '提交委托。', condition: { quest: 'supply', status: 'ready' },
        actions: [{ type: 'complete', quest: 'supply' },
          { type: 'emit', event: 'watcher.supplied', payload: { chapter: 1 } }], next: 'thanks' },
      { label: '稍后回来。' }
    ] },
    thanks: { text: '这份人情，我记下了。' }
  }
}]);
```

`entries` 按顺序检查条件，选中第一个匹配入口，均不匹配时使用 `start`。`next` 指向同一棵树内的节点；省略代表结束。选择节点自动补充退出选项，防止所有分支不可用时卡住玩家。锁定选项默认可见且显示原因；`hideWhenLocked: true` 可隐藏它。

选项 `actions` 可用：

| 类型 | 字段 | 效果 |
| --- | --- | --- |
| `accept / abandon / complete` | `quest` | 调用任务状态操作 |
| `item` | `item`, `amount` | 增减库存物品 |
| `reputation` | `amount` | 增减 `npc_reputation` |
| `emit` | `event`, `payload` | 派发注册的回调事件 |
| `call` | `event` | 结束对话，接着播放指定 id 的剧情事件 |

每个选项最多一个状态修改动作，可附加多个 `emit`，并可用一个 `call`（或一个 `ending`）收尾。需要多个修改步骤时拆成独立节点，把统一的交付与奖励放入任务定义，或用 `call` 把这场戏交给剧情事件去写。选项提交时会再次检查条件，避免选项显示后库存/声望变化导致错误执行。

地图交互点仍用 Story 事件定义，命令中加入 `{ t: 'dialogue', id: 'watcher.chat' }`。也可在处于 `playing` 时调用 `G.Dialogue.start('watcher.chat', G.Game)`。一次交谈开始只发送一次 `talk` 目标事件，不按节点重复计数。

## API、回调与存档

```js
G.Quests.accept('supply', G.Game);
G.Quests.notify('kill', 'slime', 1, G.Game);
G.Quests.notify('talk', 'watcher', 1, G.Game);
G.Quests.sync(G.Game);                       // 库存变更后同步收集目标
G.Quests.complete('supply', G.Game);          // false 时读取 lastError()
G.Quests.get('supply');                      // {id, definition, status, progress, ...}
G.Quests.track('supply', true, G.Game);       // 至多 3 项，可持久化
G.Quests.tracked();                          // 被追踪的任务 id 数组

var stop = G.Quests.on('completed', function (event) {
  // observer；回调错误不会重新发奖
});
G.Dialogue.on('watcher.supplied', function (payload, game) {
  // 场景音效、剧情解锁、统计等扩展在应用代码中实现
});
stop();
```

任务事件包括 `accepted / abandoned / completed / progress / ready / tracked / change`；对话生命周期事件包括 `start / node / choice / end`，还支持自定义 `emit` 事件。`on` 返回取消订阅函数，也可用 `off(name, handler)`。

任务运行状态通过 `exportState / loadState / reset` 保存恢复，未知任务与无效进度被忽略或规整，旧存档缺少任务字段时使用空记录。对话运行栈只保存 JSON 指令，不把 JavaScript 闭包写入存档。奖励已完成状态、持有物品、声望和追踪列表需要随现有 Story 存档及会话快照一起保存恢复。

集成入口：在页面加载 `quests.js`、`dialogue.js`、任务对话数据、`quest-ui.js` 和 `quests.css`；在 `Game.init` 调用 `G.QuestUI.init(this)`，在更新入口调用 `G.QuestUI.update(this)`，`quests` 状态阻止世界模拟。收集进度由 Story 物品变更同步，击杀进度由敌人首次死亡通知，对话进度由树入口通知。

## 验证

核心逻辑：`node --test project/frontend/test/quests.test.cjs project/frontend/test/dialogue.test.cjs`。

真实浏览器：`node project/frontend/test/npc-quests-browser.test.cjs --screenshots`；加 `--file` 可验证直接打开本地 HTML。测试使用本机 Edge，无第三方测试依赖；`EDGE_PATH` 可指定 Chromium 可执行文件。截图写入 `output/npc-quests/`。

浏览器测试覆盖靠近 NPC 按 E、禁用选项、鼠标与键盘接取、日志暂停、放弃重接、实际物资事件、战斗死亡通知、奖励与库存、前置解锁、跨地图交谈、自定义回调、对话中读档、日志读档及 390px 窄屏布局。

此次素材接入已通过 HTTP 与 `file://` 浏览器流程验证，并检查 1920×1080、800×600、640×360、390×720、320×568、812×375，以及 1280×720 的 1.25 和 2 倍像素密度布局：主框、标题和关闭按钮均处于有效范围，详情可滚动，浏览器无报错。桌面效果见 `output/npc-quests/journal.png`，窄屏效果见 `output/npc-quests/journal-mobile.png`。

追踪卡、空状态和分类标签接入后重跑浏览器流程，并在 1280×720、390×720、320×568、640×360、812×375 和 2 倍像素密度下验证新增素材。已检查追踪卡点击打开对应任务、标签普通/悬停/选中优先级、切换前后边界不变、键盘激活分类、空纹章和窄屏滚动。效果见 `output/npc-quests/tracker-art.png`、`journal-tabs-hover.png` 和 `journal-empty-art.png`。
