# 场景装饰扩充

新增六种与旧宅石墙、木作配色相配的实时 3D 陈设，使用现有 Canvas 软件渲染器、光照和深度管线，不增加外部素材下载或场景灯具。

| 类型 | 外观与用途 | 通行与光影 |
| --- | --- | --- |
| `urn` 陶罐 | 收口陶器、暗色罐口、腰部色带，大小错落 | 小碰撞体，接触影与场景投影 |
| `planter` 盆栽 | 赤陶盆、泥土、折叠叶片，点缀门边和书架旁 | 盆体碰撞；叶片双面受光，静态挡光只计算盆体 |
| `sack` 麻袋 | 鼓起袋身、束口与缝线，靠储物箱和房间角落 | 小碰撞体，沿用现有阴影 |
| `books` 旧书堆 | 三本错位堆叠，区分封面和纸页 | 可通行，无交互提示 |
| `rug` 旧地毯 | 褪色朱红、米金边框、菱形织纹、磨痕和短流苏 | 地面专用 pass，可通行，不作为实体掩体或挡光体 |
| `banner` 挂毯 | 三折布面、磨损下摆、纹章和挂杆 | 贴墙安装，继承背后墙格的透明掩体状态 |

## 布置

门厅地图新增 **19 件**，地窖新增 **17 件**，合计 **36 件**。门厅入口、会客书架和书房用地毯划分空间，盆栽放在家具两侧；储藏间以陶罐、麻袋和书堆补足生活细节。地窖用小型储物组装饰梯口与边角，石室及祭坛用旧织物强调位置。新增实体避开出生点、敌人出生点、门口和剧情锚点的接近空间。

无尽回廊每个房间最多布置两个小件，只选择有北墙和侧墙支撑的角落，避开出生点及传送门两格范围。上限 **26 件**，使用独立坐标哈希，在重开时保持稳定；不改变地图生成随机数序列、房间、地形或原有地面装饰。

## 实现与编辑器

- `views/props.js`：六类模型、织物图案和叶片法线；新增摆件在视野外提前剔除。
- `render3d.js`：材质尺寸表、贴地绘制顺序、挂毯跟随墙体淡出，以及盆栽的挡光高度。
- `map-data.js` / `world.js`：手工布局和随机地牢角落布置；实体使用现有碰撞系统。
- 网页和 Windows 编辑器均增加六种资产类型，导入、编译、保存继续使用原场景格式；新建时使用模型默认高度，地毯、书堆和挂毯默认可通行。
- 修复桌面编辑器 JS 字面量解析器对 `.85` 等省略整数部分的小数的支持，避免现有及新增地图尺寸导致导入失败。

## 验证

182 项 Node 用例通过。专项覆盖四个朝向、确定性几何、法线归一化、几何数量、地图锚点与房间连通、出生位置、挂毯贴墙和淡出、默认编辑参数及保存编译。

桌面编辑器成功构建，9 组测试通过；网页编辑器 31 组浏览器检查通过。游戏实际浏览器流程 14 组通过，剧情 82/82、地图 72/72、流程 56/56，支持本地文件启动。

```powershell
node --test project/frontend/test/scene-decor.test.cjs project/frontend/test/props-detail.test.cjs project/frontend/test/editor-model.test.cjs project/frontend/test/lighting.test.cjs
node project/frontend/test/render-quality-browser.test.cjs --decor --quality=auto
node project/frontend/test/puzzle-browser.test.cjs --regression --file
node project/frontend/test/editor-browser.test.cjs
powershell -NoProfile -ExecutionPolicy Bypass -File project/desktop-editor/Build.ps1 -Test
```

性能原始记录和截图在 `.tmp-verify/scene-decor/`；`output/scene-decor/index.html` 提供正式地图与随机地牢的实机预览。对比快照可用 `--decor --capture-baseline` 保存，再以 `--decor --baseline --quality=auto` 测量。性能数字为本机 `Game.render()` CPU 耗时。

2026-11-21，Windows / Edge 无头模式，1280×720 输出、DPR 1，自动画质预热 360 帧后采样 120 帧：

| 场景 | 原中位 / P95 | 新中位 / P95 | 原档位 → 新档位 |
| --- | --- | --- | --- |
| 门厅入口 | 10 / 14 ms | 11 / 15 ms | fine → fine |
| 会客书架 | 9 / 15 ms | 11 / 17 ms | balanced → balanced |
| 书房 | 9 / 13 ms | 10 / 14 ms | fine → fine |
| 地窖梯口 | 11 / 14 ms | 10 / 13 ms | fine → balanced |
| 祭坛 | 9 / 14 ms | 11 / 15 ms | fine → fine |
| 无尽回廊 | 9 / 12 ms | 10 / 15 ms | fine → fine |

场景灯具数量前后相同，新增陈设后仍通过原中位 16.67 ms、P95 25 ms 的预算检查。新增物体不是零成本：同档视角增加约 1–2 ms，地窖梯口通过自动精度调节保持预算；首次渲染包含缓存构建。渲染自检 224/224、性能检查 12/12 通过。
