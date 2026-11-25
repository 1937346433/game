(function (root) {
  'use strict';
  var TYPES = ['group', 'prop', 'spawn', 'marker', 'anchor', 'ui'];
  var KINDS = ['crate', 'chest', 'barrel', 'desk', 'shelf', 'lamp', 'pillar', 'rubble', 'blood', 'door', 'stele', 'altar', 'sigil', 'urn', 'planter', 'sack', 'books', 'rug', 'banner', 'tree', 'bush', 'well', 'bench', 'house'];
  var CHEST_STYLES = [
    { value: 'oak', label: 'A · 旧橡木补给箱' }, { value: 'velvet', label: 'B · 绯绒贵族宝匣' },
    { value: 'verdigris', label: 'C · 苔铜炼金匣' }, { value: 'moonstone', label: 'D · 月纹石质遗匣' },
    { value: 'cinder', label: 'E · 灰烬封印铁箱' }
  ];
  var ENEMIES = ['slime', 'crawler', 'shooter'];
  var COMPONENTS = {
    Appearance: { label: '外观', types: ['prop'], defaults: { kind: 'crate', color: '#897154', height: 24 } },
    Collision: { label: '碰撞体', types: ['prop'], defaults: { solid: true, pad: 1.5, condition: '' } },
    PointLight: { label: '自发光', types: ['prop'], defaults: { enabled: true } },
    Spawn: { label: '敌人生成', types: ['spawn'], defaults: { kind: 'slime', condition: '' } },
    UIStyle: { label: '界面样式', types: ['ui'], defaults: { background: '#182438', color: '#e2e8f0', fontSize: 14, opacity: 1, borderRadius: 8 } },
    Text: { label: '文本', types: ['ui'], defaults: { text: '新的文本' } },
    Action: { label: '点击提示', types: ['ui'], defaults: { message: '已触发按钮' } }
  };
  var DRAFT_KEY = 'abyss-editor-draft-v1';
  var PUBLISHED_KEY = 'abyss-editor-published-v1';
  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function assert(test, message) { if (!test) throw new Error(message); }
  function uid() { return 'node-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }
  function node(type, name, x, y) {
    return { id: uid(), type: type, name: name, parentId: null, anchorId: null, enabled: true, locked: false,
      x: x, y: y, width: type === 'ui' ? 180 : 32, height: type === 'ui' ? 48 : 32,
      rotation: 0, layer: 0, data: {}, source: {}, components: {} };
  }
  function byId(scene, id) { return scene.nodes.find(function (n) { return n.id === id; }); }
  function point(scene, n, seen) {
    seen = seen || new Set();
    assert(n && !seen.has(n.id), '对象层级或锚点存在循环');
    seen.add(n.id);
    var parent = n.anchorId ? byId(scene, n.anchorId) : byId(scene, n.parentId);
    var p = parent ? point(scene, parent, seen) : { x: 0, y: 0 };
    return { x: n.x + p.x, y: n.y + p.y };
  }
  function active(scene, n) { return n.enabled && (!n.parentId || active(scene, byId(scene, n.parentId))); }
  function fromCatalog(catalog) {
    var project = { schemaVersion: 1, name: '深渊回响 · 场景工程', entry: catalog.entry, scenes: [] };
    catalog.scenes.forEach(function (item) {
      var base = clone(item.source), parsed = item.parsed;
      var scene = { id: item.id, name: base.name || item.id, base: base, nodes: [] };
      var markerIds = {};
      Object.keys(parsed.markers).forEach(function (key) {
        var p = parsed.markers[key], n = node('marker', key, p.x, p.y);
        n.data.key = key; n.data.persistent = true; markerIds[key] = n.id; scene.nodes.push(n);
      });
      ['spawn', 'exit', 'entry'].forEach(function (role) {
        var p = parsed[role === 'exit' ? 'portal' : role === 'entry' ? 'enter' : 'spawn'];
        var n = node('anchor', { spawn: '玩家出生点', exit: '场景出口', entry: '入场位置' }[role], p.x, p.y);
        n.data.role = role;
        var at = base[role];
        var mk = typeof at === 'string' ? at.replace(/^marker:/, '') : (role === 'spawn' || role === 'entry' ? '出生点' : '出口');
        if (markerIds[mk]) { n.anchorId = markerIds[mk]; var m = byId(scene, n.anchorId); n.x -= m.x; n.y -= m.y; }
        scene.nodes.push(n);
      });
      ['props', 'spawns'].forEach(function (list) {
        (base[list] || []).forEach(function (raw, i) {
          var p = parsed[list][i];
          if (!p) return;
          var n = node(list === 'props' ? 'prop' : 'spawn', raw.label || raw.kind + ' ' + (i + 1), p.x, p.y);
          n.source = clone(raw);
          n.width = (p.tw || 1) * 32; n.height = (p.th || 1) * 32; n.rotation = (p.rot || 0) * 180 / Math.PI;
          if (typeof raw.at === 'string' && markerIds[raw.at.replace(/^marker:/, '')]) {
            n.anchorId = markerIds[raw.at.replace(/^marker:/, '')];
            var a = byId(scene, n.anchorId); n.x -= a.x; n.y -= a.y;
          }
          if (n.type === 'prop') {
            n.components.Appearance = { kind: raw.kind || 'crate', color: raw.color || '', height: raw.h === undefined ? 24 : raw.h };
            if (raw.h == null) delete n.components.Appearance.height;
            if (raw.kind === 'chest') {
              n.components.Appearance.chestStyle = raw.chestStyle || 'oak';
              n.components.Appearance.emptyIf = raw.emptyIf || '';
            }
            if (raw.solid !== false) n.components.Collision = { solid: true, pad: raw.pad === undefined ? 1.5 : raw.pad, condition: raw.solidIf || '' };
            if (raw.lit === true || raw.litIf) n.components.PointLight = { enabled: raw.lit === true, condition: raw.litIf || '' };
          } else n.components.Spawn = { kind: raw.kind || 'slime', condition: raw.cond || '' };
          scene.nodes.push(n);
        });
      });
      (catalog.ui || []).forEach(function (ui) {
        var n = node('ui', ui.name, ui.x, ui.y);
        n.width = ui.width; n.height = ui.height; n.data = { kind: 'builtin', target: ui.target };
        scene.nodes.push(n);
      });
      base.props = []; base.spawns = []; base.markers = {};
      project.scenes.push(scene);
    });
    if (Array.isArray(catalog.menu) && catalog.menu.length) {
      project.menu = { nodes: catalog.menu.map(function (item) {
        var n = node('ui', item.name, item.x, item.y);
        n.width = item.width; n.height = item.height;
        n.data = { kind: 'builtin', target: item.target };
        n.components.Text = { text: item.text || item.name };
        if (item.style) n.components.UIStyle = clone(item.style);
        return n;
      }) };
    }
    if (!project.entry && project.scenes.length) project.entry = project.scenes[0].id;
    return validate(project);
  }
  function safeTree(value, depth) {
    assert(depth < 40, '工程嵌套过深');
    if (typeof value === 'number') assert(Number.isFinite(value), '工程包含无效数值');
    if (!value || typeof value !== 'object') return;
    Object.keys(value).forEach(function (k) {
      assert(!['__proto__', 'prototype', 'constructor'].includes(k), '不安全的工程字段');
      safeTree(value[k], depth + 1);
    });
  }
  function number(v, min, max, name) { assert(typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max, name + ' 超出范围 ' + min + '…' + max); }
  function text(v, max, name) { assert(typeof v === 'string' && v.length <= max, name + ' 格式无效'); }
  function validate(project) {
    safeTree(project, 0);
    assert(project && project.schemaVersion === 1, '仅支持 schemaVersion = 1 的工程');
    text(project.name, 120, '工程名');
    assert(Array.isArray(project.scenes) && project.scenes.length > 0 && project.scenes.length <= 32, '场景数量必须为 1…32');
    var ids = new Set();
    project.scenes.forEach(function (s) {
      text(s.id, 100, '场景 ID'); assert(s.id && !ids.has(s.id) && !(s.id in Object.prototype), '场景 ID 重复、保留或为空'); ids.add(s.id);
      text(s.name, 120, '场景名称');
      assert(s.base && Array.isArray(s.base.tiles) && s.base.tiles.length >= 3 && s.base.tiles.length <= 128, '地图必须包含 3…128 行 tiles');
      var width = s.base.tiles[0].length;
      assert(width >= 3 && width <= 128 && s.base.tiles.every(function (r) { return typeof r === 'string' && r.length === width; }), '地图各行必须等宽且不超过 128 格');
      assert(Array.isArray(s.nodes) && s.nodes.length <= 2000, '每个场景最多 2000 个对象');
      var ns = new Set(), keys = new Set(), roles = new Set(), targets = new Set();
      s.nodes.forEach(function (n) {
        text(n.id, 120, '对象 ID'); assert(n.id && !ns.has(n.id) && !(n.id in Object.prototype), '对象 ID 重复、保留或为空'); ns.add(n.id);
        assert(TYPES.includes(n.type), '未知对象类型'); text(n.name, 120, '对象名称');
        assert(typeof n.enabled === 'boolean' && typeof n.locked === 'boolean', '对象状态无效');
        ['x', 'y'].forEach(function (k) { number(n[k], -20000, 20000, k); });
        ['width', 'height'].forEach(function (k) { number(n[k], 1, 4096, k); });
        number(n.rotation, -3600, 3600, '旋转'); number(n.layer, -1000, 1000, '层级');
        assert(Number.isInteger(n.layer), '层级必须为整数');
        assert(n.parentId === null || (typeof n.parentId === 'string' && n.parentId.length > 0), '父级 ID 无效');
        assert(n.anchorId === null || (typeof n.anchorId === 'string' && n.anchorId.length > 0), '绑定 ID 无效');
        assert(n.data && typeof n.data === 'object' && !Array.isArray(n.data) && n.source && typeof n.source === 'object' && !Array.isArray(n.source) && n.components && typeof n.components === 'object' && !Array.isArray(n.components), '对象结构不完整');
        if (n.type === 'marker') { text(n.data.key, 100, '标记键'); assert(n.data.key && !keys.has(n.data.key) && !(n.data.key in Object.prototype), '标记键重复、保留或为空'); keys.add(n.data.key); }
        if (n.type === 'anchor') { assert(['spawn', 'exit', 'entry'].includes(n.data.role) && !roles.has(n.data.role), '特殊锚点重复或无效'); roles.add(n.data.role); }
        if (n.type === 'ui') {
          assert(['builtin', 'panel', 'text', 'button'].includes(n.data.kind), '界面对象类型无效');
          if (n.data.kind === 'builtin') {
            assert(['hud-health', 'hud-location', 'hud-hint'].includes(n.data.target) && !targets.has(n.data.target), 'HUD 绑定重复或无效'); targets.add(n.data.target);
          }
        }
        Object.keys(n.components).forEach(function (type) {
          var spec = COMPONENTS[type], c = n.components[type];
          assert(spec && spec.types.includes(n.type) && c && typeof c === 'object', '组件与对象类型不匹配：' + type);
          if (type === 'Appearance') { assert(KINDS.includes(c.kind), '不支持的道具外观'); if (c.color) assert(/^#[\da-f]{6}$/i.test(c.color), '颜色必须为六位十六进制'); if (c.height !== undefined) number(c.height, 0, 512, '道具高度'); }
          if (type === 'Appearance' && c.kind === 'chest') {
            assert(!c.chestStyle || CHEST_STYLES.some(function (s) { return s.value === c.chestStyle; }), '不支持的箱子款式');
            if (c.emptyIf !== undefined) text(c.emptyIf, 2000, '取空条件');
          }
          if (type === 'Collision') { assert(typeof c.solid === 'boolean', '碰撞开关无效'); number(c.pad, 0, 16, '碰撞收缩'); }
          if (type === 'PointLight') assert(typeof c.enabled === 'boolean', '发光开关无效');
          if (type === 'Spawn') assert(ENEMIES.includes(c.kind), '不支持的敌人类型');
          if (type === 'Text') { assert(n.data.kind !== 'builtin' || ['menu-story', 'btn-start', 'btn-settings'].includes(n.data.target), '原生 HUD 文本由游戏数据绑定，请使用自定义文本对象'); text(c.text, 2000, '文本'); }
          if (type === 'Action') { assert(n.data.kind === 'button', '点击提示只适用于按钮'); text(c.message, 200, '提示信息'); }
          if (type === 'UIStyle') {
            assert(/^#[\da-f]{6}$/i.test(c.background) && /^#[\da-f]{6}$/i.test(c.color), '界面颜色无效');
            number(c.fontSize, 8, 96, '字号'); number(c.opacity, 0, 1, '透明度'); number(c.borderRadius, 0, 200, '圆角');
          }
        });
      });
      s.nodes.forEach(function (n) {
        if (n.parentId) { var p = byId(s, n.parentId); assert(p && p.type === 'group', '父对象必须为分组'); }
        if (n.anchorId) { var a = byId(s, n.anchorId); assert(a && a.type === 'marker' && n.type !== 'marker' && !n.parentId, '锚点绑定无效'); }
        point(s, n);
      });
      assert(roles.size === 3, '必须保留出生、出口和入场位置');
    });
    if (project.menu !== undefined) {
      assert(project.menu && typeof project.menu === 'object' && !Array.isArray(project.menu) && Array.isArray(project.menu.nodes) && project.menu.nodes.length <= 3, '主菜单结构无效');
      var menuIds = new Set(), menuTargets = new Set();
      project.menu.nodes.forEach(function (n) {
        text(n.id, 120, '菜单对象 ID'); assert(n.id && !menuIds.has(n.id) && !(n.id in Object.prototype), '菜单对象 ID 重复、保留或为空'); menuIds.add(n.id);
        assert(n.type === 'ui', '主菜单只允许界面对象'); text(n.name, 120, '菜单对象名称');
        assert(typeof n.enabled === 'boolean' && typeof n.locked === 'boolean', '菜单对象状态无效');
        ['x', 'y'].forEach(function (k) { number(n[k], -20000, 20000, k); });
        ['width', 'height'].forEach(function (k) { number(n[k], 1, 4096, k); });
        number(n.rotation, -3600, 3600, '旋转'); number(n.layer, -1000, 1000, '层级'); assert(Number.isInteger(n.layer), '层级必须为整数');
        assert(n.parentId === null && n.anchorId === null, '主菜单对象不能有父级或锚点');
        assert(n.data && n.data.kind === 'builtin' && ['btn-story', 'btn-start', 'btn-settings'].includes(n.data.target) && !menuTargets.has(n.data.target), '主菜单按钮绑定无效或重复');
        menuTargets.add(n.data.target);
        assert(n.source && typeof n.source === 'object' && !Array.isArray(n.source) && n.components && typeof n.components === 'object' && !Array.isArray(n.components), '菜单对象结构不完整');
        assert(n.components.Text && typeof n.components.Text === 'object' && !Array.isArray(n.components.Text), '菜单按钮必须有文本组件');
        text(n.components.Text.text, 2000, '文本');
        Object.keys(n.components).forEach(function (type) {
          var c = n.components[type]; assert(['Text', 'UIStyle'].includes(type) && c && typeof c === 'object' && !Array.isArray(c), '菜单组件无效：' + type);
          if (type === 'UIStyle') {
            assert(/^#[\da-f]{6}$/i.test(c.background) && /^#[\da-f]{6}$/i.test(c.color), '界面颜色无效');
            number(c.fontSize, 8, 96, '字号'); number(c.opacity, 0, 1, '透明度'); number(c.borderRadius, 0, 200, '圆角');
          }
        });
      });
    }
    assert(ids.has(project.entry), '入口场景不存在');
    return project;
  }
  function compileScene(scene) {
    var map = clone(scene.base); map.name = scene.name; map.markers = {}; map.props = []; map.spawns = [];
    scene.nodes.slice().sort(function (a, b) { return a.layer - b.layer; }).forEach(function (n) {
      var p = point(scene, n);
      if (n.type === 'marker') map.markers[n.data.key] = p;
      if (n.type === 'anchor') map[n.data.role] = p;
      if (!active(scene, n)) return;
      var c = n.components, raw;
      if (n.type === 'prop') {
        raw = clone(n.source); raw.at = p; delete raw.dx; delete raw.dy;
        var appearance = c.Appearance || { kind: 'crate' };
        raw.kind = appearance.kind; raw.color = appearance.color || null; raw.h = appearance.height;
        if (raw.kind === 'chest') {
          raw.chestStyle = appearance.chestStyle || raw.chestStyle || 'oak';
          raw.emptyIf = appearance.emptyIf === undefined ? raw.emptyIf || null : appearance.emptyIf || null;
          raw.color = null;
        } else { delete raw.chestStyle; delete raw.emptyIf; delete raw.chestEmpty; delete raw.open; }
        raw.tw = n.width / 32; raw.th = n.height / 32; raw.rot = n.rotation * Math.PI / 180;
        raw.solid = !!(c.Collision && c.Collision.solid); raw.pad = c.Collision ? c.Collision.pad : 1.5;
        raw.solidIf = c.Collision ? c.Collision.condition || null : null;
        raw.lit = !!(c.PointLight && c.PointLight.enabled); raw.label = n.name;
        if (c.PointLight && c.PointLight.condition) raw.litIf = c.PointLight.condition;
        else delete raw.litIf;
        map.props.push(raw);
      }
      if (n.type === 'spawn') {
        raw = clone(n.source); raw.at = p; raw.kind = c.Spawn ? c.Spawn.kind : 'slime'; raw.cond = c.Spawn ? c.Spawn.condition || null : null;
        map.spawns.push(raw);
      }
    });
    return map;
  }
  function createNode(type, x, y, kind) {
    var n = node(type, { prop: '新道具', spawn: '敌人出生点', marker: '标记点', ui: '界面对象', group: '新分组' }[type] || type, x, y);
    if (type === 'prop') { n.components.Appearance = { kind: kind || 'crate', color: '', height: 24 }; n.components.Collision = clone(COMPONENTS.Collision.defaults); }
    if (type === 'prop' && kind === 'house') {
      n.name = '瓦顶民居'; n.width = 128; n.height = 96;
      delete n.components.Appearance.height; n.components.Collision.pad = 0;
    }
    if (type === 'prop' && kind === 'chest') {
      n.name = '道具箱'; delete n.components.Appearance.height;
      n.components.Appearance.chestStyle = 'oak'; n.components.Appearance.emptyIf = '';
    }
    if (type === 'prop' && ['urn', 'planter', 'sack', 'books', 'rug', 'banner'].includes(kind)) {
      delete n.components.Appearance.height;
      n.components.Collision.solid = !['books', 'rug', 'banner'].includes(kind);
      n.components.Collision.pad = kind === 'sack' ? 4.5 : 6;
    }
    if (type === 'prop' && ['tree', 'bush', 'well', 'bench'].includes(kind)) {
      delete n.components.Appearance.height;
      n.name = { tree: '老树', bush: '灌木', well: '石井', bench: '长椅' }[kind];
      n.width = kind === 'tree' ? 64 : kind === 'bench' ? 57.6 : kind === 'well' ? 48 : 38.4;
      n.height = kind === 'bench' ? 25.6 : n.width;
      n.components.Collision.pad = kind === 'tree' ? 16 : kind === 'bench' ? 3 : 4;
    }
    if (type === 'spawn') n.components.Spawn = clone(COMPONENTS.Spawn.defaults);
    if (type === 'marker') n.data.key = '标记-' + n.id.slice(-8);
    if (type === 'ui') { n.data.kind = kind || 'text'; n.width = 180; n.height = 48; n.components.UIStyle = clone(COMPONENTS.UIStyle.defaults); if (kind !== 'panel') n.components.Text = clone(COMPONENTS.Text.defaults); if (kind === 'button') n.components.Action = clone(COMPONENTS.Action.defaults); }
    return n;
  }
  function Store(project) { this.project = clone(validate(project)); this.undoStack = []; this.redoStack = []; this.revision = 0; }
  Store.prototype.commit = function (mutator) {
    var next = clone(this.project); mutator(next); validate(next);
    if (JSON.stringify(next) === JSON.stringify(this.project)) return false;
    this.undoStack.push(this.project); if (this.undoStack.length > 60) this.undoStack.shift();
    this.project = next; this.redoStack = []; this.revision++; return true;
  };
  Store.prototype.undo = function () { if (!this.undoStack.length) return false; this.redoStack.push(this.project); this.project = this.undoStack.pop(); this.revision++; return true; };
  Store.prototype.redo = function () { if (!this.redoStack.length) return false; this.undoStack.push(this.project); this.project = this.redoStack.pop(); this.revision++; return true; };
  function parse(json) { assert(json.length <= 4 * 1024 * 1024, '工程文件不能超过 4 MB'); return validate(JSON.parse(json)); }
  function bundle(project) { validate(project); return { format: 'abyss-runtime', version: 1, project: clone(project) }; }
  var api = { COMPONENTS: COMPONENTS, KINDS: KINDS, CHEST_STYLES: CHEST_STYLES, ENEMIES: ENEMIES, DRAFT_KEY: DRAFT_KEY, PUBLISHED_KEY: PUBLISHED_KEY,
    clone: clone, uid: uid, node: createNode, byId: byId, point: point, active: active, validate: validate, fromCatalog: fromCatalog,
    compileScene: compileScene, parse: parse, bundle: bundle, Store: Store };
  root.AbyssEditorModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window === 'undefined' ? globalThis : window);
