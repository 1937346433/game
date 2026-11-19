'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  const browser = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(file => fs.existsSync(file));
  assert.ok(browser, '设置 EDGE_PATH 指向 Edge 可执行文件');
  const profile = fs.mkdtempSync(path.join(__dirname, '.editor-browser-'));
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  const child = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--window-size=1600,1000', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
  let ws, id = 0, checks = 0;
  const pending = new Map(), exceptions = [];
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const callId = ++id, timeout = setTimeout(() => { pending.delete(callId); reject(new Error('CDP timeout: ' + method)); }, 15000);
      pending.set(callId, { resolve, reject, timeout }); ws.send(JSON.stringify({ id: callId, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function wait(expression) {
    for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await sleep(100); }
    throw new Error('等待页面条件超时：' + expression);
  }
  function check(value, message) { assert.ok(value, message); console.log('PASS ' + (++checks) + ' ' + message); }
  async function click(selector) { await evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()'); }
  async function drag(x, y, dx, dy, beforeRelease) {
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    for (let n = 1; n <= 4; n++) { await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + dx * n / 4, y: y + dy * n / 4, button: 'left', buttons: 1 }); await sleep(60); }
    if (beforeRelease) await beforeRelease();
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y: y + dy, button: 'left', buttons: 0, clickCount: 1 });
  }
  try {
    const activePortFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 150 && !fs.existsSync(activePortFile); i++) await sleep(100);
    assert.ok(fs.existsSync(activePortFile), 'Edge 未能启动调试端口');
    const port = Number(fs.readFileSync(activePortFile, 'utf8').split('\n')[0]);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    const target = targets.find(item => item.type === 'page'); assert.ok(target);
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') exceptions.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      if (data.method === 'Page.javascriptDialogOpening') command('Page.handleJavaScriptDialog', { accept: true }).catch(error => exceptions.push(error.message));
      const call = pending.get(data.id); if (!call) return;
      clearTimeout(call.timeout); pending.delete(data.id); if (data.error) call.reject(new Error(data.error.message)); else call.resolve(data.result);
    });
    await command('Runtime.enable'); await command('Page.enable');
    await command('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
    await command('Page.navigate', { url: url + '/editor.html' });
    await wait('window.AbyssEditor && AbyssEditor.getProject() && document.getElementById("bridge-status").textContent.includes("已同步")');
    check(await evaluate('AbyssEditor.getProject().scenes.length === 2 && document.querySelectorAll(".tree-row").length > 20'), '载入两张原有地图并显示真实层级树');
    check(await evaluate('AbyssEditor.getProject().menu.nodes.length === 3 && AbyssEditor.getProject().menu.nodes.some(n=>n.data.target==="btn-story" && n.components.Text.text==="进入第一章")'), '默认主菜单按钮进入可选工程数据');
    check(await evaluate('document.getElementById("runtime").contentWindow.G.Game.state === "editor"'), '编辑态冻结游戏逻辑');
    check(await evaluate('document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight'), '1600×1000 布局无页面溢出');
    await click('.asset-card.prop'); await evaluate('AbyssEditor.waitForSync()');
    const propId = await evaluate('AbyssEditor.getState().selected');
    await evaluate('AbyssEditor.changeNode(' + JSON.stringify(propId) + ', "name", "浏览器测试道具"); AbyssEditor.changeNode(' + JSON.stringify(propId) + ', {x:400,y:400}); AbyssEditor.waitForSync()');
    check(await evaluate('document.getElementById("runtime").contentWindow.G.Game.world.props.some(p => p.label === "浏览器测试道具" && p.x === 400)'), '属性编辑同步到真实运行时世界');
    await evaluate('const colorInput=document.querySelector("input[aria-label=\\"颜色覆盖（留空为原生）\\"]"); colorInput.value="#527c68"; colorInput.dispatchEvent(new Event("change")); AbyssEditor.waitForSync()');
    await evaluate('document.querySelector(".component-add select").value="PointLight"; document.querySelector(".component-add button").click(); AbyssEditor.waitForSync()');
    check(await evaluate('document.getElementById("runtime").contentWindow.G.Game.world.props.some(p => p.label === "浏览器测试道具" && p.color === "#527c68" && p.lit)'), '检查器颜色编辑与添加发光组件在真实渲染数据中生效');
    const point = await evaluate(`(() => {const c=document.getElementById('scene-canvas'),b=c.getBoundingClientRect(),s=AbyssEditor.getState().scene,w=s.base.tiles[0].length*32,h=s.base.tiles.length*32,k=Math.min((b.width-75)/w,(b.height-65)/h); return {x:b.left+b.width/2+(400-w/2)*k,y:b.top+b.height/2+(400-h/2)*k,k};})()`);
    await drag(point.x, point.y, 32 * point.k, 16 * point.k); await evaluate('AbyssEditor.waitForSync()');
    check(await evaluate('(() => {const p=AbyssEditor.getProject().scenes[0].nodes.find(n=>n.name==="浏览器测试道具");return p.x===432 && p.y===416})()'), '真实指针拖拽提交吸附后的场景坐标');
    await click('#undo'); await evaluate('AbyssEditor.waitForSync()');
    check(await evaluate('AbyssEditor.getProject().scenes[0].nodes.find(n=>n.name==="浏览器测试道具").x===400'), '撤销恢复拖拽前坐标');
    await click('#redo'); await evaluate('AbyssEditor.waitForSync()');
    await click('.asset-card.ui:last-child'); await evaluate('AbyssEditor.waitForSync()');
    const uiId = await evaluate('AbyssEditor.getState().selected');
    await evaluate('AbyssEditor.changeNode(' + JSON.stringify(uiId) + ', "components.Text.text", "编辑器按钮"); AbyssEditor.waitForSync()');
    check(await evaluate('document.getElementById("runtime").contentDocument.querySelector("[data-editor-id=' + uiId + ']").textContent === "编辑器按钮"'), '新增按钮和文本组件在真实UI中生效');
    const uiBox = await evaluate('(() => {const b=document.querySelector(".ui-box.selected").getBoundingClientRect(); const s=document.getElementById("game-surface").getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2,scale:s.width/960};})()');
    await drag(uiBox.x, uiBox.y, 32 * uiBox.scale, 16 * uiBox.scale, async () => {
      check(await evaluate('document.getElementById("runtime").contentDocument.querySelector("[data-editor-id=' + uiId + ']").style.left === "416px" && AbyssEditor.getState().scene.nodes.find(n=>n.id===' + JSON.stringify(uiId) + ').x===390'), '拖动途中真实UI已移动，源工程在松手前保持不变');
    }); await evaluate('AbyssEditor.waitForSync()');
    check(await evaluate('AbyssEditor.getState().scene.nodes.find(n=>n.id===' + JSON.stringify(uiId) + ').x===416'), '真实UI指针拖拽正确转换逻辑坐标并吸附');
    const handle = await evaluate('(() => {const r=document.querySelector(".ui-handle").getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()');
    await drag(handle.x, handle.y, 28 * uiBox.scale, 16 * uiBox.scale); await evaluate('AbyssEditor.waitForSync()');
    check(await evaluate('(() => {const n=AbyssEditor.getState().scene.nodes.find(n=>n.id===' + JSON.stringify(uiId) + ');return n.width===208 && n.height===64})()'), 'UI尺寸手柄拖拽与吸附生效');
    await click('#save'); await wait('document.getElementById("dirty").textContent === "已保存"');
    check(await evaluate('!!localStorage.getItem(AbyssEditorModel.DRAFT_KEY)'), '保存草稿写入独立编辑器存储');
    const exportProject = await evaluate('JSON.stringify(AbyssEditor.getProject())');
    check(JSON.parse(exportProject).scenes[0].nodes.some(n => n.id === uiId), '工程序列化保留稳定UI对象ID及组件');
    const downloads = path.join(profile, 'downloads'); fs.mkdirSync(downloads);
    await command('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    await click('#export');
    const exportedFile = path.join(downloads, 'abyss-project.json');
    for (let i = 0; i < 100 && !fs.existsSync(exportedFile); i++) await sleep(100);
    check(fs.existsSync(exportedFile) && JSON.parse(fs.readFileSync(exportedFile, 'utf8')).scenes.length === 2, '点击导出生成真实可解析工程文件');
    await evaluate('AbyssEditor.changeNode(' + JSON.stringify(propId) + ', "name", "临时改名"); AbyssEditor.waitForSync()');
    const documentNode = await command('DOM.getDocument');
    const fileInput = await command('DOM.querySelector', { nodeId: documentNode.root.nodeId, selector: '#import-file' });
    await command('DOM.setFileInputFiles', { nodeId: fileInput.nodeId, files: [exportedFile] });
    await wait('AbyssEditor.getProject().scenes[0].nodes.some(n=>n.name === "浏览器测试道具")');
    await evaluate('AbyssEditor.waitForSync()');
    check(await evaluate('!AbyssEditor.getProject().scenes[0].nodes.some(n=>n.name === "临时改名")'), '真实文件导入恢复对象与组件');
    const protectedBefore = await evaluate('JSON.stringify(Object.fromEntries(Object.keys(localStorage).filter(k=>!k.startsWith("abyss-editor")).map(k=>[k,localStorage[k]])))');
    await click('#play'); await wait('document.getElementById("runtime").contentWindow.G.Game.state === "playing"');
    check(await evaluate('document.getElementById("delete").disabled && document.querySelector("#inspector input").disabled'), '运行模式锁定编辑操作');
    await click('#play'); await evaluate('AbyssEditor.waitForSync()');
    check(await evaluate('document.getElementById("runtime").contentWindow.G.Game.state === "editor"'), '停止运行后从源工程重建静态预览');
    const protectedAfter = await evaluate('JSON.stringify(Object.fromEntries(Object.keys(localStorage).filter(k=>!k.startsWith("abyss-editor")).map(k=>[k,localStorage[k]])))');
    check(protectedBefore === protectedAfter, '试玩不写入玩家正式存档');
    await click('#publish'); await wait('!document.getElementById("publish").disabled');
    check(await evaluate('JSON.parse(localStorage.getItem(AbyssEditorModel.PUBLISHED_KEY)).format === "abyss-runtime"'), '同步发布产生版本化运行包');
    await click('[data-view="scene"]');
    await command('Page.captureScreenshot', { format: 'png' }).then(result => { if (process.env.EDITOR_SCREENSHOT) fs.writeFileSync(process.env.EDITOR_SCREENSHOT, Buffer.from(result.data, 'base64')); });
    const frameErrors = await evaluate('document.getElementById("runtime").contentDocument.getElementById("errlog").hidden');
    check(frameErrors, '真实预览无游戏错误面板');
    check(await evaluate('(async()=>{const p=AbyssEditor.getProject(),a=p.scenes[0].nodes.find(n=>n.type==="anchor" && n.data.role==="spawn"); a.anchorId=null;a.x=0;a.y=0;AbyssEditor.importProject(p);try{await AbyssEditor.waitForSync();return false}catch{return document.getElementById("runtime").contentWindow.G.Game.world.spawn.x!==0}})()'), '无效场景被运行时拒绝，最后有效世界保持不变');
    await click('#undo'); await evaluate('AbyssEditor.waitForSync()');
    await evaluate('document.getElementById("scene-select").value="ch1.cellar"; document.getElementById("scene-select").dispatchEvent(new Event("change")); AbyssEditor.waitForSync()');
    check(await evaluate('document.getElementById("runtime").contentWindow.G.Game.currentMap === "ch1.cellar"'), '场景切换加载真实地窖运行时');
    await click('#new-scene'); await evaluate('AbyssEditor.waitForSync()');
    check(await evaluate('AbyssEditor.getProject().scenes.length === 3 && document.getElementById("runtime").contentWindow.G.Game.currentMap.startsWith("scene.")'), '新建场景可立即预览');
    await click('#undo'); await evaluate('AbyssEditor.waitForSync()');
    await command('Page.navigate', { url: url + '/index.html?edited=1' });
    await wait('window.G && G.Game && G.Game.save && G.Map.get("ch1.hall").props.some(p=>p.label==="浏览器测试道具")');
    check(await evaluate('document.getElementById("btn-story").style.position === "absolute" && document.getElementById("btn-story").textContent === "进入第一章"'), '发布运行时应用主菜单布局且按钮行为仍由原生绑定');
    await click('#btn-story');
    await wait('G.Game.world && G.Game.world.props.some(p=>p.label==="浏览器测试道具")');
    check(await evaluate('!!document.querySelector("#editor-runtime-ui [data-editor-id=' + uiId + ']")'), '独立游戏加载已发布地图与自定义UI');
    await evaluate('document.querySelector("#editor-runtime-ui [data-editor-id=' + uiId + ']").click()');
    check(await evaluate('document.getElementById("toast").textContent === "已触发按钮"'), '发布后的按钮组件执行配置行为');
    await evaluate('G.Game.toMenu()');
    check(await evaluate('document.getElementById("editor-runtime-ui").getBoundingClientRect().width === 0'), '返回菜单时自定义UI与原生HUD一起隐藏');
    await command('Page.navigate', { url: url + '/index.html' });
    await wait('window.G && G.Game && G.Game.save');
    check(await evaluate('!G.EditorRuntime && !G.Map.get("ch1.hall").props.some(p=>p.label==="浏览器测试道具")'), '普通游戏入口保持原有地图及行为不变');
    await command('Page.navigate', { url: url + '/editor.html' });
    await wait('window.AbyssEditor && AbyssEditor.getProject() && document.getElementById("bridge-status").textContent.includes("已同步")');
    check(await evaluate('AbyssEditor.getProject().scenes[0].nodes.some(n=>n.id===' + JSON.stringify(uiId) + ' && n.width===208)'), '刷新后从草稿恢复对象ID、组件及尺寸');
    check(exceptions.length === 0, '浏览器无未捕获异常：' + exceptions.join('; '));
    console.log('PASS browser smoke: ' + checks + ' checks');
  } catch (error) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try { console.error('PAGE DIAGNOSTICS', await evaluate('({title:document.title,loading:document.getElementById("loading")?.textContent,log:document.getElementById("log")?.textContent,gameError:document.getElementById("runtime")?.contentDocument?.getElementById("errlog")?.textContent})')); } catch {}
    }
    throw error;
  } finally {
    if (ws && ws.readyState === WebSocket.OPEN) { try { await command('Browser.close'); } catch {} ws.close(); }
    child.kill(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    for (let i = 0; i < 30; i++) { try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch { await sleep(100); } }
    for (const call of pending.values()) clearTimeout(call.timeout);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
