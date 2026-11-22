# 玩家局内模型精修

正式游戏、剧情地图、无尽回廊与编辑器运行场景共用 `js/player-rig.js` 的程序化蒙皮网格，以及 `js/views/entities.js` 的材质和绘制。维持自研软件光栅、八方向朝向和最近邻像素显示；无需下载模型或新贴图。

## 外观

- 头部改为额头、颧骨、下颌四层截面，补出鼻梁、眉眼、耳朵、棕色刘海与侧鬓。肤色头部与灰蓝帽檐连续衔接，消除原先头脸和帽子之间的空隙；帽冠收顶后倾，帽檐具有前伸与削角轮廓。
- 躯干、衣袖和裤腿采用八边截面；肘、膝与躯干连接环保留双骨混合权重。胸甲有凸起中线与倒角，肩甲、护腕和护膝拥有独立厚度与分面受光。
- 增加红领巾、黄铜扣件、皮带扣、腰侧皮包、袖口、分开的衣摆、靴筒和鞋底。灰蓝布料、暖灰金属、棕色皮革与褪色红披风仍是主配色。
- 剑保留原长度和持握挂点，剑身改为菱形截面与渐细尖端，钢色面和浅色刃口随场景光照显示中脊。剑仍仅在攻击时显示。

## 运行与预算

| 项目 | 精修前 | 精修后 |
| --- | ---: | ---: |
| 顶点 | 265 | 844 |
| 身体与武器三角形 | 380 | 1394 |
| 双权重顶点 | 64 | 128 |
| 骨骼 | 22 | 22 |
| 武器三角形 | 40 | 90 |
| 披风双面提交 | 48 | 48 |

完整攻击模型提交最多 1442 个三角形，静止时隐藏武器后为 1352。测试限制身体与武器不超过 1400 三角形、1000 顶点；渲染自检单独限制玩家（含披风）不超过 1450 面，敌人的预算不变。

所有网格与索引在初始化时生成，动画复用活动姿态和预览姿态的类型化数组。位置、碰撞半径、移动速度、攻击判定、骨骼层级、体力环挂点和披风约束保持原逻辑。新增部件继承所属骨骼；布料使用混合蒙皮，护甲、包袋、手套和剑使用刚性绑定。

## 验证与预览

```powershell
node --test project/frontend/test/player-rig.test.cjs project/frontend/test/cape.test.cjs project/frontend/test/movement.test.cjs project/frontend/test/render-quality.test.cjs
node project/frontend/test/player-detail-browser.test.cjs
node project/frontend/test/render-quality-browser.test.cjs --validate-only --quality=auto
```

Node 测试覆盖网格索引与面数、封闭组件绕序及外法线、八方向与五种动作中的非退化几何、角色尺度、姿态缓冲复用、预览隔离、剑随手骨绑定，以及渲染不改变玩法状态。

`test/player-detail-preview.html` 使用正式游戏实例生成门厅实机画面、角色局部最近邻放大、八方向和待机／行走／奔跑／攻击／短跳预览。浏览器检查不同朝向与动作的实际像素、武器显隐、有限顶点、固定灯光与三档渲染表现。截图和机器上的采样数据保存在 `output/player-detail/`。

对照流程：修改模型前运行 `node project/frontend/test/player-detail-browser.test.cjs --capture-baseline` 保存当前网格和材质到 `.tmp-verify/player-detail/baseline-code/`；随后使用 `--baseline` 运行同一个预览和浏览器检查。前后对照共用当前游戏场景、镜头、灯光和渲染器，只有模型与材质来自对应版本。

本轮相关 Node 骨骼、披风、移动和渲染精度测试 43/43 通过；浏览器八方向和五动作检查通过。完整渲染自检 224/224、性能自检 12/12 通过，三个渲染档位下的墙体／角色同帧验证也均通过。

最终对照采用同一门厅位置 `(304, 342.4)`、朝向、960×540 输出和 fine 640×360 内部尺寸，预热 90 帧后采样 120 帧；本机单帧中位耗时由 15 ms 增至 17 ms，95 分位由 21 ms 增至 24 ms。独立采样室的 fine 中位数均为 9 ms，balanced 均为 8 ms，performance 均为 6 ms。结果包含骨骼、披风和场景渲染开销，存在系统调度波动；不据此承诺所有设备稳定 60 FPS，原有自动精度调节仍有效。

最终截图为 `output/player-detail/final-before-overview.png` 与 `final-after-overview.png`；相应 `final-before-metrics.json`、`final-after-metrics.json` 保存完整捕获参数和采样数据。
