# 深渊回响：走向自制引擎的可行性与分阶段计划

| 项目 | 内容 |
| --- | --- |
| 文档类型 | 技术决策 + 实施计划 |
| 状态 | 执行中：阶段 0 已完成，阶段 1.2 已开工（见 §9 执行进展） |
| 日期 | 2026-11-17（R2 更新于 2026-11-18） |
| 修订 | R1：按实测重校行数、断言数与行号；修正阶段 0 的依赖顺序。R2：同步阶段 0 完成与 1.2 首块迁移 |
| 适用版本 | `G.VERSION = '0.1.0'` |
| 分析范围 | `project/frontend/`（JS 8,819 行 + CSS 1,080 行） |
| 数据来源 | 对工作区 `game` 的只读检视 + 本次全量实测复核 |
| 证据基准 | 仓库当前为 **0 commit / 46 个已暂存文件**，故本文行号均标注为「R1 快照」，见附录 A |

> 本文所有数字与行号均为实测，可在[附录 A](#附录-a证据索引)逐条核对。分析过程未修改任何源文件。

### R1 修订摘要

| # | 位置 | 原文 | 修正后 | 原因 |
| --- | --- | --- | --- | --- |
| 1 | §3.1 | JS 7,237 行 / CSS 1,082 行，各文件行数 | JS 8,740 行 / CSS 1,080 行，逐文件重测 | 新增光照氛围与实体碰撞两层后，行数已增长 |
| 2 | §3.3.6 | 「87 条断言」 | **213 条**，并列出分组 | 原快照漏计 `[光影]`/`[地图]`/`[单位]`/`[氛围]` 四组 |
| 3 | §3.3.3 | 「逻辑层不摸 DOM」 | 「不查 DOM id，但 `render3d` 依赖 canvas 2D 上下文」 | `getElementById` 命中 0 是弱代理，不能推出「无 DOM 依赖」 |
| 4 | §4 #1 | 渲染器 API/入口等行号 | 按 R1 快照更新（1852 / 1628 / 987 / 1059 / 641 / 1270） | 行号漂移 |
| 5 | §5 阶段 0 | 直接建「像素基线」 | 基线限定为**无模拟静态帧**，或把 `G.rng` 前置 | 确定性改造在 1.4，阶段 0 时 23 处 `Math.random` 仍在，基线不可复现 |
| 6 | §5 阶段 0 验收 | 「一条命令内重跑」 | 改为任务：自建 runner（环境无 Node） | 本机只有 Edge headless，runner 尚未存在 |
| 7 | §5 阶段 1.1 | 只提「逐模块迁移」 | 补充 6 个测试页同步改造 + `file://` 失效 | 内联 classic script 先于 defer module 执行，测试页会先崩 |
| 8 | §5 阶段 1.2 | 527 行内容 / 剩余 1,126 行 | 563 行内容 / 剩余 1,839 行（含自检约 490） | 原文算术不自洽：2,155−527≠1,126 |
| 9 | §5 阶段 1.4 | 「`Physics.step` 改为固定步累加器」 | 累加器属于主循环 `Game.update/frame` | `Physics.step` 是瞬时求解器，不持有时间 |
| 10 | §5 阶段 1 工期 | 约 1 周 | 约 2–3 周 | 按搬移体量与测试页改造量重估 |
| 11 | §7 | 「验收线放宽到 3 倍，说明已接受慢」 | 删除该推断，改为实测 4.63ms 与 `< 8ms` 目标 | 50ms 是防呆阈值，不是设计承诺 |

---

## 1. 结论摘要

**可行，但需要先选定目标形态。**

- **可行**：做成「服务于这一类游戏（俯视角 / 类暗黑地牢动作游戏）的自制引擎」。底子比一般 demo 好一截，且零依赖、零构建的现状不构成阻碍。
- **不可行**：做成通用引擎。卡死在两个结构性决定上——固定 `320×180` 的软件光栅器，以及缺少资源 / 场景数据模型。
- **关键判断**：真正要做的不是补功能，而是**一次层级反转**——把渲染器从「知道游戏」改成「知道场景」。渲染器内部已经存在正确的接缝（它以鸭子类型接受一个 world 对象），缺的只是把边界正式画出来。

---

## 2. 判定标准

采用两条可机械检验的口径，避免「引擎」一词被泛化：

1. **加一个新敌人类型，需要改渲染器吗？** —— 需要 ⇒ 还不是引擎。
2. **加一张新地图，需要改引擎代码吗？** —— 不需要 ⇒ 内容/引擎分离在这一维已经做成了。

当前实测结果：第 1 条**不通过**，第 2 条**通过**。本文全部计划都围绕把第 1 条变成「通过」。

---

## 3. 现状快照

### 3.1 规模

统计口径：`[IO.File]::ReadAllLines(...).Length`，R1 快照。

| 模块 | 行数 | 当前定位 | 目标归属 |
| --- | ---: | --- | --- |
| `js/render3d.js` | 2,230 | 软件光栅器 + 剩余游戏外观 | 引擎（拆分中） |
| `js/views/props.js` | 251 | 道具外观（已迁出） | 视图层 |
| `js/story.js` | 1,036 | 剧本运行时 + 表达式 VM | 引擎 |
| `js/lights.js` | 822 | 光照，无头可跑 | 引擎 |
| `js/game.js` | 821 | 主循环 / HUD / 菜单 / 结算 | 游戏 |
| `js/entities.js` | 660 | 敌人 AI、弹幕 | 游戏 |
| `js/map.js` | 650 | 手工地图、区域、道具 | 引擎（地图层） |
| `js/world.js` | 507 | 瓦片世界、`resolveCircle`、`ENEMY_TYPES` | 引擎 + 游戏（混装） |
| `js/core.js` | 456 | 数学 / 输入 / 音效 / 相机 / 粒子 / 存档 | 引擎 |
| `js/physics.js` | 456 | 实体分离与推挤 | 引擎 |
| `js/inventory.js` | 351 | 背包 UI | 游戏 |
| `js/map-data.js` | 338 | 第一章地图 + 绑定事件（纯数据） | 内容 |
| `js/story-data.js` | 241 | 无尽回廊剧本（纯数据） | 内容 |
| `css/style.css` | 730 | 表现层 | 游戏 |
| `css/inventory.css` | 350 | 表现层 | 游戏 |

合计 JS **8,819** 行、CSS **1,080** 行。1.2 首块迁移后渲染器减少 172 行，但新增的 `views/props.js` 含端口接线与注释，总量净增 79 行——搬运不会让代码总量变小，收益在职责边界。

工程约束：**无 `package.json`、无 `type="module"`、无任何构建工具痕迹**（实测命中 0）。

### 3.2 分层与依赖

实测各模块引用的 `G.<子系统>`（late-bound 全局；`G.norm / dist / clamp` 等数学函数不单列为子系统）：

| 模块 | 引用了 |
| --- | --- |
| `core` | Audio, Camera, FX, Input, Render3D, Save, Test, World |
| `render3d` | Camera, FX, Lights, Render3D, **Story**, **World** |
| `lights` | Lights, Render3D, **Story**, World |
| `world` | Render3D, World |
| `map` | Map, **Story**, World |
| `physics` | Physics, World |
| `entities` | Audio, Camera, FX, Physics |
| `story` | Audio, Camera, **Game**, Input, Story |
| `game` | 全部 11 个子系统 |
| `inventory` | Input, Inventory, Story |

问题：`core → Render3D / World` 与 `story → Game` 构成**依赖环**。之所以能跑，是因为一切都在调用时刻才解析；模块加载顺序（12 个 `<script>` 的书写顺序）没有任何机制校验。

12/12 文件均为严格模式 IIFE，全局符号只有 `window.G` 一个。

### 3.3 已经具备的引擎底子

1. **渲染器已按接口取 world**：只使用 `world.isWall / props / decor / W / H / floor / portal`；其 `selfTest` 内部就用 `isWall: function (tx) { return tx === 8; }` 这种桩 world 跑测试。
2. **`core.js` 基本是干净的引擎无关基础设施**：数学、`mulberry32` 种子随机、`hash2` 二维哈希、输入状态机（含边沿消费 `consume`）、WebAudio 现场合成音效（零素材）、相机平滑跟随与震动、粒子/飘字、localStorage 存档降级。
3. **逻辑层不查 DOM**：`core / render3d / lights / world / map / physics / entities` 的 `getElementById` 命中数**全部为 0**。需注意这只是「不按 id 取节点」——`render3d` 仍然依赖 canvas 2D 上下文（`ensure()` 里 `document.createElement('canvas')` + `getContext('2d')` + `createImageData`），因此「可无头」指的是「不需要页面 DOM 结构」，不是「不需要浏览器」。
4. **已有表达式 VM**：`story.js` 手写 parser + `evalNode` / `testCond`，并明确注释「不用 eval / new Function —— 剧本数据将来可能来自外部文件」。这是多数玩具引擎最缺的一环，且已考虑外部数据的安全边界。
5. **内容/代码分离做了一半**：地图是字符串瓦片（`#` 墙、`.` 地、空格虚空、`A-Z` 区域即房间，包围盒自动计算）加 `rooms / markers / props / spawns / next / gate` 声明表，道具还能用 `solidIf` 条件表达式描述「什么时候挡路」。
6. **测试基建达到引擎项目水准**：源码内自检断言共 **214 条**——`[3D]` 74、`[地图]` 33、`[光影]` 32、`[剧情]` 26、`[单位]` 18、`[氛围]` 4，其余/core 内置 27；5 个页面合计 **505 条**；配合 `render3d.js` 的 `snapshot()` 与 `game.js:806` 的确定性步进，**截图回归管线已经存在**。
7. **光照层可无头验证**：`lights.js` 提供 `selfTest`，且渲染器 selfTest 会先 `G.Lights.reset()` 以避免残留光源表污染几何断言。

---

## 4. 阻碍项清单

按严重度排序，全部为实测结果：

| # | 阻碍 | 实测证据 | 影响 |
| --- | --- | --- | --- |
| 1 | **渲染器就是游戏渲染器，无场景/网格抽象** | 公开 API 为 `G.Render3D = { … }`（`render3d.js:1852`），入口 `function render(game, dt)`（`:1628`）；内含 `drawPlayer`（`:987`）、`drawEnemy`（`:1059`）、`torchSpot`（`:641`）、`drawStoryMarkers`（`:1270`） | 新增实体类型必须改渲染器；引擎无法独立发布 |
| 2 | **依赖环靠 late-bound 全局掩盖** | 见 3.2 表：`core→Render3D,World`、`story→Game` | 无 DAG，无法切分出可复用单元 |
| 3 | **模拟不确定** | `Math.random` 命中行数：`entities` 8、`core` 9、`world` 3、`render3d` 2、`physics` 1，共 **23 处**；种子随机 `mulberry32 / hash2` 只用于地图生成与装饰抖动 | 回放、锁步联机、确定性测试均不可能 |
| 4 | **无模块系统** | 12 个 `<script>` 顺序即隐式加载契约，`import/export` 命中 0 | 无静态检查、无类型、无 lint、无 tree-shake |
| 5 | **分辨率写死** | `var SW = 320, SH = 180`（`render3d.js:20`），`ensure()` 按此一次性分配 `Uint32Array` + `Float32Array` 后从不重算；`G.TILE = 32`、`G.VIEW_W = 960`（`core.js:12-13`） | 只适配这一种画面 |
| 6 | **单例，不可多实例** | 全局仅 `window.G`（`core.js:9`）；`Camera / Audio / FX / Lights` 均为单例对象字面量 | 无法并存两个 world / context |
| 7 | **可变步长 + 掉时间** | `dt = Math.min(dt, 0.05)`（`game.js:575`），无累加器、无插值 | 慢帧整体变慢；相机 `k = 1 - Math.exp(-9 * dt)` 式平滑在 dt 抖动时跳变 |
| 8 | **无编辑器** | `doc/` 只有 26 张截图，无任何工具代码 | 内容生产成本无限期挂在人手上 |

---

## 5. 分阶段实施计划

### 阶段 0：约定与护栏（前置，约 1 天）

**目标**：在动结构之前先把「改坏了能立刻知道」的能力锁死，并让回归基线冻结。

- [x] 提交 50 个文件，建立第一个 commit 作为基线（原为 `main` 分支 **0 commit**，全部内容只存在于暂存区）。
- [x] **自建无头 runner**：`.claude/verify.ps1`。环境无 Node，用 Edge 的 `--headless=new --dump-dom`：起 `serve.ps1` → 逐页 dump → 解析 `document.title` 与 `>PASS</>FAIL<` → 汇总 → 关服务。
- [x] 把 `test/selftest.html` 的 **214 条**断言固化为清单：`doc/baseline/assertions.txt`（每次运行自动重写）。
- [x] 用**静态帧**建立像素基线：`doc/baseline/*.png` + `baseline.json`，共 3 个场景。
  - 确定性改造排在阶段 1.4，此刻仍有 23 处 `Math.random` 与可变 `dt`，因此基线只取「装载地图 → 冻结 → 渲染一帧」，不跑 `debugRun`。
  - 冻结在 `test/shot.html` 内完成：停剧情、隐藏对话层、摘掉 `drawStoryFx` 与 `drawFloorBadge` 两个按真实时间计时的转场 UI、相机吸附、`game.time` 固定。判定用页面内计算的**画布像素哈希**，而非浏览器截图——截图要经过合成器，抓到哪一帧取决于虚拟时间预算，测的是拍照时机而不是渲染。
- [x] 约定：后续每个阶段的完成定义 = 「全部断言通过 **且** 静态像素基线一致 **且** `perf.html` 单帧 `< 8ms`」。

**验收**

- [x] `git log` 至少 1 条 commit（`71c94a9`）。
- [x] runner 一条命令重跑：5 个页面共 **505** 条断言（selftest 214 / map 109 / story 113 / flow 57 / perf 12），输出 `RESULT: OK`。
- [x] 静态像素基线可重跑且一致（自检：同一场景连续两次哈希相同）。
- [x] 门禁有效性已验证：篡改基线哈希 → 报 3 处 DIFF 且退出码 1；还原后恢复 OK。
- [x] `perf.html` 门槛由 50ms 收紧到 **8ms**，当前实测 4.63ms。

**风险**：低。纯增量的安全网；唯一的前置成本是 runner（约半天）。

---

### 阶段 1：机械解耦（约 2–3 周，全程保持零构建、零依赖）

**目标**：不改变任何行为，把内容从引擎层物理搬出去，并把隐式顺序变成显式依赖。

工期说明：原估「约 1 周」按搬移 527 行计；实测外观函数 563 行、且需同步改造 6 个测试页与 23 处随机数调用点，故上调。

#### 1.1 ESM 化

- [ ] `index.html` 的 12 个 `<script src>` 改为 `type="module"` + 各模块 `import`。
- [ ] 保留 `window.G` 作为兼容出口，逐模块迁移，不做一次性重写。
- [ ] **同步改造 6 个测试页**：`selftest / map / story / flow / perf / shot` 目前都是「依赖 `<script src>` + 内联 classic `<script>` 直接调 `G`」。模块是 defer，内联 classic 会**先**执行，届时 `G` 未定义，所有页面会先报「依赖脚本未加载」。需把内联断言包成 `type="module"`，或改由 `DOMContentLoaded` 后再跑。
- [ ] 明确代价：ESM 下用 `file://` 直开 `index.html` 会整体失效（受 CORS 限制）。项目本就要求 HTTP 打开，但需在 README/测试页提示里写清楚。
- [ ] 说明：项目「零依赖、无第三方库」的自我定位**不排斥** ESM——浏览器原生支持，无需引入打包器。

#### 1.2 内容出渲染器

> **进展（2026-11-18）**：第一块已搬完 —— 道具外观（`propSize` / `drawProp` / `drawPropDecals`）迁至 `js/views/props.js`，渲染器 2,402 → 2,230 行。迁移后三个场景的像素哈希与搬迁前逐位一致（`a800bc78` / `4cc57c99` / `c09c5469`），证明外观是原样搬走而非重画。剩余约 580 行（563 中未迁的 360 行 + 单独计账的 `drawWorld` 220 行），清单见 §9.2。

- [ ] 把实测 **563 行**外观代码移出：`drawPlayer`(70)、`drawEnemy`(89)、`drawBullet`(10)、`drawPickup`(19)、`drawPortal`(34)、`drawTorchFlame`(13)、`drawProp`(173)、`drawPropDecals`(17)、`drawMenuScene`(21)、`drawStoryMarkers`(28)，以及连带的 `torchSpot`(9)、`torchFlick`(3)、`drawTorchGlow`(22)、`shadowDisc`(21)、`propSize`(13)、`drawParticles`(21)。
- [ ] 移入 `js/views/`，只通过渲染器公开管线（`face / tri / flatQuad / billboardQuad / box / octagonal / octahedron`）作画。
- [ ] 剩余外观约 **360 行**（563 − 已迁出的 203）；搬完渲染器应剩约 **1,870 行**，其中自检约 490 行 ⇒ 通用管线本体约 1,380 行。
- [ ] 删除 `render3d.js:1270–1297` 对 `G.Story` 的引用（改由 views 层注册标记物）。
- [ ] **连同绘制顺序一起搬**：火把分两步（光晕先作底、火焰随实体 y 排序后画）、`drawPropDecals` 紧跟地板以避开 y 排序、`drawables` 按 y 排序、接触影与长影均为乘性混合且顺序敏感。顺序不是「瑕疵风险」，是遮挡关系的正确性。

#### 1.3 `core.js` 去污

- [ ] `G.Test` 中依赖游戏内容的断言（`G.createEnemy('slime', …)`、`G.createPlayer`，`core.js:438-439 / 443`）移出到游戏侧测试。
- [ ] `G.Camera.snapTo` 中对 `G.Render3D.snap` 的直调（`core.js:201–206`）改为注入回调。
- [ ] `KEYMAP`（`core.js:61`）里硬编码的玩法动作（attack / dash / interact / inventory / restart）改为可注册的动作表。
- [ ] `G.Audio.play` 的 `switch` 音效名表改为注册式，引擎层不内置 `coin / kill / portal` 等玩法语义。
- [ ] `G.TILE / G.VIEW_W / G.VIEW_H`（`core.js:12-13`）从全局常量改为 context 字段。

#### 1.4 确定性地基

- [ ] 引入 `G.rng`，每个 world 持有一个种子化实例；把上述 `Math.random` 的 **23 处**调用点全部收编。
- [ ] **主循环**改为固定步累加器（固定 1/60），渲染层加插值。注意对象是 `Game.update / Game.frame`，不是 `Physics.step`——后者是瞬时碰撞求解器，不持有时间。
- [ ] 慢帧策略由「掉时间」改为「限步补算」，替换 `game.js:575` 的单一 clamp。
- [ ] 相机平滑 `k = 1 - Math.exp(-9 * dt)` 在改为固定步后手感会变，需与 `test/flow.html` 一起调，先只做累加器、不改数值。

**验收**

- [ ] 214 条断言全绿；静态像素基线逐像素一致。
- [ ] `grep -r "drawPlayer\|drawEnemy" js/render3d.js` 命中 0。
- [ ] `G.rng` 化后，同种子连续两次确定性步进得到逐帧一致的状态散列。

**风险**

- 渲染器 selfTest 目前混用真实 `G.World.generate`（`render3d.js:1991`），搬移时要把它换成桩 world，否则测试会随内容漂移。
- ESM 化改变脚本求值时机（module 隐式 defer），除启动顺序外还会**先打断测试页**（见 1.1）；建议先改测试页、再改产品页，保证测量工具始终可用。

---

### 阶段 2：场景数据模型（一个量级的工作，要动设计）

**目标**：让「画什么」成为数据。这是判定标准第 1 条从「不通过」变「通过」的唯一路径。

- [ ] 定义紧凑的 `mesh / material / transform` 声明（自有 JSON 变体即可，不引入第三方格式解析依赖）。
- [ ] 用数据描述取代 `box() / octagonal() / octahedron()` 的过程化拼装；这些函数降级为**构建期工具**或保留为引擎提供的原语。
- [ ] `drawPlayer(p, time)` 变成 `player` 实体上的一条视图声明；新增敌人类型只加数据、不碰渲染器。
- [ ] 干掉单例：`createEngine(opts)` 返回独立 context，`Camera / Audio / FX / Lights` 全部挂在 context 上。
- [ ] `SW / SH` 由外部传入，`ensure()` 支持重配；软件光栅**降级为一个可选后端**，为日后 WebGL 后端留接口位。
- [ ] 统一 `lights.js` 与 `render3d.js` 的对外形状（两者今天都各自被对方和游戏层引用，形成 3.2 表中的交叉）。

**执行建议（不改变目标，仅拆解顺序）**：先做 **2a**（场景数据 + 视图注册，保持 `320×180` 单实例），再做 **2b**（多实例 + 可配分辨率 + 后端接口位）。2b 会推翻 2a 的部分接口，因此 2a 结束时应先冻结一版接口草案，再进入 2b。

**验收**

- [ ] 在**不修改 `render3d.js`** 的前提下，新增一种敌人并完成渲染。
- [ ] 同一进程内并存两个 world / context，互不串扰。
- [ ] 214 条断言全绿；新增「场景声明 round-trip」测试。

**风险**

- 序列化格式一旦定稿就是长期契约，需先小范围试跑两张地图再铺开。
- 多实例化会暴露大量隐式共享状态（尤其 `FX` 的 `parts / floats` 数组）。

---

### 阶段 3：引擎化承诺（长期）

- [ ] 地图/内容编辑器：把字符串瓦片 + 声明表的编辑体验工具化（当前最贵的成本项）。
- [ ] 资源导入管线与序列化格式（若仍维持「零素材 + 程序化生成」定位，可部分省略）。
- [ ] 输入抽象：手柄 / 触屏。
- [ ] 音频总线（多轨、侧链、总线音量，替代 `master.gain` 单层）。
- [ ] 动画状态机。
- [ ] 打包与发布流程。
- [ ] WebGL 后端（**注意**：这是写第二个渲染器，不是改造第一个）。

---

## 6. 验收策略

每个阶段合并前依次执行：

1. 无头断言：`test/selftest.html` 聚合 `G.Test.run()`、`G.Render3D.selfTest()`、`G.Story.selfTest()`、`G.Lights.selfTest()`、`G.Map.selfTest()`、`G.Physics.selfTest()`，当前为 **214 条**（5 页合计 505）。
2. 流程与剧情：`test/flow.html`、`test/story.html`、`test/map.html`。
3. 性能门槛：`test/perf.html`，现行为 `perFrame < 50ms` 且 `< 16.67ms × 3`。**建议在阶段 0 一并收紧到 `< 8ms`**：实测基线为 **4.63ms**，50ms 只能挡住灾难性回归，挡不住「慢一倍」。
4. 像素回归：`game.js:806` 确定性步进（`steps = Math.round(seconds * 60)`）+ `snapshot()` 出图，与 `doc/shot-*.png` 基线逐像素比对。**在阶段 1.4 完成前，只用静态帧基线**。
5. 结构性检查：`grep` 确认跨层引用已清零（阶段 1.2 / 1.3 列出的具体项）。

**注意**：`get_diagnostics` 返回全 0 不能作为质量证据——它自带说明「仅编辑器现有诊断，未运行构建」，而本项目本就没有构建步骤。

---

## 7. 明确不做的事

- **不做通用实时 3D 引擎**。`320×180` 软件光栅 = 57,600 像素逐像素 JS 填充，这个性能天花板永久存在；实测单帧 4.63ms，距 60fps 预算尚有约 3.6 倍余量，但继续抬分辨率会迅速吃掉它，因此分辨率仍按「不做」处理。
- **不引入第三方库**。维持「没有游戏引擎，没有第三方库」的定位；ESM 属语言与平台原生能力，不算依赖。
- **不引入构建器**。打包、转译、压缩均推迟到确有需要的阶段 3。
- **不为未来抽象**。阶段 1 只做搬运与去污，不预测阶段 2 的接口形状。

---

## 8. 风险登记

| 风险 | 可能性 | 影响 | 缓解 |
| --- | --- | --- | --- |
| 无基线 commit，改动无法回滚 | 现状已存在 | 高 | 阶段 0 第一件事就是建立 commit |
| 搬移外观时改变绘制顺序，引发遮挡关系错误 | 中 | 中 | 顺序随代码一起搬；像素基线逐场景 diff |
| ESM 化后测试页先崩，测量工具失效 | 高 | 高 | 先改测试页再改产品页；保留 `window.G` 兼容出口 |
| 固定步改造引入手感变化 | 中 | 中 | 与 `test/flow.html` 一起调；先只做累加器，不改数值 |
| 序列化格式过早定稿 | 中 | 高 | 先试跑两张地图再铺开 |
| 单人项目投入产出失衡 | 高 | 高 | 每阶段独立可用、可停：停在阶段 1 也只是「更干净的游戏」，不损失任何东西 |

---

## 9. 执行进展

### 9.1 已完成

| 项 | 结果 | 证据 |
| --- | --- | --- |
| 阶段 0 · 回滚锚点 | 首次提交，50 个文件 | `71c94a9` |
| 阶段 0 · 无头 runner | 一条命令跑完断言与像素 | `.claude/verify.ps1` |
| 阶段 0 · 断言清单 | 214 条逐条记录，每次运行自动重写 | `doc/baseline/assertions.txt` |
| 阶段 0 · 静态像素基线 | 3 个场景，画布固定 960×540 | `doc/baseline/baseline.json` |
| 阶段 0 · 性能门槛 | 50ms → **8ms**，实测 4.63ms | `test/perf.html` |
| 阶段 1.2 · 道具外观迁出 | `propSize` / `drawProp` / `drawPropDecals` → `js/views/props.js`；渲染器 2,402 → 2,230 行 | 像素哈希逐位一致 |

当前验收输出：

```
selftest 214  map 109  story 113  flow 57  perf 12     合计 505，全绿
静态帧   cellar-pillar / hall-desk / hall-spawn        全部一致
perf     4.63ms（门槛 8ms）
```

### 9.2 进行中

- 阶段 1.2：剩余约 **580 行**。口径分两块——原 563 行外观里还有 **360 行**未迁（`drawPlayer`(70)、`drawEnemy`(89)、`drawPortal`(34)、`drawStoryMarkers`(28)、`drawTorchGlow`(22)、`drawTorchFlame`(13)、`drawParticles`(21)、`drawMenuScene`(21)、`drawPickup`(19)、`drawBullet`(10)、`torchSpot`(9)、`torchFlick`(3)、`shadowDisc`(21)）；另有 `drawWorld` **220 行**，它当初未被计入 563（既是遍历也是绘制），单独计账。

迁移顺序从易到难：`drawBullet` → `drawPickup` → `drawMenuScene` → `drawParticles` → `drawTorchGlow` → `drawStoryMarkers` → `drawPortal` → `drawPlayer` → `drawEnemy` → `drawWorld`。

`drawWorld` 单独放最后：它同时承担"遍历世界"和"画世界"，且直接操作 z 排序与面片批次，是这一层里耦合最深的一块。逐块迁移、每块都比对像素，不一次性重写。

### 9.3 待办

- [ ] 1.2 剩余外观函数迁出（按上面的顺序，每块迁移后跑一次 `verify.ps1`）
- [ ] 1.3 `core.js` 去污（5 项：测试断言外移、`snap` 注入、`KEYMAP` 注册化、音效名注册化、尺寸常量入 context）
- [ ] 1.1 ESM 化（**先改 6 个测试页，再改产品页**，否则测量工具先失效）
- [ ] 1.4 确定性（`G.rng` 收编 23 处 `Math.random`、主循环固定步 + 插值）
- [ ] 阶段 2a 接口草案

### 9.4 已知问题与决策

| # | 问题 | 状态 | 说明 |
| --- | --- | --- | --- |
| 1 | 无头视口高度抖动 1~2px，`#app` 随之变化，画布在 1109×624 / 1111×625 之间摆动 | **已修** | 冻结前把 `#app` 钉成 960×540 再 `resize()`；基线只反映渲染，不反映窗口 |
| 2 | 剧情遮罩、楼层横幅、剧情闪光按真实时间计时，会污染静态帧 | **已修** | 冻结时隐藏对话层、摘掉 `drawStoryFx` 与 `drawFloorBadge` |
| 3 | 视图层脚本没加载时，道具会静默不画（无异常、无报错） | **已修** | 新增断言「视图层已接入」，缺脚本即测试失败 |
| 4 | `core.autocrlf=true`，检出时会把 LF 换成 CRLF，与附录 C 的约定冲突 | **未决** | 属仓库级配置，需人决定是否统一；本次未改动 git 配置 |
| 5 | 像素基线只覆盖 3 个静态场景，战斗帧仍不可复现 | **待 1.4** | 23 处 `Math.random` 收编前，带模拟的帧无法作为基线 |
| 6 | 剩余外观函数与渲染器内部状态（z 排序、面片批次、`polygon`）耦合更紧 | **进行中** | 通过 `prim` 端口逐项开放，不把内部状态整体暴露 |

**迁移方法（供后续沿用）**：先把图元与数据整理成一个显式端口（`viewPort`），由渲染器注入视图层；视图层拿不到像素缓冲、z-buffer 与着色函数，改不坏底层。每迁一块就比对像素哈希——**哈希不变才叫搬走，变了就是重画**。

## 附录 A：证据索引

行号为 **R1 快照**（2026-11-17）实测值。仓库当前 0 commit，尚无内容锚点；阶段 0 建立首个 commit 后，本表应改为「`@<commit>` + 行号」，否则每次改代码都会漂移。

| 结论 | 位置 |
| --- | --- |
| 唯一全局符号 `window.G` | `js/core.js:9` |
| `G.TILE = 32` / `G.VIEW_W = 960` | `js/core.js:12-13` |
| 硬编码玩法动作表 `KEYMAP` | `js/core.js:61` |
| 相机直调渲染器 | `js/core.js:201–206`（`snapTo` 内） |
| 基础设施层断言游戏内容 | `js/core.js:438-439`、`:443` |
| 固定像素缓冲 `SW = 320, SH = 180` | `js/render3d.js:20` |
| 渲染器内 `torchSpot`（读 world） | `js/render3d.js:641` |
| `drawPlayer` / `drawEnemy` | `js/render3d.js:987` / `:1059` |
| `drawStoryMarkers` 及 `G.Story.markers(game)` | `js/render3d.js:1270–1297` |
| 渲染入口吃整个 game 对象 | `js/render3d.js:1628` |
| 渲染器公开 API | `js/render3d.js:1852` |
| 渲染器自检用真实 `G.World.generate` | `js/render3d.js:1991` |
| 桩 world `isWall: tx === 8` | `js/render3d.js:2084` |
| `snapshot()` 截图能力 | `js/render3d.js:2208` |
| 表达式 VM，显式避开 `eval` | `js/story.js:8`、`evalNode :188`、`testCond :228` |
| 无头降级（无 DOM 也可跑） | `js/story.js:740` |
| `createPlayer` / `ENEMY_TYPES` / `createEnemy` 混在 world 层 | `js/world.js:452 / 475 / 481` |
| 物理对 world 接口鸭子类型 | `js/physics.js:105` |
| 可变步长、掉时间 | `js/game.js:575` |
| 确定性步进（`steps = Math.round(seconds * 60)`） | `js/game.js:806–807` |
| 状态机是裸字符串 | `js/game.js:258 / 461 / 468 / 536 / 542 / 551` |
| 性能门槛 50ms | `test/perf.html:126` |

## 附录 B：分析方法与复现

- 检视方式：本地只读读取源文件，全部行数以 `ReadAllLines().Length` 为准；断言数取自 `test/selftest.html` 的真实运行结果（Edge 无头 + `--dump-dom` 解析）。
- `render3d.js` 内容/管线分段行数：按函数体边界逐函数统计（从 `function name(` 到同缩进的闭合 `}`）。迁移前内容类 563 行、自检约 490 行，与当时的 2,402 自洽；迁出道具外观 203 行后，剩余内容约 360 行。
- 已实测：selftest 214 条断言全绿（5 页合计 505）；`flow` 57、`map` 109、`story` 113、`perf` 12；单帧 4.63ms。
- 已知局限：本表行号会随代码变动而漂移（R1 时已验证 `render3d.js` 内 6 处、`core.js` 内 1 处较原文发生位移），故必须绑定 commit。

## 附录 C：本文档的放置约定

- 放置目录选择 **`doc/`**，而非新建 `docs/`：仓库根已存在 `doc/`，且 `.gitignore` 中有三条针对性规则——`doc/*.tmp`、`doc/_raw/`、`doc/tmp/`，说明该目录是**被刻意治理过的文档位**（临时件与原始件排除、正文保留）。
- 命名沿用现有风格：全小写 kebab-case（同 `shot-3d-combat.png`、`inventory-reference-borders.png`）。
- 换行符用 LF，与 `js/`、`css/`、`index.html` 一致（注意 `.gitignore` 本身是 CRLF，与源码不一致，属历史遗留）。
- 文档正文一律使用相对仓库根的路径（`project/frontend/js/…`）。
