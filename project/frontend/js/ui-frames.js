/* 用户提供的 PNG 保留原文件；SVG 视口裁去留白并组成可伸缩的九宫格。 */
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var WIDTH = 1672, HEIGHT = 941;
  var frames = {
    toast: {
      file: 'toast-frame.png', rect: [16, 336, 1640, 230],
      left: 170, top: 90, right: 170, bottom: 90,
      patches: {
        1: [186, 336, 1300, 24],
        4: [186, 354, 1300, 192],
        7: [186, 542, 1300, 24]
      }
    },
    hud: {
      file: 'hud-chip-frame.png', rect: [82, 334, 1508, 256],
      left: 160, top: 64, right: 160, bottom: 64
    },
    result: {
      file: 'result-frame.png', rect: [96, 58, 1480, 824],
      left: 280, top: 280, right: 280, bottom: 280,
      // 直边只取金属包边；底纹铺满内框并等比裁切，避免接缝和骷髅变形。
      patches: {
        1: [400, 58, 160, 40],
        3: [96, 390, 40, 120],
        4: [140, 112, 1396, 720],
        5: [1536, 390, 40, 120],
        7: [400, 842, 160, 40]
      }
    }
  };

  function svgElement(tag, attributes) {
    var element = document.createElementNS(NS, tag);
    Object.keys(attributes || {}).forEach(function (name) { element.setAttribute(name, attributes[name]); });
    return element;
  }

  // 源图外缘有 Alpha <= 32 的底色残留。只清理显示透明度，原始 PNG 不变。
  // 共用三个 image 定义，所有切片通过 use 引用同一图片资源。
  var definitions = svgElement('svg', { 'class': 'ui-frame-defs', 'aria-hidden': 'true', focusable: 'false' });
  var defs = svgElement('defs');
  var filter = svgElement('filter', {
    id: 'ui-frame-alpha-clean', filterUnits: 'userSpaceOnUse',
    x: 0, y: 0, width: WIDTH, height: HEIGHT, 'color-interpolation-filters': 'sRGB'
  });
  var transfer = svgElement('feComponentTransfer');
  transfer.appendChild(svgElement('feFuncA', { type: 'linear', slope: '1.15', intercept: '-0.15' }));
  filter.appendChild(transfer); defs.appendChild(filter);
  Object.keys(frames).forEach(function (name) {
    defs.appendChild(svgElement('image', {
      id: 'ui-frame-source-' + name, href: 'assets/ui/' + frames[name].file,
      width: WIDTH, height: HEIGHT, filter: 'url(#ui-frame-alpha-clean)'
    }));
  });
  definitions.appendChild(defs); document.body.appendChild(definitions);

  document.querySelectorAll('[data-ui-frame]').forEach(function (host) {
    var name = host.getAttribute('data-ui-frame'), frame = frames[name];
    if (!frame) return;
    var art = document.createElement('span');
    art.className = 'ui-frame-art'; art.setAttribute('aria-hidden', 'true');
    art.style.setProperty('--ui-slice-left', frame.left);
    art.style.setProperty('--ui-slice-top', frame.top);
    art.style.setProperty('--ui-slice-right', frame.right);
    art.style.setProperty('--ui-slice-bottom', frame.bottom);
    var rect = frame.rect;
    var xs = [rect[0], rect[0] + frame.left, rect[0] + rect[2] - frame.right];
    var ys = [rect[1], rect[1] + frame.top, rect[1] + rect[3] - frame.bottom];
    var widths = [frame.left, rect[2] - frame.left - frame.right, frame.right];
    var heights = [frame.top, rect[3] - frame.top - frame.bottom, frame.bottom];
    for (var row = 0; row < 3; row++) for (var col = 0; col < 3; col++) {
      var index = row * 3 + col;
      var patch = frame.patches && frame.patches[index] || [xs[col], ys[row], widths[col], heights[row]];
      var piece = svgElement('svg', {
        viewBox: patch.join(' '), preserveAspectRatio: index === 4 && name !== 'toast' ? 'xMidYMid slice' : 'none', focusable: 'false'
      });
      if (index !== 4 || name === 'hud') {
        piece.style.gridRow = row + 1; piece.style.gridColumn = col + 1;
      }
      piece.appendChild(svgElement('use', { href: '#ui-frame-source-' + name }));
      art.appendChild(piece);
    }
    host.insertBefore(art, host.firstChild);
  });

  // 多行 HUD 的高度会随地图口径和窗口宽度变化，让提示仍显示在读数下面。
  var hud = document.getElementById('hud'), top = document.querySelector('.hud-top');
  if (hud && top && window.ResizeObserver) {
    var lastBottom = -1;
    var observer = new ResizeObserver(function () {
      var bottom = Math.ceil(top.offsetTop + top.offsetHeight);
      if (bottom === lastBottom) return;
      lastBottom = bottom; hud.style.setProperty('--hud-bottom', bottom + 'px');
    });
    observer.observe(top);
  }
}());
