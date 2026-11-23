(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var frame = $('game'), loading = $('loading'), api, G, loadingAt = performance.now();
  var closeup = $('closeup'), closeCtx = closeup.getContext('2d'), lastCrop = 0;
  function fail(error) {
    document.body.dataset.error = error && error.message || String(error);
    loading.hidden = false; loading.textContent = '测试页初始化失败：' + document.body.dataset.error;
    loading.classList.add('fail'); $('budget-state').textContent = loading.textContent;
  }
  function focusGame() { if (G) { G.Game.canvas.focus({preventScroll:true}); frame.contentWindow.focus(); } }
  function crop(ts) {
    if (G && ts - lastCrop > 65) {
      lastCrop = ts;
      var game = G.Game, p = game.player;
      var point = G.Render3D.project(p.x, p.y, (p.z || 0) + 18);
      var width = 100, scaleX = game.canvas.width / G.Render3D.SW, scaleY = game.canvas.height / G.Render3D.SH;
      closeCtx.imageSmoothingEnabled = false; closeCtx.clearRect(0,0,256,256);
      closeCtx.drawImage(game.canvas, (point.x - width/2)*scaleX, (point.y-width/2)*scaleY,
        width*scaleX,width*scaleY,0,0,256,256);
    }
    requestAnimationFrame(crop);
  }
  function ms(a,b) { return a.toFixed(1) + ' / ' + b.toFixed(1) + ' ms'; }
  function metrics() {
    if (!api) return;
    var s = api.stats(), running = s.state === 'playing', measured = !s.frozen && running && s.samples >= 30;
    if ($('scene').querySelector('option[value="' + s.scene + '"]')) $('scene').value = s.scene;
    $('frame-ms').textContent = measured ? ms(s.medianMs,s.p95Ms) : '—';
    $('work-ms').textContent = measured ? ms(s.workMedian,s.workP95) : '—';
    $('fps').textContent = measured ? s.fps.toFixed(0) + ' / ' + s.intervalP95.toFixed(1) + ' ms' : s.frozen ? '已冻结' : running ? '采样中' : '暂停采样';
    $('resolution').textContent = s.width + '×' + s.height + ' · ' + s.quality;
    $('geometry').textContent = s.vertices + ' V · ' + s.triangles + ' T';
    $('lighting').textContent = s.lights + ' · ' + Math.round(s.shadowBytes/1024) + ' KB';
    $('mode-note').textContent = s.mode === 'original' ? '原版基准' : '新版候选 · ' + ({both:'模型 + 光影',model:'仅模型',lighting:'仅光影'})[s.scope];
    $('changes').textContent = s.mode === 'original' ? '现有模型与光照。切换保留位置、姿态与镜头。' :
      s.scope === 'model' ? '倒角胸甲、分层肩甲、护腕与靴头；共享原版动画姿态。' :
      '独立材质高光、静态间接光、接触阴影。间接光缓存 ' + s.probeProgress + '% · ' + Math.round(s.probeBytes/1024) + ' KB。';
    var slow = measured && (s.workP95 > 14 || s.p95Ms > 12 || s.fps < 57);
    $('budget-state').dataset.state = slow ? 'slow' : 'normal';
    $('budget-state').textContent = s.frozen ? '已冻结同一姿态；切换版本比较。恢复运行后重新采样。' :
      !running ? '游戏暂停、对话或结算期间不计入性能对比。恢复游玩后重新采样。' :
      !measured ? '预热与采样中…请保持页面前台。' :
      slow ? '当前负载超过稳态预算；可改用均衡档或自动档继续比较。' : '当前采样满足工作耗时预算；持续游玩可观察负载变化。';
    var a = s.history.original, b = s.history.enhanced;
    $('compare').textContent = a && b && a.quality === b.quality ?
      '最近同档对比（' + s.quality + '）：原版渲染 ' + a.render.toFixed(1) + ' ms / 更新+渲染 P95 ' + a.workP95.toFixed(1) +
      ' ms；候选渲染 ' + b.render.toFixed(1) + ' ms / 更新+渲染 P95 ' + b.workP95.toFixed(1) + ' ms。自由移动后的数据仅供参考。' :
      '两个版本各运行数秒，可查看同档位最近一组耗时。冻结画面用于看效果，运行状态用于看性能。';
  }
  function boot() {
    G = frame.contentWindow.G;
    if (G && G.TestVisuals && G.TestVisuals.error) return fail(new Error(G.TestVisuals.error));
    if (!G || !G.TestVisuals || !G.TestVisuals.stats().ready) {
      if (performance.now() - loadingAt > 20000) return fail(new Error('场景初始化超时'));
      return setTimeout(boot,80);
    }
    api = G.TestVisuals; api.setScope($('scope').value); loading.hidden = true; document.body.dataset.ready = 'true';
    ['original','enhanced'].forEach(function (mode) { $(mode).addEventListener('click',function () {
      api.setMode(mode); $('original').setAttribute('aria-pressed',String(mode === 'original'));
      $('enhanced').setAttribute('aria-pressed',String(mode === 'enhanced')); focusGame(); metrics();
    }); });
    $('scope').addEventListener('change',function(){ api.setScope(this.value); focusGame(); metrics(); });
    $('quality').addEventListener('change',function(){ G.Render3D.setQuality(this.value); focusGame(); metrics(); });
    function setup() { try { api.setup($('scene').value); focusGame(); metrics(); } catch(error) { fail(error); } }
    $('scene').addEventListener('change',setup); $('reset').addEventListener('click',setup);
    $('freeze').addEventListener('click',function(){ var frozen = api.freeze(this.getAttribute('aria-pressed') !== 'true');
      this.setAttribute('aria-pressed',String(frozen)); this.textContent = frozen ? '恢复运行' : '冻结画面'; focusGame(); metrics(); });
    $('turn').addEventListener('click',function(){ api.turn(); focusGame(); });
    setInterval(metrics,600); requestAnimationFrame(crop); metrics(); focusGame();
  }
  function script(source) { return '<script>' + source.replace(/<\/script/gi,'<\\/script') + '\n</script>'; }
  var files = ['../index.html','../js/player-rig.js','../js/lights.js','../js/views/entities.js','../js/render3d.js','fixtures/player-rig-before-study.js'];
  Promise.all(files.map(function(file){return fetch(file,{cache:'no-store'}).then(function(r){if(!r.ok)throw new Error('无法读取 '+file);return r.text();});})).then(function(text) {
    var source = text[0], patches = window.RenderStudyPatches;
    function replaceScript(path, code) {
      var tag = '<script src="' + path + '"></script>';
      if (!source.includes(tag)) throw new Error('入口缺少 ' + path);
      source = source.replace(tag, function(){return code;});
    }
    var baseRig = patches.baselineRig(text[1], text[5]);
    replaceScript('js/player-rig.js', script(baseRig) + '<script src="test/render-study-model.js"></script>' + script(patches.rig(baseRig)));
    replaceScript('js/lights.js', '<script src="js/lights.js"></script>' + script(patches.lights(text[2])));
    replaceScript('js/views/entities.js', script(patches.entities(text[3])));
    replaceScript('js/render3d.js', script(patches.renderer(text[4])));
    source = source.replace('<head>', '<head><base href="../"><style>html,body{width:100%;height:100%;margin:0;overflow:hidden;background:#070b09}body{display:block}#app{width:100vw;height:100vh;border-radius:0;box-shadow:none}#hud,#menu,#settings,#scene-title,#scene-arrival-status{display:none!important}.stage-wrap{inset:0}</style>');
    source = source.replace('</body>', '<script src="test/render-candidate.js"></script></body>');
    frame.addEventListener('load',boot,{once:true}); frame.srcdoc = source;
  }).catch(fail);
})();
