# 对话旁立绘显示判定标准

日期：2026-11-25。范围：当前工作区版本的正片、程序化示例、NPC 对话，以及资源加载、切场景和读档过程。本文规则已接入游戏运行代码。普通剧情、NPC 对话、选项、读档、布局和资源加载使用同一套判定；第 1 节保留接入前的审计证据，第 9 节列出当前接口与编写示例。

**统一原则：立绘属于当前对话节点的明确人物主体。仅在对话有效、类型允许、人物身份可公开且已进入当前演出、剧情与布局允许、对应资源加载成功时显示。没有明确人物主体的文字默认隐藏。地图、显示姓名和上一句的立绘不能独立决定是否显示。**

## 1. 接入前规则与混乱根源（历史审计）

接入前执行链：

```text
Story 的 say / choice ──────────────────────┐
NPC 对话树 → Dialogue.nodeCommands → say / choice
                                          ↓
Story.showBox(who, text, portrait)
                                          ↓
Portrait.showFor → 单句配置 / 姓名映射 / 地图默认
                                          ↓
Portrait.show / hide → 图片、CSS 类、计时器
                                          ↓
QuestUI.syncDialogue → 窄屏 NPC 布局 → CSS 再次隐藏
```

| 位置 | 当前规则 | 不一致的原因 |
| --- | --- | --- |
| `portrait.js:12–18, 46–49` | 只有 `wanderer` 一张主角图；“你、主角、旁白、剑士、旅人”均映射主角。“石柱、???”映射空值；其他姓名回退到门厅／地窖的主角默认图。 | 旁白、未知人物和主角共用人物身份；文字类型与地图绑定。换成“？？？”或未登记姓名即可绕过隐藏规则。 |
| `portrait.js:151–166` | 单句 `false` 隐藏；字符串指定资源；对象自身的 `id` 优先于姓名与地图。裸 `null` 被转成空对象，继续自动映射。 | `portrait: null` 与 `portrait: { id: null }` 含义相反。注释中的“显式 null”实际适用于映射值／对象 id，不能泛化到所有配置。 |
| `dialogue.js:108, 113, 138` | NPC 节点没有配置时继承树配置；树也没有配置时强制传 `false`。姓名使用 `node.who || tree.name`。 | 普通 Story 缺省为自动，NPC 缺省为关闭；即使 NPC 树内写“你”也关闭。显式空姓名被替换成 NPC 姓名，无法表达无名叙述。 |
| `map-data.js:524–867` | 正片 37 条 say 均没有 who。门厅 17 条中 16 条自动、1 条显式关闭；地窖 10 条全部自动；庭院 7 条、森林 3 条全部显式关闭。 | 26 条室内对白依赖主角地图默认，11 条其他对白靠逐句关闭。同类调查、拾取、点灯文本随区域改变显示结果。 |
| `story.js:540–547, 1290–1306` | choice 在 showBox 后无条件设置 listening；读档恢复只调用 showBox、fillChoices。 | 单句指定 tense 被覆盖；默认 choice 正常播放为 listening，读档后为 speaking；指定 tense 的 choice 读档后又恢复 tense。 |
| `quest-ui.js:334–353; quests.css:172–183` | 用事件 id 前缀判断 NPC 会话；视口宽度 ≤700px 时全屏显示，并用 CSS 隐藏立绘。 | 与立绘模块各自判定。配置了有效立绘的 NPC 会话可能模块 visible=true、画面 display:none；事件重命名也可能改变布局。 |
| `portrait.js:72–121; style.css:808` | 图片预载完成前就设置 shown、show、aria-hidden=false；loading 类再把图变透明。跨人物换图时，有旧 src 且没有重新进场就继续显示旧图。 | “请求显示”被当成“已经显示”。新说话者已切换而资源尚未到达时，旧人物仍可能留在画面。 |
| `portrait.js:127–171` | hide 不清空 currentId；setScene 在 !shown 时直接返回。 | 隐藏后 current().id 仍可能是旧／待加载人物。依地图默认隐藏后，切回有默认图的地图也不自动恢复，结果依赖操作历史。 |

以上核心问题已通过加载实际 Story、Dialogue、Portrait 模块的 Node VM 复现。点灯／开门结果文本的检查从确认道具后实际执行的 cmds 开始，未把打开道具选择器当作开始对白。

资源与测试的事实边界：

- 2026-11-25 素材接入：正式目录保留主角立绘，并新增阿衡、青禾、沈鹤亭、岑九、老冯、杜婶、陆廷舟、残魂的同名 PNG。`portrait.js` 将这八张图分别绑定到 `keeper / gardener / chief / antiquarian / gatekeeper / mother / master / remnant`，每张图的 `ownerId` 与角色一致。残魂已有素材，但仍受身份与声音演出规则限制。
- `story-data.js` 是程序化示例：21 条文本中有 13 条旁白、2 条“你”、4 条“石柱”、2 条“???”，均使用自动配置。它与正片的数据写法不同。
- `endings-data.js:91–143` 的“系统测试”文本来自可选工厂，不会自动注入正片；手动调用时也会受未知姓名的地图回退影响。
- `portrait.test.cjs:99,151` 将“旁白显示主角”和“未映射者跟随地图”固定为旧行为。`test/map.html:470–474` 直接调用石柱姓名映射，没有验证正片 `cellar.stele` 的空 who 数据。`dialogue.test.cjs` 使用无 DOM 环境且未加载 Portrait，不能验证立绘联动。现有测试通过不代表规则一致。

## 2. 统一数据含义

保持执行指令 `t: 'say' | 'choice'`；增加独立的文本语义，不用 say／choice 代替文本类型。以下字段是统一标准的新接口。

| 字段 | 合法值／用途 |
| --- | --- |
| `dialogueType` | `speech` 人物发言、`thought` 人物内心活动、`narration` 叙述、`document` 碑文／书信／记录、`system` 教程／操作／结果通知。 |
| `speakerId` | 稳定角色 id，如 `wanderer / keeper / gardener`；`null` 为没有人物说话者；`unknown` 为未揭示身份的声音。 |
| `who` | 只用于显示姓名。中文称呼、装饰符号、翻译与空姓名不改变明确登记的角色身份。 |
| `sessionType` | `story / npc`，由事件或对话树设置，保存到当前语义节点。NPC 作用域内的主角回复仍为 npc；单句不得降为 story 来绕过窄屏限制。 |
| `portrait.mode` | `auto` 使用文本类型与角色规则；`show` 显式请求该节点的人物演出；`hide` 显式关闭。show 仍受身份、剧情、布局和资源条件限制。 |
| `portrait.targetId` | 人物主体 id。speech／thought 只能等于 speakerId；旁白需要显式 show 和明确 targetId 才可表现人物反应。 |
| `portrait.id` | 可选的立绘资源 id；必须属于主体角色。缺省使用角色自身 portraitId。 |
| `portrait.visibleWhen` | 可选的、可序列化的条件，使用现有 `G.Story.test`／任务条件能力求值；假或求值失败时隐藏。 |
| `portrait.state / expression / side` | 强调状态、表情与左右位置，仅在通过显示判定后生效。 |

角色数据必须提供当前演出的 `identityPublic`（外观可公开）、`visualized`（人物在当前演出中可被呈现）、`portraitId`。可用 `portraitAllowed: false` 明确禁用该角色演出。资源登记须有 `ownerId` 与默认 `src`，不能把别人的图作为缺省图。

“进入当前演出”包括现场对话人物、明确的内心主体，以及剧本已安排可见形象的回忆／幻影；不要求其 3D 模型恰好在摄像机取景框内。只有声源、管道传声、未显形幻影、未安排人物画面的远程通信，`visualized=false`，隐藏。要在远程／回忆中呈现已知角色，必须由该节点明确建立可公开的视觉演出，不能单凭声音或某个姓名打开。

### 配置值只保留一种解释

先选择配置：**节点／单句 > 当前树或事件的显式默认 > auto**。使用整项覆盖，不隐式逐字段合并；上一句不属于默认来源。if／选项分支沿用所属事件的默认；call／goto 使用被调用事件的 portrait 默认，并保留已进入的 NPC 会话类型。调用帧的默认随运行快照保存。

| 输入值 | 统一后的含义 |
| --- | --- |
| 省略／undefined | 继承当前作用域默认；作用域也省略时为 auto。 |
| null、false | hide。null 不再恢复自动映射。 |
| true | auto，覆盖作用域的 hide。 |
| 非空字符串 | 旧格式的 show，字符串为资源 id；仍要验证资源所属人物。 |
| `{ id: null }` | 旧格式的 hide。 |
| `{ id: 'wanderer', ... }` | 旧格式的 show。 |
| 只有 side／expression／state 的对象 | auto，并使用该对象的表现参数。 |
| `{ targetId: 'wanderer' }` | show；新剧本应同时明写 mode。 |
| 空字符串、数字、数组、非法 mode／资源 id | 配置错误，隐藏并记录原因，不回退地图。 |

标准格式 auto／hide 不得同时携带 id 或 targetId；矛盾对象按配置错误隐藏。show 不是强制越过所有门槛的开关。

新字段存在时，dialogueType 与 speakerId 决定语义，who 可以为空而不改变明确的人物身份。例如 `thought + wanderer + who: ''` 仍然显示主角的内心活动。显式 `speakerId: null` 不继承 NPC 身份或显示姓名；speech／thought 缺少人物身份时隐藏并报告配置问题。已经提供 dialogueType 的节点不会从 who 补人物 ID；完全省略 who 的 NPC 节点仍可按下述稳定 npc id 默认继承。

兼容旧 NPC 数据时，只有缺少 speakerId、完全省略 who，且未明确指定非人物文本类型，才从树的稳定 npc id 继承人物身份，缺省类型为 speech。旧节点显式 `who: ''` 要保留；没有新的语义字段时按 narration 处理。明确的 narration／document／system 不继承树的发言者。新节点应明确填写 dialogueType 和 speakerId，主体／资源等矛盾配置要在数据校验阶段报告。

## 3. 默认显示条件与明确例外

下表均以活动对白、无阻断、布局允许为前提；“显示”还要求主体可公开、可呈现且自身资源已加载。

| 文本／会话情况 | 判定 | 默认强调 |
| --- | --- | --- |
| 主角或已知 NPC 现场发言，speech | 显示当前 speakerId 的图。NPC 无自身资源则隐藏。 | speaking |
| 主角或已知角色的内心活动，thought | 显示该内心主体；不能因为文字含“你”就自动判成独白。 | thinking |
| 环境描写、动作结果、无名文字，narration | auto 隐藏。 | 无 |
| 旁白节点明确指定 `mode: show, targetId` | 显示可公开、可呈现的指定人物反应；该人物不被当作旁白的说话者。 | thinking |
| 碑文、书信、档案、刻字，document | 隐藏，包括带作者姓名的文献。若进入作者发言的回忆，另起 speech 节点。 | 无 |
| 教程、操作说明、获得／不足／容量提示、纯系统输入，system | 隐藏；显式 show 也不改变文本类型。 | 无 |
| 不明声音、???／？？？、身份尚未揭示的人物 | 隐藏；不得用主角默认图或真实人物图暴露身份。 | 无 |
| 已知人物只有声音，未安排可见形象 | 隐藏。人物明确可视化之后再重新判断。 | 无 |
| speech 类型的 choice／人物提问的输入阶段 | 显示提问者／当前发言者，等待玩家回应。 | listening |
| thought 类型的 choice／主角内心决定 | 显示思考主体。 | thinking |
| 无人物主体的 choice／系统输入 | 隐藏；选项标签不是说话者，不继承上一句立绘。 | 无 |
| NPC 会话，视口宽度 ≤700px | 使用 NPC 全屏文字布局，隐藏所有旁立绘，包括该会话内的主角回复。 | 无 |
| 普通剧情会话，窄屏 | 仍按上面的语义规则显示，采用现有缩放布局。 | 按类型 |

窄屏是一个**明确的布局例外**：由会话元数据的类型与视口宽度选择 `npc-fullscreen`，并把 `layoutAllowsPortrait=false` 交给同一个判定器。不能依赖事件 id 前缀或只在 CSS 中关图。回到 >700px 后，按当前节点重新计算，不以此前 shown=false 为理由跳过。

`state` 的最终优先级：**当前配置里的合法显式 state > 以上类型／阶段默认**。非法 state 使用对应默认，不能一律退回 speaking。choice 不得在判定后无条件 setState('listening')。表情、站位、明暗样式不会打开已经被隐藏的立绘。

## 4. 剧情状态与规则优先级

按以下顺序判定，首个不满足的条件给出隐藏原因；任何 show 配置都不能越过这些门槛。

1. **对白上下文**：game.state 为 story、解释器正在运行、当前对话框打开，并且有当前 say／choice 节点。仅“剧情正在运行”不足以显示，尚未出现对话框的 wait 仍隐藏。
2. **呈现阻断**：切场景／门转场或其他遮断对白的模态界面期间隐藏。
3. **布局能力**：当前布局允许立绘；NPC 窄屏全屏模式隐藏。
4. **配置有效性与关闭**：先规范配置；非法值或最终 mode=hide 立即隐藏。
5. **文本和身份**：document／system 隐藏；未知说话者隐藏。
6. **人物主体**：auto 只为 speech／thought 解析当前 speakerId；narration 只接受显式 show 的 targetId。主体缺失、说话者与指定主体冲突时隐藏。
7. **剧情条件**：visibleWhen 必须成立；当前剧情允许展示；角色已登记、外观可公开、当前演出可呈现且未被禁用。
8. **资源归属和可用性**：资源属于该主体并且有有效路径；加载成功才进入显示阶段。缺失／失败隐藏，加载中保持未显示。

```mermaid
flowchart TD
    A[当前有效对话节点] --> B{上下文、布局与配置允许?}
    B -- 否 --> H[隐藏并记录原因]
    B -- 是 --> C{文本类型与人物主体明确?}
    C -- 否 --> H
    C -- 是 --> D{身份、当前演出与剧情条件允许?}
    D -- 否 --> H
    D -- 是 --> E{主体自身资源有效?}
    E -- 否 --> H
    E -- 是 --> F{图片已加载?}
    F -- 失败 --> H
    F -- 加载中 --> L[等待资源，不标记为已显示]
    F -- 成功 --> V[提交正确人物、状态与布局]
```

`auto / touch / interact` 决定事件如何启动；`once / seen / interactions` 决定能否启动或记录交互；任务接取／完成状态、物品、声望决定入口与分支。**这些值不直接决定立绘**，只有它们改变当前节点、当前人物演出或显式 visibleWhen 时才影响显示。尤其不能要求“seen=false 才显示”：当前 Story 在事件开跑时就已写 seen。

黑暗／室外、地图 id、重复调查、任务标记图案、触发距离、文字长短、输入方式均不单独改变人物显示资格。后续剧情中的回忆、幻影、揭示与角色离场按上面相同规则更新人物演出；没有隐含的“恐怖场景自动收图”分支。

## 5. 生命周期和显示状态

| 阶段 | visible()／有效立绘 | 渲染与布局要求 |
| --- | --- | --- |
| hidden | false；当前显示人物为空 | 图层不可见，不占人物列；可保留图片缓存与待复查的当前节点。 |
| loading | false；待加载主体单独记录 | 不显示上一人物、不标记 show／aria-hidden=false、不占无图的人物列。 |
| shown | true；身份必须等于实际提交的图片 | 图层、show、has-portrait、with-portrait、aria 状态一起提交。 |
| exiting | false；旧图仅用于退场过渡 | 撤销有效显示，允许现有约 180ms 淡出；最迟 190ms 释放人物列。不得把退场图作为当前说话人物。 |

- 每个新的 say／choice 都重新判定；同一人物、同一图片连续台词复用图片与构图，不重复进场。
- wait、震屏、音效、闪屏不是新对话节点：仍保留上一节点及其强调状态，前提是其对话框保持打开。没有上一可见节点则隐藏。若等待期间转场，转场阻断优先。
- 同角色换表情可以在预载期间保持旧表情；跨人物换图先退出旧人物，避免新姓名配旧图。只提交仍属于当前节点、当前场景版本的加载结果。
- 隐藏、换人、切场景与结束对白均使旧加载回调失效；新台词取消旧退场定时器。基础资源失败隐藏并记录；未登记表情退回同角色默认图，已登记但加载失败的表情按资源错误隐藏，不替换成其他人物。
- 结束／中止剧情、返回菜单、重开、死亡／结算、进入结局页时清除当前有效人物与对白上下文，并取消加载和动画。普通退场可淡出；场景／遮断界面切换立即隐藏。
- 切图、身份揭示、角色入场／离场、visibleWhen 依赖变更、资源状态变化、视口布局变化时重新计算**当前活动节点**；即使之前隐藏也要计算。没有活动节点时，变化不能自行显示立绘。
- 读档先恢复语义节点、最终配置、人物与剧情状态，再调用同一判定器；禁止直接恢复旧 DOM 类、立绘的 shown 标记或计时器。解释器的文字打字进度独立恢复。新播与读档的主体、state、side、expression 应一致。
- 旧存档 `portraitDefault=true` 时，保存的 portrait:null 表示原先缺省，应按 undefined 迁移；`portraitDefault=false` 且 portrait:null 才表示显式配置，按新标准 hide。没有可靠文本类型元数据时用兼容分类，不靠地图猜人物。
- `current()` 分开报告目标人物、已提交人物、阶段与原因。hidden 的有效显示 id 为空；loading 不能被 visible() 报告为 true。保留缓存 src 不等于当前人物还在显示。

## 6. 可运行的参考判定函数

函数处理已规范的文本类型、稳定角色 id 与运行上下文，不读写 DOM。普通 Story、NPC 编译结果和读档恢复都应调用它，再由同一个渲染器执行结果。表中的 shouldDisplay 表示有显示资格；visible 仅在资源 ready 时成立。退场是渲染器的短暂过渡，函数返回的是本次目标状态。

```javascript
function normalizePortraitPolicy(value) {
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const invalid = () => ({ mode: 'invalid' });
  const nonempty = v => typeof v === 'string' && v.trim().length > 0;
  const data = (v, depth, parents) => {
    if (depth > 32) return false;
    if (v === undefined || v === null || ['string', 'boolean'].includes(typeof v)) return true;
    if (typeof v === 'number') return Number.isFinite(v);
    if (typeof v !== 'object' || parents.includes(v)) return false;
    return Object.keys(v).every(key => data(v[key], depth + 1, parents.concat([v])));
  };

  if (value === undefined || value === true) return { mode: 'auto' };
  if (value === null || value === false) return { mode: 'hide' };
  if (typeof value === 'string') return nonempty(value)
    ? { mode: 'show', id: value } : invalid();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  try { if (!data(value, 0, [])) return invalid(); } catch (e) { return invalid(); }

  const p = Object.assign({}, value);
  if (p.mode === undefined) {
    if (own(p, 'id') && p.id === null) return { mode: 'hide' };
    p.mode = own(p, 'id') || own(p, 'targetId') ? 'show' : 'auto';
  }
  if (!['auto', 'show', 'hide'].includes(p.mode)) return invalid();
  if (p.mode !== 'show' && (own(p, 'id') || own(p, 'targetId'))) return invalid();
  if (own(p, 'id') && !nonempty(p.id)) return invalid();
  if (own(p, 'targetId') && !nonempty(p.targetId)) return invalid();
  return p;
}

function decidePortrait(c) {
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const hidden = reason => ({
    shouldDisplay: false, visible: false, status: 'hidden', reason,
    characterId: null, portraitId: null, renderedPortraitId: null
  });
  const n = c.node;
  if (c.gameState !== 'story' || !c.storyActive || !c.dialogueVisible || !n)
    return hidden('dialogue_inactive');
  if (!['say', 'choice'].includes(n.t)) return hidden('no_display_node');
  if (c.transitioning || c.modalBlocksDialogue) return hidden('presentation_blocked');
  if (c.layoutAllowsPortrait !== true) return hidden('layout_blocked');

  const raw = n.portrait === undefined ? c.defaultPortrait : n.portrait;
  const p = normalizePortraitPolicy(raw);
  if (p.mode === 'invalid') return hidden('invalid_policy');
  if (p.mode === 'hide') return hidden('explicit_hide');
  if (!['speech', 'thought', 'narration', 'document', 'system'].includes(n.dialogueType))
    return hidden('invalid_dialogue_type');
  if (['document', 'system'].includes(n.dialogueType)) return hidden('text_only');
  if (n.speakerId === 'unknown') return hidden('unknown_speaker');

  let characterId;
  if (n.dialogueType === 'narration') {
    if (p.mode !== 'show' || !p.targetId) return hidden('narration_without_focus');
    characterId = p.targetId;
  } else {
    if (typeof n.speakerId !== 'string' || !n.speakerId.trim())
      return hidden('speaker_missing');
    characterId = n.speakerId;
    if (p.targetId && p.targetId !== characterId) return hidden('subject_mismatch');
  }
  if (own(p, 'visibleWhen')) {
    if (typeof c.testCondition !== 'function') return hidden('condition_context_missing');
    try {
      if (!c.testCondition(p.visibleWhen)) return hidden('condition_false');
    } catch (e) { return hidden('condition_error'); }
  }
  if (c.storyAllowsPortrait === false) return hidden('story_blocked');

  const characters = c.characters || {};
  const actor = own(characters, characterId) ? characters[characterId] : null;
  if (!actor) return hidden('character_unregistered');
  if (actor.identityPublic !== true) return hidden('identity_unrevealed');
  if (actor.visualized !== true) return hidden('voice_only');
  if (actor.portraitAllowed === false) return hidden('character_blocked');

  const portraitId = p.id || actor.portraitId;
  const sources = c.sources || {};
  const asset = typeof portraitId === 'string' && own(sources, portraitId)
    ? sources[portraitId] : null;
  if (!asset || typeof asset.src !== 'string' || !asset.src.trim())
    return hidden('asset_missing');
  if (asset.ownerId !== characterId) return hidden('asset_owner_mismatch');

  const requested = typeof p.expression === 'string' && p.expression
    ? p.expression : 'neutral';
  const expressions = asset.expressions || {};
  const alternative = own(expressions, requested) ? expressions[requested] : null;
  const hasExpression = typeof alternative === 'string' && !!alternative.trim();
  const src = hasExpression ? alternative : asset.src;
  const assetState = (c.assetStates || {})[src] || 'unrequested';
  if (assetState === 'failed') return hidden('asset_error');
  if (!['unrequested', 'loading', 'ready'].includes(assetState))
    return hidden('invalid_asset_state');

  const defaultState = n.dialogueType === 'thought' || n.dialogueType === 'narration'
    ? 'thinking' : n.t === 'choice' ? 'listening' : 'speaking';
  const state = ['speaking', 'listening', 'thinking', 'tense'].includes(p.state)
    ? p.state : defaultState;
  const side = ['left', 'right'].includes(p.side) ? p.side
    : asset.side === 'right' ? 'right' : 'left';
  const ready = assetState === 'ready';
  return {
    shouldDisplay: true, visible: ready, status: ready ? 'shown' : 'loading',
    reason: ready ? 'eligible' : 'asset_loading',
    characterId, portraitId, renderedPortraitId: ready ? portraitId : null,
    src, expression: hasExpression ? requested : 'neutral', state, side
  };
}
```

最小输入示例：

```javascript
const input = {
  gameState: 'story', storyActive: true, dialogueVisible: true,
  transitioning: false, modalBlocksDialogue: false,
  layoutAllowsPortrait: true, storyAllowsPortrait: true,
  node: { t: 'say', dialogueType: 'thought', speakerId: 'wanderer' },
  characters: {
    wanderer: { identityPublic: true, visualized: true, portraitId: 'wanderer' }
  },
  sources: {
    wanderer: {
      ownerId: 'wanderer', src: 'assets/portraits/cape-swordsman-lantern.png'
    }
  },
  assetStates: { 'assets/portraits/cape-swordsman-lantern.png': 'ready' }
};
decidePortrait(input); // visible=true、state=thinking
```

实际接入时由当前节点与场景构建 characters 中的状态；`testCondition` 连接 `G.Story.test`。NPC 资源未提供时，不人为登记为主角资源。参考函数不负责推断句子含义；逐句分类应写进剧情数据并在编译时校验。

## 7. 当前内容按统一标准归类

| 现有内容 | 统一分类与结果 |
| --- | --- |
| hall.awake 开头两句：地板、熄掉的灯 | 明确作为主角 thought，speakerId=wanderer，显示 thinking。 |
| hall.awake 的回忆与楼上闷响、阿衡的外貌 | narration，默认隐藏；要表现主角反应另明确演出主体。 |
| hall.awake 中阿衡的话 | speech + keeper。第一句的显示姓名是"苍老的声音"，身份仍是 keeper；显示阿衡自己的立绘。 |
| hall.awake 的"先说什么"与第一章其余的内心抉择 | thought 类型的 choice，显示主角，默认 thinking。 |
| hall.awake 末句：WASD／E／J／Q | system，隐藏。 |
| cellar.enter “比楼上冷得多” | 可明确作为主角 thought，显示；后面的石壁与脚步描写归 narration，隐藏。 |
| hall.tools、引火箱、萤火虫匣、封火匣及空箱反馈 | 客观调查／拾取归 narration；使用方法、容量限制归 system；均默认隐藏。混合文本需要时拆成两类，不通过“你”字决定。 |
| hall.lamp 与 courtyard.lamp，及点亮后的反馈 | 相同 narration 规则，隐藏；开门的动作结果同样隐藏。 |
| cellar.stele 与庭院／林间长椅刻字 | 原文归 document，调查／重复反馈归 narration，均隐藏；不能依赖把 who 改成“石柱”来关图。 |
| cellar.altar 的未知呼唤 | 环境叙述隐藏；拆出的未知声音为 speech + unknown，也隐藏。 |
| 阿衡、青禾现场对白 | speech + keeper／gardener，auto；显示各自同名 PNG。主角回复独立用 wanderer。 |
| 第一章新增人物：都长、岑九、老冯、杜婶 | speech + chief／antiquarian／gatekeeper／mother，由 NPCs.define 登记，显示各自同名 PNG。 |
| 陆廷舟（只在地窖现身，没有地图交互站位） | speech + master；在 chapter1-data.js 末尾登记为地窖的角色，显示陆廷舟.png。 |
| 残魂 | speech + remnant，显示姓名先是"？？？"后是"残魂"。只有声音且身份未揭开：登记为 identityPublic=false、visualized=false，始终隐藏；主角开口的答话用 speech + wanderer，照常显示。 |
| 程序化示例中的“旁白” | narration 默认隐藏；确需主角演出时改 thought 或显式旁白焦点。石柱、??? 仍按 document／unknown 隐藏。 |
| EndingsData.demoEvent 的“系统测试” | system，所有地图一致隐藏。 |

显式 dialogueType 与 speakerId 优先。仅在缺少这些新字段时按兼容规则分类：已登记人物称呼 → speech；旁白／空姓名 → narration；石柱／碑文标签 → document；???／？？？ → speech + unknown。NPC 中完全省略姓名可按第 2 节继承 npc id，而显式空姓名保留为空。其他未登记姓名默认没有可用角色，不回退地图。新剧本不依赖这些称呼推断。

## 8. 接入与验收要求

接入点：

1. `portrait.js` 去除姓名“旁白→主角”和地图人物默认；统一配置规范化、资源归属、阶段与隐藏原因。show／hide 负责执行判定结果。
2. `story.js` 为每个当前节点保留 dialogueType、speakerId 和完整配置，调用统一判定器；去除 choice 之后的无条件状态覆盖。读档复用同一路径。
3. `dialogue.js` 以稳定 npc id 编译人物身份；缺省改 auto，显式空姓名／null 不被真值回退覆盖。换说话者重新解析其资源，不能继承别人的图片。
4. `quest-ui.js / quests.css` 用会话类型选择布局，布局限制进入判定器；CSS 只落实相同结果。setScene／布局变化不能以旧 shown=false 跳过。
5. `map-data.js / story-data.js` 按第 7 节补齐节点语义；作用域 show 的资源必须属于实际主体。更新旧测试中的地图默认／旁白预期，并增加完整数据到 DOM 的联动检查。

验收矩阵：

| 输入／变化 | 统一预期 |
| --- | --- |
| 同一主角 thought 放到四张地图 | 四张图均显示主角，默认 thinking。 |
| 同类点灯、碑文、教程放到四张地图 | 均隐藏，地图不能改变结果。 |
| raw null／false／旧格式 id:null | 全部隐藏。undefined 才继承。 |
| 树默认 hide，当前节点 true | 当前节点 auto；符合条件时显示。下一节点重新使用其默认。 |
| 旁白 auto／明确 show + targetId | 前者隐藏，后者按指定人物条件显示。 |
| NPC 无资源／补齐所属资源 | 前者隐藏，后者显示 NPC，均不替换成主角。 |
| 未知人物显式指定真实图／外观未公开 | 隐藏，不暴露身份。 |
| speakerId=keeper 却指定 wanderer 图 | 隐藏并报告 resource owner mismatch。 |
| visibleWhen 为假，即使 mode=show | 隐藏；条件变真后复查当前节点。 |
| speech choice／thought choice | 默认 listening／thinking；显式 tense 均保留。 |
| 同一 choice 新播／保存后恢复 | 主体、显示结果与强调状态一致。 |
| NPC 会话 700px／701px | 700px 全屏文字并隐藏；701px 按当前节点重新判断。 |
| 加载中／失败／旧请求迟到 | 加载中 visible=false；失败隐藏；过期请求不能复活图片。 |
| 隐藏后再切图／视口变宽 | 有活动节点就重新判断；无活动节点始终隐藏。 |
| 同人物连续台词／换人物 | 前者复用、不重播进场；后者不能把旧人物展示给新说话者。 |
| wait 前没有对白／已有有效对白 | 前者隐藏；后者保留上一节点，转场和关闭优先。 |
| 正常结束、中止、菜单、死亡、结局 | 有效立绘清空，旧异步回调不能恢复。 |

验证记录：接入前的 portrait / dialogue 20 项测试和参考函数 65 项检查属于历史审计，不能代替当前验收。接入后的自动化测试与真实页面回归见第 9 节。

## 9. 已接入的接口与内容编写

当前运行链：

```text
Story.say / choice / restoreRuntime
NPC 树 → Dialogue.nodeCommands ──────┘
                  ↓
PortraitRules.normalizeNode（类型、主体、整项配置、会话类型）
                  ↓
Portrait.setNode / refresh → PortraitRules.decide
                  ↓
hidden / loading / shown / exiting → DOM 与资源缓存

QuestUI → PortraitRules.layoutFor → 同一布局限制
剧情变量与任务变化、角色／资源登记、场景和视口变化 → refresh 当前节点
```

运行文件与职责：

- [portrait-rules.js](C:/Users/Administrator/Desktop/game/project/frontend/js/portrait-rules.js)：唯一的配置规范化、节点分类、布局选择与纯判定函数；在 portrait / story 前加载。
- [portrait.js](C:/Users/Administrator/Desktop/game/project/frontend/js/portrait.js)：建立角色演出状态，预载并提交图片，取消过期请求，维护 DOM、可访问性状态和诊断原因。Game 只在呈现上下文改变时触发刷新。
- [story.js](C:/Users/Administrator/Desktop/game/project/frontend/js/story.js)：记录当前语义节点与调用帧默认。运行快照 version 2 保存规范化的 displayNode；兼容 version 1 的 portraitDefault 区分，重复读档不会修改传入快照。
- [dialogue.js](C:/Users/Administrator/Desktop/game/project/frontend/js/dialogue.js) / [npcs.js](C:/Users/Administrator/Desktop/game/project/frontend/js/npcs.js)：以 npc 稳定 ID 编译对白并登记角色，校验相互冲突的主体／会话配置。缺少资源即隐藏。
- [quest-ui.js](C:/Users/Administrator/Desktop/game/project/frontend/js/quest-ui.js)：用会话类型和 layoutFor 选择窄屏布局，及时复原节点位置，不再用事件名正则决定显示。
- `map-data.js / story-data.js / quest-data.js / endings-data.js`：已补齐正文、示例、NPC 和结局演示节点语义；谜题测试界面也移除了强制主角立绘。第一章的剧本 `chapter1-data.js`（见 [chapter1.md](chapter1.md)）每个节点都写明类型与主体，由 `chapter1.test.cjs` 逐条校验。

新对白直接写明确的类型和主体。例如主角内心决定：

```javascript
{
  t: 'choice', dialogueType: 'thought', speakerId: 'wanderer', who: '',
  text: '先做什么？', portrait: { mode: 'auto' },
  options: [{ label: '听一听', cmds: [] }]
}
```

默认强调为 thinking。NPC 发言使用 speech + keeper／gardener，主角回复使用自己的 wanderer；旁白、教程、文献则明确 speakerId:null。

补齐 NPC 图片后登记所属资源即可，无须再逐句启用或修改地图规则：

```javascript
// 将 src 换成已经放入项目的该 NPC 实际图片路径。
G.Portrait.define({ sources: {
  keeper: { ownerId: 'keeper', src: 'assets/portraits/keeper.png' }
} });
```

NPCs.define 已登记现场人物及其地图。自定义角色则同时在 Portrait.define 的 characters 中提供 identityPublic、portraitId，以及 map 或显式 visualized。主角的默认可呈现条件为当前世界存在且玩家存活；NPC 的默认条件为登记的 map 等于当前地图，不依赖摄像机取景。

可选的 identityWhen、visualWhen、portraitWhen 均通过 Story.test 求值，分别限制身份公开、可见演出和角色立绘许可。场景配置 `scenes[map].characters[id]` 先覆盖该场景的角色配置，再求这些条件；提供 visualized:true 不会跳过身份条件。场景 portraitAllowed:false 关闭当前场景演出。回忆、幻影、通信需要在相应场景明确建立可公开的视觉呈现。

portrait 配置必须能序列化；函数、循环对象等按 invalid_policy 隐藏，避免保存后丢失条件而改变显示结果。visibleWhen 的对象形式沿用任务条件格式，布尔、表达式和条件组合可随剧情变量／任务状态刷新。资源或身份配置变更使用 Portrait.define；它会复查此前隐藏的当前节点。

调试时查看 `G.Portrait.current()` 的 status / reason / targetId / characterId；targetId 是具备显示资格的目标，id / characterId 只表示已提交的有效人物。loading 与退出过渡都不会被 visible() 报告为已显示。同人物切表情时可保留已提交图片，targetStatus 仍会反映新表情的 loading。

当前验证：

- 145 项自动化测试全部通过，其中 52 项立绘与对话专项覆盖配置优先级、语义主体、资源归属、异步失效、调用作用域、版本 1／2 存档和 700／701px 布局边界。
- 6 套真实浏览器回归全部通过：portrait、npc-quests、endings、light-lifecycle、puzzle、courtyard-gate。立绘专项使用真实图片请求拦截验证 loading 和跨人物换图，并检查 DOM／可访问性状态、实际页面刷新、读档和菜单清理；未以主观美术外观作为自动断言。
- 文中参考函数与运行模块一致；正文、程序化示例、NPC、结局演示与谜题文本均已按明确类型接入。阿衡、青禾仍无独立图片，按标准保持隐藏。

复测入口（在游戏仓库根目录运行）：

```powershell
node --test project/frontend/test/portrait-rules.test.cjs project/frontend/test/portrait.test.cjs project/frontend/test/portrait-story.test.cjs project/frontend/test/dialogue.test.cjs
node project/frontend/test/portrait-browser.test.cjs
```
