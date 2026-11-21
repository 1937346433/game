'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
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
    '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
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
    const reply = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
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
    await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await command('Emulation.setDeviceMetricsOverride', { width: 663, height: 815, deviceScaleFactor: 1, mobile: false });
    await command('Page.navigate', { url });
    await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.state==="menu"');

    const artwork = await evaluate(`(async () => {
      await document.fonts.ready;
      return Promise.all(['assets/ui/main-menu/branding/logo_emblem.png',
        'assets/ui/main-menu/backgrounds/particle_ember.png'].map(async src => {
        const image=new Image();image.src=src;await image.decode();
        const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
        const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
        return {width:image.naturalWidth,height:image.naturalHeight,cornerAlpha:ctx.getImageData(0,0,1,1).data[3]};
      }));
    })()`);
    assert.deepEqual(artwork, [
      { width: 1672, height: 941, cornerAlpha: 0 },
      { width: 1254, height: 1254, cornerAlpha: 0 }
    ]);
    assert.equal(await evaluate('document.querySelector(".menu-dust").getAttribute("aria-hidden")'), 'true');
    assert.equal(await evaluate('document.querySelector(".menu-emblem").getAttribute("aria-hidden")'), 'true');
    const before = await evaluate('getComputedStyle(document.querySelector(".menu-dust-particle")).transform');
    await delay(250);
    const after = await evaluate('getComputedStyle(document.querySelector(".menu-dust-particle")).transform');
    assert.notEqual(after, before, 'Lamp dust actually drifts over time');
    const particleCount = await evaluate('document.querySelectorAll(".menu-dust-particle").length');
    assert.ok(particleCount > 0 && particleCount <= 24, 'Decorative particle count stays bounded');

    const preview = path.resolve(__dirname, '../../../.tmp-verify/main-menu-preview.png');
    const previewDir = path.resolve(__dirname, '../../../.tmp-verify/main-menu-artwork');
    fs.mkdirSync(previewDir, { recursive: true });
    for (const viewport of [{width:1920,height:1080},{width:1280,height:720},{width:800,height:450},
      {width:663,height:815},{width:375,height:812},{width:320,height:568}]) {
      await command('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: false });
      await delay(100);
      const menu = await evaluate(`(() => {
        const root=document.querySelector('#menu'),nav=root.querySelector('.actions');
        const buttons=Array.from(nav.querySelectorAll('button')),frame=root.getBoundingClientRect();
        const emblem=root.querySelector('.menu-emblem').getBoundingClientRect();
        const bounds=b=>({left:b.left,top:b.top,right:b.right,bottom:b.bottom,width:b.width,height:b.height});
        return {text:root.innerText,buttonIds:buttons.map(el=>el.id),hasPanel:!!root.querySelector('.panel'),
          boxes:buttons.map(el=>bounds(el.getBoundingClientRect())),emblem:bounds(emblem),menuBox:bounds(frame),
          hitIds:buttons.map(el=>{const b=el.getBoundingClientRect();return document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)?.id;}),
          overflow:nav.scrollHeight>nav.clientHeight,backdrop:getComputedStyle(root).backdropFilter,
          dustPointerEvents:getComputedStyle(root.querySelector('.menu-dust')).pointerEvents};
      })()`);
      assert.deepEqual(menu.buttonIds, ['btn-story', 'btn-start', 'btn-settings']);
      assert.deepEqual(menu.hitIds, menu.buttonIds, 'Decorative artwork never blocks buttons');
      assert.equal(menu.hasPanel, false);
      assert.equal(menu.text.includes('Crow5') || menu.text.includes('操作') || menu.text.includes('Demo'), false);
      assert.equal(menu.backdrop, 'none');
      assert.equal(menu.dustPointerEvents, 'none');
      assert.equal(menu.overflow, false);
      for (const box of [...menu.boxes, menu.emblem]) {
        assert.ok(box.width > 0 && box.height > 0, 'Buttons and emblem are visible');
        assert.ok(box.left >= menu.menuBox.left - .5 && box.right <= menu.menuBox.right + .5, 'Artwork fits horizontally');
        assert.ok(box.top >= menu.menuBox.top - .5 && box.bottom <= menu.menuBox.bottom + .5, 'Artwork fits vertically');
      }
      assert.ok(Math.abs(menu.emblem.width - menu.emblem.height) < 1, 'Emblem keeps a square display aspect ratio');
      const image = await command('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(previewDir, 'menu-' + viewport.width + 'x' + viewport.height + '.png'), Buffer.from(image.data, 'base64'));
      if (viewport.width === 1280) fs.writeFileSync(preview, Buffer.from(image.data, 'base64'));
    }

    await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".menu-dust")).display'), 'none');
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".menu-dust-particle")).animationName'), 'none');
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".menu-emblem")).display'), 'block');
    await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });

    await evaluate('document.getElementById("btn-settings").click()');
    assert.equal(await evaluate('document.getElementById("settings").classList.contains("hidden")'), false);
    await evaluate('document.getElementById("btn-settings-close").click()');
    await evaluate('document.getElementById("btn-start").click()');
    assert.equal(await evaluate('G.Game.state'), 'playing');
    assert.equal(await evaluate('document.getElementById("menu").classList.contains("hidden")'), true);
    assert.equal(await evaluate('document.querySelector(".menu-dust-particle").getAnimations().length'), 0,
      'Hidden menu stops decorative animations');
    await evaluate('G.Game.toMenu()');
    assert.ok(await evaluate('document.querySelector(".menu-dust-particle").getAnimations().length > 0'),
      'Returning to menu restores lamp dust');
    await evaluate('document.getElementById("btn-story").click()');
    assert.ok(await evaluate('G.Game.state === "playing" || G.Game.state === "story"'));
    assert.equal(await evaluate('document.getElementById("menu").classList.contains("hidden")'), true);
    await command('Page.navigate', { url: pathToFileURL(path.resolve(__dirname, '../index.html')).href });
    await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.state==="menu"');
    assert.equal(await evaluate(`(async()=>{const image=new Image();image.src='assets/ui/main-menu/branding/logo_emblem.png';await image.decode();return image.naturalWidth;})()`), 1672);
    assert.equal(await evaluate(`(async()=>{const image=new Image();image.src='assets/ui/main-menu/backgrounds/particle_ember.png';await image.decode();return image.naturalWidth;})()`), 1254);
    assert.deepEqual(exceptions, []);
    console.log('PASS Browser: supplied transparent emblem and moving lamp dust, six viewport layouts, unobstructed buttons, reduced motion, hidden-menu animation lifecycle, settings, both game entry points and local files');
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
