# 解谜模块与测试房

入口：在浏览器打开 `project/frontend/test/puzzle-lab.html`，会进入正式游戏页面 `index.html?mode=puzzle-lab`。也可以在仓库根目录运行 `node project/frontend/test/serve-editor.cjs`，然后访问 `http://127.0.0.1:8080/test/puzzle-lab.html`。

测试房直接共用正式游戏的 DOM、`style.css`、`inventory.css` 和 `Game` 主循环。角色走路、体力奔跑、攻击、短跳、披风、扬尘、交互光点、光照、屏幕暗角、立绘、逐字对白、格子背包和获得道具提示都通过正式游戏的原有模块运行。测试房入口没有自己的画布、样式、弹窗或动画循环。

## 当前可以测试的功能

| 模块 | 测试方式与行为 |
| --- | --- |
| 移动与体力 | 默认走路 190；按住 Shift 奔跑 285。体力 100，每秒消耗 20；停止奔跑 1 秒后每秒恢复 25。耗尽后至少恢复 20 并松开 Shift 才可再次奔跑。换房、自动存档、检查点保留体力，详情见 [movement.md](movement.md)。 |
| 调查与线索 | WASD / 方向键移动，靠近物件按 E 调查。便签自动记入线索簿，N 可回看。调查面板打开时暂停移动。 |
| 交互提示 | 附近可见物件显示白色菱形；当前操作目标显示金色 E 键及底部操作卡片。已阅读、已取走、已开启的测试物件显示勾选与状态文字；重读与复查仍可用。暂停、背包、对白期间收起提示。 |
| 物品 | 在器材间的木箱取得铜钥匙，显示正式游戏的获得道具提示；B 打开相同的格子背包。重复调查空箱不会再次发放钥匙。 |
| 供电开关 | 器材间西侧的红色控制箱可反复接通、切断电源。两个房间的供电灯随之变化。 |
| 条件门锁 | 供电、持有并选中铜钥匙、密码 481 三个条件同时满足后才解锁。在对白选项中选择钥匙，再在同一对白纸面输入密码；Enter 提交，Esc 返回。失败允许重试；解锁后断电也保持开启。 |
| 跨房间状态 | 从测试房东侧门框进入器材间，再从器材间南侧门框返回。线索、物品、供电及开门状态在切换时保留。 |
| 自动存档 | 调查、拾取、操作机关、换房后保存；移动时每秒及停步时保存。刷新恢复所在房间、位置、朝向、机关、物品、线索和低照明设置。 |
| 手动检查点 | Esc 打开正式游戏的暂停菜单，选择“保存检查点”或“读取检查点”。读取会还原保存时的整个状态，自动进度不会覆盖手动检查点。 |
| 灯光与声音 | 暂停菜单的“测试工具”中，“低照明”用于比较可见度，“试听敲击声”播放现有合成音效。 |
| 重置 | 暂停菜单 → 测试工具 → 重置测试房和检查点，清空两种存档并重新开始。R / “重新进入本房”则只重置当前房间的角色位置，保留解谜进度。 |

建议的一次完整测试：调查便签 → 进入器材间 → 保存检查点 → 取钥匙 → 在西侧控制箱接通电源 → 返回测试房开门 → 穿过门到达终点 → 读取检查点，检查钥匙、门和供电均已回退。

## 模块边界

- `js/puzzles.js`：线索、物品、开关与门锁的状态，不依赖地图、DOM 或存储。门锁的 `requires` 数组列出必须接通的开关，可以组合多个条件。
- `js/puzzle-save.js`：自动与手动存档，检查版本和数据形状，返回 `ok / empty / invalid / unavailable`，不负责加载地图。
- `test/puzzle-lab-data.js`：测试物品、机关、地图、交互目标和场景绑定。`targets.type` 支持 `clue / item / switch / lock`；`bindings` 将逻辑状态映射到门的碰撞、灯光和指示色。
- `test/puzzle-lab.js`：仅在 `mode=puzzle-lab` 时注册 `G.PlayMode`，提供交互内容、状态绑定、存档和场景切换；通过 `Game.loadMap` 加载地图。UI 交给 `Story` 和 `Inventory`，模拟与渲染交给 `Game`。
- `js/game.js`：原主循环保留可选模式的初始化、交互前处理、模拟后保存、重进房间和退出入口。普通游戏没有模式对象，仍走原来的剧情流程。
- `js/story.js`：测试房和正式剧情共用对白、选项、立绘、提示及交互标记。选择项可用 `onSelect` 连接运行时操作；可选的 `input` 用于密码输入。长选项列表支持滚动并保持当前键盘选项可见。
- `js/views/effects.js`：共用物件微光和清晰交互标记；`focused` 由实际交互选择器提供，同一帧相机投影到 `#interaction-hints`。可选 `hintZ` 调整标记高度，`hintStatus` 提供完成状态。最多保留 32 组，优先当前目标，重叠提示自动避让。非当前目标超过 224 世界单位或被遮挡时收起。
- `js/inventory.js`：通过可选 `setSource` 读取测试物品，沿用原背包布局、点阵图标、说明和键盘导航；正式游戏默认仍读取剧情旗标。

存档继续使用原来的自动存档键 `abyss.puzzle-lab.v1`，新的手动键为 `abyss.puzzle-lab.checkpoint.v1`。新版记录使用带格式标记的封装，内部机关状态版本为 2。原来的裸版本 1 自动存档仍可读取，已经解锁的门不会因为新增供电条件而重新锁上。旧存档没有坐标时从该房间出生点恢复；坐标落在墙壁、关闭的门或道具中时也退回出生点。

浏览器拒绝存储或存档损坏时会显示提示。手动检查点无法读取时保留当前游玩状态。检查点目前有一个槽位；进度保存在当前浏览器内。

## 验证

在仓库根目录运行：

```powershell
node --test project/frontend/test/puzzles.test.cjs
node --test project/frontend/test/interaction-effects.test.cjs
node project/frontend/test/puzzle-browser.test.cjs
node project/frontend/test/puzzle-browser.test.cjs --file
```

浏览器测试使用 Edge；如安装在其他目录，可通过 `EDGE_PATH` 指定可执行文件。测试在临时浏览器配置中运行，不会覆盖日常游玩的存档。

加上 `--screenshots` 可在 `.tmp-verify/interaction-hints/` 导出发现、聚焦、低照明和小窗口截图。提示保持屏幕尺寸，不受场景暗角影响；系统开启“减少动态效果”时关闭提示的呼吸与变形过渡。

交互设计参考：Frictional Games 的 [Amnesia: The Bunker 官方辅助功能说明](https://frictionalgames.com/2024-01-amnesia-the-bunker-accessibility-patch/)提供简化交互图标；Whitethorn Games 的 [Botany Manor 官方辅助功能说明](https://whitethorngames.com/botanymanor/accessibility)提供准星大小调整及深底清晰文字。这些资料用于参考图标辨识与文字对比，菱形、按键卡片及状态显示按本游戏视角与配色重新实现。

测试状态使用自己的存档键，进入正式游戏后不会带入测试钥匙或覆盖正式剧情旗标。测试地图与机关定义仍在 `puzzle-lab-data.js` 中，后续可以替换内容并继续使用同一套游戏界面和效果。
