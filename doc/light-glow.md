# 柔和光晕

火把、立灯与石碑微光已从多层纯色四边形改为连续的径向扩散：亮度从中心向外单调衰减，中心较紧、外围较宽，支持范围边缘的亮度和斜率都归零，消除原来同心方块和突兀截边。

## 视觉规则

- 火把沿用暖橙色，光晕略微向上拉长，并与原火苗同相位轻微呼吸。灯具使用柔和蜂蜜色，石碑使用较弱的灰青微光。
- 只对光扩散层进行平滑缩放，场景几何、石纹、人物仍按原最近邻像素方式呈现。没有对整幅游戏画面进行模糊。
- 三种画质共享一张固定 640×360 光晕层，低档不会把光晕放大成更粗的色块；世界坐标先投影再采样，亚像素移动保持连续。
- 光源完全遮住时不绘制光晕；局部遮挡根据深度覆盖率软化。使用整帧的几何深度，所以后画的家具也能遮住光晕。灯具发光点位于可见玻璃表面，避免灯罩自身把光晕中心挡成黑洞。
- 多盏灯采用柔和的屏幕混合累积，减少加法直接截白。光晕接受地图色调、距离衰减及掩体透明度，关灯后本帧停止提交，不保留上一帧残影。
- 灯具真实照明、光源数量、墙影与游戏碰撞沿用原有实现。本轮处理的是可见光源周围的扩散，不改动火苗几何、法阵轮廓或攻击火花。

## 实现与开销

`render3d.js` 新增 `lightHalo()` 收集接口，`composeLightHalos()` 在输出阶段处理。`views/scene.js` 和 `views/props.js` 提交火把、灯具及石碑的颜色、半径和强度。

光晕层、预计算衰减曲线与深度映射数组共 **935,140 字节，约 0.89 MiB**，不含浏览器 Canvas 和小型队列对象的开销；按需创建一次，切档复用。每帧最多 64 个光晕，投影半径不超过 96 个采样像素，屏幕外直接剔除。低于一阶颜色贡献的外圈按每光源一次的二分查找剔除，不逐像素求指数、不重新分配图像。

## 验证

203 项 Node 用例通过（全套 202 项及最后补充的火把/石碑测试），光晕专项涵盖径向单调衰减、边缘归零、无方形角、三种画质一致、中心和局部遮挡、关灯、近远投影、亚像素移动、重叠、淡出、预算及实际灯具模型。

实际浏览器游戏流程 14 组通过，剧情 82/82、地图 72/72、流程 56/56、渲染自检 224/224。性能与截图记录保存在 `.tmp-verify/light-glow/`，前后预览位于 `output/light-glow/index.html`。

```powershell
node --test project/frontend/test/light-halo.test.cjs project/frontend/test/lighting.test.cjs project/frontend/test/props-detail.test.cjs project/frontend/test/render-quality.test.cjs
node project/frontend/test/render-quality-browser.test.cjs --glow --quality=auto
node project/frontend/test/puzzle-browser.test.cjs --regression --selftest
```

后续改动前可用 `--glow --capture-baseline` 保存快照，再用 `--glow --baseline --quality=auto` 对照。统计接口 `G.Render3D.stats()` 提供 `haloQueued`、`haloDrawn`、`haloSamples` 与 `haloBufferBytes`。

2026-11-21，本机 Windows / Edge 无头模式、1280×720 输出、DPR 1。各场景预热 360 帧，采样 120 次 `Game.render()`：

| 场景 | 原中位 / P95 | 当前中位 / P95 | 自动档前后相同 |
| --- | --- | --- | --- |
| 普通室内 | 9 / 13 ms | 10 / 15 ms | balanced |
| 低照明 | 9 / 16 ms | 10 / 15 ms | balanced |
| 15 灯 | 10 / 14 ms | 13 / 20 ms | performance |
| 正式门厅 | 9 / 14 ms | 9 / 12 ms | fine |
| 无尽回廊 | 10 / 14 ms | 10 / 13 ms | fine |

所有场景通过原中位 16.67 ms、P95 25 ms 的预算检查，性能自检 12/12。门厅取景中的灯具不发出可见光晕；普通、低照明和多灯场景分别验证 3、3、15 个实际光晕。多灯场景本轮增加约 3 ms；这属于额外光扩散成本，不是零开销方案。上述数字不包含完整游戏模拟和显示器等待，首次绘制另有缓存构建成本。
