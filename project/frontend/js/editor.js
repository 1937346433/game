(function () {
  'use strict';
  var M = window.AbyssEditorModel;
  var $ = function (id) { return document.getElementById(id); };
  var frame = $('runtime'), store = null, sceneId = null, selectedId = null, view = 'scene';
  var connected = false, playing = false, busy = false, sequence = 0, pending = -1, ackRevision = -1, ackScene = null, syncError = null;
  var timer = null, savedJSON = '', originalProject = null, logCount = 0, storageWarning = false;
  var session = M.uid(), origin = window.location.origin;
  var icons = { prop: '◇', spawn: '◈', marker: '⌖', anchor: '⌖', group: '▱', ui: '▣' };
  function scene() { return store && store.project.scenes.find(function (s) { return s.id === sceneId; }); }
  function state() { return { scene: scene(), project: store && store.project, selected: selectedId, view: view, playing: playing || busy }; }
  function log(message, error) {
    var row = document.createElement('div'), time = document.createElement('span');
    row.className = 'log-line' + (error ? ' error' : ''); time.className = 'log-time'; time.textContent = new Date().toLocaleTimeString();
    row.appendChild(time); row.appendChild(document.createTextNode(message)); $('log').prepend(row);
    while ($('log').children.length > 100) $('log').lastChild.remove();
    $('log-count').textContent = String(++logCount); $('status').textContent = message;
  }
  function error(message) { log(message, true); }
  function edit(mutator) {
    if (!store || playing || busy) return false;
    try {
      var changed = store.commit(mutator);
      if (changed) { syncError = null; render(); queueSync(); }
      return changed;
    } catch (e) { error(e.message); render(); return false; }
  }
  function editScene(project) { return project.scenes.find(function (s) { return s.id === sceneId; }); }
  function changeNode(id, path, value) {
    edit(function (project) {
      var n = M.byId(editScene(project), id); if (!n) throw new Error('对象已不存在');
      if (typeof path === 'object') Object.assign(n, path);
      else { var keys = path.split('.'), target = n; keys.slice(0, -1).forEach(function (key) { target = target[key]; }); target[keys[keys.length - 1]] = value; }
    });
  }
  function select(id) { selectedId = id; render(); }
  function reparent(id, parentId) {
    edit(function (project) {
      var s = editScene(project), n = M.byId(s, id); if (!n || n.locked) return;
      if (n.anchorId) throw new Error('绑定标记的对象不能直接换父级');
      var p = M.point(s, n), parent = parentId && M.byId(s, parentId), offset = parent ? M.point(s, parent) : { x: 0, y: 0 };
      n.parentId = parentId; n.x = p.x - offset.x; n.y = p.y - offset.y;
    });
  }
  function component(id, type, add) { edit(function (project) { var n = M.byId(editScene(project), id); if (add) n.components[type] = M.clone(M.COMPONENTS[type].defaults); else delete n.components[type]; }); }
  var inspector = window.AbyssInspector({ state: state, changeNode: changeNode, reparent: reparent, component: component, error: error,
    changeScene: function (key, value) { edit(function (project) { var s = editScene(project); if (key === 'entry') project.entry = value; else if (key === 'name') s.name = value; else { if (key === 'light' && (value < 0 || value > 2)) throw new Error('环境光范围为 0…2'); s.base[key] = value; } }); }
  });
  var lastLayoutTime = 0;
  function previewUI(draftScene) {
    if (!connected || playing || busy || Date.now() - lastLayoutTime < 50) return;
    lastLayoutTime = Date.now();
    send('previewUI', { sequence: ++sequence, sceneId: sceneId, geometry: draftScene.nodes.filter(function (n) { return n.type === 'ui'; }).map(function (n) { return { id: n.id, x: n.x, y: n.y, width: n.width, height: n.height }; }) });
  }
  var viewport = window.AbyssViewport({ state: state, select: select, changeNode: changeNode, error: error, add: add, previewUI: previewUI, restorePreview: queueSync });
  function renderChrome() {
    if (!store) return;
    $('project-name').value = store.project.name; $('project-name').disabled = playing || busy;
    $('scene-select').disabled = playing || busy;
    $('undo').disabled = playing || busy || !store.undoStack.length; $('redo').disabled = playing || busy || !store.redoStack.length;
    $('play').disabled = busy || !connected; $('play').textContent = playing ? '■ 停止运行' : '▶ 运行场景'; $('play').classList.toggle('running', playing);
    $('mode-label').textContent = playing ? '试玩 · 临时状态' : '编辑模式';
    ['import', 'restore', 'new-scene', 'add-group', 'duplicate', 'delete', 'publish', 'export', 'export-runtime', 'save'].forEach(function (id) { $(id).disabled = playing || busy; });
    var dirty = JSON.stringify(store.project) !== savedJSON; $('dirty').textContent = dirty ? '未保存' : '已保存'; $('dirty').classList.toggle('dirty', dirty);
    $('revision').textContent = 'revision ' + store.revision;
    var s = scene(); $('scene-label').textContent = s ? s.id : ''; $('node-count').textContent = s ? s.nodes.length + ' 个对象' : '';
    $('scene-select').replaceChildren(); store.project.scenes.forEach(function (item) { var o = document.createElement('option'); o.value = item.id; o.textContent = item.name; $('scene-select').appendChild(o); }); $('scene-select').value = sceneId;
    var n = s && M.byId(s, selectedId); $('selection-info').textContent = n ? n.name + ' · ' + n.type : s ? s.name : '未选择对象';
    $('viewport-caption').textContent = { scene: '俯视布局 · 世界坐标 / px', ui: '界面布局 · 960 × 540 逻辑画布', game: playing ? '真实游戏运行 · 停止后还原工程' : '真实渲染预览 · 逻辑已冻结' }[view];
    $('viewport').className = 'viewport view-' + view;
    document.querySelectorAll('[data-view]').forEach(function (b) { b.classList.toggle('active', b.dataset.view === view); b.setAttribute('aria-selected', String(b.dataset.view === view)); b.disabled = playing && b.dataset.view !== 'game'; });
    document.querySelectorAll('.asset-card').forEach(function (button) { button.disabled = playing || busy; button.draggable = !playing && !busy; });
  }
  function renderTree() {
    var host = $('tree'), s = scene(); host.replaceChildren(); if (!s) return;
    var query = $('search').value.toLowerCase();
    function append(parentId, depth) {
      s.nodes.filter(function (n) { return n.parentId === parentId; }).forEach(function (n) {
        if (!query || n.name.toLowerCase().includes(query) || n.type === 'group') {
          var row = document.createElement('button'); row.type = 'button'; row.className = 'tree-row' + (n.id === selectedId ? ' selected' : '') + (!M.active(s, n) ? ' disabled' : '');
          row.style.paddingLeft = (9 + depth * 14) + 'px'; row.setAttribute('role', 'treeitem'); row.setAttribute('aria-level', String(depth + 1)); row.setAttribute('aria-selected', String(n.id === selectedId));
          var icon = document.createElement('span'); icon.className = 'node-icon ' + n.type; icon.textContent = icons[n.type];
          var name = document.createElement('span'); name.className = 'tree-name'; name.textContent = n.name;
          var meta = document.createElement('span'); meta.className = 'tree-meta'; meta.textContent = n.locked ? '锁定' : n.type === 'ui' ? 'UI' : '';
          row.append(icon, name, meta); row.addEventListener('click', function () { select(n.id); if (n.type === 'ui' && view === 'scene') setView('ui'); });
          row.addEventListener('dblclick', function () { viewport.fit(true); }); row.draggable = !playing && !busy && !n.locked;
          row.addEventListener('dragstart', function (e) { e.dataTransfer.setData('application/x-abyss-node', n.id); e.dataTransfer.effectAllowed = 'move'; });
          if (n.type === 'group') {
            row.addEventListener('dragover', function (e) { e.preventDefault(); row.classList.add('drag-over'); });
            row.addEventListener('dragleave', function () { row.classList.remove('drag-over'); });
            row.addEventListener('drop', function (e) { e.preventDefault(); row.classList.remove('drag-over'); var id = e.dataTransfer.getData('application/x-abyss-node'); if (id) reparent(id, n.id); });
          }
          host.appendChild(row);
        }
        append(n.id, depth + 1);
      });
    }
    append(null, 0);
  }
  function render() {
    if (scene() && !M.byId(scene(), selectedId)) selectedId = null;
    renderChrome(); renderTree(); inspector.render(); viewport.draw();
  }
  function setView(next) { if (playing && next !== 'game') return; view = next; render(); }
  function add(type, kind, x, y) {
    if (!store || playing || busy) return;
    if (type === 'ui' && view !== 'ui') setView('ui');
    if (type !== 'ui' && view !== 'scene') setView('scene');
    var s = scene(), n = M.node(type, x === undefined ? (type === 'ui' ? 390 : s.base.tiles[0].length * 16) : x, y === undefined ? (type === 'ui' ? 246 : s.base.tiles.length * 16) : y, kind);
    selectedId = n.id; if (edit(function (project) { editScene(project).nodes.push(n); })) log('已添加：' + n.name);
  }
  function duplicate() {
    if (!scene() || !selectedId) return;
    var source = M.byId(scene(), selectedId); if (!source) return;
    var copyId = null;
    var changed = edit(function (project) {
      var s = editScene(project), ids = new Set([source.id]);
      var last; do { last = ids.size; s.nodes.forEach(function (n) { if (ids.has(n.parentId)) ids.add(n.id); }); } while (ids.size !== last);
      var nodes = s.nodes.filter(function (n) { return ids.has(n.id); });
      if (nodes.some(function (n) { return n.type === 'anchor' || (n.type === 'ui' && n.data.kind === 'builtin'); })) throw new Error('特殊锚点及内置 HUD 不可复制');
      var mapping = {}; nodes.forEach(function (n) { mapping[n.id] = M.uid(); });
      nodes.forEach(function (n) {
        var copy = M.clone(n); copy.id = mapping[n.id]; copy.name += ' 副本';
        if (mapping[copy.parentId]) copy.parentId = mapping[copy.parentId];
        if (mapping[copy.anchorId]) copy.anchorId = mapping[copy.anchorId];
        if (copy.type === 'marker') { copy.data.key += '-' + copy.id.slice(-6); copy.data.persistent = false; }
        if (n.id === source.id) { copy.x += 16; copy.y += 16; copyId = copy.id; }
        s.nodes.push(copy);
      });
    });
    if (changed) select(copyId);
  }
  function removeSelected() {
    if (!scene() || !selectedId) return;
    var id = selectedId;
    edit(function (project) {
      var s = editScene(project), ids = new Set([id]), last;
      do { last = ids.size; s.nodes.forEach(function (n) { if (ids.has(n.parentId)) ids.add(n.id); }); } while (ids.size !== last);
      var protectedNode = s.nodes.some(function (n) { return ids.has(n.id) && (n.locked || n.type === 'anchor' || (n.type === 'ui' && n.data.kind === 'builtin') || (n.type === 'marker' && n.data.persistent)); });
      if (protectedNode) throw new Error('锁定对象、原有剧情标记及内置 HUD 不可删除；可停用 HUD 或先调整分组');
      if (s.nodes.some(function (n) { return n.anchorId && ids.has(n.anchorId) && !ids.has(n.id); })) throw new Error('标记仍被对象引用，不能删除');
      s.nodes = s.nodes.filter(function (n) { return !ids.has(n.id); });
    });
  }
  function send(action, data) {
    frame.contentWindow.postMessage(Object.assign({ channel: 'abyss-editor', protocol: 1, session: session, action: action }, data), origin);
  }
  function queueSync() {
    if (!store) return;
    ackRevision = -1; $('bridge-status').textContent = '等待同步'; $('bridge-status').classList.remove('error');
    clearTimeout(timer); timer = setTimeout(flushSync, 120);
  }
  function flushSync() {
    clearTimeout(timer); timer = null;
    if (!connected || !store) return;
    pending = ++sequence; $('bridge-status').textContent = '同步中…';
    send('apply', { sequence: pending, revision: store.revision, project: store.project, sceneId: sceneId, play: playing });
  }
  function waitForSync() {
    syncError = null; flushSync();
    return new Promise(function (resolve, reject) {
      var start = Date.now();
      var interval = setInterval(function () {
        if (syncError) { clearInterval(interval); reject(new Error(syncError)); }
        else if (ackRevision === store.revision && ackScene === sceneId) { clearInterval(interval); resolve(); }
        else if (Date.now() - start > 8000) { clearInterval(interval); reject(new Error('运行时确认超时，请刷新页面检查诊断')); }
      }, 40);
    });
  }
  async function syncedOperation(fn) {
    if (!store || playing || busy) return;
    busy = true; render();
    try { await waitForSync(); fn(); } catch (e) { error(e.message); }
    finally { busy = false; render(); }
  }
  function snapshot() { return { savedAt: Date.now(), project: store.project }; }
  function download(data, filename) {
    var url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    var link = document.createElement('a'); link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function loadSaved() {
    var entries = [];
    [M.DRAFT_KEY, M.DRAFT_KEY + '.autosave'].forEach(function (key) {
      try { var raw = localStorage.getItem(key); if (raw) { var saved = JSON.parse(raw); M.validate(saved.project); entries.push(saved); } } catch (e) { error('草稿不可读：' + e.message); }
    });
    return entries.sort(function (a, b) { return b.savedAt - a.savedAt; })[0];
  }
  function replaceProject(candidate) {
    M.validate(candidate);
    var changed = edit(function (project) { Object.keys(project).forEach(function (key) { delete project[key]; }); Object.assign(project, M.clone(candidate)); });
    if (changed) { sceneId = candidate.entry; selectedId = null; render(); viewport.fit(); queueSync(); }
  }
  function createScene() {
    if (!store || playing || busy) return;
    var id = 'scene.' + Date.now().toString(36), nodes = [];
    ['spawn', 'exit', 'entry'].forEach(function (role) { var n = { id: M.uid(), type: 'anchor', name: { spawn: '玩家出生点', exit: '场景出口', entry: '入场位置' }[role], parentId: null, anchorId: null, enabled: true, locked: false, x: role === 'exit' ? 592 : 144, y: 208, width: 32, height: 32, rotation: 0, layer: 0, data: { role: role }, source: {}, components: {} }; nodes.push(n); });
    var tiles = ['########################']; for (var y = 0; y < 12; y++) tiles.push('#AAAAAAAAAAAAAAAAAAAAAA#'); tiles.push('########################');
    if (edit(function (project) { project.scenes.push({ id: id, name: '新建场景 ' + (project.scenes.length + 1), base: { tiles: tiles, rooms: { A: '主房间' }, seed: 42, light: 1 }, nodes: nodes }); })) { sceneId = id; selectedId = null; render(); viewport.fit(); queueSync(); }
  }
  window.addEventListener('message', function (event) {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    var data = event.data;
    if (!data || data.channel !== 'abyss-editor' || data.protocol !== 1 || data.session !== session) return;
    if (data.type === 'ready' && !store) {
      try {
        originalProject = M.fromCatalog(data.catalog); store = new M.Store(originalProject); savedJSON = JSON.stringify(originalProject);
        var saved = loadSaved(); if (saved) { store = new M.Store(saved.project); savedJSON = JSON.stringify(saved.project); log('已恢复最近的本地草稿'); }
        sceneId = store.project.entry; connected = true; $('loading').hidden = true; render(); viewport.fit(); queueSync(); log('已载入 ' + store.project.scenes.length + ' 个真实游戏场景');
      } catch (e) { error(e.message); $('loading').textContent = '工程初始化失败：' + e.message; }
    }
    if (data.type === 'ack' && data.sequence === pending) {
      ackRevision = data.revision; ackScene = data.sceneId; syncError = null;
      $('bridge-status').textContent = '已同步 · r' + ackRevision; $('bridge-status').classList.remove('error');
      if (store && data.revision === store.revision && !playing) {
        try { localStorage.setItem(M.DRAFT_KEY + '.autosave', JSON.stringify(snapshot())); } catch (e) { if (!storageWarning) { error('自动备份失败，请导出工程：' + e.message); storageWarning = true; } }
      }
    }
    if (data.type === 'error' && (data.sequence === pending || data.sequence < 0)) {
      syncError = data.message; $('bridge-status').textContent = '同步失败'; $('bridge-status').classList.add('error'); error('运行时拒绝工程：' + data.message);
      if (playing) { playing = false; render(); }
    }
  });
  document.querySelectorAll('[data-view]').forEach(function (b) { b.addEventListener('click', function () { setView(b.dataset.view); }); });
  document.querySelectorAll('[data-bottom]').forEach(function (b) { b.addEventListener('click', function () { document.querySelectorAll('[data-bottom]').forEach(function (x) { x.classList.toggle('active', x === b); }); $('asset-list').hidden = b.dataset.bottom !== 'assets'; $('log').hidden = b.dataset.bottom !== 'log'; }); });
  $('scene-select').addEventListener('change', function () { viewport.cancel(); sceneId = this.value; selectedId = null; render(); viewport.fit(); queueSync(); });
  $('project-name').addEventListener('change', function () { var value = this.value; edit(function (project) { project.name = value; }); });
  $('search').addEventListener('input', renderTree);
  $('fit').addEventListener('click', function () { viewport.fit(); }); $('grid').addEventListener('change', viewport.draw);
  $('add-group').addEventListener('click', function () { add('group'); }); $('new-scene').addEventListener('click', createScene);
  $('duplicate').addEventListener('click', duplicate); $('delete').addEventListener('click', removeSelected);
  function history(action) { if (!store || playing || busy) return; viewport.cancel(); if (store[action]()) { if (!scene()) sceneId = store.project.entry; syncError = null; render(); queueSync(); } }
  $('undo').addEventListener('click', function () { history('undo'); }); $('redo').addEventListener('click', function () { history('redo'); });
  $('play').addEventListener('click', function () { if (!store || busy) return; playing = !playing; if (playing) view = 'game'; render(); flushSync(); if (playing) frame.focus(); });
  $('save').addEventListener('click', function () { syncedOperation(function () { localStorage.setItem(M.DRAFT_KEY, JSON.stringify(snapshot())); savedJSON = JSON.stringify(store.project); log('草稿已保存到当前浏览器'); }); });
  $('export').addEventListener('click', function () { syncedOperation(function () { download(store.project, 'abyss-project.json'); log('已导出可编辑工程'); }); });
  $('export-runtime').addEventListener('click', function () { syncedOperation(function () { download(M.bundle(store.project), 'abyss-runtime.json'); log('已导出运行包，可导入编辑器后发布'); }); });
  $('publish').addEventListener('click', function () { syncedOperation(function () { localStorage.setItem(M.PUBLISHED_KEY, JSON.stringify(M.bundle(store.project))); log('工程已同步；打开已同步游戏可运行发布版本'); }); });
  $('open-game').addEventListener('click', function () { window.open('index.html?edited=1', '_blank', 'noopener'); });
  $('restore').addEventListener('click', function () { var saved = loadSaved(); if (saved && confirm('恢复最近草稿？当前修改可通过撤销找回。')) replaceProject(saved.project); else if (!saved) log('当前浏览器尚无草稿'); });
  $('import').addEventListener('click', function () { $('import-file').click(); });
  $('import-file').addEventListener('change', async function () {
    var file = this.files[0]; this.value = ''; if (!file) return;
    try {
      if (file.size > 4 * 1024 * 1024) throw new Error('工程文件不能超过 4 MB');
      var raw = JSON.parse(await file.text());
      if (raw.format === 'abyss-runtime') { if (raw.version !== 1) throw new Error('不支持的运行包版本'); raw = raw.project; }
      var project = M.validate(raw); if (confirm('加载此工程？当前修改可通过撤销找回。')) { replaceProject(project); log('已导入：' + project.name); }
    } catch (e) { error('导入失败：' + e.message); }
  });
  $('help').addEventListener('click', function () { $('help-dialog').showModal(); }); $('close-help').addEventListener('click', function () { $('help-dialog').close(); });
  document.addEventListener('keydown', function (e) {
    if ($('help-dialog').open) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); document.activeElement.blur(); $('save').click(); return; }
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.target.isContentEditable) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); history(e.shiftKey ? 'redo' : 'undo'); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelected(); }
    else if (e.key.toLowerCase() === 'f') { e.preventDefault(); viewport.fit(true); }
    else if (e.key === 'Escape') { viewport.cancel(); select(null); }
    else if (store && selectedId && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      var n = M.byId(scene(), selectedId); if (!n || n.locked || playing || busy) return; e.preventDefault();
      var step = e.shiftKey ? 10 : 1;
      changeNode(n.id, { x: n.x + (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0), y: n.y + (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0) });
    }
  });
  window.addEventListener('beforeunload', function (event) { if (store && JSON.stringify(store.project) !== savedJSON) { event.preventDefault(); event.returnValue = ''; } });
  var assets = [
    { type: 'prop', kind: 'chest', label: '道具箱 · A–E', icon: '▣' },
    { type: 'prop', kind: 'crate', label: '木箱', icon: '◇' }, { type: 'prop', kind: 'desk', label: '书桌', icon: '▱' },
    { type: 'prop', kind: 'shelf', label: '书架', icon: '▥' }, { type: 'prop', kind: 'lamp', label: '壁灯', icon: '◉' },
    { type: 'prop', kind: 'urn', label: '陶罐', icon: '◒' }, { type: 'prop', kind: 'planter', label: '盆栽', icon: '♣' },
    { type: 'prop', kind: 'sack', label: '麻袋', icon: '◍' }, { type: 'prop', kind: 'books', label: '旧书堆', icon: '▤' },
    { type: 'prop', kind: 'rug', label: '旧地毯', icon: '▱' }, { type: 'prop', kind: 'banner', label: '挂毯', icon: '⚑' },
    { type: 'prop', kind: 'tree', label: '老树', icon: '♠' }, { type: 'prop', kind: 'bush', label: '灌木', icon: '♣' },
    { type: 'prop', kind: 'well', label: '石井', icon: '◎' }, { type: 'prop', kind: 'bench', label: '长椅', icon: '▱' },
    { type: 'prop', kind: 'house', label: '瓦顶民居', icon: '⌂' },
    { type: 'spawn', label: '敌人', icon: '◈' }, { type: 'marker', label: '标记点', icon: '⌖' },
    { type: 'ui', kind: 'panel', label: 'UI 面板', icon: '▣' }, { type: 'ui', kind: 'text', label: 'UI 文本', icon: 'T' },
    { type: 'ui', kind: 'button', label: 'UI 按钮', icon: '▭' }
  ];
  assets.forEach(function (asset) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'asset-card ' + asset.type; b.draggable = true;
    var art = document.createElement('span'); art.className = 'asset-art'; art.textContent = asset.icon;
    var name = document.createElement('span'); name.textContent = asset.label; var type = document.createElement('small'); type.textContent = asset.type.toUpperCase(); b.append(art, name, type);
    b.addEventListener('click', function () { add(asset.type, asset.kind); }); b.addEventListener('dragstart', function (event) { event.dataTransfer.setData('application/x-abyss-asset', JSON.stringify(asset)); }); $('asset-list').appendChild(b);
  });
  function hello() { if (origin !== 'null') send('hello'); }
  frame.addEventListener('load', function () { if (store) { connected = true; ackRevision = -1; hello(); flushSync(); } else hello(); });
  var handshake = setInterval(function () { if (connected) clearInterval(handshake); else hello(); }, 700); hello();
  setTimeout(function () { if (!store) { $('loading').textContent = origin === 'null' ? '请通过同源 HTTP 服务打开 editor.html，不支持 file://。' : '运行时连接超时，请查看诊断或游戏错误面板后刷新。'; error('未能连接游戏运行时'); } }, 15000);
  window.AbyssEditor = { getProject: function () { return store && M.clone(store.project); }, getState: function () { return M.clone(state()); }, select: select, add: add,
    changeNode: changeNode, reparent: reparent, component: component, undo: function () { history('undo'); }, redo: function () { history('redo'); },
    waitForSync: waitForSync, importProject: replaceProject, resetToOriginal: function () { if (originalProject) replaceProject(originalProject); } };
})();
