# 随身照明的跨场景生命周期

瓶装萤火虫和瓶装火焰以本次游玩为生命周期，同一局中的场景、网格和玩家实例变化只改变空间绑定。两种效果继续分别累计 60 秒和 120 秒实际游玩时间。

## 问题根源与修复

原先存在三条独立清理路径：

1. `Game.loadMap()` 和 `Game.loadFloor()` 在每次场景加载时直接重置两种效果。
2. `Game.nextFloor()` 调用通用 `G.FX.reset()`，它又清空随身效果，提前结束年龄计时。
3. 两种效果的 `items()` 在世界、网格或玩家实例变化时重置整个状态，导致即使删除场景加载中的清理，首个渲染或 HUD 读取仍会清除效果。

场景加载已移除随身效果重置；地图加载、出口与换层清理采用 `G.FX.reset({ keepPlayerEffects: true })`，只清除场景粒子、浮动文字和脚步扬尘。效果读取时验证游玩会话及玩家状态，在同一会话内更新世界、网格和玩家引用，保留现有虫体/火球对象及年龄，用 `G.LightFollow` 立即定位并清空旧速度。默认 `G.FX.reset()`、死亡、菜单、新局和读档仍执行完整清理。

## 各环节的行为

| 环节 | 预期行为 |
| --- | --- |
| 使用道具 | 成功使用扣除一瓶；萤火虫开始 60 秒、火球开始 120 秒计时。同种效果仍不能叠加或刷新 |
| 加载地图、剧情传送、地图出口 | 保留剩余时间、数量和淡出进度；首次渲染或 HUD 读取重新绑定新玩家，立即在新场景显示 |
| 双向门的淡出、加载、淡入 | 门切换期间主循环冻结，不推进寿命或跟随动画；加载成功后重新绑定目标场景，正常和减少动态效果模式沿用同一计时规则 |
| 门切换失败、返回已访问的场景 | 目的地没有可用落点或不存在时保留原场景与效果；返回缓存场景时保留当前剩余时间，不恢复离开该场景时的旧年龄 |
| 随机地牢换层、原地换网格、重进当前关卡 | 沿用当前效果年龄，不补满持续时间；即使世界对象原地复用，也会识别网格和玩家变化 |
| 跟随与碰撞 | 清空旧场景速度，按新玩家的位置与高度定位；目标和光源继续受到新墙体、薄门板和家具约束，随后恢复平滑跟随 |
| 光照与 HUD | 新帧使用新场景的光源位置；旧房间位置不再产生贡献，火球倒计时继续显示原有剩余时间 |
| 暂停、背包、对白、道具选择 | 冻结寿命和飞行动画；冻结中转场只重定位，不推进计时 |
| 最后淡出阶段 | 萤火虫最后 3 秒、火球最后 2 秒继续原有 smoothstep 淡出，转场不会使其重新变亮 |
| 效果到期 | 同一帧清除虫体或火焰、光晕和动态灯；火球同时隐藏倒计时。另一种尚未到期的效果继续运行 |
| 死亡、回菜单、新的一局、读档、完整重置 | 结束随身效果。存档只保留瓶数和领取记录，不恢复已释放效果，也不返还用掉的瓶子 |
| 测试房正常进出与检查点恢复 | 正常进出采用场景粒子清理；初始化测试或恢复检查点采用完整清理，沿用原有存档语义 |

例如，两种效果同时释放，游玩 20 秒后切图，萤火虫剩余 40 秒、火球剩余 100 秒。再游玩 40 秒，萤火虫结束而火球还剩 60 秒；暂停与对白经过的时间不计入上述累计时间。

## 验证

`light-lifecycle.test.cjs` 覆盖世界、网格和玩家分别替换、首个读取入口、对象池复用、重复读取、冻结中转场、淡出中转场、30 / 60 / 120 / 144 FPS 的独立到期、场景粒子清理、薄障碍约束及会话结束清理。已有跟随、物品使用与动态照明测试同步保留。

`light-lifecycle-browser.test.cjs` 驱动完整游戏的真实道具使用、`loadMap`、剧情 `tp`、地图出口、随机地牢换层和关卡重进，检查首帧绘制、动态灯、碰撞限制、瓶数、倒计时和到期清理。另用实际 E 键触发门厅与地窖的双向门，逐帧检查淡出、加载和淡入，覆盖缓存场景往返、减少动态效果模式、淡出尾段转场以及目的地被完全阻挡或不存在时的失败路径。支持 HTTP 和本地文件两种加载方式。

```powershell
node --test project/frontend/test/light-lifecycle.test.cjs project/frontend/test/fireflies.test.cjs project/frontend/test/bottled-flame.test.cjs project/frontend/test/light-follow.test.cjs project/frontend/test/inventory-use.test.cjs project/frontend/test/lighting.test.cjs project/frontend/test/light-halo.test.cjs
node project/frontend/test/light-lifecycle-browser.test.cjs
node project/frontend/test/light-lifecycle-browser.test.cjs --file
node project/frontend/test/bottled-flame-browser.test.cjs
node project/frontend/test/firefly-browser.test.cjs
```
