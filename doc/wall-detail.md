# 墙体材质与光影

墙体沿用游戏的灰绿石材和像素 3D 风格。`views/scene.js` 生成材质及压顶几何，`render3d.js` 的 `wallSurface()` 负责透视纹理、凹凸受光和遮挡；正式游戏与掩体渐隐共用这一实现。

## 显示效果

- 三层错缝砌石跨墙格衔接，增加不规则砂浆边、磨边、小缺口、稀疏细裂纹和石材色斑；墙脚有逐渐减弱的潮湿暗痕。
- 64×96 材质包含颜色和高度导出的两个切线法线分量。砖缝、破损边缘随场景光源方向改变明暗，环境光单独照明时不会保留人为画死的亮边。
- 每个墙面在四处采样场景光，再用四次倾斜法线采样估算局部凹凸受光。沿用现有灯具衰减、遮挡、冷暖色和距离雾；压顶的四条斜面使用真实几何与单位法线，形成可见倒角。
- 纹理固定在世界表面，以透视正确的坐标采样。六级 mip 同时过滤颜色及法线，按距离和斜视压缩程度连续混合，远处逐渐保留砖块轮廓、减弱细裂纹和颗粒。
- 每个墙面只绘制一次材质，透明掩体对整面混合且不写深度，避免旧的多层面片在淡出时反复叠色。藤蔓仍贴附墙面，碰撞、墙体高度规则及游戏光源配置沿用现有逻辑。

## 性能与兼容

运行环境仍为零依赖 Canvas 软件渲染，不要求 WebGL 或外部贴图下载。材质池最多 16 种（四个连续横向相位 × 四种石材变化），包括六级 mip 的常驻数组共 **393,120 字节，约 384 KiB**；在地图间复用。初次生成使用少量临时高度数据，绘制过程不创建像素数组，也不逐像素遍历灯具。

继续使用视野范围遍历、内侧面剔除、背面剔除和深度测试。正面墙的透视除法按扫描行复用。墙面小碎片整合为两个三角形的材质面，压顶增加少量倒角；保留旧 primitive port 的几何兼容路径。

2026-11-21，本机 Windows / Edge 无头模式，1280×720 输出、DPR 1。下表前后均固定最高档 640×360，使用改动前的源文件快照，场景和镜头相同：

| 视角 | 原三角面 → 当前 | 原中位 / P95 | 当前中位 / P95 |
| --- | --- | --- | --- |
| 近景 | 1,656 → 1,162 | 8 / 11 ms | 9 / 14 ms |
| 远景 | 1,316 → 804 | 8 / 10 ms | 8 / 12 ms |
| 西侧转角 | 1,418 → 978 | 8 / 9 ms | 10 / 13 ms |
| 东侧转角 | 1,546 → 1,102 | 10 / 13 ms | 8 / 12 ms |

四个视角的三角面减少约 29%–39%。480×270 档中位 5–6 ms，384×216 档为 4–5 ms。自动档的普通室内、低照明、15 灯、正式门厅及地牢五个场景中位为 9–10 ms，P95 为 13–16 ms，均在原中位 16.67 ms / P95 25 ms 预算内。部分固定最高档场景增加约 1–2 ms，纹理采样并非零成本；数据是 `Game.render()` CPU 耗时，不等同于所有设备的完整游戏帧率。场景首次绘制另有材质和光照缓存构建成本。

对改动前快照另跑自动档后，五个场景的最终画质均与当前一致（balanced / balanced / performance / fine / fine），原中位耗时依次为 9 / 9 / 10 / 9 / 9 ms，当前为 9 / 10 / 10 / 9 / 9 ms。对照保存在 `baseline-auto.json` 和 `auto.json`。

原始记录与截图位于 `.tmp-verify/wall-realism/`；可查看 `output/wall-realism/index.html` 的四视角前后对比。

## 验证

176 项 Node 用例通过，渲染器自检 224/224，性能检查 12/12。浏览器实际流程 14 组通过，剧情 82/82、地图 72/72、流程 56/56；同时验证直接通过本地文件启动。

墙体专项覆盖：四个朝向、三种分辨率、近裁剪、远距、相邻墙格接缝、材质缓存上限、稳定世界坐标、前景深度、单次透明混合、灯光换向后的凹凸响应、环境光下消除伪高光。

```powershell
node --test project/frontend/test/wall-detail.test.cjs project/frontend/test/floor-detail.test.cjs project/frontend/test/lighting.test.cjs project/frontend/test/render-quality.test.cjs project/frontend/test/shadow-raster.test.cjs
node project/frontend/test/render-quality-browser.test.cjs --wall --quality=auto
node project/frontend/test/puzzle-browser.test.cjs --regression --file
```

后续修改前可运行 `--wall --capture-baseline` 保存本地源文件快照，再用 `--wall --baseline --quality=fine` 做同画质对照。统计接口为 `G.Views.scene.wallMaterialStats()` 与 `G.Render3D.stats()` 的 `wallSurfaces`、`wallPixels`。
