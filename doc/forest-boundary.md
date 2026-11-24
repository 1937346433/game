# 密林植被边界

森林小路两侧的不可通行草地现在以连续树林呈现：高树与矮树交替，中间穿插现有树木，底部灌丛覆盖实际阻挡轮廓。主路、两处门、调查点、原有物件列表和存档定义不变。

## 布局与实体感

- 从 `outdoors` 场景中 `grid == 2 && terrainGrid == 1` 且邻接通行格的边缘提取连续轮廓。普通庭院、室内和非草地阻挡不会生成林墙。
- 轮廓链从真实端点遍历，以 29–42 世界单位的不等间距插入大小树。大树高 86–109，小树高 49–63，退入林地的深度、朝向、叶团比例和色差由固定种子决定，重访和改变画质不重排。
- 每段 32 单位边缘都有交叠灌丛，接近真正阻挡线，补齐大树树干之间和转折处的低层空隙。树干、外露根脉全部位于不可通行地表以内；叶冠允许自然交叠，避免整齐单排或相同高度。
- 所有叶团为有底面的三维几何，根部从地面开始，沿用灰绿叶色、旧木树干与场景实时光照。没有面向相机的树木贴片，低俯角也能看到体积。

## 遮挡与预算

`js/views/forest-boundary.js` 生成和缓存边界模型。`render3d.js` 将冠层包围体接入原有掩体渐隐，独立使用 `f:` 键；不透明根部／树干／灌丛先绘制，遮挡玩家的树冠在实体之后透明回绘。底部屏障不会随冠层消失。

轮廓与模型派生在视图层，不追加到 `world.props`，不改碰撞格、不触发地图签名变化，因此已有存档继续直接可用。原图例边界仍承担碰撞，林墙在同一条边上显示阻挡。编辑器试玩和正式游戏共用该模块。

单次只缓存一个场景，轮廓最多 2048 段／树最多 2048 棵；冠、灌丛与树干共 17 个可复用网格变体，按可见范围和包围盒剔除。远景与较低画质减少冠层细面，不删除整段屏障。统计中的 `bytes` 为数值记录和类型化网格的有效载荷估算，不包含 JavaScript 对象管理开销。

## 验证

```powershell
node --test project/frontend/test/forest-boundary.test.cjs project/frontend/test/forest-boundary-render.test.cjs project/frontend/test/forest-path.test.cjs project/frontend/test/forest-save.test.cjs project/frontend/test/render-quality.test.cjs project/frontend/test/courtyard-detail.test.cjs
node project/frontend/test/forest-boundary-browser.test.cjs
node project/frontend/test/forest-boundary-report.cjs
```

Node **29/29** 通过：完整轮廓覆盖、大小树分布、根部不侵入通行地、有限非退化几何、正确法线、各画质确定性、有界缓存、不透明底层与透明冠层分离、原地图与存档兼容。

浏览器检查包括五机位两侧共十处连续按键逼近、贴边滑行与退回；五机位 × 三档画质；0.48／1.12 两个补充俯角；1920／800／375 像素与 DPR 2；地图和碰撞指纹不变、场景往返与缓存稳定。游戏正式镜头保持原俯视方向，额外俯角仅用于几何检查。

实机图与记录位于 `.tmp-verify/forest-boundary/`；机位切换和贴边观察页位于 `output/forest-boundary/index.html`。软件渲染在密林精细档仍有超出 16.67 ms 的机位，保留自动画质；测试耗时不等于完整显示帧率。

2026-11-23 最终森林生成 101 棵大小边界树、121 组贴地灌丛，覆盖 121 段轮廓；全部网格预热后的有效载荷约 88.3 KiB。五机位本机 Edge 渲染中位数为精细档 23–33 ms、均衡档 19–26 ms、性能档 17–24 ms。浏览器五组检查通过，另完成预览页十五个机位组合的资源与窄屏检查。
