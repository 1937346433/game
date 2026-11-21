# 交互图标的已访问状态

正式游戏的 E 键交互新增独立地点记录。未交互图标保持原亮度；实际接受交互后，图标约 0.4 秒内平滑降到原亮度的 55%，周围微光降到 45%。靠近已交互地点仍保持暗色；可以再次操作时继续显示 E，离开焦点显示对勾。一次性事件消耗后保留较暗的地点标记，但不再接受 E 触发；相邻标记拥挤时仍优先显示实际操作目标。

仅靠近、查看提示、打开或取消道具选择不会记录交互。确认有效道具后才记录；普通调查在对白打开时即算接受交互，并立即通过原存档回调保存，因此对白未结束就刷新也不会丢失访问状态。“已交互”不等同于“谜题已解决”，重复调查和条件判断仍沿用原逻辑。

`story.interactions` 与现有 `flags`、`seen` 一起保存到原 localStorage 存档。键由地图和稳定锚点构成，门的开/关事件、灯的亮/灭事件共用同一地点记录；不同地图独立，程序化地图额外包含种子与层号。自定义事件可用 `interactionId` 显式指定共享地点，标签、列表顺序变化不会改变状态。

刷新、重新进入或载入存档时，标记首次出现即采用保存的亮度，不先闪亮再变暗。重置剧情会清除记录。旧存档仅根据明确的一次性触发记录或 `interactedIf` 条件迁移：书桌钥匙、储物箱领取状态、门和灯的状态、石碑阅读次数可恢复；没有历史记录或完成标志的旧调查无法追溯，保持未交互。

测试房使用自己的 `interacted` 地点列表，保存在原有自动存档与检查点内，与正式游戏隔离；读取检查点同步回退交互状态。系统启用“减少动态效果”时，直接切换亮度。图标仍沿用原有 32 组上限，不增加粒子或光源，也不逐帧写存档。

## 验证

- 全套 193 项 Node 测试通过，专项覆盖状态保存、跨地图隔离、事件变体、取消/确认、旧存档迁移、重置和检查点回退。
- 图标与微光测试验证 30/60/120 FPS 下过渡一致、亮度单调变化、未访问地点保持亮度、恢复时无亮闪，以及减少动态效果设置。
- HTTP 和本地文件启动的浏览器专项各 5 组通过：真实按键触发、DOM 亮度渐变、localStorage 落盘、页面刷新、重新进入、一次性地点、正式地窖门道具确认与取消。
- 实际游戏流程 14 组通过，剧情 82/82、地图 72/72、流程 56/56、渲染自检 224/224。

```powershell
node --test project/frontend/test/interaction-state.test.cjs project/frontend/test/interaction-effects.test.cjs project/frontend/test/item-choice.test.cjs project/frontend/test/puzzles.test.cjs
node project/frontend/test/interaction-state-browser.test.cjs
node project/frontend/test/interaction-state-browser.test.cjs --file
node project/frontend/test/puzzle-browser.test.cjs --regression --selftest
```
