/* 道具精修应用前的视图快照，仅供 prop-preview.html 对照，不加载到正式游戏。 */
/* ============================================================
   views/props.js —— 道具外观（从 render3d.js 搬出来的第一块）
   ------------------------------------------------------------
   这一层的定位：**只描述"长什么样"，不碰光栅化**。
   三角形怎么裁、z-buffer 怎么写、像素怎么量化，全部留在 render3d.js；
   这里只调用它给的图元（box / localBox / octagonal / billboardQuad …）。

   为什么值得搬：
     改造前，加一种新家具要动 render3d.js —— 那个文件同时管光栅器、
     光照接线和全部美术。搬出来之后，"加一个 kind"只动这个文件。
     这是判定标准第 1 条（新增内容要不要改渲染器）从"要"变"不要"的第一步。

   依赖注入而不是直接读 G.Render3D：
     图元里有几个是模块私有的（localBar、PROP_KINDS、相机注视点）。
     与其把它们提升成公开 API 污染渲染器，不如由渲染器在启动时把
     一个 prim 端口递给这里（见 render3d.js 末尾的 G.Views.init）。
     端口是只读约定：本文件不写回任何状态。

   外观共用暮色旧宅配色，家具的木纹、书页、陶盆均用世界空间几何绘制，
   与主体一起受光和遮挡。仅描绘外观，不新增碰撞或可交互对象。
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G) return;

  var P = null;   // prim 端口，由 render3d.js 注入

  function ready() { return !!P; }

  /* 道具的物理尺寸与配色。表在渲染器的 PROP_KINDS 里（那是数据，不是绘制），
     这里只做一次换算，和搬迁前完全一致。 */
  function propSize(p) {
    var k = P.PROP_KINDS[p.kind] || P.PROP_KINDS.crate;
    return {
      k: k,
      sx: p.tw * P.T * k.fw,
      sy: p.th * P.T * k.fd,
      h: p.h === undefined ? k.h : p.h,
      cr: p.color ? p.color[0] : k.r,
      cg: p.color ? p.color[1] : k.g,
      cb: p.color ? p.color[2] : k.b,
      top: k.top
    };
  }

  // 桌边陶盆：低面数叶片与木材走同一套真实光照，避免贴图装饰悬浮。
  function deskPlant(p, s, yaw) {
    if (!P.tri) return;
    var center = P.localToWorld(p.x, p.y, yaw, s.sx * .31, -s.sy * .12);
    var x = center.x, y = center.y, z = s.h + 3;
    P.octagonal(x, y, z, 2.4, 2.4, 4.2, .72, 1, yaw, 162, 105, 73, true);
    P.octagonal(x, y, z + 3.8, 2.7, 2.7, 1, 1, 1, yaw, 185, 129, 86, true);
    for (var i = 0; i < 5; i++) {
      var a = yaw + i * 2.4, length = 4.6 + i % 2 * 1.6;
      var dx = Math.cos(a) * length, dy = Math.sin(a) * length;
      var wx = -Math.sin(a) * 1.4, wy = Math.cos(a) * 1.4;
      var base = z + 4.6, tip = base + 5 + i % 3;
      P.tri(0, 0, 1, 99, 145 + i % 2 * 12, 86,
        x, y, base, x + dx * .55 + wx, y + dy * .55 + wy, tip - 1, x + dx, y + dy, tip);
      P.tri(0, 0, 1, 79, 121 + i % 2 * 10, 73,
        x, y, base, x + dx, y + dy, tip, x + dx * .55 - wx, y + dy * .55 - wy, tip - 1);
      P.tri(0, 0, -1, 68, 100, 65,
        x + dx, y + dy, tip, x + dx * .55 + wx, y + dy * .55 + wy, tip - 1, x, y, base);
      P.tri(0, 0, -1, 68, 100, 65,
        x + dx * .55 - wx, y + dy * .55 - wy, tip - 1, x + dx, y + dy, tip, x, y, base);
    }
  }

  function drawProp(p, time) {
    if (!P) return;
    var s = propSize(p);
    var open = p.kind === 'door' && p.solidNow === false;
    var i, lx, ly;

    /* 贴地阴影：有高度的东西不给影子就会"浮"在地砖上。
       书架和祭坛这类高家具也会根据附近场景灯具投出长影，
       方向取决于实际灯光位置，不随玩家位置旋转。 */
    /* 半透明回绘只重画物体本身，避免重复提交同一物体的接触影和长影。 */
    var ghost = P.coverDrawing && P.coverDrawing();
    if (!open && s.h > 6 && !ghost) {
      var pr = Math.max(s.sx, s.sy) * 0.5;
      P.castShadow(p.x, p.y, pr, s.h, 0.20, p);
      P.shadowDisc(p.x, p.y, pr, 0.3);
    }

    switch (p.kind) {
      case 'desk': {
        var deskYaw = p.rot || 0;
        // 桌下留空，围板与腿连接；碰撞范围仍由地图数据控制。
        P.box(p.x, p.y, s.h * 0.70, s.sx * 0.88, s.sy * 0.86, s.h * 0.30, deskYaw,
          s.cr * 0.86, s.cg * 0.86, s.cb * 0.9, 1.02);
        P.box(p.x, p.y, s.h, s.sx * 1.04, s.sy * 1.06, 3, deskYaw, s.cr, s.cg, s.cb, 1.14);
        // 顺着木板的浅色纹理；宽而少的笔触在低分辨率下也不闪动。
        for (i = -1; i <= 1; i += 2) {
          P.localBox(p.x, p.y, deskYaw, s.sx * .02, i * s.sy * .23, s.h + 3.05,
            s.sx * .82, .45, .12, s.cr * .87, s.cg * .91, s.cb * .90, 1);
        }
        P.localBox(p.x, p.y, deskYaw, 0, s.sy * 0.44, s.h * 0.77, s.sx * 0.45, 1.2, s.h * 0.18,
          s.cr * 1.1, s.cg * 1.1, s.cb, 1.04);
        P.localBox(p.x, p.y, deskYaw, 0, s.sy * 0.49, s.h * 0.82, 4, 2, 1.5, 164, 136, 82, 1);
        for (var dx = -1; dx <= 1; dx += 2) {
          for (var dy = -1; dy <= 1; dy += 2) {
            P.localBox(p.x, p.y, deskYaw, dx * s.sx * 0.38, dy * s.sy * 0.30, 0,
              3.2, 3.2, s.h, s.cr * 0.72, s.cg * 0.72, s.cb * 0.76, 1.04);
          }
        }
        // 桌上的旧书以实体厚度和书脊区分纸张、木面。
        P.localBox(p.x, p.y, deskYaw, -s.sx * 0.18, 0, s.h + 3, 10, 9, 2.5, 84, 122, 110, 1.08);
        P.localBox(p.x, p.y, deskYaw, -s.sx * 0.18 + 0.6, 0, s.h + 5.5, 8, 7, 0.8, 221, 208, 168, 1);
        P.localBox(p.x, p.y, deskYaw, -s.sx * .18, 0, s.h + 6.35, 5, .5, .1, 149, 137, 104, 1);
        deskPlant(p, s, deskYaw);
        break;
      }
      case 'shelf': {
        var shelfYaw = p.rot || 0;
        // 薄背板、侧板和三层搁板，前方开口能看见书脊与空隙。
        P.localBox(p.x, p.y, shelfYaw, 0, -s.sy * 0.42, 0, s.sx, s.sy * 0.16, s.h,
          s.cr * 0.65, s.cg * 0.65, s.cb * 0.68, 1.04);
        for (i = -1; i <= 1; i += 2) {
          P.localBox(p.x, p.y, shelfYaw, i * s.sx * 0.45, 0, 0, s.sx * 0.1, s.sy, s.h + 2,
            s.cr, s.cg, s.cb, 1.1);
        }
        for (i = 0; i <= 3; i++) {
          var shelfZ = s.h * i / 3;
          P.box(p.x, p.y, shelfZ, s.sx, s.sy, 2, shelfYaw, s.cr, s.cg, s.cb, 1.12);
          if (i === 3) continue;
          for (var book = 0; book < 4; book++) {
            var bookTone = G.hash2(Math.round(p.x) + book, Math.round(p.y) + i, 91);
            P.localBox(p.x, p.y, shelfYaw, (book - 1.5) * s.sx * 0.19, 0.4, shelfZ + 2,
              s.sx * 0.14, s.sy * 0.62, s.h * (0.19 + bookTone * 0.07),
              book % 2 ? 104 + bookTone * 36 : 147 + bookTone * 28,
              book % 2 ? 130 + bookTone * 20 : 104 + bookTone * 22,
              book % 2 ? 111 + bookTone * 20 : 78 + bookTone * 24, 1.08);
          }
        }
        break;
      }
      case 'pillar': {
        var pillarYaw = p.rot || 0;
        P.octagonal(p.x, p.y, 4, s.sx * 0.5, s.sy * 0.5, s.h - 8, 1, 0.86, pillarYaw,
          s.cr, s.cg, s.cb, false);
        P.octagonal(p.x, p.y, 0, s.sx * 0.62, s.sy * 0.62, 5, 1, 0.92, pillarYaw,
          s.cr * 0.9, s.cg * 0.9, s.cb * 0.94, true);
        P.octagonal(p.x, p.y, s.h - 4, s.sx * 0.62, s.sy * 0.62, 5, 0.85, 1, pillarYaw,
          s.cr, s.cg, s.cb, true);
        break;
      }
      case 'altar': {
        var altarYaw = p.rot || 0;
        P.box(p.x, p.y, 0, s.sx, s.sy, s.h, altarYaw, s.cr, s.cg, s.cb, s.top);
        P.box(p.x, p.y, s.h, s.sx * 0.72, s.sy * 0.72, s.h * 0.6, altarYaw,
          s.cr * 1.08, s.cg * 1.04, s.cb * 1.08, 1.22);
        // 石碗的低底与四边围口留出凹槽，俯视时能看见碗内。
        var bowlZ = s.h * 1.6, bowlX = s.sx * 0.34, bowlY = s.sy * 0.34;
        P.box(p.x, p.y, bowlZ, bowlX, bowlY, 0.8, altarYaw,
          s.cr * 0.42, s.cg * 0.44, s.cb * 0.48, 1);
        for (i = -1; i <= 1; i += 2) {
          P.localBox(p.x, p.y, altarYaw, i * bowlX * 0.5, 0, bowlZ,
            2, bowlY + 2, 3.5, s.cr * 0.86, s.cg * 0.86, s.cb * 0.9, 1.1);
          P.localBox(p.x, p.y, altarYaw, 0, i * bowlY * 0.5, bowlZ,
            bowlX, 2, 3.5, s.cr * 0.86, s.cg * 0.86, s.cb * 0.9, 1.1);
        }
        break;
      }
      case 'stele': {
        var steleYaw = p.rot || 0.785398;
        P.box(p.x, p.y, 0, s.sx, s.sy, s.h, steleYaw, s.cr, s.cg, s.cb, s.top);
        // 碑身上窄下宽，顶部有冠石，轮廓更接近纪念碑而不是长方柱
        P.box(p.x, p.y, 5, s.sx * 1.16, s.sy * 1.16, 4, steleYaw,
          s.cr * 0.82, s.cg * 0.82, s.cb * 0.86, 1.08);
        P.box(p.x, p.y, s.h - 4, s.sx * 1.18, s.sy * 1.18, 5, steleYaw,
          s.cr * 1.1, s.cg * 1.08, s.cb * 1.12, 1.24);
        P.box(p.x, p.y, s.h, s.sx * 0.8, s.sy * 0.8, 6, steleYaw,
          s.cr * 1.1, s.cg * 1.08, s.cb * 1.12, 1.24);
        // 碑面上的刻痕：加法广告牌，和剧情符文同一套语言
        var pulse = 0.7 + Math.sin(time * 1.3) * 0.3;
        P.billboardQuad(p.x, p.y, s.h * 0.62, 11, 118, 176, 168, 0.05 * pulse, 2);
        P.billboardQuad(p.x, p.y, s.h * 0.62, 6, 168, 216, 208, 0.09 * pulse, 2);
        break;
      }
      case 'door': {
        // 门框永远在：开着的门只剩下框，玩家一眼就知道"这里是通道"
        var fw = P.T * 0.09;
        P.box(p.x - s.sx * 0.5 + fw * 0.5, p.y, 0, fw, s.sy * 1.4, s.h + 5, p.rot,
          s.cr * 0.8, s.cg * 0.8, s.cb * 0.86, 1.08);
        P.box(p.x + s.sx * 0.5 - fw * 0.5, p.y, 0, fw, s.sy * 1.4, s.h + 5, p.rot,
          s.cr * 0.8, s.cg * 0.8, s.cb * 0.86, 1.08);
        if (!open) {
          P.box(p.x, p.y, 1, s.sx * 0.94, s.sy * 0.5, s.h, p.rot, s.cr, s.cg, s.cb, s.top);
          // 门板沿用家具木色，凹槽和一道横撑交代手工拼装感。
          for (i = -1; i <= 1; i += 2) {
            P.localBox(p.x, p.y, p.rot || 0, i * s.sx * .17, s.sy * .27, 3,
              .55, .5, s.h - 5, s.cr * .78, s.cg * .84, s.cb * .83, 1);
          }
          P.localBox(p.x, p.y, p.rot || 0, 0, s.sy * .29, s.h * .27,
            s.sx * .83, .7, 2.2, s.cr * 1.08, s.cg * 1.10, s.cb * 1.04, 1);
          // 门把手：一个亮点就够，像素尺寸下多了会糊
          var hx = p.x + Math.cos(p.rot || 0) * s.sx * 0.34;
          P.box(hx, p.y, s.h * 0.5, 3, 3, 3, p.rot, 214, 186, 120, 1.1);
        }
        break;
      }
      case 'barrel': {
        var barrelYaw = p.rot || 0.3927;
        // 中段鼓起，两端收拢；环箍紧贴桶板而非悬在桶外。
        P.octagonal(p.x, p.y, 0, s.sx * 0.54, s.sy * 0.54, s.h * 0.5,
          0.86, 1, barrelYaw, s.cr, s.cg, s.cb, false);
        P.octagonal(p.x, p.y, s.h * 0.5, s.sx * 0.54, s.sy * 0.54, s.h * 0.5,
          1, 0.86, barrelYaw, s.cr, s.cg, s.cb, true);
        for (var bi = 1; bi <= 3; bi++) {
          var hoop = bi === 2 ? 1.025 : 0.965;
          P.octagonal(p.x, p.y, s.h * (bi / 4) - 1, s.sx * 0.54, s.sy * 0.54, 2,
            hoop, hoop, barrelYaw, s.cr * 0.52, s.cg * 0.52, s.cb * 0.56, true);
        }
        P.octagonal(p.x, p.y, s.h, s.sx * 0.46, s.sy * 0.46, 1.2,
          1, 0.94, barrelYaw, s.cr * 1.16, s.cg * 1.14, s.cb * 1.18, true);
        break;
      }
      case 'rubble': {
        for (i = 0; i < 3; i++) {
          var a = G.hash2(Math.round(p.x), Math.round(p.y), 300 + i) * 6.283;
          lx = Math.cos(a) * s.sx * 0.3;
          ly = Math.sin(a) * s.sy * 0.3;
          var hh = s.h * (0.5 + G.hash2(Math.round(p.x), i, 311) * 0.8);
          P.box(p.x + lx, p.y + ly, 0, s.sx * 0.42, s.sy * 0.42, hh, a,
            s.cr, s.cg, s.cb, s.top);
        }
        break;
      }
      case 'lamp': {
        var lampOn = p.lit !== false;
        P.box(p.x, p.y, 0, s.sx * 1.5, s.sy * 1.5, 4, 0, s.cr * 0.8, s.cg * 0.8, s.cb * 0.84, 1.1);
        P.box(p.x, p.y, 4, s.sx * 0.6, s.sy * 0.6, s.h, 0, s.cr, s.cg, s.cb, s.top);
        // 灯头是光源本身（emitters 在灯头中心放了一盏），自发光
        P.emissive(lampOn);
        P.box(p.x, p.y, s.h + 4, s.sx * 1.1, s.sy * 1.1, 10, 0,
          lampOn ? 236 : 68, lampOn ? 206 : 66, lampOn ? 150 : 59, 1.2);
        P.emissive(false);
        if (lampOn) {
          // 灯自带的暖光：先画光晕再画灯头，底色才压得住
          P.billboardQuad(p.x, p.y, s.h + 9, 46, 168, 118, 52, 0.14 + Math.sin(time * 2.1) * 0.02, 2);
          P.billboardQuad(p.x, p.y, s.h + 9, 24, 236, 196, 128, 0.20, 2);
        }
        break;
      }
      default: {
        var crateYaw = p.rot || 0;
        P.box(p.x, p.y, 0, s.sx, s.sy, s.h, crateYaw, s.cr, s.cg, s.cb, s.top);
        // 木箱：横箍 + 交叉斜撑。斜撑只加两条薄盒，像素尺寸下能稳定读成木框。
        if (p.kind === 'crate' && s.h >= 12) {
          P.box(p.x, p.y, s.h * 0.28, s.sx * 1.06, s.sy * 1.06, 2, crateYaw,
            s.cr * 0.68, s.cg * 0.68, s.cb * 0.72, 1.05);
          P.box(p.x, p.y, s.h * 0.72, s.sx * 1.06, s.sy * 1.06, 2, crateYaw,
            s.cr * 0.68, s.cg * 0.68, s.cb * 0.72, 1.05);
          P.localBar(p.x, p.y, crateYaw, -s.sx * 0.42, -s.sy * 0.42, s.sx * 0.42, s.sy * 0.42,
            s.h, 2.4, 1.5, s.cr * 0.68, s.cg * 0.68, s.cb * 0.72);
          P.localBar(p.x, p.y, crateYaw, -s.sx * 0.42, s.sy * 0.42, s.sx * 0.42, -s.sy * 0.42,
            s.h + 0.05, 2.4, 1.5, s.cr * 0.68, s.cg * 0.68, s.cb * 0.72);
        }
      }
    }
  }

  /* 贴地类道具（血渍、法阵）：它们躺在 z≈0，和地板同层，
     混进 y 排序里会被实体踩出穿模，所以在实体之前单独一遍。 */
  function drawPropDecals(world, time) {
    if (!P || !world.props) return;
    var cam = P.camera();
    for (var i = 0; i < world.props.length; i++) {
      var p = world.props[i];
      if (p.kind !== 'blood' && p.kind !== 'sigil') continue;
      var r = Math.max(p.tw || 1, p.th || 1) * P.T * 0.5;
      if (Math.abs(p.x - cam.x) > 520 || p.y < cam.y - 520 || p.y > cam.y + 340) continue;
      if (p.kind === 'blood') {
        if (G.Blood && P.bloodDecal) {
          var variant = Math.floor(G.hash2(Math.round(p.x), Math.round(p.y), 811) * 8);
          P.bloodDecal(world, p.x, p.y, (p.tw || 1) * P.T * .5, (p.th || 1) * P.T * .5,
            p.rot || 0, G.Blood.texture(variant), .94, .08);
        }
      } else {
        var pulse = 0.72 + Math.sin(time * 1.7) * 0.28;
        P.flatQuad(p.x - r, p.y - r, p.x + r, p.y + r, 0.35, 70, 150, 168, 0.16 * pulse, 2);
        P.flatQuad(p.x - r * 0.62, p.y - r * 0.62, p.x + r * 0.62, p.y + r * 0.62, 0.4, 150, 220, 224, 0.14 * pulse, 2);
      }
    }
  }

  /* 和其他视图模块保持同一种导出形状：G.Views.<模块>.init/ready/draw*。
     第一块迁移时用的是 G.Views 平铺 API，这里收口，避免两套约定并存。 */
  G.Views = G.Views || {};
  G.Views.props = {
    init: function (prim) { P = prim; },
    ready: ready,
    propSize: propSize,
    drawProp: drawProp,
    drawPropDecals: drawPropDecals
  };
})(window);
