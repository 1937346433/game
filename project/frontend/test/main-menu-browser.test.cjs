'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const edge = process.env.EDGE_PATH || [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  ].find(fs.existsSync);
  assert.ok(edge, 'Set EDGE_PATH to an Edge executable');

  const temp = fs.realpathSync(os.tmpdir());
  const profile = fs.mkdtempSync(path.join(temp, 'abyss-main-menu-test-'));
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const pending = new Map(), exceptions = [];
  let ws, sequence = 0;
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 15000);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const reply = await command('Runtime.evaluate', { expression, returnByValue: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
    return reply.result.value;
  }
  async function wait(expression) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(expression)) return;
      await delay(50);
    }
    throw new Error('Page condition timed out: ' + expression + '; ' + exceptions.join('\n'));
  }

  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let attempt = 0; attempt < 100 && !fs.existsSync(portFile); attempt++) await delay(100);
    assert.ok(fs.existsSync(portFile), 'Edge did not open its debugging port');
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') {
        exceptions.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      }
      const call = pending.get(data.id);
      if (!call) return;
      pending.delete(data.id); clearTimeout(call.timer);
      if (data.error) call.reject(new Error(data.error.message)); else call.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Emulation.setDeviceMetricsOverride', { width: 663, height: 815, deviceScaleFactor: 1, mobile: false });
    await command('Page.navigate', { url });
    await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.state==="menu"');

    const menu = await evaluate(`(() => {
      const root=document.querySelector('#menu'),nav=root.querySelector('.actions');
      const buttons=Array.from(nav.querySelectorAll('button'));
      const frame=root.getBoundingClientRect();
      return {title:document.title,children:Array.from(root.children).map(el=>el.tagName.toLowerCase()+'.'+el.className),
        text:root.innerText,buttonIds:buttons.map(el=>el.id),
        boxes:buttons.map(el=>{const b=el.getBoundingClientRect();return {left:b.left,top:b.top,right:b.right,bottom:b.bottom,width:b.width,height:b.height};}),
        menuBox:{left:frame.left,top:frame.top,right:frame.right,bottom:frame.bottom},
        overflow:nav.scrollHeight>nav.clientHeight,backdrop:getComputedStyle(root).backdropFilter};
    })()`);
    assert.deepEqual(menu.children, ['nav.actions']);
    assert.deepEqual(menu.buttonIds, ['btn-story', 'btn-start', 'btn-settings']);
    assert.equal(menu.text.includes('Crow5'), false);
    assert.equal(menu.text.includes('操作'), false);
    assert.equal(menu.text.includes('Demo'), false);
    assert.equal(menu.backdrop, 'none');
    assert.equal(menu.overflow, false);
    menu.boxes.forEach((box, index) => {
      assert.ok(box.width > 0 && box.height > 0, 'Button ' + menu.buttonIds[index] + ' is visible');
      assert.ok(box.left >= menu.menuBox.left && box.right <= menu.menuBox.right, 'Button fits horizontally');
      assert.ok(box.top >= menu.menuBox.top && box.bottom <= menu.menuBox.bottom, 'Button fits vertically');
    });
    const image = await command('Page.captureScreenshot', { format: 'png' });
    const preview = path.resolve(__dirname, '../../../.tmp-verify/main-menu-preview.png');
    fs.mkdirSync(path.dirname(preview), { recursive: true });
    fs.writeFileSync(preview, Buffer.from(image.data, 'base64'));

    await evaluate('document.getElementById("btn-settings").click()');
    assert.equal(await evaluate('document.getElementById("settings").classList.contains("hidden")'), false);
    await evaluate('document.getElementById("btn-settings-close").click()');
    await evaluate('document.getElementById("btn-start").click()');
    assert.equal(await evaluate('G.Game.state'), 'playing');
    assert.equal(await evaluate('document.getElementById("menu").classList.contains("hidden")'), true);
    await evaluate('G.Game.toMenu()');
    await evaluate('document.getElementById("btn-story").click()');
    assert.ok(await evaluate('G.Game.state === "playing" || G.Game.state === "story"'));
    assert.equal(await evaluate('document.getElementById("menu").classList.contains("hidden")'), true);
    assert.deepEqual(exceptions, []);
    console.log('PASS Browser: clean button-only main menu, compact viewport layout, settings and both game entry points');
    console.log('PREVIEW ' + preview);
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill();
    await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase());
    assert.match(path.basename(resolved), /^abyss-main-menu-test-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
