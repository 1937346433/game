'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge, 'Chromium browser required');
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-portrait-'));
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const localFile = process.argv.includes('--file'), origin = 'http://127.0.0.1:' + server.address().port;
  const url = localFile ? pathToFileURL(path.resolve(__dirname, '../index.html')).href : origin + '/index.html';
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  let ws, sequence = 0; const pending = new Map(), errors = [];
  function command(method, params = {}) { return new Promise((resolve, reject) => {
    const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error('Timeout ' + method)); }, 20000);
    pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
  }); }
  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function wait(expression) { for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await delay(50); } throw Error('Timed out: ' + expression); }
  const requests = new Map();
  const frames = n => evaluate("for(var i=0;i<" + n + ";i++){G.Game.update(1/60);G.Input.endFrame();}");
  async function press() {
    await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13 });
    await frames(1);
    await command('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13 });
  }
  async function advanceSay() { await evaluate('G.Story.update(G.Game,10)'); await press(); }
  async function load() { await command('Page.navigate', { url }); await wait('window.G&&G.Game&&G.Game.save&&G.PortraitRules&&G.Portrait'); }
  async function start(cmds, sessionType = 'story') {
    const event = { id: 'portrait-browser-' + (++sequence), once: false, sessionType, cmds };
    await evaluate('G.Story.suspendRuntime();G.Game.state="playing";G.Story.define([' + JSON.stringify(event) + ']);G.Story.start(' + JSON.stringify(event.id) + ',G.Game);G.QuestUI.update(G.Game);');
  }
  const say = extra => ({ t: 'say', dialogueType: 'speech', speakerId: 'wanderer', who: '你', text: '你好吗？', ...extra });
  const thought = extra => say({ dialogueType: 'thought', who: '', ...extra });
  const choice = extra => say({ t: 'choice', options: [{ label: '继续', cmds: [] }], ...extra });
  async function state() {
    return evaluate('(()=>{const p=document.getElementById("portrait"),d=document.getElementById("dialogue"),s=document.getElementById("dialogue-scene");return {portrait:G.Portrait.current(),ui:G.Story.ui(),display:getComputedStyle(p).display,show:p.classList.contains("show"),aria:p.getAttribute("aria-hidden"),column:d.classList.contains("with-portrait"),sceneColumn:s.classList.contains("has-portrait"),mobile:s.classList.contains("npc-dialogue-mobile"),inBody:s.parentNode===document.body,src:document.getElementById("portrait-image").getAttribute("src"),previous:document.getElementById("portrait-previous").getAttribute("src")};})()');
  }
  async function assertHidden(reason) {
    const s = await state(); assert.equal(s.portrait.visible, false); assert.equal(s.portrait.id, null);
    assert.equal(s.show, false); assert.equal(s.aria, 'true'); assert.equal(s.column, false);
    if (reason) assert.equal(s.portrait.reason, reason);
    return s;
  }
  async function assertPreviousHidden() {
    const previous = await evaluate('(()=>{const p=document.getElementById("portrait-previous"),s=getComputedStyle(p);return {src:p.getAttribute("src"),display:s.display,visibility:s.visibility,opacity:s.opacity};})()');
    assert.ok(previous.display === 'none' || previous.visibility === 'hidden' || Number(previous.opacity) === 0,
      'inactive portrait layer must not paint a missing-image frame: ' + JSON.stringify(previous));
  }
  async function assertShown(id, emphasis) {
    await wait('G.Portrait.visible()'); const s = await state();
    assert.equal(s.portrait.id, id); assert.equal(s.portrait.state, emphasis);
    assert.equal(s.show, true); assert.equal(s.aria, 'false'); assert.equal(s.column, true); assert.notEqual(s.display, 'none');
    if (!await evaluate('document.getElementById("portrait").classList.contains("switching")')) await assertPreviousHidden();
    return s;
  }
  async function viewport(width) {
    await command('Emulation.setDeviceMetricsOverride', { width, height: 780, deviceScaleFactor: 1, mobile: false });
    await wait('innerWidth===' + width); await evaluate('G.Game.resize();G.QuestUI.update(G.Game);G.Portrait.refresh()');
  }
  async function shot(name) {
    if (!process.argv.includes('--screenshots')) return;
    await evaluate('G.Story.update(G.Game,10);G.Game.render(1/60)'); await delay(80);
    const dir = path.resolve(__dirname, '../../../output/npc-portraits'); fs.mkdirSync(dir, { recursive: true });
    const result = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(dir, name + '.png'), Buffer.from(result.data, 'base64'));
  }
  async function intercept(pattern) {
    requests.clear();
    await command('Fetch.enable', { patterns: [{ urlPattern: pattern, requestStage: 'Request' }] });
  }
  async function release(body) {
    for (const [requestId] of requests) {
      if (body) await command('Fetch.fulfillRequest', { requestId, responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'image/svg+xml' }, { name: 'Cache-Control', value: 'max-age=3600' }], body });
      else await command('Fetch.continueRequest', { requestId });
      requests.delete(requestId);
    }
    await command('Fetch.disable');
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort'); for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await delay(60);
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data); if (data.method === 'Fetch.requestPaused') requests.set(data.params.requestId, data.params); if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      const p = pending.get(data.id); if (!p) return; pending.delete(data.id); clearTimeout(p.timer); if (data.error) p.reject(Error(data.error.message)); else p.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame=()=>0;' });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await load();
    await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    if (!localFile) await intercept('*assets/portraits/cape-swordsman-lantern.png');
    await evaluate('G.Game.startStory("ch1.hall");G.Game.update(0);');
    // Chromium's Fetch interception applies to network requests, not file:// images.
    if (!localFile) {
      await wait('G.Portrait.current().status==="loading"');
      for (let i = 0; i < 100 && requests.size === 0; i++) await delay(20);
      assert.ok(requests.size > 0, 'intercepted real portrait load');
      const loading = await assertHidden('asset_loading');
      assert.equal(loading.portrait.targetId, 'wanderer'); assert.equal(loading.display, 'none'); assert.equal(loading.sceneColumn, false);
      await release();
    }
    await assertShown('wanderer', 'thinking');
    assert.equal(await evaluate('(()=>{const p=document.getElementById("portrait").getBoundingClientRect(),d=document.querySelector(".dlg-box").getBoundingClientRect();return p.right<=d.left||d.right<=p.left;})()'), true);
    console.log('PASS real asset loading, accessibility and separate portrait layout');

    await advanceSay(); assert.equal(await evaluate('G.Story.ui().kind'), 'wait');
    await evaluate('G.Story.update(G.Game,.5)'); await assertShown('wanderer', 'thinking');
    await advanceSay(); await assertHidden('narration_without_focus');
    await advanceSay(); await assertHidden('narration_without_focus');
    // The keeper owns his portrait even when the first line uses a descriptive display name.
    await advanceSay(); assert.equal(await evaluate('G.Story.ui().speakerId'), 'keeper'); await assertShown('keeper', 'speaking');
    await advanceSay(); await assertHidden('narration_without_focus');
    await advanceSay(); await assertShown('keeper', 'speaking');
    await advanceSay(); assert.equal(await evaluate('G.Story.ui().kind'), 'choice'); await assertShown('wanderer', 'thinking');
    await press();
    for (let line = 0; line < 4; line++) { await assertShown('keeper', 'speaking'); await advanceSay(); }
    await assertHidden('text_only');
    assert.equal(await evaluate('G.Story.flag("ch1_序章")'), 1);
    await advanceSay(); await assertHidden('dialogue_inactive');
    console.log('PASS shipped opening thought, narration, NPC speech, inner choice, tutorial and exit behavior');

    for (const map of ['ch1.hall', 'ch1.cellar', 'ch1.courtyard', 'ch1.forest']) {
      await evaluate('G.Story.suspendRuntime();G.Game.state="playing";G.Game.loadMap(' + JSON.stringify(map) + ');');
      await start([thought()]); await assertShown('wanderer', 'thinking');
      for (const dialogueType of ['narration', 'document', 'system']) {
        await start([say({ dialogueType, speakerId: null })]); await assertHidden();
      }
    }
    const cast = [
      ['keeper', '阿衡', 'ch1.hall'], ['gardener', '青禾', 'ch1.courtyard'],
      ['chief', '沈鹤亭', 'ch1.office'], ['antiquarian', '岑九', 'ch1.antique'],
      ['gatekeeper', '老冯', 'ch1.town'], ['mother', '杜婶', 'ch1.town'],
      ['master', '陆廷舟', 'ch1.cellar']
    ];
    for (const [id, name, map] of cast) {
      await evaluate('G.Story.suspendRuntime();G.Game.state="playing";G.Game.loadMap(' + JSON.stringify(map) + ');G.Story.suspendRuntime();');
      if (id === 'master') await evaluate('G.Story.start("cellar.master.talk",G.Game)');
      else await evaluate('G.Dialogue.start(' + JSON.stringify(id) + ',G.Game);G.QuestUI.update(G.Game);');
      const shown = await assertShown(id, 'listening');
      assert.equal(shown.ui.speakerId, id);
      assert.equal(shown.src, 'assets/portraits/' + name + '.png');
      assert.equal(await evaluate('document.getElementById("portrait-image").naturalWidth'), 1024);
      if (id !== 'master') assert.equal(shown.ui.sessionType, 'npc');
      await shot(id);
    }
    // Binding artwork does not reveal a voice-only character before the story does.
    for (const who of ['？？？', '残魂']) {
      await start([say({ speakerId: 'remnant', who })]); await assertHidden('identity_unrevealed');
    }
    await evaluate('G.Portrait.define({characters:{remnant:{identityPublic:true}}})');
    await assertHidden('voice_only');
    await evaluate('G.Portrait.define({characters:{remnant:{visualized:true}}})');
    const remnant = await assertShown('remnant', 'speaking');
    assert.equal(remnant.src, 'assets/portraits/残魂.png');
    assert.equal(await evaluate('document.getElementById("portrait-image").naturalWidth'), 1024);
    await evaluate('G.Portrait.define({characters:{remnant:{identityPublic:false,visualized:false}}})');
    await assertHidden('identity_unrevealed');
    console.log('PASS all eight named PNG assets load, seven shipped characters display their own portraits, and the remnant keeps its story gates');

    await evaluate('G.Story.suspendRuntime();G.Game.state="playing";G.Game.loadMap("ch1.hall");G.Story.suspendRuntime();');

    await start([thought({ portrait: { visibleWhen: 'portrait_ready' } })]); await assertHidden('condition_false');
    await evaluate('G.Story.setFlag("portrait_ready",1)'); await assertShown('wanderer', 'thinking');
    await evaluate('G.Story.setFlag("portrait_ready",0)'); await assertHidden('condition_false');
    await evaluate('G.Story.setFlag("portrait_ready",1)'); await assertShown('wanderer', 'thinking');

    await evaluate('G.Portrait.define({sources:{keeper:{ownerId:"keeper",src:' + JSON.stringify(origin + '/assets/portraits/portrait-test-keeper.svg') + '}}})');
    await intercept('*portrait-test-keeper.svg');
    await start([say(), choice({ speakerId: 'keeper', who: '守灯人 · 阿衡', portrait: { state: 'tense' } })], 'npc');
    await assertShown('wanderer', 'speaking'); await advanceSay();
    await wait('G.Portrait.current().status==="loading"');
    for (let i = 0; i < 100 && requests.size === 0; i++) await delay(20);
    assert.ok(requests.size > 0, 'intercepted NPC portrait');
    const swapping = await assertHidden('asset_loading');
    assert.equal(swapping.ui.speakerId, 'keeper'); assert.equal(swapping.portrait.targetCharacterId, 'keeper'); assert.equal(swapping.display, 'none');
    const artwork = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="700"><rect width="300" height="700" fill="#426e89"/></svg>').toString('base64');
    await release(artwork);
    const keeper = await assertShown('keeper', 'tense'); assert.equal(keeper.previous, null);
    console.log('PASS dynamic conditions and cross-character loading without the previous speaker');

    // Exercise the actual CSS cascade as well as the renderer's switching class.
    const expression = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="700"><rect width="300" height="700" fill="#795d42"/></svg>').toString('base64');
    await evaluate('G.Portrait.define({sources:{keeper:{ownerId:"keeper",src:' + JSON.stringify(keeper.src) + ',expressions:{test:' + JSON.stringify(expression) + '}}}})');
    await wait('G.Portrait.current().targetStatus==="shown"');
    await evaluate('G.Portrait.show("keeper",{expression:"test",state:"listening"})');
    await wait('G.Portrait.current().expression==="test"');
    await assertShown('keeper', 'listening');
    await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    const fading = await evaluate(`(()=>{
      G.Portrait.show('keeper',{state:'listening'});
      const root=document.getElementById('portrait'), previous=document.getElementById('portrait-previous');
      const animation=previous.getAnimations().find(a=>a.animationName==='portraitImageOut');
      if(animation){animation.pause();animation.currentTime=90;}
      const style=getComputedStyle(previous);
      return {switching:root.classList.contains('switching'),src:previous.getAttribute('src'),display:style.display,opacity:Number(style.opacity),animated:!!animation};
    })()`);
    assert.equal(fading.switching, true); assert.equal(fading.src, expression);
    assert.equal(fading.animated, true); assert.notEqual(fading.display, 'none');
    assert.ok(fading.opacity > 0 && fading.opacity < .68, 'loaded previous portrait still fades out');
    await wait('!document.getElementById("portrait").classList.contains("switching")');
    assert.equal((await state()).previous, null); await assertPreviousHidden();
    for (const emphasis of ['speaking', 'listening', 'thinking', 'tense']) {
      await evaluate('G.Portrait.setState(' + JSON.stringify(emphasis) + ')');
      await assertShown('keeper', emphasis);
    }
    await evaluate('G.Portrait.show("keeper",{expression:"test",state:"tense"})');
    await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await assertPreviousHidden();
    await wait('!document.getElementById("portrait").classList.contains("switching")');
    await assertShown('keeper', 'tense');
    console.log('PASS inactive image layers stay hidden in every emphasis state; expression crossfade, cleanup and reduced motion remain intact');

    await viewport(700);
    const mobile = await assertHidden('layout_blocked');
    assert.equal(mobile.mobile, true); assert.equal(mobile.inBody, true); assert.equal(mobile.display, 'none');
    assert.equal(await evaluate('(()=>{const r=document.getElementById("dialogue").getBoundingClientRect();return r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight;})()'), true);
    await viewport(701); const wide = await assertShown('keeper', 'tense'); assert.equal(wide.mobile, false); assert.equal(wide.inBody, false);
    await viewport(390); await assertHidden('layout_blocked');
    await start([thought()]); const ordinary = await assertShown('wanderer', 'thinking'); assert.equal(ordinary.mobile, false);
    console.log('PASS 700/701 NPC layout boundary, renamed event metadata and ordinary narrow-screen dialogue');

    await start([choice({ portrait: { state: 'tense', side: 'right' } })]);
    const before = await assertShown('wanderer', 'tense');
    assert.equal(await evaluate('window.portraitSaved=G.Story.captureRuntime();G.Story.validRuntime(portraitSaved)'), true);
    assert.equal(await evaluate('portraitSaved.version'), 2);
    await evaluate('G.Story.suspendRuntime();G.Story.restoreRuntime(portraitSaved,G.Game)');
    const restored = await assertShown('wanderer', 'tense'); assert.equal(restored.portrait.side, before.portrait.side);

    await viewport(1280);
    await evaluate('G.Game.startNewStoryPlaythrough();G.Game.update(0);G.Story.update(G.Game,1);G.Game.persist();');
    await assertShown('wanderer', 'thinking');
    assert.equal(await evaluate('G.Game.save.sessions.story.runtime.version'), 2);
    await load(); await wait('G.Game._activeSession&&G.Story.currentId()==="hall.awake"');
    const reloaded = await assertShown('wanderer', 'thinking'); assert.equal(reloaded.ui.dialogueType, 'thought'); assert.equal(reloaded.ui.speakerId, 'wanderer');
    await evaluate('G.Game.toMenu()'); await assertHidden('dialogue_inactive');
    assert.equal(await evaluate('document.getElementById("portrait").classList.contains("hidden")'), true);
    assert.deepEqual(errors, []); assert.deepEqual(await evaluate('G.Story.errors()'), []); assert.deepEqual(await evaluate('G.Portrait.errors()'), []);
    console.log('PASS canonical choice restore, actual page reload, menu cleanup and no runtime errors');
  } finally {
    if (ws?.readyState === WebSocket.OPEN) { await command('Browser.close').catch(() => {}); ws.close(); }
    if (child.exitCode === null) child.kill(); await Promise.race([exited, delay(1000)]);
    await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(profile); assert.equal(path.dirname(resolved).toLowerCase(), temp.toLowerCase()); assert.match(path.basename(resolved), /^abyss-portrait-/);
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
