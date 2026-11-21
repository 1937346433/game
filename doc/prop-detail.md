# 场景道具建模精修

已将 `test/prop-preview.html` 右侧确认的建模细节应用到正式游戏的 `js/views/props.js`。

## 外观

- 书桌：抽屉面、铜拉手、腿间连接件及桌面拼板沿。
- 书架：侧立柱、层板前沿、书脊色条与黄铜压印；书脊装饰贴在已有书本表面，不在架顶生成额外书本。
- 木箱、木桶：箱角包件和铆钉、桶箍、桶塞及竖向桶板分区。
- 立灯：底座、承托环、灯笼骨架、顶盖与灯芯；关闭灯具时灯芯与原灯头共同熄灭。
- 石柱、祭坛、石碑：分节压边、柱身凹槽、祭台碗沿和碑面浅刻。
- 木门：分板、拼缝、铰链与把手；门开启后仅保留原门框。

新增几何共用现有光照、深度及掩体透明回绘，默认朝向与各道具原模型对齐。地图尺寸、碰撞、交互锚点和存档数据保持原有定义。

## 对比与验证

通过项目静态服务器打开 `test/prop-preview.html`：左侧为 `test/fixtures/props-before-detail.js` 保存的应用前快照，右侧直接加载正式道具模块，不再额外叠加预览几何。两侧暂停模拟，在相同时间、机位、光照与摆位下绘制，并提供局部放大。快照仅由对比页加载。

```powershell
node --test project/frontend/test/props-detail.test.cjs project/frontend/test/lighting.test.cjs project/frontend/test/render-quality.test.cjs
node project/frontend/test/render-quality-browser.test.cjs
node project/frontend/test/puzzle-browser.test.cjs
```

验证覆盖灯具开关、门开启、四个朝向、渲染确定性及掩体回绘。书架书脊用单面装饰控制成本，沿用每件道具小于 160 面的原有自检预算。
