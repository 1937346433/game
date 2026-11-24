/* 用户提供的 PNG 保留原文件；SVG 视口裁去留白并组成可伸缩的九宫格。 */
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var WIDTH = 1672, HEIGHT = 941;
  var frames = {
    dialogue: {
      file: 'dialogue-frame.png', width: 2079, height: 756, rect: [24, 88, 2032, 556],
      left: 208, top: 160, right: 208, bottom: 184
    },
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
    quest: {
      file: 'quest-panel-frame.png', width: 1448, height: 1086, rect: [28, 28, 1392, 1016],
      left: 240, top: 224, right: 240, bottom: 224,
      patches: {
        1: [340, 28, 180, 74],
        3: [28, 360, 60, 160],
        4: [88, 104, 1268, 870],
        5: [1358, 360, 62, 160],
        7: [340, 974, 180, 70]
      }
    },
    'quest-heading': {
      file: 'quest-header.png', width: 2115, height: 744, rect: [48, 108, 2024, 428], single: true
    },
    'quest-tracker': {
      file: 'quest-tracker-frame.png', width: 1895, height: 830, rect: [116, 106, 1668, 608],
      left: 260, top: 185, right: 240, bottom: 185,
      patches: {
        1: [660, 106, 330, 82],
        3: [116, 312, 100, 160],
        4: [225, 200, 1485, 444],
        5: [1712, 330, 72, 150],
        7: [665, 648, 330, 66]
      }
    },
    'quest-empty': {
      file: 'quest-empty-emblem.png', width: 1254, height: 1254, rect: [332, 262, 680, 748], single: true
    },
    'quest-tab-normal': {
      file: 'quest-tab-normal.png', width: 2123, height: 741, rect: [0, 120, 2123, 478],
      left: 300, right: 300, strip: true
    },
    'quest-tab-hover': {
      file: 'quest-tab-hover.png', width: 2103, height: 748, rect: [0, 103, 2103, 494],
      left: 300, right: 300, strip: true
    },
    'quest-tab-selected': {
      file: 'quest-tab-selected.png', width: 2138, height: 736, rect: [0, 117, 2138, 481],
      left: 300, right: 300, strip: true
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
  // 每张原图共用一个 image 定义，所有切片通过 use 引用，不重编码素材。
  var definitions = svgElement('svg', { 'class': 'ui-frame-defs', 'aria-hidden': 'true', focusable: 'false' });
  var defs = svgElement('defs');
  var filter = svgElement('filter', {
    id: 'ui-frame-alpha-clean', filterUnits: 'userSpaceOnUse',
    x: 0, y: 0,
    width: Math.max.apply(null, Object.keys(frames).map(function (name) { return frames[name].width || WIDTH; })),
    height: Math.max.apply(null, Object.keys(frames).map(function (name) { return frames[name].height || HEIGHT; })),
    'color-interpolation-filters': 'sRGB'
  });
  var transfer = svgElement('feComponentTransfer');
  transfer.appendChild(svgElement('feFuncA', { type: 'linear', slope: '1.15', intercept: '-0.15' }));
  filter.appendChild(transfer); defs.appendChild(filter);
  Object.keys(frames).forEach(function (name) {
    defs.appendChild(svgElement('image', {
      id: 'ui-frame-source-' + name, href: 'assets/ui/' + frames[name].file,
      width: frames[name].width || WIDTH, height: frames[name].height || HEIGHT, filter: 'url(#ui-frame-alpha-clean)'
    }));
  });
  definitions.appendChild(defs); document.body.appendChild(definitions);

  function mount(host, name) {
    name = name || host.getAttribute('data-ui-frame');
    var frame = frames[name];
    if (!frame || host.querySelector(':scope > .ui-frame-art')) return;
    host.setAttribute('data-ui-frame', name);
    var art = document.createElement('span');
    art.className = 'ui-frame-art'; art.setAttribute('aria-hidden', 'true');
    if (frame.single) {
      var picture = svgElement('svg', { viewBox: frame.rect.join(' '), preserveAspectRatio: 'xMidYMid meet', focusable: 'false' });
      picture.appendChild(svgElement('use', { href: '#ui-frame-source-' + name }));
      art.appendChild(picture); host.insertBefore(art, host.firstChild); return;
    }
    // 分类标签固定高度，左右端头等比显示，只延展中段。
    if (frame.strip) {
      art.classList.add('ui-frame-strip');
      art.style.setProperty('--ui-strip-left', frame.left / frame.rect[3]);
      art.style.setProperty('--ui-strip-right', frame.right / frame.rect[3]);
      [
        [frame.rect[0], frame.rect[1], frame.left, frame.rect[3]],
        [frame.rect[0] + frame.left, frame.rect[1], frame.rect[2] - frame.left - frame.right, frame.rect[3]],
        [frame.rect[0] + frame.rect[2] - frame.right, frame.rect[1], frame.right, frame.rect[3]]
      ].forEach(function (patch) {
        var segment = svgElement('svg', { viewBox: patch.join(' '), preserveAspectRatio: 'none', focusable: 'false' });
        segment.appendChild(svgElement('use', { href: '#ui-frame-source-' + name }));
        art.appendChild(segment);
      });
      host.insertBefore(art, host.firstChild); return;
    }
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
      if (index !== 4 || name === 'hud' || name === 'dialogue') {
        piece.style.gridRow = row + 1; piece.style.gridColumn = col + 1;
      }
      piece.appendChild(svgElement('use', { href: '#ui-frame-source-' + name }));
      art.appendChild(piece);
    }
    host.insertBefore(art, host.firstChild);
  }
  document.querySelectorAll('[data-ui-frame]').forEach(function (host) { mount(host); });
  // QuestUI constructs its accessible dialog during Game.init, after this script.
  if (window.G) window.G.UIFrames = { mount: mount };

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
