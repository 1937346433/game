/* 八格生命条：原始透明边框叠在独立裁剪的红色血槽上，不添加背景面板。 */
(function (window) {
  'use strict';
  var G = window.G, NS = 'http://www.w3.org/2000/svg';
  // 与 health-frame.png 的八个内沿对齐，每格占最大生命值的 1/8。
  var BOUNDS = [[24,158],[177,312],[330,463],[483,616],[635,769],[788,920],[939,1073],[1091,1225]];
  var root = null, bars = [], lastHp = null, lastMax = null;

  function element(name, attributes) {
    var node = document.createElementNS(NS, name);
    Object.keys(attributes).forEach(function (key) { node.setAttribute(key, attributes[key]); });
    return node;
  }

  G.HealthBar = {
    init: function (bar, fill) {
      root = bar; bars = []; lastHp = lastMax = null;
      if (!bar || !fill) return;
      var defs = bar.querySelector('defs');
      fill.textContent = '';
      defs.querySelectorAll('clipPath').forEach(function (clip) { clip.remove(); });
      BOUNDS.forEach(function (bounds, i) {
        var left = bounds[0], right = bounds[1];
        var shape = [left+10,22, right-10,22, right,32, right,58,
          right-10,68, left+10,68, left,58, left,32].join(' ');
        var clip = element('clipPath', { id: 'hp-cell-' + i, clipPathUnits: 'userSpaceOnUse' });
        clip.appendChild(element('polygon', { points: shape }));
        defs.appendChild(clip);
        fill.appendChild(element('polygon', { points: shape, 'class': 'health-empty' }));
        var group = element('g', { 'clip-path': 'url(#hp-cell-' + i + ')' });
        var red = element('rect', { x: left, y: 22, width: right-left, height: 46,
          'class': 'health-fill', fill: 'url(#hp-red)' });
        var sheen = element('rect', { x: left, y: 22, width: right-left, height: 21,
          'class': 'health-fill', fill: 'url(#hp-sheen)' });
        group.appendChild(red); group.appendChild(sheen); fill.appendChild(group);
        bars.push({ red: red, sheen: sheen, width: right-left });
      });
    },
    sync: function (p) {
      if (!root || !p || !Number.isFinite(p.hp) || !(p.maxHp > 0) || !Number.isFinite(p.maxHp)) return;
      var hp = G.clamp(p.hp, 0, p.maxHp);
      if (hp === lastHp && p.maxHp === lastMax) return;
      lastHp = hp; lastMax = p.maxHp;
      root.setAttribute('aria-valuenow', Math.round(hp));
      root.setAttribute('aria-valuemax', p.maxHp);
      var filled = hp / p.maxHp * BOUNDS.length;
      bars.forEach(function (bar, i) {
        var width = bar.width * G.clamp(filled - i, 0, 1) + 'px';
        bar.red.style.width = width;
        bar.sheen.style.width = width;
      });
    }
  };
})(window);
