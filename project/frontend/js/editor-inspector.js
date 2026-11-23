(function (window) {
  'use strict';
  var M = window.AbyssEditorModel;
  var labels = { prop: '场景道具', spawn: '敌人出生点', marker: '剧情标记', anchor: '场景锚点', group: '对象分组', ui: '界面对象' };
  window.AbyssInspector = function (api) {
    var host = document.getElementById('inspector');
    function el(tag, className, text) { var e = document.createElement(tag); if (className) e.className = className; if (text !== undefined) e.textContent = text; return e; }
    function section(title, remove) {
      var s = el('section', 'inspector-section'), head = el('div', 'section-title'), fields = el('div', 'fields');
      head.appendChild(el('h3', '', title));
      if (remove) { var b = el('button', '', '移除'); b.type = 'button'; b.addEventListener('click', remove); head.appendChild(b); }
      s.appendChild(head); s.appendChild(fields); host.appendChild(s); return fields;
    }
    function field(container, title, value, type, change, options) {
      options = options || {};
      var label = el('label', 'property' + (options.full ? ' full' : '') + (type === 'checkbox' ? ' check' : ''));
      var input;
      if (type === 'select') {
        input = el('select'); (options.choices || []).forEach(function (choice) { var o = el('option', '', choice.label === undefined ? choice : choice.label); o.value = choice.value === undefined ? choice : choice.value; input.appendChild(o); });
      } else if (type === 'textarea') input = el('textarea');
      else { input = el('input'); input.type = type; }
      if (type === 'checkbox') input.checked = !!value;
      else input.value = value === undefined || value === null ? '' : value;
      if (type === 'number') { input.step = options.step || 'any'; if (options.min !== undefined) input.min = options.min; if (options.max !== undefined) input.max = options.max; }
      if (type === 'text' || type === 'textarea') input.maxLength = options.maxLength || 2000;
      input.disabled = api.state().playing || !!options.disabled; input.setAttribute('aria-label', title);
      input.addEventListener('change', function () {
        var next = type === 'checkbox' ? input.checked : type === 'number' ? Number(input.value) : input.value;
        if (type === 'number' && input.value.trim() === '') { api.error(title + ' 不能为空'); render(); return; }
        change(next);
      });
      if (type === 'checkbox') { label.appendChild(input); label.appendChild(el('span', '', title)); }
      else { label.appendChild(el('span', '', title)); label.appendChild(input); }
      container.appendChild(label); return input;
    }
    function render() {
      var state = api.state(), scene = state.scene, n = scene && M.byId(scene, state.selected);
      host.replaceChildren(); if (!scene) return;
      if (!n) {
        var header = el('div', 'inspector-title'); header.appendChild(el('strong', '', '场景设置')); host.appendChild(header);
        var sf = section('场景');
        field(sf, '名称', scene.name, 'text', function (v) { api.changeScene('name', v); }, { full: true, maxLength: 120 });
        field(sf, '环境光', scene.base.light === undefined || scene.base.light === null ? 1 : scene.base.light, 'number', function (v) { api.changeScene('light', v); }, { min: 0, max: 2, step: .05 });
        field(sf, '室外天光', !!scene.base.outdoors, 'checkbox', function (v) { api.changeScene('outdoors', v); });
        field(sf, '天气', scene.base.weather || '', 'select', function (v) { api.changeScene('weather', v || null); },
          { choices: [{ value: '', label: '无' }, { value: 'after-rain', label: '雨后微风（室外）' }] });
        field(sf, '清场后开启出口', !!scene.base.gate, 'checkbox', function (v) { api.changeScene('gate', v); });
        field(sf, '下一场景', scene.base.next || '', 'select', function (v) { api.changeScene('next', v || null); }, { full: true, choices: [{ value: '', label: '无 / 章节终点' }].concat(state.project.scenes.map(function (s) { return { value: s.id, label: s.name }; })) });
        field(sf, '作为工程入口', state.project.entry === scene.id, 'checkbox', function (v) { if (v) api.changeScene('entry', scene.id); else render(); });
        var note = el('p', 'field-note', '点击空白处返回场景设置。地图尺寸由现有 tiles 决定；对象、标记和界面在同一工程内保存。'); sf.appendChild(note); return;
      }
      var head = el('div', 'inspector-title');
      head.appendChild(el('span', 'node-icon ' + n.type, { prop: '◇', spawn: '◈', marker: '⌖', anchor: '⌖', group: '▱', ui: '▣' }[n.type]));
      var name = el('div'); name.appendChild(el('strong', '', n.name)); name.appendChild(el('small', '', labels[n.type])); head.appendChild(name); host.appendChild(head);
      function update(path, value) { api.changeNode(n.id, path, value); }
      var basics = section('对象');
      field(basics, '名称', n.name, 'text', function (v) { update('name', v); }, { full: true, maxLength: 120 });
      if (!['anchor', 'marker'].includes(n.type)) field(basics, '启用对象', n.enabled, 'checkbox', function (v) { update('enabled', v); });
      field(basics, '锁定布局', n.locked, 'checkbox', function (v) { update('locked', v); });
      if (n.type === 'marker') field(basics, '剧情绑定键（保持不变）', n.data.key, 'text', function () {}, { full: true, disabled: true });
      if (n.type === 'ui' && n.data.kind === 'builtin') field(basics, '运行时绑定', n.data.target, 'text', function () {}, { full: true, disabled: true });
      var transform = section(n.anchorId ? '变换 · 相对标记偏移' : '变换 · 像素');
      field(transform, 'X', n.x, 'number', function (v) { update('x', v); }, { disabled: n.locked });
      field(transform, 'Y', n.y, 'number', function (v) { update('y', v); }, { disabled: n.locked });
      if (['prop', 'ui'].includes(n.type)) {
        field(transform, '宽度 W', n.width, 'number', function (v) { update('width', v); }, { min: 1, max: 4096, disabled: n.locked });
        field(transform, '高度 H', n.height, 'number', function (v) { update('height', v); }, { min: 1, max: 4096, disabled: n.locked });
        field(transform, '旋转 °', n.rotation, 'number', function (v) { update('rotation', v); }, { disabled: n.locked });
        field(transform, n.type === 'ui' ? '叠放层级' : '数据排序层级', n.layer, 'number', function (v) { update('layer', v); }, { min: -1000, max: 1000, step: 1 });
      }
      field(transform, '父级分组', n.parentId || '', 'select', function (v) { api.reparent(n.id, v || null); }, { full: true, disabled: !!n.anchorId || n.locked, choices: [{ value: '', label: '场景根节点' }].concat(scene.nodes.filter(function (p) { return p.type === 'group' && p.id !== n.id; }).map(function (p) { return { value: p.id, label: p.name }; })) });
      if (n.anchorId) { var anchor = M.byId(scene, n.anchorId); transform.appendChild(el('p', 'field-note', '绑定标记：' + anchor.name + '。移动标记将同步移动本对象。')); }
      Object.keys(n.components).forEach(function (type) {
        var c = n.components[type], spec = M.COMPONENTS[type];
        var f = section(spec.label, state.playing ? null : function () { api.component(n.id, type, false); });
        function cf(label, key, inputType, options) { field(f, label, c[key], inputType, function (v) { update('components.' + type + '.' + key, v); }, options); }
        if (type === 'Appearance') {
          cf('道具类型', 'kind', 'select', { full: true, choices: M.KINDS });
          if (c.kind === 'chest') {
            field(f, '箱子款式', c.chestStyle || 'oak', 'select', function (v) { update('components.Appearance.chestStyle', v); }, { full: true, choices: M.CHEST_STYLES });
            cf('取空条件（剧情变量）', 'emptyIf', 'text', { full: true });
            field(f, '3D 高度（0 为自动）', c.height || 0, 'number', function (v) { update('components.Appearance.height', v); }, { min: 0, max: 512 });
            f.appendChild(el('p', 'field-note', 'A–E 使用各自材质。取空条件成立时开启箱盖；道具奖励由剧情设置。'));
          } else {
            cf('颜色覆盖（留空为原生）', 'color', 'text', { full: true, maxLength: 7 });
            cf('3D 高度（可选）', 'height', 'number', { min: 0, max: 512 });
          }
        }
        if (type === 'Collision') { cf('启用碰撞', 'solid', 'checkbox'); cf('收缩边距', 'pad', 'number', { min: 0, max: 16 }); cf('生效条件', 'condition', 'text', { full: true }); }
        if (type === 'PointLight') cf('启用发光', 'enabled', 'checkbox');
        if (type === 'Spawn') { cf('敌人类型', 'kind', 'select', { full: true, choices: M.ENEMIES }); cf('生成条件', 'condition', 'text', { full: true }); }
        if (type === 'UIStyle') { cf('背景', 'background', 'color'); cf('文字颜色', 'color', 'color'); cf('字号', 'fontSize', 'number', { min: 8, max: 96 }); cf('透明度', 'opacity', 'number', { min: 0, max: 1, step: .05 }); cf('圆角', 'borderRadius', 'number', { min: 0, max: 200 }); }
        if (type === 'Text') cf('文本内容', 'text', 'textarea', { full: true });
        if (type === 'Action') cf('点击时提示', 'message', 'textarea', { full: true });
      });
      var available = Object.keys(M.COMPONENTS).filter(function (type) { return !n.components[type] && M.COMPONENTS[type].types.includes(n.type) && (type !== 'Action' || n.data.kind === 'button') && (type !== 'Text' || n.data.kind !== 'builtin'); });
      if (available.length) {
        var add = el('div', 'component-add'), select = el('select'); select.setAttribute('aria-label', '可添加组件');
        available.forEach(function (type) { var option = el('option', '', M.COMPONENTS[type].label); option.value = type; select.appendChild(option); });
        var button = el('button', '', '＋ 添加'); button.type = 'button'; button.disabled = state.playing;
        button.addEventListener('click', function () { api.component(n.id, select.value, true); }); add.appendChild(select); add.appendChild(button); host.appendChild(add);
      }
    }
    return { render: render };
  };
})(window);
