# 白汀城房屋

`ch1.town` 现在有六栋完整建筑：都署正屋、拾遗斋店屋，以及西街瓦舍、井边民居、东街木作坊、槐南民居。屋顶采用双坡灰瓦、分段缓坡檐尾、屋脊和山墙收边；屋身包含四面外墙、灰石墙基、转角石砌、木梁、门窗、窗台、百叶和入户石阶。都署与拾遗斋有各自的中文匾额，沿用原有门灯、木门和石门套的色调。

都署和拾遗斋沿北墙向地图外延伸，南立面与原门所在墙面对齐，预留 44 单位的门洞，门扇仍由现有 `door` 对象控制。四栋民居位于街道两侧，带独立实体占地；门前、街井、老槐、NPC 与南北主路保持连通。新房屋没有新增室内地图或交互剧情。

实现：

- `project/frontend/js/views/buildings.js`：建筑世界空间模型、灰瓦材质与招牌；复用现有图元、光照、深度缓冲、投影和掩体透明通道。视锥外不提交几何，性能档保留完整建筑轮廓并跳过瓦片贴图采样。
- `project/frontend/js/chapter1-data.js`：六栋建筑的布局，以及门旗、灌木位置的配合调整。
- `project/frontend/js/map.js`：保留 `houseStyle: home / office / antique` 与 `houseEntrance` 配置。`tw / th` 定义屋身尺寸，`h` 为屋脊高度；`houseEntrance:true` 时留给已有独立门对象。
- 网页与桌面编辑器支持 `house` 类型；新建默认 4×3 格、高 94 世界单位，编辑保存保留建筑款式和入口配置。

验证入口：

```powershell
node --test project/frontend/test/town-buildings.test.cjs project/frontend/test/chapter1.test.cjs project/frontend/test/editor-model.test.cjs
node project/frontend/test/town-buildings-browser.test.cjs --screenshots
node project/frontend/test/town-buildings-browser.test.cjs --file
node project/frontend/test/chapter1-browser.test.cjs
powershell -NoProfile -ExecutionPolicy Bypass -File project/desktop-editor/Build.ps1 -Test
```

覆盖房屋各朝向的有限几何和法线、门洞留空、材质复用、视锥剔除、低画质、掩体回绘、实体占地、原门对齐、编辑器往返，以及第一章城镇出入和剧情流程。实机截图保存于 `output/town-buildings/`。城镇仍保留四盏有效静态光源。

另行运行的旧 `props-detail` 与 `scene-decor` 用例各有一项既有失败：旧测试仍期待开启的门删除门板，以及场景出口应能在 14 单位内抵达；使用本次修改前的暂存代码同样复现，未在此建筑改动中调整。
