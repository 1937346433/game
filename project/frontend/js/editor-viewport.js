(function (window) {
  'use strict';
  var M = window.AbyssEditorModel;
  window.AbyssViewport = function (api) {
    var canvas = document.getElementById('scene-canvas'), host = document.getElementById('viewport');
    var ctx = canvas.getContext('2d'), overlay = document.getElementById('ui-overlay'), surface = document.getElementById('game-surface');
    var camera = { x: 0, y: 0, scale: 1 }, gesture = null, scratch = null, uiScale = 1;
    var colors = { prop: '#b79b6c', spawn: '#d88f97', marker: '#73bdb3', anchor: '#91d6a5', group: '#739ac6' };
    var chestColors = { oak: '#9a7049', velvet: '#863c45', verdigris: '#437f70', moonstone: '#b8bcb2', cinder: '#464d50' };
    function state() { var s = api.state(); return { scene: scratch || s.scene, selected: s.selected, view: s.view, playing: s.playing }; }
    function box() { return host.getBoundingClientRect(); }
    function toWorld(event) { var b = box(); return { x: (event.clientX - b.left - camera.x) / camera.scale, y: (event.clientY - b.top - camera.y) / camera.scale }; }
    function snap(value) { var n = Number(document.getElementById('snap-size').value); return document.getElementById('snap').checked ? Math.round(value / n) * n : Math.round(value); }
    function screenPoint(n, scene) { var p = M.point(scene, n); return { x: p.x * camera.scale + camera.x, y: p.y * camera.scale + camera.y }; }
    function draw() {
      var s = state(), bounds = box(), dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(bounds.width * dpr); canvas.height = Math.round(bounds.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = '#11161e'; ctx.fillRect(0, 0, bounds.width, bounds.height);
      uiScale = Math.max(.1, Math.min((bounds.width - 40) / 960, (bounds.height - 40) / 540));
      surface.style.transform = 'translate(-50%,-50%) scale(' + uiScale + ')';
      if (!s.scene) return;
      if (s.view !== 'scene') { renderUI(s); document.getElementById('zoom').textContent = Math.round(uiScale * 100) + '%'; return; }
      document.getElementById('zoom').textContent = Math.round(camera.scale * 100) + '%';
      ctx.save(); ctx.translate(camera.x, camera.y); ctx.scale(camera.scale, camera.scale);
      var rows = s.scene.base.tiles, grid = document.getElementById('grid').checked;
      rows.forEach(function (row, y) {
        for (var x = 0; x < row.length; x++) {
          var ch = row[x], custom = s.scene.base.legend && s.scene.base.legend[ch];
          ctx.fillStyle = ch === '#' || (custom && custom.wall) ? '#3b4655' : /[ _]/.test(ch) ? '#0d1117' : /[A-Z]/.test(ch) ? '#25343b' : '#202b34';
          if (s.scene.base.outdoors && custom && !custom.wall) {
            var groundColors = { grass: '#3d5138', soil: '#5a4f3e', puddle: '#46636b' };
            ctx.fillStyle = groundColors[custom.surface] || ctx.fillStyle;
          }
          ctx.fillRect(x * 32, y * 32, 32, 32);
          if (grid) { ctx.strokeStyle = '#53647730'; ctx.lineWidth = 1 / camera.scale; ctx.strokeRect(x * 32, y * 32, 32, 32); }
          if (/[A-Z]/.test(ch) && row.indexOf(ch) === x && (!rows[y - 1] || rows[y - 1].indexOf(ch) < 0)) {
            ctx.fillStyle = '#7f9ba6'; ctx.font = '12px Segoe UI'; ctx.fillText((s.scene.base.rooms || {})[ch] || ch, x * 32 + 5, y * 32 + 16);
          }
        }
      });
      s.scene.nodes.filter(function (n) { return n.type !== 'ui'; }).sort(function (a, b) { return a.layer - b.layer; }).forEach(function (n) {
        var p = M.point(s.scene, n), selected = n.id === s.selected;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(n.rotation * Math.PI / 180);
        ctx.globalAlpha = M.active(s.scene, n) ? 1 : .25;
        var appearance = n.components.Appearance;
        ctx.fillStyle = appearance && appearance.kind === 'chest' ? chestColors[appearance.chestStyle] || chestColors.oak : appearance && appearance.color || colors[n.type];
        ctx.strokeStyle = selected ? '#a2efca' : colors[n.type]; ctx.lineWidth = (selected ? 2 : 1) / camera.scale;
        if (n.type === 'prop') {
          ctx.fillRect(-n.width / 2, -n.height / 2, n.width, n.height); ctx.strokeStyle = '#e3d8be55'; ctx.strokeRect(-n.width / 2 + 3, -n.height / 2 + 3, Math.max(1, n.width - 6), Math.max(1, n.height - 6));
          if (n.components.PointLight && n.components.PointLight.enabled) { ctx.strokeStyle = '#e6c97688'; ctx.beginPath(); ctx.arc(0, 0, Math.max(n.width, n.height), 0, Math.PI * 2); ctx.stroke(); }
        } else {
          ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(9, 0); ctx.lineTo(0, 9); ctx.lineTo(-9, 0); ctx.closePath(); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(-5, 0); ctx.lineTo(5, 0); ctx.moveTo(0, -5); ctx.lineTo(0, 5); ctx.stroke();
        }
        ctx.globalAlpha = 1;
        if (selected) {
          ctx.strokeStyle = '#a2efca'; ctx.setLineDash([4 / camera.scale, 3 / camera.scale]); ctx.strokeRect(-n.width / 2, -n.height / 2, n.width, n.height); ctx.setLineDash([]);
          if (!n.locked && n.type === 'prop') { var h = 8 / camera.scale; ctx.fillStyle = '#a2efca'; ctx.fillRect(n.width / 2 - h / 2, n.height / 2 - h / 2, h, h); }
        }
        ctx.restore();
        if (selected || camera.scale > .75) {
          ctx.font = (selected ? '11px' : '10px') + ' Segoe UI, Microsoft YaHei'; ctx.fillStyle = selected ? '#b9f1d5' : '#9baebe';
          ctx.fillText(n.name, p.x + 9 / camera.scale, p.y - (n.height / 2 + 6 / camera.scale));
        }
      });
      ctx.restore();
    }
    function renderUI(s) {
      overlay.replaceChildren();
      if (s.view !== 'ui' || s.playing) return;
      s.scene.nodes.filter(function (n) { return n.type === 'ui'; }).sort(function (a, b) { return a.layer - b.layer; }).forEach(function (n) {
        var p = M.point(s.scene, n), el = document.createElement('div');
        el.className = 'ui-box' + (n.id === s.selected ? ' selected' : '') + (n.locked ? ' locked' : ''); el.dataset.id = n.id;
        Object.assign(el.style, { left: p.x + 'px', top: p.y + 'px', width: n.width + 'px', height: n.height + 'px', transform: 'rotate(' + n.rotation + 'deg)', zIndex: String(n.layer + 1000), opacity: M.active(s.scene, n) ? '1' : '.3' });
        if (n.id === s.selected) {
          var name = document.createElement('span'); name.className = 'ui-name'; name.textContent = n.name; el.appendChild(name);
          if (!n.locked) { var handle = document.createElement('span'); handle.className = 'ui-handle'; handle.dataset.resize = 'true'; el.appendChild(handle); }
        }
        overlay.appendChild(el);
      });
    }
    function hit(event, scene) {
      var p = toWorld(event);
      return scene.nodes.filter(function (n) { return n.type !== 'ui'; }).sort(function (a, b) { return a.layer - b.layer; }).reverse().find(function (n) {
        var q = M.point(scene, n), angle = -n.rotation * Math.PI / 180, dx = p.x - q.x, dy = p.y - q.y;
        var x = dx * Math.cos(angle) - dy * Math.sin(angle), y = dx * Math.sin(angle) + dy * Math.cos(angle);
        return Math.abs(x) <= Math.max(9 / camera.scale, n.width / 2) && Math.abs(y) <= Math.max(9 / camera.scale, n.height / 2);
      });
    }
    function begin(event) {
      var s = state(); if (!s.scene || s.playing || s.view === 'game') return;
      if (event.button === 1 || event.button === 2) { event.preventDefault(); gesture = { pan: true, clientX: event.clientX, clientY: event.clientY, x: camera.x, y: camera.y }; host.setPointerCapture(event.pointerId); return; }
      if (event.button !== 0) return;
      var n, resize = false;
      if (s.view === 'ui') { var target = event.target.closest('[data-id]'); n = target && M.byId(s.scene, target.dataset.id); resize = !!event.target.dataset.resize; }
      else {
        n = hit(event, s.scene);
        var selected = M.byId(s.scene, s.selected);
        if (selected && selected.type === 'prop' && !selected.locked) {
          var a = selected.rotation * Math.PI / 180, c = screenPoint(selected, s.scene);
          var hx = c.x + (selected.width / 2 * Math.cos(a) - selected.height / 2 * Math.sin(a)) * camera.scale;
          var hy = c.y + (selected.width / 2 * Math.sin(a) + selected.height / 2 * Math.cos(a)) * camera.scale;
          var b = box(); if (Math.hypot(event.clientX - b.left - hx, event.clientY - b.top - hy) < 11) { n = selected; resize = true; }
        }
      }
      api.select(n ? n.id : null);
      if (!n || n.locked) return;
      event.preventDefault(); host.focus(); host.setPointerCapture(event.pointerId);
      gesture = { id: n.id, resize: resize, clientX: event.clientX, clientY: event.clientY, original: M.clone(n), ui: s.view === 'ui' };
      scratch = M.clone(s.scene);
    }
    function move(event) {
      var s = state(); if (!s.scene) return;
      var p = toWorld(event); document.getElementById('pointer-info').textContent = 'X ' + Math.round(p.x) + '　Y ' + Math.round(p.y);
      if (!gesture) return;
      var dx = event.clientX - gesture.clientX, dy = event.clientY - gesture.clientY;
      if (gesture.pan) { camera.x = gesture.x + dx; camera.y = gesture.y + dy; draw(); return; }
      var scale = gesture.ui ? uiScale : camera.scale, n = M.byId(scratch, gesture.id), original = gesture.original;
      if (gesture.resize) {
        var angle = -n.rotation * Math.PI / 180, rx = (dx * Math.cos(angle) - dy * Math.sin(angle)) / scale, ry = (dx * Math.sin(angle) + dy * Math.cos(angle)) / scale;
        n.width = Math.min(4096, Math.max(8, snap(original.width + rx * (gesture.ui ? 1 : 2))));
        n.height = Math.min(4096, Math.max(8, snap(original.height + ry * (gesture.ui ? 1 : 2))));
      } else { n.x = Math.max(-20000, Math.min(20000, snap(original.x + dx / scale))); n.y = Math.max(-20000, Math.min(20000, snap(original.y + dy / scale))); }
      if (gesture.ui) api.previewUI(scratch);
      draw();
    }
    function finish(event) {
      if (!gesture) return;
      var current = gesture, changed = scratch && M.byId(scratch, current.id);
      gesture = null; scratch = null;
      if (host.hasPointerCapture(event.pointerId)) host.releasePointerCapture(event.pointerId);
      if (changed) api.changeNode(current.id, { x: changed.x, y: changed.y, width: changed.width, height: changed.height });
      if (current.ui) api.restorePreview();
      draw();
    }
    function cancel() { var hadUI = gesture && gesture.ui; gesture = null; scratch = null; if (hadUI) api.restorePreview(); draw(); }
    function fit(focus) {
      var s = state(); if (!s.scene) return;
      var b = box(), n = focus && M.byId(s.scene, s.selected);
      camera.scale = n ? Math.min(2, camera.scale) : Math.min((b.width - 75) / (s.scene.base.tiles[0].length * 32), (b.height - 65) / (s.scene.base.tiles.length * 32));
      camera.scale = Math.max(.1, camera.scale);
      var p = n ? M.point(s.scene, n) : { x: s.scene.base.tiles[0].length * 16, y: s.scene.base.tiles.length * 16 };
      camera.x = b.width / 2 - p.x * camera.scale; camera.y = b.height / 2 - p.y * camera.scale; draw();
    }
    host.addEventListener('pointerdown', begin); host.addEventListener('pointermove', move); host.addEventListener('pointerup', finish); host.addEventListener('pointercancel', cancel);
    host.addEventListener('contextmenu', function (event) { event.preventDefault(); });
    host.addEventListener('wheel', function (event) {
      if (state().view !== 'scene') return; event.preventDefault(); var p = toWorld(event), b = box();
      camera.scale = Math.max(.1, Math.min(5, camera.scale * Math.exp(-event.deltaY * .0015)));
      camera.x = event.clientX - b.left - p.x * camera.scale; camera.y = event.clientY - b.top - p.y * camera.scale; draw();
    }, { passive: false });
    host.addEventListener('dragover', function (event) { if (!state().playing) event.preventDefault(); });
    host.addEventListener('drop', function (event) {
      event.preventDefault(); if (state().playing) return;
      var raw = event.dataTransfer.getData('application/x-abyss-asset'); if (!raw) return;
      try {
        var asset = JSON.parse(raw), p;
        if (asset.type === 'ui') { var rect = surface.getBoundingClientRect(); p = { x: snap((event.clientX - rect.left) / uiScale), y: snap((event.clientY - rect.top) / uiScale) }; }
        else p = toWorld(event);
        api.add(asset.type, asset.kind, snap(p.x), snap(p.y));
      } catch (error) { api.error(error.message); }
    });
    new ResizeObserver(draw).observe(host);
    return { draw: draw, fit: fit, cancel: cancel };
  };
})(window);
