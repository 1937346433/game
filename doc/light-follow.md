# 萤火虫与火球的惯性跟随

五只萤火虫和一个火球均保留自己的世界位置与三轴速度，用临界阻尼弹簧持续追踪玩家附近的目标。萤火虫保留各自相位的盘旋，火球追踪玩家右侧 `(+24, -12)` 的悬浮位置；跳跃和上下浮动也经过同一惯性处理。

## 参数与手感

| 参数 | 萤火虫 | 火球 |
| --- | --- | --- |
| 响应值 `response` | 14 / 秒 | 18 / 秒 |
| 等效惯性滞后 `2 / response` | 143 ms | 111 ms |
| 静止目标阶跃达到 95% 位移 | 约 339 ms | 约 264 ms |
| 阻尼比 | 1，临界阻尼 | 1，临界阻尼 |
| 单位质量刚度 / 阻尼 | 196 / 28 | 324 / 36 |
| 走路 140 单位/秒时的移动滞后 | 20 单位 | 15.6 单位 |
| 奔跑 200 单位/秒时的移动滞后 | 28.6 单位 | 22.2 单位 |
| 距玩家的水平上限 | 64 单位（2 格） | 64 单位（2 格） |
| 单次玩家位移的传送阈值 | 大于 96 单位 | 大于 96 单位 |
| 障碍间隙 | 0，点状虫体 | 5 单位，火核半径 |

移动滞后是沿移动方向相对静止轨道的位移差；萤火虫的独立盘旋会额外改变每只虫体到目标的瞬时距离。参数位于 `js/fireflies.js` 和 `js/bottled-flame.js` 顶部的 `FOLLOW`，可通过 `G.Fireflies.follow`、`G.BottledFlame.follow` 或各自 `stats(game).follow` 查看。减小 `response` 会同时增强惯性、延长追随时间；增大则更贴近玩家。固定临界阻尼让调整响应值后仍平滑收敛。

走路和奔跑使用同一组参数，读取玩家碰撞求解后的实际坐标。按下或松开 Shift、体力耗尽、攻击减速不会重建特效或清空速度。起步时特效逐渐加速到玩家速度，持续移动保持有限距离的跟随；停步后短暂滑行并平滑收敛，反向时沿原方向保留短暂动量，再追向新方向。虫群更轻缓，火球更紧凑。

## 积分与边界

`js/core.js` 的 `G.LightFollow` 共用以下方程（`p` 是特效坐标，`t` 是跟随目标，`ω` 为 `response`）：

```text
加速度 = ω² × (t - p) - 2ω × 速度
```

按帧内线性移动的目标使用解析解，同时更新位置和速度。没有固定逐帧 lerp 系数，也不用欧拉步进或积攒补帧，20–144 FPS 及不规则帧间隔保持一致；轨道曲线在帧内按线性近似。正常 140 / 200 移速下不会触发距离上限，异常外力才通过 64 单位约束兜底。

目标先约束到玩家所在的可达一侧，积分后再检查虫体/火球的实际飞行线段和玩家到光源的线段。沿用精确墙体和矩形障碍检测，包括薄门板，火球保留 5 单位间隙；碰撞修正移除向障碍内的速度，开门后逐渐回到轨道。障碍约束和传送可以立即修正位置，以保证光源不会留在障碍另一侧。

暂停、背包、对白和道具选择冻结寿命、位置与速度，恢复游戏后从冻结状态继续。冻结状态发生剧情挪位，或单次玩家位移大于 96 单位时，立即重定位并清空旧速度；生成和对象池复用也从零速度开始。

同一局换地图、原地替换地图网格或重建玩家只重置空间跟随状态，保留虫群和火球各自的年龄、数量与淡出进度；首帧即按新场景的障碍重定位，不将旧位置或速度带到新房间。死亡、新局和显式完整重置清除效果；返回菜单前保存剩余时长，自动续玩在恢复位置重新绑定并继续计时。渲染、光照与 HUD 在正常移动期间只读取模拟结果，不会覆盖惯性位置。见 [light-lifecycle.md](light-lifecycle.md) 与 [auto-save.md](auto-save.md)。

## 验证

本次相关 Node 回归 **108 项全部通过**；其中 `light-follow.test.cjs` 新增 7 组，覆盖真实玩家移动逻辑的起步、走跑持续追随、急停、反向、Shift 切换、体力耗尽、斜向、跳跃、落地、渲染只读、暂停、传送、对象池复用、薄障碍转角与地图网格替换。20 / 30 / 60 / 120 / 144 FPS 和不规则帧间隔下，同一路径的六个光源坐标差不超过 0.04 世界单位、速度差不超过 0.15 世界单位/秒。

实际 Edge 浏览器测试中，火球 **9 组**、萤火虫 **7 组**全部通过。新增真实 WASD / Shift 输入验证六个光源的走路、奔跑、急停与反向，并检查重复渲染不修改惯性状态、照明仍提交同一份模拟位置。原有领取、消耗、暂停、消散、存档和窄屏流程也通过。浏览器轨迹数据及截图在 `.tmp-verify/bottled-flame/`，虫群记录在 `.tmp-verify/fireflies/`。

```powershell
node --test project/frontend/test/light-follow.test.cjs project/frontend/test/bottled-flame.test.cjs project/frontend/test/fireflies.test.cjs project/frontend/test/inventory-use.test.cjs project/frontend/test/inventory-art.test.cjs project/frontend/test/firefly-acquisition.test.cjs project/frontend/test/item-choice.test.cjs project/frontend/test/interaction-state.test.cjs project/frontend/test/lighting.test.cjs project/frontend/test/light-halo.test.cjs project/frontend/test/movement.test.cjs project/frontend/test/knockback.test.cjs
node project/frontend/test/bottled-flame-browser.test.cjs
node project/frontend/test/firefly-browser.test.cjs
```
