# 瓶装火焰

瓶装火焰是 120 秒随身照明消耗品，使用后立即释放一个橙黄色燃烧火球。光照接入现有的动态灯、墙体与家具遮挡，不会永久揭开黑暗，也不造成伤害。

## 获取与堆叠

第一章地窖 `ch1.cellar` 南侧原有木箱命名为“封火匣”，地图格 `[12,16]`。靠近箱体前沿按 E，首次获得 **2 瓶**。复用原箱几何和碰撞，交互锚点位于箱心向南 18 世界单位，范围 36 单位。

同类最多 **5 瓶，占 1 格**，每次使用消耗 1 瓶。已有 4 或 5 瓶时不能领取全部两瓶，箱子会提示腾出容量并保留奖励；降至 3 瓶或以下后可领取。成功领取后不再补货，已有旧存档不受其它箱子领取记录影响。

数量由 `ch1_瓶装火焰` 保存，领取记录由 `ch1_瓶装火焰已取` 保存。读档及剧情写入将数量规整为 0–5 的整数；即使此前因容量不足调查过，后来成功领取时也立即保存数量和领取记录。

## 使用与跟随

按 **B** 打开背包，右键“瓶装火焰”并选择 **“使用”**，成功后消耗 **1 瓶**、关闭背包并返回游戏。键盘聚焦瓶子后按菜单键或 Shift+F10 打开同一菜单，再按 Enter 或空格选择“使用”。左键只查看详情，打开或取消菜单均不消耗瓶子。

同一时间最多一个火球。火球仍在燃烧时，菜单中的“使用”不可用，重复操作不扣瓶、不刷新计时；可与瓶装萤火虫同时存在，两种效果各自计时。使用前验证背包会话、玩家、地图、持有数量和效果状态，失效会话、重复输入、死亡或自定义解谜物品源不能误扣道具。

| 参数 | 当前值 |
| --- | --- |
| 数量 | 1 个 |
| 水平目标 | 玩家世界坐标 `x + 24, y - 12`，距离约 26.8 单位；实际火球以独立位置和速度追踪此目标 |
| 高度目标 | 玩家跳跃高度 + 32 单位，叠加 ±2 单位的缓慢上下浮动；实际高度也经惯性平滑 |
| 跟随方式 | 玩家运动和碰撞求解后更新三轴阻尼弹簧；起步加速、停步减速、反向保留短暂动量，走路和奔跑共享参数 |
| 惯性强度 | 持续移动的等效滞后约 111 ms；走路 / 奔跑的移动滞后约 15.6 / 22.2 世界单位 |
| 跟随响应 | `response = 18 / 秒`，静止目标阶跃达到 95% 位移约 264 ms，比萤火虫略紧 |
| 平滑程度 | 阻尼比 1（临界阻尼），单位质量下刚度 324、阻尼 36；速度连续、无持续回弹 |
| 最大距离 | 水平距玩家不超过 64 世界单位；正常走跑不会触发兜底约束 |
| 障碍处理 | 目标、实际飞行线段和玩家到火球线段都检查墙、家具、薄门板，保留 5 单位火核间隙；遇阻缩回玩家这一侧并消除向障碍内的速度 |
| 照明半径 | 144 世界单位，约 4.5 格，以火球中心计算三维距离 |
| 峰值强度 | 0.34；正常闪动范围约 0.299–0.34 |
| 光色比例 | RGB = 1.00 : 0.57 : 0.20，暖橙黄色 |
| 距离衰减 | `(1 - 距离² / 半径²)²`，继续受表面朝向和真实遮挡影响 |
| 持续时间 | 120 秒实际游玩时间，右上角地名旁的圆形道具图标以从上向下递减的遮罩表示剩余比例；悬停可读剩余秒数 |
| 淡出 | 最后 2 秒使用 smoothstep，同时衰减火焰、光晕和照明 |

移动会让旧位置失去这盏光的贡献，新位置按当帧光源重新着色。半径表示最大影响范围，边缘不会保持与火核附近相同的亮度。火核和跳动火舌以受深度测试的像素片绘制，柔和光晕遵循遮挡。

调节参数集中于 `G.BottledFlame.follow`（`js/bottled-flame.js` 的 `FOLLOW`）。单次玩家位移超过 96 单位按传送处理，冻结状态中的剧情挪位也立即重定位并清空速度，不在旧房间留下光源；普通渲染和 HUD 读取不重置位置。详细惯性规则、调参和跨帧率验证见 [light-follow.md](light-follow.md)。

## 时间与清理

暂停、背包、对话及道具选择冻结计时和火焰动画。到 120 秒时清空唯一效果列表，将火球透明度和强度归零；同一渲染帧不再提交火焰像素片、光晕或动态灯，并隐藏倒计时。

同一局切图、剧情传送、换层或重进当前关卡保留燃烧年龄与剩余时间，世界、网格或玩家身份变化时立即重新绑定并清空旧跟随速度。新场景的火焰、光晕、动态灯和 HUD 继续读取同一份寿命，倒计时不会重新从 `02:00` 开始；最后 2 秒的淡出也不会被转场打断。

死亡、开始新的一局、重置剧情或显式完整重置特效仍清除火球。场景粒子清理使用 `G.FX.reset({ keepPlayerEffects: true })`，清除旧场景粒子与脚步扬尘，保留随身计时效果。返回菜单或退出前将剩余燃烧时间写入自动续玩快照，读档先清理旧对象，再在恢复位置还原剩余时长；不会补满时间、重复扣瓶或返还已用掉的瓶子。详见 [auto-save.md](auto-save.md) 与 [light-lifecycle.md](light-lifecycle.md)。

## 验证

惯性更新的相关 Node 回归 **108 项通过**，覆盖起步、走跑、急停、反向、20–144 FPS、暂停、跳跃、避障、传送，以及道具使用和动态光照；详细范围见 [light-follow.md](light-follow.md)。初版 79 项相关测试还覆盖了准确到期、两种照明道具共存、防重复输入、满堆叠后领取以及数量与领取标记同步保存。

实际浏览器测试 **9 组通过**，新增真实 WASD / Shift 的两种特效惯性跟随验证，并覆盖 E 领取、右键与键盘菜单、取消不扣瓶、选择“使用”扣一瓶、倒计时、地图切换、读档、死亡和 375 像素窄屏。萤火虫 7 组通过。此前原道具 13 组、解谜与正式游戏回归 14 组通过；剧情自检 82/82、地图 72/72、流程 56/56、渲染 224/224。

固定无灯测试房地面采样平均 RGB 从 **4.92 增至 12.85**（0–255），火球外 180 单位采样贡献为 0。120 秒时火球绘制数、光晕数、动态灯数和 RGB 贡献均为 0。

此前本机 Windows / Edge 无头模式，1280×720，fine 画质，各预热 20 帧并采样 120 帧：无火球渲染中位数/P95 为 **7/9 ms**，有火球为 **8/10 ms**。这是固定场景的历史渲染采样，不包括首次缓存构建和游戏更新。

截图与原始记录：`.tmp-verify/bottled-flame/`。

```powershell
node --test project/frontend/test/bottled-flame.test.cjs project/frontend/test/inventory-use.test.cjs project/frontend/test/inventory-art.test.cjs project/frontend/test/fireflies.test.cjs project/frontend/test/firefly-acquisition.test.cjs project/frontend/test/item-choice.test.cjs project/frontend/test/interaction-state.test.cjs project/frontend/test/lighting.test.cjs project/frontend/test/light-halo.test.cjs project/frontend/test/scene-decor.test.cjs
node --test project/frontend/test/light-follow.test.cjs
node --test project/frontend/test/light-lifecycle.test.cjs
node project/frontend/test/light-lifecycle-browser.test.cjs
node project/frontend/test/bottled-flame-browser.test.cjs
node project/frontend/test/firefly-browser.test.cjs
node project/frontend/test/item-choice-browser.test.cjs --file
node project/frontend/test/puzzle-browser.test.cjs --regression --selftest
```
