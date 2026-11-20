# 走路、奔跑与体力

正式游戏、无尽回廊、编辑器运行场景与测试房使用同一套移动逻辑。默认走路；WASD / 方向键输入方向，按住任意一侧 Shift 奔跑。

| 项目 | 规则 |
| --- | --- |
| 走路速度 | 190 世界单位 / 秒 |
| 奔跑速度 | 285 世界单位 / 秒，即走路的 1.5 倍 |
| 体力上限 | 100，新局满体力 |
| 消耗 | 奔跑且实际产生位移时每秒 20，满体力可连续跑 5 秒；静止、完全顶墙不消耗 |
| 恢复等待 | 最后一次奔跑消耗结束后等待 1 秒 |
| 恢复速度 | 等待结束后，走路或静止每秒恢复 25，最高 100；耗尽到回满共约 5 秒（含等待） |
| 松开 Shift | 立即退出奔跑状态、停止消耗；速度平滑回到走路 |
| 耗尽 | 自动退出奔跑；恢复到至少 20 且松开 Shift 后解除疲惫，下次按住才能跑。持续按住 Shift 时继续走路并恢复，不会自动反复跑停 |
| 速度切换 | 全程约 1/6 秒（167 ms）；对加减速过程积分，按实际帧时间计算，斜向与轴向等速 |
| 停步 | 松开所有方向键立即停下，不继续向前滑行；下次移动重新平滑进入奔跑 |
| 暂停 | 暂停、对白、背包、死亡期间不移动，也不消耗/恢复体力或推进恢复等待 |

攻击继续使用原有 0.58 倍移速修正，两档基础移速仍保持 1.5 倍关系。短跳不改变水平碰撞：空中按住 Shift 且有水平位移时仍按奔跑消耗，不额外收费。奔跑不提供无敌帧；受伤后的短暂保护独立保留。

顶部 HUD 显示生命条；体力改为角色胸部右侧的金色细圆环，不显示名称、数值或运动状态文字。圆环读取 `player.stamina / player.maxStamina`，消耗首帧立即出现，停止奔跑后的等待和恢复阶段持续显示；回满后停留 0.25 秒，再用 0.65 秒 smoothstep 渐隐。淡出中再次消耗会立即恢复显示。低于或等于 20% 转为橙色，疲惫时为暖红色，耗尽时保留空环。

生命条使用 `assets/ui/health-frame.png` 的八格金属边框，直接覆盖场景，不加背景板、外层边框、阴影或模糊。`js/health-bar.js` 读取 `player.hp / player.maxHp`，每格对应上限的 1/8，红色从左到右连续填充，支持最后一格的部分血量；空血时保留边框和空槽。受伤、治疗、换场景和死亡帧均同步显示。

`js/stamina-ring.js` 负责表现层，`Game.updateStaminaHud()` 同步数据，`Game.render()` 在渲染器完成本帧相机求解后更新圆环。位置由 `PlayerRig.joint(player, 'chest')` 投影而来，跟随角色骨骼、跳跃、相机平移和震动；使用画布 CSS 尺寸换算，适配窗口大小和 DPR，靠近右边缘时放到角色左侧，离屏时隐藏。暂停、对白、背包和编辑状态隐藏圆环并冻结淡出；菜单、死亡和新角色清理显示状态，未满体力的存档在恢复游戏时直接显示。系统设置减少动态效果时缩短渐隐至 0.12 秒。

左右 Shift 独立记录，松开一侧而另一侧仍按住时继续奔跑；窗口失焦清空按键。

跨房间和跨层保留当前体力、恢复等待和疲惫状态；重开正式关卡还原进入时的资源状态，测试房重新进房保留当前状态。测试房自动存档、检查点保存 `movement: { stamina, recoveryDelay, exhausted }`，旧存档没有该字段时按满体力初始化；不保存按键和瞬时速度。

数值定义集中在 `js/world.js` 的 `G.Movement`，移动和计时由 `js/entities.js` 执行。旧冲刺的输入动作、位移、冷却、无敌赋值、音效、轨迹粒子、专属扬尘档位与 HUD 读数已移除。

验证：

```powershell
node --test project/frontend/test/movement.test.cjs project/frontend/test/stamina-ring.test.cjs project/frontend/test/foot-dust.test.cjs project/frontend/test/cape.test.cjs project/frontend/test/player-rig.test.cjs project/frontend/test/puzzles.test.cjs
node project/frontend/test/puzzle-browser.test.cjs --art-screenshots --regression
node project/frontend/test/puzzle-browser.test.cjs --file
```

移动测试覆盖 30 / 60 / 120 / 144 FPS 的位移和体力一致性、半帧耗尽、按住防抖、恢复、斜向、碰撞、空中操作、失焦、左右 Shift、无敌行为和资源快照。浏览器验证真实输入、HUD、暂停冻结、换房和检查点恢复。
