/* 八格生命条：原始透明边框叠在独立裁剪的红色血槽上，不添加背景面板。 */
(function (window) {
  'use strict';
  var G = window.G, NS = 'http://www.w3.org/2000/svg';
  // 与 health-frame.png 的八个内沿对齐，每格占最大生命值的 1/8。
  var BOUNDS = [[24,158],[177,312],[330,463],[483,616],[635,769],[788,920],[939,1073],[1091,1225]];
  var GUIDE_LEAD = .12, MIN_DURATION = .16, DELTA_DURATION = .6, MAX_DURATION = .76;
  var root = null, bars = [], motion = null, lastHp = null, lastMax = null, initialized = false;
  var bodyRatio = 1, guideRatio = 1, targetRatio = 1, animation = null;

  function element(name, attributes) {
    var node = document.createElementNS(NS, name);
    Object.keys(attributes).forEach(function (key) { node.setAttribute(key, attributes[key]); });
    return node;
  }

  function ease(t) { return t * t * (3 - 2 * t); }

  function paint() {
    bars.forEach(function (bar, i) {
      var bodyWidth = bar.width * G.clamp(bodyRatio * BOUNDS.length - i, 0, 1);
      var guideWidth = bar.width * G.clamp(guideRatio * BOUNDS.length - i, 0, 1);
      bar.bodyRed.style.width = bodyWidth + 'px';
      bar.bodySheen.style.width = bodyWidth + 'px';

      var bandStart = Math.min(bodyWidth, guideWidth);
      var bandWidth = Math.abs(bodyWidth - guideWidth);
      bar.band.setAttribute('x', bar.left + bandStart);
      bar.band.style.width = bandWidth + 'px';
    });
  }

  function snapToTarget() {
    bodyRatio = guideRatio = targetRatio;
    animation = null;
    paint();
  }

  G.HealthBar = {
    init: function (bar, fill) {
      root = bar; bars = []; motion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
      lastHp = lastMax = null; initialized = false; bodyRatio = guideRatio = targetRatio = 1; animation = null;
      if (!bar || !fill) return;
      var defs = bar.querySelector('defs');
      fill.textContent = '';
      defs.querySelectorAll('clipPath').forEach(function (clip) { clip.remove(); });
      defs.querySelectorAll('linearGradient').forEach(function (gradient) {
        if (gradient.getAttribute('id') === 'hp-trail') gradient.remove();
      });
      var trailGradient = element('linearGradient', { id: 'hp-trail', x1: 0, y1: 22, x2: 0, y2: 68,
        gradientUnits: 'userSpaceOnUse' });
      trailGradient.appendChild(element('stop', { offset: 0, 'stop-color': '#ffd0ae', 'stop-opacity': '.9' }));
      trailGradient.appendChild(element('stop', { offset: '.42', 'stop-color': '#e75a50', 'stop-opacity': '.9' }));
      trailGradient.appendChild(element('stop', { offset: 1, 'stop-color': '#8e1d29', 'stop-opacity': '.95' }));
      defs.appendChild(trailGradient);
      BOUNDS.forEach(function (bounds, i) {
        var left = bounds[0], right = bounds[1];
        var shape = [left+10,22, right-10,22, right,32, right,58,
          right-10,68, left+10,68, left,58, left,32].join(' ');
        var clip = element('clipPath', { id: 'hp-cell-' + i, clipPathUnits: 'userSpaceOnUse' });
        clip.appendChild(element('polygon', { points: shape }));
        defs.appendChild(clip);
        var cell = element('g', { 'clip-path': 'url(#hp-cell-' + i + ')' });
        cell.appendChild(element('polygon', { points: shape, 'class': 'health-empty' }));
        var bodyRed = element('rect', { x: left, y: 22, width: right-left, height: 46,
          'class': 'health-fill health-body', fill: 'url(#hp-red)' });
        var bodySheen = element('rect', { x: left, y: 22, width: right-left, height: 21,
          'class': 'health-fill', fill: 'url(#hp-sheen)' });
        var band = element('rect', { x: left, y: 22, width: right-left, height: 46,
          'class': 'health-trail health-trail-band', fill: 'url(#hp-trail)' });
        cell.appendChild(bodyRed); cell.appendChild(bodySheen); cell.appendChild(band); fill.appendChild(cell);
        bars.push({ left: left, width: right-left, bodyRed: bodyRed, bodySheen: bodySheen,
          band: band });
      });
      paint();
    },
    sync: function (p) {
      if (!root || !p || !Number.isFinite(p.hp) || !(p.maxHp > 0) || !Number.isFinite(p.maxHp)) return;
      var hp = G.clamp(p.hp, 0, p.maxHp);
      if (hp === lastHp && p.maxHp === lastMax) return;
      lastHp = hp; lastMax = p.maxHp;
      root.setAttribute('aria-valuenow', Math.round(hp));
      root.setAttribute('aria-valuemax', p.maxHp);
      var nextRatio = hp / p.maxHp;
      if (!initialized) {
        initialized = true;
        bodyRatio = guideRatio = targetRatio = nextRatio;
        paint();
        return;
      }
      if (nextRatio === targetRatio && animation) return;
      if (nextRatio === targetRatio) return;
      targetRatio = nextRatio;
      if (motion && motion.matches) { snapToTarget(); return; }
      var change = Math.abs(targetRatio - bodyRatio);
      animation = {
        bodyStart: bodyRatio,
        guideStart: guideRatio,
        elapsed: 0,
        duration: G.clamp(MIN_DURATION + change * DELTA_DURATION, MIN_DURATION, MAX_DURATION)
      };
    },
    render: function (dt) {
      if (!root || !bars.length || !animation) return;
      if (motion && motion.matches) { snapToTarget(); return; }
      var step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, .05) : 0;
      if (!step) return;
      animation.elapsed += step;
      var guideProgress = G.clamp(animation.elapsed / animation.duration, 0, 1);
      var bodyProgress = G.clamp((animation.elapsed - GUIDE_LEAD) / animation.duration, 0, 1);
      guideRatio = animation.guideStart + (targetRatio - animation.guideStart) * ease(guideProgress);
      bodyRatio = animation.bodyStart + (targetRatio - animation.bodyStart) * ease(bodyProgress);
      if (guideProgress >= 1 && bodyProgress >= 1) {
        bodyRatio = guideRatio = targetRatio;
        animation = null;
      }
      paint();
    }
  };
})(window);
