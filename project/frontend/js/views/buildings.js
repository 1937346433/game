/* 白汀城建筑：同一套灰瓦、灰石和旧木作；只提交世界空间几何。
   houseEntrance 留出原场景门的位置，门扇与通行仍由原 door 对象负责。 */
(function (window) {
  'use strict';
  var G = window.G, P = null, textures = Object.create(null);
  if (!G) return;

  function size(p) {
    return { w: (p.tw || 4) * 32, d: (p.th || 3) * 32, h: p.h === undefined ? 94 : p.h };
  }
  function bounds(p) {
    var s = size(p), c = Math.abs(Math.cos(p.rot || 0)), sn = Math.abs(Math.sin(p.rot || 0));
    var x = (s.w * .5 + 12) * c + (s.d * .5 + 10) * sn;
    var y = (s.w * .5 + 12) * sn + (s.d * .5 + 10) * c;
    return { x0: p.x - x, y0: p.y - y, z0: 0, x1: p.x + x, y1: p.y + y, z1: s.h + 7 };
  }
  function mip(width, height, rgb) {
    var levels = [{ width: width, height: height, rgb: rgb }];
    while (width >= 8 && height >= 8 && !(width & 1) && !(height & 1)) {
      var w = width >> 1, h = height >> 1, next = new Uint8Array(w * h * 3);
      for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) for (var c = 0; c < 3; c++) {
        var i = (y * 2 * width + x * 2) * 3 + c;
        next[(y * w + x) * 3 + c] = (rgb[i] + rgb[i + 3] + rgb[i + width * 3] + rgb[i + width * 3 + 3]) >> 2;
      }
      width = w; height = h; rgb = next; levels.push({ width: w, height: h, rgb: next });
    }
    return levels;
  }
  function roofTexture(columns, rows) {
    // 有界的几种瓦片密度，所有房屋复用；不把每片瓦变成独立的盒子。
    columns = Math.max(8, Math.min(32, Math.round(columns / 4) * 4));
    rows = Math.max(1, Math.min(8, Math.round(rows)));
    var key = columns + ':' + rows;
    if (textures[key]) return textures[key];
    var w = columns * 8, h = rows * 8, rgb = new Uint8Array(w * h * 3);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var col = x >> 3, row = y >> 3, u = x % 8, v = y % 8;
      var tone = 1 + (G.hash2(col, row, 5107) - .5) * .18;
      var curve = [ .60, .84, 1.08, 1.17, 1.13, 1.01, .86, .65 ][u];
      var overlap = v === 0 ? .54 : v === 1 ? 1.14 : v === 7 ? .88 : 1;
      var value = Math.round(128 * tone * curve * overlap);
      var at = (y * w + x) * 3;
      rgb[at] = value; rgb[at + 1] = value; rgb[at + 2] = value;
    }
    return (textures[key] = mip(w, h, rgb));
  }
  function signTexture(style) {
    var key = 'sign:' + style;
    if (textures[key]) return textures[key];
    if (!window.document || !window.document.createElement) return null;
    var canvas = window.document.createElement('canvas');
    canvas.width = 192; canvas.height = 48;
    var ctx = canvas.getContext('2d');
    if (!ctx || !ctx.getImageData) return null;
    ctx.fillStyle = '#443d2c'; ctx.fillRect(0, 0, 192, 48);
    ctx.strokeStyle = '#a28d55'; ctx.lineWidth = 2; ctx.strokeRect(3, 3, 186, 42);
    ctx.font = 'bold 32px "SimSun", serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#e3c88d'; ctx.fillText(style === 'office' ? '都 署' : '拾 遗 斋', 96, 25);
    var source = ctx.getImageData(0, 0, 192, 48).data, rgb = new Uint8Array(192 * 48 * 3);
    for (var i = 0; i < 192 * 48; i++) {
      // 世界贴图的 v 轴向上，Canvas 的文字行向下。
      var from = ((47 - (i / 192 | 0)) * 192 + i % 192) * 4;
      rgb[i * 3] = source[from]; rgb[i * 3 + 1] = source[from + 1]; rgb[i * 3 + 2] = source[from + 2];
    }
    return (textures[key] = mip(192, 48, rgb));
  }

  function draw(p) {
    if (!P || p.broken) return;
    var b = bounds(p);
    if (P.boundsVisible && !P.boundsVisible(b.x0, b.y0, b.z0, b.x1, b.y1, b.z1)) return;
    var s = size(p), w = s.w, d = s.d, h = s.h, yaw = p.rot || 0;
    var c = Math.cos(yaw), sn = Math.sin(yaw), front = d * .5, facade = front + 2, eave = h * .66;
    var office = p.houseStyle === 'office', shop = p.houseStyle === 'antique';
    var variation = (G.hash2(Math.round(p.x), Math.round(p.y), 37) - .5) * 12;
    var plaster = p.color || [161 + variation, 163 + variation, 140 + variation];
    if (typeof plaster === 'string' && /^#[\da-f]{6}$/i.test(plaster)) {
      plaster = [parseInt(plaster.slice(1, 3), 16), parseInt(plaster.slice(3, 5), 16), parseInt(plaster.slice(5, 7), 16)];
    }
    var stone = [137, 149, 133], wood = [96, 78, 53], roof = office ? [74, 91, 84] : [68, 82, 78];
    function point(v) { return [p.x + v[0] * c - v[1] * sn, p.y + v[0] * sn + v[1] * c, v[2]]; }
    function box(x, y, z, sx, sy, height, color, boost) {
      if (height <= 0) return;
      P.localBox(p.x, p.y, yaw, x, y, z, sx, sy, height, color[0], color[1], color[2], boost || 1.06);
    }
    function face(normal, color, a, b, cc, dd, texture) {
      var nx = normal[0] * c - normal[1] * sn, ny = normal[0] * sn + normal[1] * c, nz = normal[2];
      var len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
      var aa = point(a), bb = point(b), cv = point(cc);
      if (!dd) { P.tri(nx, ny, nz, color[0], color[1], color[2], ...aa, ...bb, ...cv); return; }
      var dv = point(dd);
      if (texture && P.texturedQuad) P.texturedQuad(nx, ny, nz, color[0], color[1], color[2], ...aa, ...bb, ...dv, texture);
      else P.face(nx, ny, nz, color[0], color[1], color[2], ...aa, ...bb, ...cv, ...dv);
    }
    // 四面围护与真实门洞：底部、门楣分开，不能用整块立方体把原门扇封住。
    var opening = 44, flank = (w - opening) * .5;
    box(0, -front + 4, 0, w, 8, eave, plaster);
    for (var side = -1; side <= 1; side += 2) {
      box(side * (w * .5 - 4), 0, 0, 8, d, eave, plaster);
      box(side * (opening + flank) * .5, facade - 3.7, 0, flank, 8, eave, plaster);
      box(side * (opening + flank) * .5, facade + .7, 0, flank + 1, 2, 12, stone);
      box(side * (w * .5 - 1), 0, 0, 3, d + 2, 12, stone);
      for (var course = 0; course < 4; course++) {
        box(side * (w * .5 - 4), facade + 1, 12 + course * 10, 8, 3, 8.7, stone);
      }
    }
    box(0, facade - 3.7, 46, opening, 8, eave - 46, plaster);
    box(0, -front, 0, w + 2, 3, 12, stone);
    // 石阶只作外观，不扩展房屋的碰撞体或吞掉门前站立区。
    box(0, front + 3, .15, 49, 12, 1.4, [119, 130, 116]);
    box(0, front + 1, 1.55, 43, 6, 1.3, [156, 163, 142]);

    function windowPanel(x, y, z, width, sideWall) {
      var depth = 1.8, wh = 25;
      function part(u, v, zz, ww, hh, color) {
        if (sideWall) box(x + v * sideWall, y + u, zz, depth, ww, hh, color);
        else box(x + u, y + v, zz, ww, depth, hh, color);
      }
      part(0, 0, z, width, wh, [49, 56, 45]);
      part(0, 1, z + 2, width - 4, wh - 4, shop ? [150, 127, 79] : [136, 142, 115]);
      for (var j = -1; j <= 1; j++) part(j * width * .28, 2, z + 1, 1.7, wh - 2, wood);
      for (var k = 0; k < 3; k++) part(0, 2.1, z + k * 11 + 1, width, 2, wood);
      part(-width * .5, 1.7, z - 1, 3, wh + 3, wood);
      part(width * .5, 1.7, z - 1, 3, wh + 3, wood);
      part(0, 2.7, z - 3, width + 8, 3, stone);
      // 窗外的折叠木百叶，区别于实心门板。
      for (var shutter = -1; shutter <= 1; shutter += 2) {
        part(shutter * (width * .5 + 5), .5, z, 6, wh, [105, 88, 59]);
        for (var slat = 0; slat < 4; slat++) part(shutter * (width * .5 + 5), 1.6, z + 4 + slat * 5, 5, .9, wood);
      }
    }
    var windowWidth = Math.min(34, w * .19);
    windowPanel(-w * .29, facade + 1, 20, windowWidth, 0);
    windowPanel(w * .29, facade + 1, 20, windowWidth, 0);
    windowPanel(-w * .5 - 1, 0, 21, Math.min(29, d * .28), -1);
    windowPanel(w * .5 + 1, 0, 21, Math.min(29, d * .28), 1);
    for (side = -1; side <= 1; side += 2) {
      box(side * (w * .5 - 1.5), 0, eave - 6, 5, d + 4, 5, wood);
      box(side * (w * .5 - 2), facade + 1, 12, 5, 5, eave - 12, wood);
    }
    box(0, facade + 1, eave - 7, w + 5, 5, 6, wood);
    box(0, -front, eave - 7, w + 5, 5, 6, wood);
    for (var brace = -1; brace <= 1; brace++) {
      box(brace * w * .36, front + 3, eave - 10, 4, 12, 4, [117, 99, 68]);
      box(brace * w * .36, front + 5, eave - 6, 7, 15, 3, wood);
    }
    if (!p.houseEntrance && G.Views.props) {
      var door = point([0, facade + 1, 0]);
      G.Views.props.drawProp({ kind: 'door', x: door[0], y: door[1], tw: 1, th: 1,
        rot: yaw, solidNow: true, h: 43 }, 0);
    }
    if (office || shop) {
      var signW = office ? 58 : 70, signZ = 49;
      box(0, facade + 2, signZ - 1, signW + 4, 3, 14, wood);
      face([0, 1, 0], [128, 128, 128], [-signW / 2, facade + 3.6, signZ],
        [signW / 2, facade + 3.6, signZ], [signW / 2, facade + 3.6, signZ + 12],
        [-signW / 2, facade + 3.6, signZ + 12], signTexture(p.houseStyle));
    }

    // 完整双坡瓦顶，檐尾略翘；山墙填满屋顶下的三角形。
    var rx = w * .5 + 9, ry = front + 9;
    var ys = [0, ry * .60, ry * .88, ry], zs = [h, eave + 11, eave + 3, eave + 4.5];
    for (side = -1; side <= 1; side += 2) {
      for (var band = 0; band < 3; band++) {
        var near = ys[band + 1], far = ys[band], low = zs[band + 1], high = zs[band];
        var texture = !P.qualityLevel || P.qualityLevel() > 0 ? roofTexture(w / 10, (near - far) / 11) : null;
        face([0, side * (high - low), near - far], roof,
          [-rx, side * near, low], [rx, side * near, low], [rx, side * far, high], [-rx, side * far, high], texture);
      }
      box(0, side * ry, eave + 1.5, w + 20, 3, 3, [103, 116, 101]);
      for (var slope = -1; slope <= 1; slope += 2) for (band = 0; band < 3; band++) {
        face([side, 0, 0], [104, 115, 99],
          [side * rx, slope * ys[band], zs[band] - 3],
          [side * rx, slope * ys[band + 1], zs[band + 1] - 3],
          [side * rx, slope * ys[band + 1], zs[band + 1]],
          [side * rx, slope * ys[band], zs[band]]);
      }
      face([side, 0, 0], plaster, [side * w * .5, -front, eave],
        [side * w * .5, front, eave], [side * w * .5, 0, h - 2]);
      // 山墙横梁和小通风窗。
      box(side * (w * .5 + .6), 0, eave + 1, 2.5, d * .60, 3, wood);
      box(side * (w * .5 + 1), 0, eave + 7, 2, 12, 11, [63, 70, 57]);
      box(side * (w * .5 + 2), 0, eave + 7, 1, 1.5, 11, wood);
    }
    box(0, 0, h - 1, w + 22, 5, 4.5, [116, 128, 112]);
    for (side = -1; side <= 1; side += 2) {
      box(side * (rx - 2), 0, h + 2, 7, 6, 3, [117, 128, 110]);
      box(side * (rx + 1), 0, h + 4, 3, 5, 2, [135, 142, 118]);
    }
    if (!P.coverDrawing || !P.coverDrawing()) P.castShadow(p.x, p.y, Math.min(w, d) * .45, eave, .16, p);
  }
  G.Views = G.Views || {};
  G.Views.buildings = { init: function (port) { P = port; }, draw: draw, bounds: bounds };
})(window);
