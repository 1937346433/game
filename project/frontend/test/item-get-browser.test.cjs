'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createServer } = require('./serve-editor.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const edge = process.env.EDGE_PATH || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge, 'Edge is available');
  const temp = fs.realpathSync(os.tmpdir()), profile = fs.mkdtempSync(path.join(temp, 'abyss-item-get-'));
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    'about:blank'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const pending = new Map(), errors = [];
  let ws, sequence = 0;
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error('Timeout: ' + method)); }, 20000);
      pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function wait(expression) {
    for (let i = 0; i < 150; i++) { if (await evaluate(expression)) return; await delay(40); }
    throw Error('Timed out: ' + expression);
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort'); let port;
    for (let i = 0; i < 150; i++) {
      try { port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]); if (port) break; }
      catch (error) { if (!['ENOENT', 'EBUSY', 'EACCES'].includes(error.code)) throw error; }
      await delay(50);
    }
    assert.ok(port);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
      const item = pending.get(data.id); if (!item) return;
      pending.delete(data.id); clearTimeout(item.timer);
      if (data.error) item.reject(Error(data.error.message)); else item.resolve(data.result);
    });
    await command('Page.enable'); await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', {source:'window.requestAnimationFrame=()=>0;'});
    await command('Emulation.setDeviceMetricsOverride', {width:1280,height:720,deviceScaleFactor:1,mobile:false});
    await command('Page.navigate', {url:'http://127.0.0.1:'+server.address().port+'/index.html'});
    await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.save');
    await evaluate(`G.Game.startStory('ch1.hall');G.Story.stop(G.Game);G.Input.clear();
      window.loot=document.getElementById('loot-popup');window.presented=[];
      new MutationObserver(()=>{if(loot.classList.contains('show'))presented.push({name:document.getElementById('loot-popup-name').textContent,at:performance.now()});})
        .observe(loot,{attributes:true,attributeFilter:['class']});
      G.Story.start('hall.fireflies',G.Game);G.Game.render(0);`);
    await wait('presented.length===1&&Number(getComputedStyle(loot).opacity)>.9');
    assert.equal(await evaluate('G.Story.flag("ch1_瓶装萤火虫")'),3);
    assert.equal(await evaluate('document.getElementById("loot-popup-name").textContent'),'瓶装萤火虫');
    await wait('!loot.classList.contains("show")');
    await evaluate(`G.Story.stop(G.Game);G.Game.loadMap('ch1.courtyard');G.Input.clear();
      G.Story.start('courtyard.supplies',G.Game);G.Game.render(0);`);
    await wait('presented.length===2&&Number(getComputedStyle(loot).opacity)>.9');
    assert.equal(await evaluate('G.Story.flag("ch1_瓶装萤火虫")'),4);
    assert.equal(await evaluate('document.getElementById("loot-popup-name").textContent'),'瓶装萤火虫');
    assert.equal(await evaluate('!!document.querySelector("#loot-popup-icon canvas")'),true);
    const output = path.resolve(__dirname,'../../../.tmp-verify/item-get');fs.mkdirSync(output,{recursive:true});
    const shot=await command('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(output,'second-acquisition.png'),Buffer.from(shot.data,'base64'));
    console.log('PASS hall acquisition and second courtyard acquisition both display the same item popup');

    await evaluate(`G.Game.hideItemGet();G.Story.stop(G.Game);G.Story.start('courtyard.supplies',G.Game);G.Game.render(0);`);
    await delay(350);
    assert.equal(await evaluate('loot.classList.contains("show")'),false);
    assert.equal(await evaluate('presented.length'),2);
    await evaluate(`G.Story.stop(G.Game);G.Story.setFlag('ch1_庭院箱已取',0);G.Story.setFlag('ch1_瓶装萤火虫',9);
      G.Story.start('courtyard.supplies',G.Game);G.Game.render(0);`);
    assert.equal(await evaluate('loot.classList.contains("show")'),false);
    assert.equal(await evaluate('G.Story.flag("ch1_庭院箱已取")'),0);
    console.log('PASS an empty cache and a full inventory do not display false acquisition notices');

    await evaluate(`G.Story.stop(G.Game);G.Game.hideItemGet();presented.length=0;
      window.gainMatch=()=>G.Story.start({id:'test.match',once:false,cmds:[{t:'add',flag:'ch1_火柴',value:1}]},G.Game);
      gainMatch();gainMatch();gainMatch();G.Game.render(0);`);
    await wait('presented.length===2');await wait('presented.length===3');
    assert.deepEqual(await evaluate('presented.map(x=>x.name)'),['火柴','火柴','火柴']);
    assert.equal(await evaluate('G.Game.state'),'playing');
    assert.equal(await evaluate('presented.every((x,i)=>!i||x.at-presented[i-1].at>=2700)'),true);
    await wait('!loot.classList.contains("show")');
    console.log('PASS three successive grants of the same item queue three complete nonblocking popups');

    await evaluate(`G.Game.hideItemGet();presented.length=0;gainMatch();`);
    await wait('!loot.classList.contains("show")');
    await evaluate('gainMatch();gainMatch();');
    await wait('presented.length===2');await wait('presented.length===3');
    assert.equal(await evaluate('presented[2].at-presented[1].at>=2700'),true);
    assert.equal(await evaluate('document.getElementById("errlog").hidden'),true);
    assert.deepEqual(errors,[]);
    console.log('PASS acquisitions arriving during fade-out retain their full presentation interval');
  } finally {
    if(ws?.readyState===WebSocket.OPEN){await command('Browser.close').catch(()=>{});ws.close();}
    if(child.exitCode===null)child.kill();await Promise.race([exited,delay(1000)]);
    await new Promise(resolve=>server.close(resolve));
    const resolved=fs.realpathSync(profile);
    assert.equal(path.dirname(resolved).toLowerCase(),temp.toLowerCase());assert.match(path.basename(resolved),/^abyss-item-get-/);
    fs.rmSync(resolved,{recursive:true,force:true,maxRetries:4,retryDelay:150});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
