# 石材地面细节

地砖原先由 2×2 个纯色小面拼接；现在每块使用 32×32 的索引像素材质，包含低反差石材色斑、成簇矿物颗粒、不规则磨边和少量短裂纹。每块仍为原有 32 世界单位的石板，保留灰绿、暖灰、灰蓝的场景配色。

`views/scene.js` 根据瓦片坐标和地图种子选择 16 个材质变体。材质不读取游戏随机数、不随时间或相机变化；生成后复用，跨地图也不会增加材质缓存。三档材质尺寸 32×32、16×16、8×8 共占 21 KiB，用于近景、远景和低采样密度，减少移动时细节闪烁，不使用全屏模糊。

`render3d.js` 的 `stoneTile()` 对水平地面使用透视扫描行直接取样，不将每个纹素转成三角形。每块石板采样四次现有场景光照，并在内部连续过渡，材质本身保持最近邻像素边缘。原有墙脚遮蔽、道具遮挡、接触影、地面苔痕及地图碰撞继续生效。

验证命令：

```powershell
node --test project/frontend/test/floor-detail.test.cjs project/frontend/test/shadow-raster.test.cjs project/frontend/test/render-quality.test.cjs
node project/frontend/test/render-quality-browser.test.cjs --floor
node project/frontend/test/puzzle-browser.test.cjs --regression --selftest --art-screenshots
```

性能和截图输出至 `.tmp-verify/floor-detail/`，使用 `--floor --capture-baseline` 可保存改动前快照，再用 `--floor --baseline` 对比。2026-11-20 本机 Edge / 1280×720 的首轮五场景测试：稳态渲染中位数 7–10 ms，P95 11–14 ms；正式门厅三角形数从 4122 降至 988。自动精度会随设备负载调整，因此这组数据只描述本机实测。
