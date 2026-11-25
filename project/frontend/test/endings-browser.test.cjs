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
  assert.ok(edge, 'Edge is available');

  const temp = fs.realpathSync(os.tmpdir());
  const profile = fs.mkdtempSync(path.join(temp, 'abyss-endings-test-'));
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';

  const child = spawn(edge, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank'
  ], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });

  const pending = new Map();
  const errors = [];
  let ws;
  let sequence = 0;

  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(Error('Timeout: ' + method)); }, 15000);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const r = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async function wait(expression) {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(expression)) return;
      await delay(50);
    }
    throw Error('Timed out: ' + expression);
  }
  async function load(target = url) {
    await command('Page.navigate', { url: target });
    await wait('window.G && G.Game && G.Game.canvas && G.Game.save && G.Endings');
    await evaluate('document.fonts.ready');
  }
  const frames = n => evaluate(`for(let i=0;i<${n};i++){G.Game.update(1/60);G.Input.endFrame();}G.Game.render(0);`);

  async function key(code, modifiers = 0) {
    const keys = {
      Escape: ['Escape', 27],
      ArrowDown: ['ArrowDown', 40],
      ArrowUp: ['ArrowUp', 38],
      Tab: ['Tab', 9],
      Enter: ['Enter', 13]
    };
    const [k, windowsVirtualKeyCode] = keys[code];
    await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode, modifiers });
    await frames(1);
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode, modifiers });
  }
  async function click(selector) {
    const point = await evaluate(`(()=>{
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('Missing element: ' + ${JSON.stringify(selector)});
      el.scrollIntoView({ block: 'nearest' });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
    await frames(1);
  }

  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await delay(60);
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') {
        errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      }
      const p = pending.get(data.id);
      if (!p) return;
      pending.delete(data.id);
      clearTimeout(p.timer);
      if (data.error) p.reject(Error(data.error.message));
      else p.resolve(data.result);
    });

    await command('Page.enable');
    await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame = () => 0;' });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await load();

    // 1. 主菜单结局图鉴入口：显示 0/7（四个模板槽位 + 第一章的三个结局），打开后可筛选、上下键切换、隐藏标题与提示、Enter 不会误开剧情、Esc 关闭
    assert.equal(await evaluate('document.getElementById("menu-endings-count").textContent'), '0/7');
    await click('#btn-endings');
    assert.equal(await evaluate('G.Endings.isGalleryOpen()'), true);
    assert.equal(await evaluate('document.getElementById("gallery-progress-count").textContent'), '0 / 7');
    assert.equal(await evaluate('document.querySelector(".gallery-detail-title").textContent'), '？？？');
    assert.match(await evaluate('document.querySelector(".gallery-hint-text").textContent'), /常规选择/);

    // 切到“隐藏结局”筛选，确认 secret 结局归类且未解锁仍显示“？？？”，Enter 不启动游戏
    await click('#gallery-tabs button[data-filter="hidden"]');
    assert.equal(await evaluate('document.querySelectorAll("#gallery-list .gallery-card").length'), 1);
    assert.equal(await evaluate('document.querySelector(".gallery-detail-title").textContent'), '？？？');
    await key('Enter');
    assert.equal(await evaluate('G.Game.state'), 'menu', 'Enter in gallery must not start story');

    await click('#gallery-tabs button[data-filter="all"]');
    // 四个模板槽位之后是第一章的三个结局；走到最后一张再按下方向键，回绕到第一张
    await key('ArrowDown');
    assert.equal(await evaluate('document.querySelector("#gallery-list .gallery-card.is-selected").getAttribute("data-ending-id")'), 'ch1_clear');
    await key('ArrowDown'); await key('ArrowDown');
    assert.equal(await evaluate('document.querySelector("#gallery-list .gallery-card.is-selected").getAttribute("data-ending-id")'), 'ch1_end_vessel');
    await key('ArrowDown');
    assert.equal(await evaluate('document.querySelector("#gallery-list .gallery-card.is-selected").getAttribute("data-ending-id")'), 'end_normal_01');
    await key('ArrowDown');
    assert.equal(await evaluate('document.querySelector("#gallery-list .gallery-card.is-selected").getAttribute("data-ending-id")'), 'end_bad_01');
    await key('Escape');
    assert.equal(await evaluate('G.Endings.isGalleryOpen()'), false);
    assert.equal(await evaluate('document.activeElement.id'), 'btn-endings');
    console.log('PASS Main menu gallery entry, filters, locked hints, keyboard nav and Escape restore');

    // 2. 剧情分支测试：无线索时隐藏真相项、锁定密室项并显示“需线索”与提示；选常规项触发普通结局结算
    await evaluate(`
      G.Story.load({ story: { flags: {}, seen: { 'hall.awake': 1 }, interactions: {}, choices: [] } });
      G.Game.startStory('ch1.hall');
      G.Story.define([G.EndingsData.demoEvent()]);
      G.Story.start('demo.galgame_branch', G.Game);
    `);
    await frames(1);
    // 跳过第一句对白进入选项
    await key('Enter');
    await key('Enter');

    const choicesBefore = await evaluate(`Array.from(document.querySelectorAll('#dlg-choices button')).map(b => ({
      label: b.querySelector('.dlg-choice-label')?.textContent || '',
      tag: b.querySelector('.dlg-choice-tag')?.textContent || '',
      disabled: b.disabled,
      note: b.querySelector('small')?.textContent || ''
    }))`);
    assert.equal(choicesBefore.length, 3, 'hidden clue option must stay hidden without demo_clue_truth');
    assert.equal(choicesBefore[0].tag, '常规分支');
    assert.equal(choicesBefore[1].disabled, true);
    assert.equal(choicesBefore[1].tag, '需线索');
    assert.match(choicesBefore[1].note, /demo_clue_secret/);

    // 点击第一个常规选项，推进结语对白 -> 进入普通结局结算画面
    await click('#dlg-choices button:first-child');
    await key('Enter');
    await key('Enter');

    assert.equal(await evaluate('G.Game.state'), 'ending');
    assert.equal(await evaluate('G.Endings.isEndingOpen()'), true);
    assert.equal(await evaluate('document.getElementById("ending-new-badge").textContent'), '★ 新结局解锁');
    assert.equal(await evaluate('document.getElementById("ending-category").textContent'), '普通结局');
    assert.equal(await evaluate('document.getElementById("ending-progress-text").textContent'), '结局收集 1 / 7（14%）');
    assert.equal(await evaluate('document.querySelectorAll("#ending-choices-list .ending-choice-item").length'), 1);
    console.log('PASS Clue-gated Galgame choices, choice logging and ending summary overlay');

    // 3. 刷新页面验证跨周目持久化，并在设置页点击“重置剧情进度”验证图鉴保留
    await load();
    assert.equal(await evaluate('document.getElementById("menu-endings-count").textContent'), '1/7');
    await click('#btn-settings');
    assert.equal(await evaluate('document.getElementById("set-endings").textContent'), '1/7');
    await click('#btn-reset-story');
    assert.equal(await evaluate('document.getElementById("set-endings").textContent'), '1/7', 'resetting story progress must keep unlocked endings');
    await click('#btn-settings-endings');
    assert.equal(await evaluate('G.Endings.isGalleryOpen()'), true);
    assert.equal(await evaluate('document.querySelector(".gallery-detail-title").textContent'), '结局槽位 01（普通结局模板）');
    assert.equal(await evaluate('document.querySelectorAll("#gallery-detail .ending-choice-item").length'), 1);
    await key('Escape');
    assert.equal(await evaluate('G.Endings.isGalleryOpen()'), false);
    await click('#btn-settings-close');
    console.log('PASS Cross-playthrough localStorage persistence and story-reset isolation');

    // 4. 持有真相线索触发真结局 -> 从结算进图鉴 -> 返回结算 -> 开启新周目清空本周目状态且保留 2/7 图鉴
    await evaluate(`
      G.Story.load({ story: { flags: {}, seen: { 'hall.awake': 1 }, interactions: {}, choices: [] } });
      G.Game.persist();
      G.Game.startStory('ch1.hall');
      G.Story.setFlag('demo_clue_truth', 1);
      G.Story.define([G.EndingsData.demoEvent()]);
      G.Story.start('demo.galgame_branch', G.Game);
    `);
    await frames(1);
    await key('Enter');
    await key('Enter');

    const choicesWithClue = await evaluate(`Array.from(document.querySelectorAll('#dlg-choices button')).map(b => ({
      label: b.querySelector('.dlg-choice-label')?.textContent || '',
      tag: b.querySelector('.dlg-choice-tag')?.textContent || '',
      tone: b.getAttribute('data-choice-tone') || '',
      disabled: b.disabled
    }))`);
    assert.equal(choicesWithClue.length, 4);
    assert.equal(choicesWithClue[1].tag, '线索解锁');
    assert.equal(choicesWithClue[1].tone, 'clue');
    assert.equal(choicesWithClue[1].disabled, false);

    await click('#dlg-choices button:nth-child(2)');
    await key('Enter');
    await key('Enter');
    assert.equal(await evaluate('G.Game.state'), 'ending');
    assert.equal(await evaluate('document.getElementById("ending-category").textContent'), '真结局');
    assert.equal(await evaluate('document.getElementById("ending-progress-text").textContent'), '结局收集 2 / 7（29%）');

    // 5. 桌面 + 移动端响应式布局校验（结算页与图鉴页无横向溢出、核心按钮可命中）
    for (const vp of [{ width: 1280, height: 720 }, { width: 375, height: 812 }]) {
      await command('Emulation.setDeviceMetricsOverride', { ...vp, deviceScaleFactor: 1, mobile: vp.width < 500 });
      await delay(120);
      const endingLayout = await evaluate(`(()=>{
        const panel = document.getElementById('ending-panel');
        const pr = panel.getBoundingClientRect();
        const btns = ['btn-ending-gallery', 'btn-ending-replay', 'btn-ending-menu'].map(id => {
          const b = document.getElementById(id);
          const r = b.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return { id, w: r.width, h: r.height, inside: r.left >= pr.left - 1 && r.right <= pr.right + 1 && r.bottom <= window.innerHeight + 1, hitOk: !!hit && (hit.id === id || b.contains(hit)) };
        });
        return { overflowX: panel.scrollWidth > panel.clientWidth + 1, btns };
      })()`);
      assert.equal(endingLayout.overflowX, false, `ending panel horizontal overflow at ${vp.width}x${vp.height}`);
      for (const b of endingLayout.btns) {
        assert.equal(b.inside && b.hitOk, true, `ending button ${b.id} obstructed at ${vp.width}x${vp.height}`);
      }
    }

    // 恢复桌面视口，从结算进图鉴再校验图鉴移动端/桌面端布局，再返回结算并开启新周目
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await click('#btn-ending-gallery');
    assert.equal(await evaluate('G.Endings.isGalleryOpen()'), true);
    for (const vp of [{ width: 1280, height: 720 }, { width: 375, height: 812 }]) {
      await command('Emulation.setDeviceMetricsOverride', { ...vp, deviceScaleFactor: 1, mobile: vp.width < 500 });
      await delay(120);
      const galLayout = await evaluate(`(()=>{
        const panel = document.getElementById('endings-gallery-panel');
        const close = document.getElementById('btn-gallery-close');
        const r = close.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return {
          overflowX: panel.scrollWidth > panel.clientWidth + 1,
          closeHit: !!hit && (hit.id === 'btn-gallery-close' || close.contains(hit))
        };
      })()`);
      assert.equal(galLayout.overflowX, false, `gallery overflow at ${vp.width}x${vp.height}`);
      assert.equal(galLayout.closeHit, true, `gallery close button obstructed at ${vp.width}x${vp.height}`);
    }

    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await key('Escape');
    assert.equal(await evaluate('G.Endings.isGalleryOpen()'), false);
    assert.equal(await evaluate('G.Endings.isEndingOpen()'), true);

    await click('#btn-ending-replay');
    assert.equal(await evaluate('G.Endings.isEndingOpen()'), false);
    assert.equal(await evaluate('["playing", "story"].includes(G.Game.state)'), true, 'new playthrough enters chapter 1 (playing or opening cutscene)');
    assert.equal(await evaluate('G.Game.currentMap === G.Map.entry()'), true, 'new playthrough starts at entry map');
    assert.equal(await evaluate('G.Story.choices().length'), 0, 'new playthrough resets choice log');
    assert.equal(await evaluate('Boolean(G.Story.flag("demo_clue_truth"))'), false, 'new playthrough resets story flags');
    assert.equal(await evaluate('G.Endings.progress().unlocked'), 2, 'new playthrough keeps unlocked endings');
    console.log('PASS Clue unlock, responsive desktop/mobile layouts, gallery return and new playthrough');

    assert.deepEqual(errors, [], 'no uncaught browser exceptions');
    console.log('PASS endings-browser E2E suite (0 runtime errors)');
  } finally {
    try { ws && ws.close(); } catch (_) {}
    try { child.kill(); } catch (_) {}
    await Promise.race([exited, delay(1500)]);
    server.close();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
