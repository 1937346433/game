# 室内黑暗与局部能见度

室内无光处只保留角色身边的一小片微光区域。火把、灯具和动态光源可以独立驱散远处的黑暗，光源移开或熄灭后原位置立即恢复黑暗。正式门厅、地窖、随机地牢与测试房共用此设置。

## 参数

| 设置 | 调整前 | 当前 |
| --- | --- | --- |
| 环境光基准 | 0.25 | 0.13，继续乘地图 `light` |
| 方向补光 | 0.18 | 0.055 |
| 场景灯具强度系数 | 0.62 | 0.40 |
| 玩家距离衰减 | 正常游戏关闭 | 跟随玩家，作为无光处的最低能见度 |
| 局部微光半径 | — | 32 世界单位，1 格 |
| 无光处近黑边界半径 | — | 128 世界单位，4 格 |
| 无光处边界外剩余颜色贡献 | — | 0.003；常规几何量化后接近或等于黑色 |
| 灯光驱散黑暗 | — | 实际受光 × 8 后经 smoothstep，与玩家底线连续合成 |

无光处的 32–128 世界单位之间使用 smoothstep 连续衰减，两端斜率为零。角色移动、跳跃、镜头跟随及画质切换不会改变世界空间的范围。未添加玩家点光源；墙壁、门、家具和动态实体继续按原有规则遮挡场景灯光。

`Lights.gloomAt()` 表示无灯时的玩家距离底线；`Lights.accum()` 在已有光照采样中根据实际受光同步计算 `visibility`。只有通过墙、家具和实体遮挡、且朝向光源的表面才会被揭亮。多盏灯可以相互补光，弱光、半影和光照范围边缘连续过渡。

`render3d.js` 在雾色混合之后应用该有效能见度，远处有光的位置能够显示，没有光的位置仍接近黑色。`Lights.visibilityAt(x, y, z)` 为自发光材质、光晕、粒子、飘字和提示按实际高度采样入射光，避免低家具把高处灯头误判为黑暗。室内空白背景保持近黑，光晕贡献不足一个颜色单位时跳过合成。

光源位置、半径、强度和遮挡都来自当帧光照数据，没有永久揭开的区域。移动灯具或切换开关会使静态缓存失效；子弹等动态灯和移动实体每帧更新。普通表面复用原有照明采样，不进行第二次逐灯遍历，也不增加全屏像素缓冲。

未聚焦的交互图标随有效能见度降低，实际受光后可以重新显示，既有发现距离和视线检查继续生效；当前可操作目标的 E 键提示保持可读。主菜单无世界时关闭距离衰减，显式灯光预览也清除玩家范围。

## 验证

69 项相关 Node 用例通过，覆盖无灯范围的连续性、移动/跳跃/切图、灯具移动及开关、动态子弹、墙体与家具遮挡、移动实体、远处雾与自发光、多灯补光、三种画质下的光晕与粒子，以及交互提示。

```powershell
node --test project/frontend/test/lighting.test.cjs project/frontend/test/light-halo.test.cjs project/frontend/test/shadow-raster.test.cjs project/frontend/test/render-quality.test.cjs project/frontend/test/interaction-effects.test.cjs project/frontend/test/wall-detail.test.cjs project/frontend/test/floor-detail.test.cjs
node project/frontend/test/puzzle-browser.test.cjs --regression --selftest
node project/frontend/test/dynamic-light-browser.test.cjs
node project/frontend/test/render-quality-browser.test.cjs --gloom --quality=auto
```

动态光照浏览器测试固定玩家，在同一个世界内移动实际灯具，每次只绘制一帧。三种画质下，远处原受光区域在灯移走后平均 RGB 亮度从约 32.6 恢复到 0，新区域从 0 升到约 29.5；关闭灯具后两处均为 0。灯头和光晕同步可见、消失。截图与原始记录在 `.tmp-verify/dynamic-light/`。

14 组正式浏览器流程通过，供电灯在远处开启后可见、关闭后恢复黑暗，读档与切图保持正确灯状态。剧情 82/82、地图 72/72、流程 56/56、渲染自检 224/224、性能自检 12/12。

性能采样使用本机 Windows / Edge 无头模式、1280×720、DPR 1，自动画质预热 360 帧后采样 120 帧。普通室内、低照明、多灯、门厅和地牢的渲染中位数分别为 12、12、16、12、9 ms，P95 分别为 18、15、20、16、12 ms，均通过既有 16.67 ms 中位数与 25 ms P95 预算。自动档根据耗时选择内部精度，多灯场景使用 performance 档。采样只包含渲染；首次绘制另有缓存构建成本。

实景截图与采样记录在 `.tmp-verify/indoor-darkness/`，包括普通室内、低照明、多灯、正式门厅和随机地牢。`--gloom --capture-baseline` 可保存后续调参前的实现，`--gloom --baseline --quality=fine` 生成对应对照截图。修改采用原有逐面照明与缓存，没有增加全屏模糊或额外像素缓冲。
