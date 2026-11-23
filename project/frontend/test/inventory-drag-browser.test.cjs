'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawn}=require('node:child_process');
const {createServer}=require('./serve-editor.cjs');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const output=path.resolve(__dirname,'../../../.tmp-verify/inventory-drag');

async function main(){
  const edge=process.env.EDGE_PATH||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  assert.ok(edge);fs.mkdirSync(output,{recursive:true});
  const temp=fs.realpathSync(os.tmpdir()),profile=fs.mkdtempSync(path.join(temp,'abyss-inventory-drag-'));
  const server=createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const child=spawn(edge,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-extensions',
    '--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
  const exited=new Promise(resolve=>{child.once('exit',resolve);child.once('error',resolve);});
  const pending=new Map(),errors=[],checks=[];let ws,sequence=0;
  function command(method,params={}){return new Promise((resolve,reject)=>{const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error('Timeout: '+method));},20000);
    pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});}
  async function evaluate(expression){const result=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value;}
  async function wait(expression){for(let i=0;i<180;i++){if(await evaluate(expression))return;await delay(40);}
    throw Error('Timed out: '+expression+' '+await evaluate('JSON.stringify({url:location.href,ready:document.readyState,error:document.getElementById("errlog")?.textContent})')+' '+errors.join('; '));}
  function pass(message){checks.push(message);console.log('PASS '+message);}
  async function reload(condition){await evaluate('window.inventoryReloadPending=true;');await command('Page.reload');
    await wait('!window.inventoryReloadPending&&('+condition+')');}
  async function shot(name){const r=await command('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(output,name+'.png'),Buffer.from(r.data,'base64'));}
  const slots=()=>evaluate('G.Inventory.captureLayout()');
  async function point(selector){return evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'nearest'});
    const r=el.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);}
  async function mouse(type,p,button='left'){await command('Input.dispatchMouseEvent',{type,...p,button,buttons:type==='mouseReleased'?0:button==='right'?2:1,clickCount:1});}
  async function startDrag(id,target){
    const from=await point('#inventory-grid [data-item-id="'+id+'"]');
    const to=typeof target==='number'?await point('#inventory-grid [data-cell="'+target+'"]'):target;
    await mouse('mousePressed',from);
    for(let i=1;i<=4;i++){await mouse('mouseMoved',{x:from.x+(to.x-from.x)*i/4,y:from.y+(to.y-from.y)*i/4});await delay(25);}
    await wait('!!document.querySelector(".inventory-drag-ghost")');
    return to;
  }
  async function drag(id,target){const to=await startDrag(id,target);await mouse('mouseReleased',to);await wait('!document.querySelector(".inventory-drag-ghost")');}
  async function key(code,key,modifiers=0){const data={code,key,modifiers};await command('Input.dispatchKeyEvent',{...data,type:'keyDown'});await command('Input.dispatchKeyEvent',{...data,type:'keyUp'});}
  try{
    const portFile=path.join(profile,'DevToolsActivePort');let port;
    for(let i=0;i<150;i++){try{port=Number(fs.readFileSync(portFile,'utf8').split('\n')[0]);if(port)break;}catch(e){if(!['ENOENT','EBUSY','EACCES'].includes(e.code))throw e;}await delay(50);}
    assert.ok(port);const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
    ws.addEventListener('message',event=>{const data=JSON.parse(event.data);if(data.method==='Runtime.exceptionThrown')errors.push(data.params.exceptionDetails.exception?.description||data.params.exceptionDetails.text);
      const p=pending.get(data.id);if(!p)return;pending.delete(data.id);clearTimeout(p.timer);if(data.error)p.reject(Error(data.error.message));else p.resolve(data.result);});
    await command('Page.enable');await command('Runtime.enable');
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
    await command('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/index.html'});
    await wait('window.G&&G.Game&&G.Game.canvas&&G.Game.save');
    await evaluate(`G.Game.startStory('ch1.courtyard');G.Story.stop(G.Game);G.Input.clear();
      for(const flag of ['ch1_瓶装火焰','ch1_打火石','ch1_钥匙','ch1_瓶装萤火虫','ch1_火柴'])G.Story.setFlag(flag,2);
      G.Game.hideItemGet();G.Inventory.open(G.Game);`);
    await delay(160);
    assert.deepEqual(await slots(),['bottled-flame','flint','rust-key','bottled-fireflies','match']);
    await shot('initial-order');
    pass('the inventory starts in acquisition order, independent of item definitions');

    let to=await startDrag('bottled-flame',23);
    assert.deepEqual(await slots(),['bottled-flame','flint','rust-key','bottled-fireflies','match'],'no mutation before drop');
    assert.equal(await evaluate('document.querySelector(".inventory-cell.drop-target").dataset.cell'),'23');
    await shot('dragging-across-rows');await mouse('mouseReleased',to);
    let moved=await slots();assert.equal(moved[0],null);assert.equal(moved[23],'bottled-flame');
    assert.equal(await evaluate('document.querySelector("#inventory-grid [data-item-id=bottled-flame]").style.gridRow'),'3 / span 1');
    await drag('flint',23);moved=await slots();assert.equal(moved[1],'bottled-flame');assert.equal(moved[23],'flint');
    const flags=await evaluate('JSON.stringify(G.Story.vars())');
    await drag('flint',49);assert.equal((await slots())[49],'flint');
    assert.equal(await evaluate('JSON.stringify(G.Story.vars())'),flags);
    pass('real mouse dragging moves to empty cells and swaps occupied cells across rows without changing quantities');

    const before=await slots();
    const outside=await evaluate(`(()=>{const r=document.getElementById('inventory-grid').getBoundingClientRect();return{x:r.right+45,y:r.top+30};})()`);
    to=await startDrag('match',outside);
    assert.equal(await evaluate('document.querySelectorAll(".drop-target").length'),0);
    assert.equal(await evaluate(`(()=>{const g=document.getElementById('inventory-grid').getBoundingClientRect(),p=document.querySelector('.inventory-drag-ghost').getBoundingClientRect();
      return p.left>=g.left-.1&&p.right<=g.right+.1&&p.top>=g.top-.1&&p.bottom<=g.bottom+.1;})()`),true);
    await mouse('mouseReleased',to);assert.deepEqual(await slots(),before);
    to=await startDrag('match',28);await key('Escape','Escape');await mouse('mouseReleased',to);
    assert.equal(await evaluate('G.Game.state'),'inventory');assert.deepEqual(await slots(),before);
    const clickPoint=await point('#inventory-grid [data-item-id="match"]');
    await mouse('mousePressed',clickPoint);await mouse('mouseMoved',{x:clickPoint.x+2,y:clickPoint.y+1});await mouse('mouseReleased',clickPoint);
    assert.deepEqual(await slots(),before);assert.equal(await evaluate('document.querySelectorAll(".inventory-drag-ghost").length'),0);
    pass('out-of-bounds drops and Escape restore the original position; small clicks never trigger dragging');

    to=await startDrag('match',28);await evaluate(`document.getElementById('inventory-grid').dispatchEvent(new PointerEvent('pointercancel',{pointerId:1,bubbles:true}));`);
    await mouse('mouseReleased',to);assert.deepEqual(await slots(),before);
    to=await startDrag('match',28);await evaluate('G.Inventory.close(G.Game);');await mouse('mouseReleased',to);
    assert.deepEqual(await slots(),before);assert.equal(await evaluate('document.querySelectorAll(".inventory-drag-ghost").length'),0);
    await evaluate('G.Inventory.open(G.Game);');
    to=await startDrag('match',28);await command('Emulation.setDeviceMetricsOverride',{width:960,height:540,deviceScaleFactor:2,mobile:false});
    await mouse('mouseReleased',to);assert.deepEqual(await slots(),before);
    pass('pointer cancellation, closing the inventory and resizing cancel safely without orphaned previews');

    to=await startDrag('match',28);await evaluate('G.Game.state="paused";');await mouse('mouseReleased',to);
    assert.deepEqual(await slots(),before);assert.equal(await evaluate('document.querySelectorAll(".inventory-drag-ghost").length'),0);
    assert.equal(await evaluate('G.Inventory.move(G.Game,"match",28)'),false);
    await evaluate('G.Game.state="inventory";');
    for(const target of [-1,50,1.5])assert.equal(await evaluate(`G.Inventory.move(G.Game,'match',${target})`),false);
    assert.deepEqual(await slots(),before);
    pass('stale inventory sessions and invalid target coordinates cannot commit a move');

    await delay(100);await drag('match',15);moved=await slots();assert.equal(moved[15],'match');
    await evaluate('G.Inventory.close(G.Game);G.Game.loadMap("ch1.hall");G.Story.stop(G.Game);G.Inventory.open(G.Game);');
    assert.deepEqual(await slots(),moved);
    await evaluate('G.Inventory.close(G.Game);G.Game.toMenu();');
    await reload('window.G&&G.Game&&G.Game._activeSession');
    await evaluate('if(G.Story.isRunning())G.Story.stop(G.Game);if(G.Game.state==="paused")G.Game.resume();G.Inventory.open(G.Game);');
    assert.deepEqual(await slots(),moved);
    assert.deepEqual(await evaluate('G.Save.read().sessions.story.story.inventoryLayout'),moved);
    pass('new slots persist through closing, scene changes, menu exit and full browser reload');

    await evaluate('G.Story.addFlag("ch1_火柴",1);G.Inventory.close(G.Game);G.Inventory.open(G.Game);');
    assert.equal((await slots())[15],'match');
    const current=await point('#inventory-grid [data-item-id="bottled-flame"]');await mouse('mousePressed',current,'right');await mouse('mouseReleased',current,'right');
    assert.equal(await evaluate('document.getElementById("inventory-context-menu").hidden'),false);
    await key('Escape','Escape');
    assert.equal(await evaluate('document.getElementById("inventory-context-menu").hidden'),true);
    await evaluate('document.querySelector("#inventory-grid [data-item-id=match]").focus();');
    await key('ArrowRight','ArrowRight',1);assert.equal((await slots())[16],'match');
    pass('restocking preserves the slot, right-click use stays available and Alt-arrow provides keyboard rearrangement');

    await command('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:2,mobile:false});await delay(150);
    await evaluate('document.querySelector("#inventory .inventory-body").scrollTop=0;');
    const from=await point('#inventory-grid [data-item-id="rust-key"]');to=await point('#inventory-grid [data-cell="8"]');
    await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...from,id:7}]});
    for(let i=1;i<=4;i++){await command('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:from.x+(to.x-from.x)*i/4,y:from.y+(to.y-from.y)*i/4,id:7}]});await delay(35);}
    await wait('!!document.querySelector(".inventory-drag-ghost")');await shot('touch-drag-narrow');
    await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    assert.equal((await slots())[8],'rust-key');
    assert.equal(await evaluate('document.querySelectorAll(".inventory-drag-ghost").length'),0);
    await shot('reordered-narrow');
    pass('touch dragging works at 375 px and DPR 2 with the same precise grid placement');
    await evaluate('document.querySelector("#inventory .inventory-body").scrollTop=0;');
    const edgePoint=await evaluate(`(()=>{const body=document.querySelector('#inventory .inventory-body').getBoundingClientRect(),grid=document.getElementById('inventory-grid').getBoundingClientRect();
      return{x:grid.left+grid.width*.45,y:body.bottom-3};})()`);
    to=await startDrag('rust-key',edgePoint);
    await wait(`document.querySelector('#inventory .inventory-body').scrollTop>40`);
    await delay(700);
    const lastCell=await evaluate(`(()=>{const r=document.querySelector('#inventory-grid [data-cell="48"]').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
    await mouse('mouseMoved',lastCell);await delay(60);await mouse('mouseReleased',lastCell);
    assert.equal((await slots())[48],'rust-key');
    pass('dragging near the narrow viewport edge scrolls to the last row and drops into the exact visible cell');

    await evaluate('G.Story.clear();'); // Isolate use/reopen checks from queued hall arrival dialogue.
    const flamePoint=await point('#inventory-grid [data-item-id="bottled-flame"]');
    await mouse('mousePressed',flamePoint,'right');await mouse('mouseReleased',flamePoint,'right');
    await evaluate('document.getElementById("inventory-context-use").click();');
    assert.equal(await evaluate('G.Story.flag("ch1_瓶装火焰")'),1);assert.equal((await slots())[1],'bottled-flame');
    await evaluate('G.BottledFlame.reset();G.Inventory.open(G.Game);G.Inventory.use(G.Game,"bottled-flame");');
    assert.equal(await evaluate('G.Story.flag("ch1_瓶装火焰")'),0);assert.equal((await slots())[1],null);
    assert.equal(await evaluate('G.Save.read().sessions.story.story.inventoryLayout.includes("bottled-flame")'),false);
    pass('using a rearranged stack keeps its slot until depletion and saves its removal without duplicating items');

    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
    await evaluate(`for(const flag of ['ch1_瓶装火焰','ch1_开锁器','ch1_撬棍','ch1_引火符'])G.Story.setFlag(flag,2);
      G.Inventory.open(G.Game);G.Inventory.move(G.Game,'bottled-fireflies',0);
      window.sortFlags=JSON.stringify(G.Story.vars());window.sortSelection=document.querySelector('#inventory-grid .selected').dataset.itemId;
      window.sortBefore=G.Inventory.owned().map(it=>({id:it.id,type:it.type}));`);
    const grouped=await evaluate(`['任务物品','开锁工具','工具','消耗品'].flatMap(type=>sortBefore.filter(it=>it.type===type).map(it=>it.id))`);
    const sortPoint=await point('#inventory-sort');await mouse('mousePressed',sortPoint);await mouse('mouseReleased',sortPoint);
    assert.deepEqual(await slots(),grouped);assert.equal(await evaluate('JSON.stringify(G.Story.vars())'),await evaluate('sortFlags'));
    assert.equal(await evaluate('document.querySelector("#inventory-grid .selected").dataset.itemId'),await evaluate('sortSelection'));
    assert.deepEqual(await evaluate('G.Save.read().sessions.story.story.inventoryLayout'),grouped);
    assert.equal(await evaluate('document.querySelectorAll("#item-choice-picker .inventory-sort").length'),0);
    await shot('sorted-categories');
    await evaluate('G.Inventory.close(G.Game);G.Inventory.open(G.Game);');assert.deepEqual(await slots(),grouped);
    await reload('window.G&&G.Game&&G.Game._activeSession&&G.Game.state==="inventory"');
    assert.deepEqual(await slots(),grouped);
    pass('the sort button compacts categories, keeps selection and same-category order, and persists across a full reload');

    await evaluate('G.Inventory.move(G.Game,"rust-key",25);document.getElementById("inventory-sort").focus();');
    await key('Enter','Enter');assert.equal((await slots())[0],'rust-key');
    await evaluate('G.Inventory.move(G.Game,"rust-key",25);document.getElementById("inventory-sort").focus();');
    await key('Space',' ');assert.equal((await slots())[0],'rust-key');
    await evaluate('document.querySelector("#inventory-grid .inventory-item:last-child").focus();');
    await key('Tab','Tab');assert.equal(await evaluate('document.activeElement.id'),'inventory-sort');
    const compacted=await slots();await key('Enter','Enter');assert.deepEqual(await slots(),compacted);
    pass('Tab, Enter and Space operate the sort button; repeated sorting is stable and dragging remains available');

    for(const [width,height,dpr] of [[800,450,1],[375,812,2],[320,568,1]]){
      await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:dpr,mobile:false});await delay(100);
      const p=await point('#inventory-sort');
      const fit=await evaluate(`(()=>{const button=document.getElementById('inventory-sort'),r=button.getBoundingClientRect(),body=document.querySelector('#inventory .inventory-body').getBoundingClientRect();
        return {fits:r.width>=60&&r.height>=28&&r.left>=body.left&&r.right<=body.right+.1&&r.top>=body.top&&r.bottom<=body.bottom+.5&&
          document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===button,button:r.toJSON(),body:body.toJSON()};})()`);
      assert.equal(fit.fits,true,JSON.stringify({width,...fit}));
      await mouse('mousePressed',p);await mouse('mouseReleased',p);assert.deepEqual(await slots(),compacted);
      if(width===375)await shot('sort-narrow');
    }
    pass('the sort button is visible and clickable without overlapping the grid at 800, 375 and 320 px');

    await command('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/index.html?mode=puzzle-lab'});
    await wait('window.G&&G.Game&&G.Game.mode&&G.Game.player');
    await evaluate(`const snapshot=G.Game.mode.snapshot();snapshot.items=['key'];
      localStorage.setItem('abyss.puzzle-lab.checkpoint.v1',JSON.stringify({format:'abyss.puzzle-save',version:1,savedAt:Date.now(),snapshot}));
      document.getElementById('load-checkpoint').disabled=false;document.getElementById('load-checkpoint').click();
      G.Inventory.open(G.Game);`);
    assert.equal(await evaluate('G.Inventory.move(G.Game,"key",12)'),true);
    assert.equal(await evaluate('G.Game.mode.snapshot().inventoryLayout[12]==="key"'),true);
    await reload('window.G&&G.Game&&G.Game.mode&&G.Game.player');
    assert.equal((await slots())[12],'key');
    pass('custom puzzle inventory snapshots retain rearranged cells separately from story inventory');
    assert.deepEqual(errors,[]);assert.equal(await evaluate('document.getElementById("errlog").hidden'),true);
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks,slots:await slots()},null,2));
  }finally{
    if(ws?.readyState===WebSocket.OPEN){await command('Browser.close').catch(()=>{});ws.close();}
    if(child.exitCode===null)child.kill();await Promise.race([exited,delay(1000)]);await new Promise(resolve=>server.close(resolve));
    const resolved=fs.realpathSync(profile);assert.equal(path.dirname(resolved).toLowerCase(),temp.toLowerCase());assert.match(path.basename(resolved),/^abyss-inventory-drag-/);
    fs.rmSync(resolved,{recursive:true,force:true,maxRetries:4,retryDelay:150});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
