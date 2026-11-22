# 玩家受击击退

近战命中沿怪物指向玩家的方向击退，投射物命中沿飞行方向击退。伤害入口只记录冲量，随后由玩家更新平滑推进位置。

`js/world.js` 的 `G.PlayerKnockback` 集中定义参数：每点伤害对应 35 世界单位 / 秒的初始速度，限制在 180–360 之间；速度按每秒系数 10 指数衰减，低于 2 时停止。无阻挡时约移动 18–36 世界单位，持续约 0.45–0.52 秒。位移对衰减速度积分，并精确截到停止阈值，因此 30 / 60 / 120 / 144 FPS 和不规则短帧的总位移一致。

击退通过既有 `moveWithCollision` / `G.Physics.moveUnit` 移动，复用逐轴求解、6 单位小步、瓦片与道具障碍检测及单位阻挡。未加载物理层的降级页面也拆成 6 单位小步，薄门板无法被跨过；完全受阻的击退轴停止，切向继续衰减滑动。跳跃不改变水平碰撞。

击退速度单独保存在 `player.knockX / knockY`。走路、奔跑、攻击移速修正、体力与按键继续按原有逻辑计算；步态和脚步扬尘读取受控移动速度，不把受击滑动算成脚步或奔跑。击退不携带主动奔跑的撞桶标记。

同一帧夹击取伤害换算后的最强击退，强度相同保留先命中的方向，不叠加无限速度或相互抵消。扣血、受击反馈及 0.62 秒无敌时间仍只执行一次；下一帧开始，无敌期间的攻击不刷新或改变击退。暂停、对白、背包和死亡冻结更新，致死命中清除残余冲量。新角色、换图及资源状态恢复清除瞬时击退，不将其写入存档。

验证命令：

```powershell
node --test project/frontend/test/knockback.test.cjs project/frontend/test/movement.test.cjs project/frontend/test/breakables.test.cjs project/frontend/test/blood.test.cjs project/frontend/test/foot-dust.test.cjs
node project/frontend/test/knockback-browser.test.cjs
```
