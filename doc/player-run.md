# 玩家奔跑动画

按住方向键与 Shift 使用奔跑；松开 Shift 回到行走，松开方向键回到待机。

角色使用独立的行走、奔跑脚步采样器，沿用 22 根骨骼、双权重蒙皮和原有攻击/披风系统。行走与奔跑在同一连续相位上混合脚位，再统一解两段腿部 IK；按键切换、体力耗尽与受阻时都不会重置左右脚相位。

| 项目 | 行走 | 奔跑 |
| --- | --- | --- |
| 现有移动速度 | 140 单位/秒 | 200 单位/秒 |
| 上身前倾 | 约 2.6° | 约 22°，头部反向补偿视线 |
| 上臂前后摆角 | 左 ±18°，右 ±15° | 双臂约 ±46°，屈肘、轻微外展 |
| 脚部前后范围 | 10 单位 | 12 单位，增加 20% |
| 抬脚高度 | 3 单位 | 6.6 单位，含收腿和脚尖下压 |
| 单脚完整周期 | 约 1.75 次/秒 | 约 2.08 次/秒，快约 19% |
| 支撑/摆动 | 50% / 50% | 40% / 60%，交替时短暂腾空 |

动画相位按碰撞后的受控位移累计，速度越低周期越慢，顶墙和外力击退不产生跑步相位。跑步权重按实际速度计算，以时间相关的指数过渡追随加减速；转向沿最短角逐帧旋转。攻击姿态按已有攻击权重叠加，剑刃仍与伤害检测共用空间数据。

骨盆高度为支撑腿预留伸展距离，脚掌保持水平，鞋底贴住 z=0.5 的渲染石板。衣摆下缘与前襟采用已有骨盆/大腿的渐变权重，抬膝时衣角让开护膝。披风挂点继承胸部完整变换；扬尘跟随较低的脚，双脚腾空时不发尘。顶点和三角形预算仍为 1130 / 1800。

## 预览

运行静态服务器后打开 `/test/player-run-preview.html`。上方并排播放行走和奔跑，下方可以操作行走、奔跑、停止、八方向、短跳和攻击，并暂停观察。

```powershell
node project/frontend/test/serve-editor.cjs
```

默认地址：<http://127.0.0.1:8080/test/player-run-preview.html>。

## 验证

```powershell
node --test project/frontend/test/player-run.test.cjs project/frontend/test/player-rig.test.cjs project/frontend/test/player-attack.test.cjs project/frontend/test/movement.test.cjs project/frontend/test/foot-dust.test.cjs project/frontend/test/knockback.test.cjs project/frontend/test/cape.test.cjs project/frontend/test/player-lighting.test.cjs
node project/frontend/test/player-run-browser.test.cjs
```

步态测试覆盖 30/60/120/144 FPS、快速切换、停止、顶墙、体力耗尽、八方向转向、跳跃落地、攻击衔接、脚底与地面距离、关节长度、手部与腰间装备间距、衣摆与护膝/靴筒相交检查及脚步扬尘。浏览器测试检查 96 帧真实渲染、八方向切换和动作按钮，输出预览与数值结果到 `output/player-run/`。
