'use strict';
/* 道具贴图：渲染器的贴图面原语（texturedQuad）、木箱贴图的程序生成、木箱接入与回退。
   渲染相关的用例在 Node 里用真实的 render3d / lights / props 画进内存缓冲再量像素，不需要浏览器。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '../js', file), 'utf8');

const lamp = (x, y, z = 46, k = 1.6) => ({ x, y, z, R: 320, k, r: 1, g: .78, b: .5 });
const crate = (extra = {}) => ({ kind: 'crate', x: 320, y: 300, tw: 1, th: 1, rot: 0, solidNow: true, ...extra });

function stage(options = {}) {
  const buffers = [];
  const context = vm.createContext({ console, performance, document: { createElement() { return { getContext() { return {
    createImageData(w, h) { const data = { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; buffers.push(data); return data; },
    putImageData() {} }; } }; } } });
  context.window = context;
  vm.runInContext('var G = { Views: {} };', context);
  for (const file of ['core.js', 'lights.js', 'views/props.js']) vm.runInContext(read(file), context);
  const G = context.G;
  let port = null;
  G.Views.scene = { init(p) { port = p; }, ready: () => true, drawTorchGlow() {}, drawTorchFlame() {}, drawFadedWalls() {},
    drawWorld() { port.flatQuad(0, 0, 640, 640, 0, 120, 120, 120); } };
  G.Views.forestBoundary = { init() {}, items: () => [], draw() {} };
  G.Views.entities = { init() {}, ready: () => true, drawNPC() {}, drawEnemy() {}, drawBullet() {}, drawPickup() {}, drawPlayer() {} };
  vm.runInContext(read('render3d.js'), context);
  G.Render3D.emitters = world => world.sources;
  const noop = () => {}, ctx = { setTransform: noop, save: noop, restore: noop, drawImage: noop, translate: noop, scale: noop, fillRect: noop,
    createRadialGradient: () => ({ addColorStop: noop }), fillText: noop, strokeText: noop };
  const world = { W: 20, H: 20, seed: 1, floor: 1, light: 1, outdoors: !!options.outdoors, showPortal: false,
    props: options.props || [], sources: options.lamps || [], grid: new Uint8Array(400), isWall: () => false };
  // 玩家站在道具靠镜头一侧，道具不会触发掩体透视。
  const player = { kind: 'player', x: 320, y: 390, z: 0, r: 11, hp: 100, dirX: 0, dirY: 1 };
  const game = { state: 'playing', canvas: { width: 960 }, ctx, dpr: 1, world, player, enemies: [], pickups: [], bullets: [], time: 3 };
  G.Render3D.setQuality(options.quality || 'fine');
  const width = { fine: 640, balanced: 480, performance: 384 }[options.quality || 'fine'];
  const image = () => buffers.find(b => b.width === width).data;
  return { G, game, world, width, get port() { return port; },
    frame() { G.Render3D.snap(player.x, player.y); G.Render3D.render(game, 1 / 60); return new Uint8ClampedArray(image()); },
    snapshot() { return new Uint8ClampedArray(image()); },
    at(x, y, z) {
      const q = G.Render3D.project(x, y, z), k = (Math.floor(q.y) * width + Math.floor(q.x)) * 4, data = image();
      return [data[k], data[k + 1], data[k + 2]];
    },
    changed(before, after = image()) {
      const pixels = [];
      for (let k = 0; k < after.length; k += 4) {
        if (after[k] !== before[k] || after[k + 1] !== before[k + 1] || after[k + 2] !== before[k + 2]) pixels.push([after[k], after[k + 1], after[k + 2], k / 4]);
      }
      return pixels;
    } };
}
// 一级或多级的纯色贴图：每级一个倍率（128 = 基色原样）。
function flatLevels(width, height, ...ratios) {
  return ratios.map((ratio, level) => {
    const w = width >> level, h = height >> level;
    return { width: w, height: h, rgb: new Uint8Array(w * h * 3).fill(ratio) };
  });
}
// 竖直面：从 (x0, y) 到 (x1, y)，朝 +y（朝向镜头），底边离地 8，高 20。
const FRONT = { n: [0, 1, 0], v0: [300, 330, 8], v1: [340, 330, 8], v3: [300, 330, 28] };
// 水平面：离地 20，u 沿 +x，v 沿 -y（远离镜头）。
const TOP = { n: [0, 0, 1], v0: [300, 340, 20], v1: [340, 340, 20], v3: [300, 300, 20] };
// 绕竖轴转 35° 的竖直面：u 方向有明显的透视缩短。
const TURNED = (() => {
  const c = Math.cos(.61), s = Math.sin(.61);
  return { n: [s, c, 0], v0: [300, 330, 6], v1: [300 + 40 * c, 330 - 40 * s, 6], v3: [300, 330, 30] };
})();
const drawQuad = (port, q, levels, base = [150, 120, 80]) => port.texturedQuad(...q.n, ...base, ...q.v0, ...q.v1, ...q.v3, levels);
const pointOn = (q, u, v) => [0, 1, 2].map(i => q.v0[i] + (q.v1[i] - q.v0[i]) * u + (q.v3[i] - q.v0[i]) * v);

test('a uniform texture reproduces the flat face: same coverage, same colour, same depth', () => {
  for (const quad of [FRONT, TOP, TURNED]) {
    const s = stage({ lamps: [lamp(240, 380)] }), base = [150, 120, 80], before = s.frame();
    drawQuad(s.port, quad, flatLevels(8, 8, 96), base);          // 96 / 128 = 0.75
    const textured = s.changed(before);
    const flat = stage({ lamps: [lamp(240, 380)] }), blank = flat.frame(), far = pointOn(quad, 1, 1), v1 = quad.v1, v3 = quad.v3;
    flat.port.face(...quad.n, ...base.map(c => c * .75), ...quad.v0, ...v1, ...far, ...v3);
    const reference = flat.changed(blank);
    assert.ok(textured.length > 300, 'quad covers ' + textured.length + ' pixels');
    assert.ok(Math.abs(textured.length - reference.length) <= Math.sqrt(reference.length) * 3, `coverage ${textured.length} vs ${reference.length}`);
    // 平面是逐面一个颜色；贴图面在四角采光后双线性过渡，面内均值应与它一致。
    const mean = list => [0, 1, 2].map(i => list.reduce((sum, c) => sum + c[i], 0) / list.length);
    const a = mean(textured), b = mean(reference);
    a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) <= Math.max(6, b[i] * .12), `channel ${i}: ${value} vs ${b[i]}`));
    // 深度：贴在后面 0.5 单位的平面被挡住，贴在前面 0.5 单位的平面盖上来。
    const shift = d => p => p.map((value, i) => value + quad.n[i] * d), painted = s.snapshot();
    // 后面那块缩进一圈：平移后的面在屏幕上会从原轮廓边上露出不到一个像素，那不是深度问题。
    const inner = [[.1, .1], [.9, .1], [.9, .9], [.1, .9]].map(([u, v]) => pointOn(quad, u, v));
    s.port.face(...quad.n, 255, 0, 255, ...inner.flatMap(shift(-.5)));
    assert.equal(s.changed(painted).length, 0, 'a face behind the textured quad stays hidden');
    s.port.face(...quad.n, 255, 0, 255, ...[quad.v0, v1, far, v3].flatMap(shift(.5)));
    assert.ok(s.changed(painted).length > textured.length * .9, 'a face in front covers it');
  }
});

test('texels land where perspective-correct mapping puts them, on upright, level and turned quads', () => {
  const W = 5, H = 4;
  for (const quad of [FRONT, TOP, TURNED]) {
    // 每个纹素一个不同的倍率；再用“整面都是这个倍率”的参照帧取同一像素比较。
    const levels = [{ width: W, height: H, rgb: new Uint8Array(W * H * 3) }];
    for (let i = 0; i < W * H; i++) levels[0].rgb.fill(40 + i * 9, i * 3, i * 3 + 3);
    const s = stage({ lamps: [lamp(240, 380)] }); s.frame(); drawQuad(s.port, quad, levels);
    for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) {
      const reference = stage({ lamps: [lamp(240, 380)] }); reference.frame();
      drawQuad(reference.port, quad, flatLevels(1, 1, 40 + (ty * W + tx) * 9));
      const point = pointOn(quad, (tx + .5) / W, (ty + .5) / H);
      assert.deepEqual(s.at(...point), reference.at(...point), `texel ${tx},${ty}`);
    }
    // 相邻纹素确实不同色：上面的相等不是因为整面一个颜色。
    assert.notDeepEqual(s.at(...pointOn(quad, .1, .125)), s.at(...pointOn(quad, .9, .875)));
  }
});

test('mip levels follow the on-screen footprint and blend between neighbours', () => {
  const ratio = (s, levels) => {
    s.frame(); drawQuad(s.port, FRONT, levels, [128, 128, 128]);
    const reference = stage({ lamps: [lamp(240, 380)] }); reference.frame(); drawQuad(reference.port, FRONT, flatLevels(1, 1, 128), [128, 128, 128]);
    const point = pointOn(FRONT, .5, .5);
    return s.at(...point)[0] / reference.at(...point)[0];
  };
  // 16 纹素铺在 40 单位（约 56 像素）上：放大，只用最细一级。
  const magnified = ratio(stage({ lamps: [lamp(240, 380)] }), flatLevels(16, 16, 64, 128, 255));
  assert.ok(Math.abs(magnified - .5) < .06, 'finest level only: ' + magnified);
  // 128×64 纹素铺在同一个面上（40×20 单位）：一个像素跨两到三个纹素，落在第 1、2 级之间。
  const minified = ratio(stage({ lamps: [lamp(240, 380)] }), flatLevels(128, 64, 64, 128, 255));
  assert.ok(minified > 1.05 && minified < 1.95, 'between levels 1 and 2: ' + minified);
  // 512 纹素：超出最粗一级，停在最后一级，不越界。
  const coarsest = ratio(stage({ lamps: [lamp(240, 380)] }), flatLevels(512, 512, 64, 128, 255));
  assert.ok(Math.abs(coarsest - 255 / 128) < .12, 'clamped to the last level: ' + coarsest);
  // 低分辨率档位下同一张贴图更早换到粗一级（40×20 纹素：精细档约 1 纹素/像素，性能档约 1.7）。
  const fine = ratio(stage({ lamps: [lamp(240, 380)] }), flatLevels(40, 20, 64, 255));
  const coarse = ratio(stage({ lamps: [lamp(240, 380)], quality: 'performance' }), flatLevels(40, 20, 64, 255));
  assert.ok(coarse > fine + .2, `performance ${coarse} vs fine ${fine}`);
});

test('relief follows the real light direction and leaves no painted highlight in ambient light', () => {
  const tilted = slope => [{ width: 4, height: 4, rgb: new Uint8Array(48).fill(128),
    normalU: new Int8Array(16).fill(slope), normalV: new Int8Array(16) }];
  const level = (lamps, slope) => {
    const s = stage({ lamps }); s.frame(); drawQuad(s.port, TOP, tilted(slope), [160, 160, 160]);
    return s.at(...pointOn(TOP, .5, .5))[0];
  };
  // 顶面的 u 是 +x：灯在 +x 一侧时，朝 +u 倾斜的表面更亮；灯换到 -x 一侧则反过来。
  const east = [lamp(420, 320, 40)], west = [lamp(220, 320, 40)];
  assert.ok(level(east, 90) > level(east, 0) + 8 && level(east, 0) > level(east, -90) + 8,
    `lamp east: ${level(east, 90)} / ${level(east, 0)} / ${level(east, -90)}`);
  assert.ok(level(west, -90) > level(west, 0) + 8 && level(west, 0) > level(west, 90) + 8,
    `lamp west: ${level(west, -90)} / ${level(west, 0)} / ${level(west, 90)}`);
  // 没有灯：只剩环境光和场景那束很弱的补光（从 -x 一侧来）。起伏只按这束补光变化，
  // 幅度很小，方向也对 —— 贴图本身没有画死的亮边。
  const dim = [level([], 90), level([], 0), level([], -90)];
  assert.ok(dim[2] >= dim[1] && dim[1] >= dim[0] && dim[2] - dim[0] <= 8, 'fill light only: ' + dim);
});

test('cover redraw blends the whole quad once and does not write depth', () => {
  const s = stage({ lamps: [lamp(240, 380)] }), before = s.frame(), point = pointOn(FRONT, .5, .5);
  const ground = s.at(...point);
  s.port.beginCover(.5); drawQuad(s.port, FRONT, flatLevels(4, 4, 128)); s.port.endCover();
  const half = s.at(...point);
  const solid = stage({ lamps: [lamp(240, 380)] }); solid.frame(); drawQuad(solid.port, FRONT, flatLevels(4, 4, 128));
  const full = solid.at(...point);
  half.forEach((value, i) => assert.ok(Math.abs(value - (ground[i] + full[i]) / 2) <= 3, `channel ${i}: ${value} between ${ground[i]} and ${full[i]}`));
  // 没写深度：随后画在它后面的面仍然能画上去。
  const blended = s.snapshot(), back = [FRONT.v0, FRONT.v1, pointOn(FRONT, 1, 1), FRONT.v3].flatMap(p => [p[0], p[1] - 3, p[2]]);
  s.port.face(0, 1, 0, 255, 0, 255, ...back);
  assert.ok(s.changed(blended).length > 300);
  assert.ok(s.changed(before).length > 0);
});

test('missing or empty textures fall back to a flat face, and back faces are culled', () => {
  const s = stage({ lamps: [lamp(240, 380)] }), before = s.frame();
  drawQuad(s.port, FRONT, null);
  const fallback = s.changed(before).length;
  assert.ok(fallback > 300);
  const colours = new Set(s.changed(before).map(c => c.slice(0, 3).join()));
  assert.equal(colours.size, 1, 'flat fallback is a single colour');
  const away = stage({ lamps: [lamp(240, 380)] }), blank = away.frame();
  away.port.texturedQuad(0, -1, 0, 150, 120, 80, ...FRONT.v1, ...FRONT.v0, FRONT.v1[0], FRONT.v1[1], FRONT.v3[2], flatLevels(4, 4, 128));
  assert.equal(away.changed(blank).length, 0);
  assert.equal(away.G.Render3D.stats().propSurfaces, 0);
});

test('crate textures are deterministic, bounded, mipped and centred on the base colour', () => {
  const a = stage(), b = stage(), props = a.G.Views.props, seen = new Set();
  for (let i = 0; i < 40; i++) {
    const p = crate({ x: 100 + i * 37, y: 80 + i * 53 });
    const skin = props.crateTexture(p), other = b.G.Views.props.crateTexture(p);
    seen.add(skin.side);
    for (const face of ['side', 'top']) {
      assert.equal(skin[face].length, 3);
      skin[face].forEach((level, n) => {
        assert.equal(level.width, 32 >> n); assert.equal(level.height, (face === 'side' ? 24 : 32) >> n);
        assert.equal(level.rgb.length, level.width * level.height * 3);
        assert.equal(level.normalU.length, level.width * level.height);
        assert.deepEqual(Array.from(level.rgb), Array.from(other[face][n].rgb), 'same pixels in a second runtime');
        assert.deepEqual(Array.from(level.normalU), Array.from(other[face][n].normalU));
      });
      // 平均倍率略低于 1（板缝、横木条比板面深），不会让木箱整体变亮或明显变暗。
      const rgb = skin[face][0].rgb, mean = rgb.reduce((sum, v) => sum + v, 0) / rgb.length / 128;
      assert.ok(mean > .78 && mean < 1.0, face + ' mean ratio ' + mean);
      // 起伏没有整体偏向：板缝两侧的坡度相互抵消，贴图里没有“画死”的受光方向。
      for (const key of ['normalU', 'normalV']) {
        const normal = skin[face][0][key], bias = normal.reduce((sum, v) => sum + v, 0) / normal.length;
        assert.ok(Math.abs(bias) < 3 && normal.some(v => v > 20) && normal.some(v => v < -20), `${face} ${key} bias ${bias}`);
      }
      // 每级 mip 的平均值与上一级一致。
      const level = n => skin[face][n].rgb.reduce((sum, v) => sum + v, 0) / skin[face][n].rgb.length;
      assert.ok(Math.abs(level(0) - level(1)) < 1 && Math.abs(level(1) - level(2)) < 1);
    }
  }
  const stats = props.propTextureStats();
  assert.equal(seen.size, 4, 'four variants across different positions');
  assert.equal(stats.crateVariants, 4);
  assert.equal(stats.bytes, 4 * 11760);
  assert.ok(stats.bytes <= stats.budget);
  // 同一个木箱每次拿到同一份贴图，不会重复生成。
  assert.equal(props.crateTexture(crate()), props.crateTexture(crate()));
  assert.equal(props.propTextureStats().bytes, stats.bytes);
});

test('a crate submits five textured quads on the box corners; legacy ports and the performance tier keep the flat model', () => {
  const context = vm.createContext({ console });
  vm.runInContext('var window = globalThis; var G = { Views: {} };', context);
  for (const file of ['core.js', 'views/props.js']) vm.runInContext(read(file), context);
  const props = context.G.Views.props, calls = [];
  let quality = 2;
  const port = { T: 32, PROP_KINDS: { crate: { fw: .8, fd: .8, h: 18, r: 148, g: 117, b: 76, top: 1.12 } },
    coverDrawing: () => false, emissive() {}, qualityLevel: () => quality };
  for (const name of ['box', 'localBox', 'localBar', 'octagonal', 'face', 'tri', 'castShadow', 'shadowDisc', 'texturedQuad']) {
    port[name] = (...args) => calls.push({ name, args });
  }
  props.init(port);
  const draw = p => { calls.length = 0; props.drawProp(p, 3); return calls.slice(); };
  for (const rot of [0, .7, Math.PI / 2]) {
    const p = crate({ rot }), quads = draw(p).filter(c => c.name === 'texturedQuad');
    assert.equal(quads.length, 5);
    const skin = props.crateTexture(p), c = Math.cos(rot), s = Math.sin(rot), half = 32 * .8 / 2;
    quads.forEach((call, index) => {
      const [nx, ny, nz, cr, cg, cb, x0, y0, z0, x1, y1, z1, x3, y3, z3, levels] = call.args;
      assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 1e-12);
      const a = [x1 - x0, y1 - y0, z1 - z0], b = [x3 - x0, y3 - y0, z3 - z0];
      assert.ok(Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) < 1e-9, 'rectangular');
      assert.ok(Math.abs(a[0] * nx + a[1] * ny + a[2] * nz) < 1e-9 && Math.abs(b[0] * nx + b[1] * ny + b[2] * nz) < 1e-9, 'normal is perpendicular');
      // 五个面的 u、v 朝向一致，贴图从外面看都不镜像。这个世界是“x 向右、y 朝镜头、z 向上”，
      // 是左手系，所以 u × v 与外法线反向才是正的。
      const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      assert.ok(cross[0] * nx + cross[1] * ny + cross[2] * nz < 0, 'face ' + index + ' is not mirrored');
      // 面心落在盒子表面上。
      const centre = [x0 + (a[0] + b[0]) / 2 - p.x, y0 + (a[1] + b[1]) / 2 - p.y, z0 + (a[2] + b[2]) / 2];
      const local = [centre[0] * c + centre[1] * s, -centre[0] * s + centre[1] * c, centre[2]];
      if (index < 4) {
        assert.equal(levels, skin.side); assert.deepEqual([cr, cg, cb], [148, 117, 76]);
        assert.ok(Math.abs(Math.max(Math.abs(local[0]), Math.abs(local[1])) - half) < 1e-9 && Math.abs(local[2] - 9) < 1e-9);
      } else {
        assert.equal(levels, skin.top); assert.deepEqual([nx, ny, nz], [0, 0, 1]);
        assert.ok(Math.abs(cr - 148 * 1.12) < 1e-9 && Math.abs(local[0]) < 1e-9 && Math.abs(local[1]) < 1e-9 && local[2] === 18);
      }
    });
    // 贴图里已有横木条和斜撑：不再提交那四个薄盒，只留四角黄铜包件和铆钉。
    assert.equal(draw(p).filter(c => c.name === 'localBar').length, 0);
    assert.ok(draw(p).some(c => c.name !== 'texturedQuad' && c.name !== 'castShadow' && c.name !== 'shadowDisc'));
  }
  // 地图或编辑器指定的颜色、高度照常生效。
  const custom = draw(crate({ color: [17, 34, 51], h: 50 })).filter(c => c.name === 'texturedQuad');
  assert.deepEqual(custom[0].args.slice(3, 6), [17, 34, 51]); assert.equal(custom[4].args[8], 50);
  const textured = draw(crate());
  quality = 0;
  const flat = draw(crate());
  assert.equal(flat.filter(c => c.name === 'texturedQuad').length, 0);
  assert.equal(flat.filter(c => c.name === 'box').length, 3); assert.equal(flat.filter(c => c.name === 'localBar').length, 2);
  quality = 2; delete port.texturedQuad; props.init(port);
  assert.deepEqual(draw(crate()), flat, 'ports without texturedQuad draw the same flat model');
  // 矮于 12 的木箱一直是不带木条的小盒子，保持不变；其他道具不走贴图面。
  quality = 2; port.texturedQuad = (...args) => calls.push({ name: 'texturedQuad', args }); props.init(port);
  assert.equal(draw(crate({ h: 8 })).filter(c => c.name === 'texturedQuad').length, 0);
  assert.ok(textured.length < flat.length, `textured crate submits fewer primitives: ${textured.length} vs ${flat.length}`);
});

test('in a rendered scene the crate shows wood detail without changing its overall brightness', () => {
  const lamps = [lamp(240, 380)];
  const textured = stage({ lamps, props: [crate()] }), flat = stage({ lamps, props: [crate()], quality: 'fine' });
  const empty = stage({ lamps }).frame();
  const fine = textured.frame(), stats = textured.G.Render3D.stats();
  // 镜头在 +y 一侧俯视：能看到的是正面和顶面（箱子正对镜头时两个侧面背向或贴着视线）。
  assert.ok(stats.propSurfaces >= 2 && stats.propSurfaces <= 3, 'visible textured faces: ' + stats.propSurfaces);
  assert.ok(stats.propPixels > 600 && stats.propPixels < 4000, 'textured pixels: ' + stats.propPixels);
  // 同一个场景关掉贴图面：走原来的纯色盒子。
  delete flat.port.texturedQuad;
  const plain = flat.frame();
  assert.equal(flat.G.Render3D.stats().propSurfaces, 0);
  const body = image => { const list = []; for (let k = 0; k < image.length; k += 4) if (image[k] !== empty[k] || image[k + 1] !== empty[k + 1] || image[k + 2] !== empty[k + 2]) list.push([image[k], image[k + 1], image[k + 2]]); return list; };
  const a = body(fine), b = body(plain);
  const tones = list => new Set(list.map(c => c.join())).size, mean = list => list.reduce((sum, c) => sum + c[0] * .3 + c[1] * .59 + c[2] * .11, 0) / list.length;
  assert.ok(tones(a) > tones(b) * 2, `tones ${tones(a)} vs ${tones(b)}`);
  assert.ok(mean(a) > mean(b) * .8 && mean(a) < mean(b) * 1.15, `brightness ${mean(a)} vs ${mean(b)}`);
  // 仍是暖色木头：红 > 绿 > 蓝 的像素占大多数。
  assert.ok(a.filter(c => c[0] >= c[1] && c[1] >= c[2]).length > a.length * .8);
  // 画面稳定：同一帧画两次逐像素相同。
  assert.deepEqual(Buffer.from(textured.frame()), Buffer.from(fine));
  // 性能档不画贴图面；石质道具（石柱）不走贴图面。
  const low = stage({ lamps, props: [crate()], quality: 'performance' }); low.frame();
  assert.equal(low.G.Render3D.stats().propSurfaces, 0);
  const pillar = stage({ lamps, props: [{ kind: 'pillar', x: 320, y: 300, tw: 1, th: 1, rot: 0, solidNow: true }] }); pillar.frame();
  assert.equal(pillar.G.Render3D.stats().propSurfaces, 0);
});

/* ---------------- 书桌与书架 ---------------- */
const desk = (extra = {}) => ({ kind: 'desk', x: 320, y: 300, tw: 1.2, th: .8, rot: 0, solidNow: true, ...extra });
const shelf = (extra = {}) => ({ kind: 'shelf', x: 320, y: 300, tw: 1.2, th: .8, rot: 0, solidNow: true, ...extra });
// 只记录提交的图元，不真正光栅化；尺寸表与渲染器里的 PROP_KINDS 相同。
function recorder() {
  const context = vm.createContext({ console });
  vm.runInContext('var window = globalThis; var G = { Views: {} };', context);
  for (const file of ['core.js', 'views/props.js']) vm.runInContext(read(file), context);
  const props = context.G.Views.props, calls = [], state = { quality: 2 };
  const port = { T: 32, PROP_KINDS: { crate: { fw: .8, fd: .8, h: 18, r: 148, g: 117, b: 76, top: 1.12 },
    desk: { fw: .92, fd: .6, h: 20, r: 146, g: 111, b: 72, top: 1.12 }, shelf: { fw: .94, fd: .42, h: 42, r: 112, g: 94, b: 66, top: 1.1 },
    barrel: { fw: .66, fd: .66, h: 22, r: 126, g: 102, b: 71, top: 1.1 } },
    coverDrawing: () => false, emissive() {}, qualityLevel: () => state.quality, localToWorld: (x, y) => ({ x, y }) };
  const names = ['box', 'localBox', 'localBar', 'octagonal', 'face', 'tri', 'castShadow', 'shadowDisc', 'texturedQuad', 'texturedOctagon'];
  for (const name of names) port[name] = (...args) => calls.push({ name, args });
  props.init(port);
  return { props, port, state, draw(p) { calls.length = 0; props.drawProp(p, 3); return calls.slice(); },
    count: (list, name) => list.filter(c => c.name === name).length,
    quads: list => list.filter(c => c.name === 'texturedQuad').map(c => {
      const [nx, ny, nz, cr, cg, cb, x0, y0, z0, x1, y1, z1, x3, y3, z3, levels] = c.args;
      return { n: [nx, ny, nz], colour: [cr, cg, cb], levels, z: [z0, z3], width: Math.hypot(x1 - x0, y1 - y0, z1 - z0),
        height: Math.hypot(x3 - x0, y3 - y0, z3 - z0), centre: [(x1 + x3) / 2, (y1 + y3) / 2, (z1 + z3) / 2] };
    }) };
}
const near = (a, b, tolerance = 1e-9) => Math.abs(a - b) <= tolerance;

test('wood textures are deterministic, mipped, bounded and only generated when a prop needs them', () => {
  const a = recorder(), b = recorder();
  assert.equal(a.props.propTextureStats().woodTextures, 0);
  const sizes = { deskTop: [48, 16, 3], deskApron: [32, 8, 2], shelfSide: [16, 48, 2], shelfTop: [48, 16, 3], shelfBack: [32, 40, 3] };
  const seen = {};
  for (let i = 0; i < 24; i++) for (const [name, [width, height, count]] of Object.entries(sizes)) {
    const p = { x: 90 + i * 41, y: 70 + i * 29 }, levels = a.props.woodTexture(name, p), other = b.props.woodTexture(name, p);
    (seen[name] = seen[name] || new Set()).add(levels);
    assert.equal(levels.length, count, name);
    levels.forEach((level, n) => {
      assert.equal(level.width, width >> n); assert.equal(level.height, height >> n);
      assert.deepEqual(Array.from(level.rgb), Array.from(other[n].rgb), name + ' is identical in a second runtime');
      // 围板只有约六个像素高：不带起伏数据，渲染器对它只采四次光照。
      assert.equal(!!level.normalU, name !== 'deskApron', name);
    });
    const rgb = levels[0].rgb, mean = rgb.reduce((sum, v) => sum + v, 0) / rgb.length / 128;
    assert.ok(mean > .8 && mean < 1.02, name + ' mean ratio ' + mean);
    if (levels[0].normalU) {
      for (const key of ['normalU', 'normalV']) {
        const bias = levels[0][key].reduce((sum, v) => sum + v, 0) / levels[0][key].length;
        assert.ok(Math.abs(bias) < 3, `${name} ${key} bias ${bias}`);
      }
    }
  }
  for (const name of Object.keys(sizes)) assert.equal(seen[name].size, 2, name + ' has two variants');
  const stats = a.props.propTextureStats();
  assert.equal(stats.woodTextures, 10); assert.equal(stats.maxWoodTextures, 10);
  assert.equal(stats.bytes, 2 * (5040 + 960 + 4800 + 5040 + 8400));
  // 加上四套木箱贴图也在预算内。
  for (let i = 0; i < 40; i++) a.props.crateTexture(crate({ x: 100 + i * 37, y: 80 + i * 53 }));
  const all = a.props.propTextureStats();
  assert.equal(all.bytes, 48480 + 47040); assert.ok(all.bytes <= all.budget);
});

test('a desk textures its top and apron; a shelf textures its top, outer sides and back', () => {
  const r = recorder();
  for (const rot of [0, Math.PI / 2, 2.2]) {
    const c = Math.cos(rot), s = Math.sin(rot);
    // 书桌：桌板顶面一张，围板四面各一张；桌板的四条窄边是纯色面。
    const d = desk({ rot }), deskCalls = r.draw(d), dq = r.quads(deskCalls), sx = 1.2 * 32 * .92, sy = .8 * 32 * .6;
    assert.equal(dq.length, 5);
    const top = dq.find(q => q.n[2] === 1), apron = dq.filter(q => q.n[2] === 0);
    assert.equal(top.levels, r.props.woodTexture('deskTop', d));
    assert.ok(near(top.z[0], 23) && near(top.width, sx * 1.04) && near(top.height, sy * 1.06), 'tabletop spans the whole board');
    assert.ok(near(top.centre[0], d.x) && near(top.centre[1], d.y));
    top.colour.forEach((value, i) => assert.ok(near(value, [146, 111, 72][i] * 1.14)));
    assert.equal(apron.length, 4);
    for (const q of apron) {
      assert.equal(q.levels, r.props.woodTexture('deskApron', d));
      assert.ok(near(q.z[0], 14) && near(q.z[1], 20) && near(Math.hypot(...q.n), 1));
      // 面心沿法线方向离桌心半个围板的宽或深。
      const out = (q.centre[0] - d.x) * q.n[0] + (q.centre[1] - d.y) * q.n[1], along = Math.abs(q.n[0] * c + q.n[1] * s) > .5;
      assert.ok(near(out, (along ? sx * .88 : sy * .86) / 2), 'apron face sits on the apron box');
    }
    const flatEdges = deskCalls.filter(call => call.name === 'face' && near(call.args[8], 20) && near(call.args[14], 23));
    assert.equal(flatEdges.length, 4, 'four plain board edges');
    // 书架：背板朝外一面、两块侧板朝外一面、顶板顶面。
    const b = shelf({ rot }), shelfCalls = r.draw(b), sq = r.quads(shelfCalls), bx = 1.2 * 32 * .94, by = .8 * 32 * .42;
    assert.equal(sq.length, 4);
    const back = sq.find(q => q.levels === r.props.woodTexture('shelfBack', b));
    const sides = sq.filter(q => q.levels === r.props.woodTexture('shelfSide', b));
    const lid = sq.find(q => q.levels === r.props.woodTexture('shelfTop', b));
    assert.ok(back && lid && sides.length === 2);
    assert.ok(near(back.n[0], s) && near(back.n[1], -c), 'back panel faces away from the books');
    assert.ok(near(back.width, bx) && near(back.height, 42) && near(back.z[0], 0));
    assert.ok(near((back.centre[0] - b.x) * back.n[0] + (back.centre[1] - b.y) * back.n[1], by * .5 + .04), 'back panel sits proud of the shelf-board ends');
    assert.ok(near(sides[0].n[0], -sides[1].n[0]) && near(sides[0].n[1], -sides[1].n[1]), 'the two side panels face outwards');
    for (const q of sides) {
      assert.ok(near(Math.abs(q.n[0] * c + q.n[1] * s), 1) && near(q.width, by) && near(q.height, 44));
      const out = (q.centre[0] - b.x) * q.n[0] + (q.centre[1] - b.y) * q.n[1];
      assert.ok(near(out, bx * .5 + .04), 'outer face of the side panel, proud of the shelf-board ends');
    }
    assert.ok(lid.n[2] === 1 && near(lid.z[0], 44) && near(lid.width, bx) && near(lid.height, by));
    // 被顶板盖住的三个顶面不提交：没有任何纯色面与顶板顶面同高。
    assert.equal(shelfCalls.filter(call => call.name === 'face' && call.args[2] === 1 && near(call.args[8], 44)).length, 0);
  }
});

test('wooden furniture keeps its flat model on the performance tier and on legacy ports', () => {
  const r = recorder();
  for (const make of [desk, shelf]) {
    const textured = r.draw(make());
    r.state.quality = 0;
    const flat = r.draw(make());
    assert.equal(r.count(flat, 'texturedQuad'), 0);
    r.state.quality = 2;
    const saved = r.port.texturedQuad; delete r.port.texturedQuad; r.props.init(r.port);
    assert.deepEqual(r.draw(make()), flat, 'ports without texturedQuad draw the same flat model');
    r.port.texturedQuad = saved; r.props.init(r.port);
    assert.ok(r.count(textured, 'texturedQuad') >= 4);
    // 贴图版去掉了被贴图取代的薄盒：书桌少两道桌面笔触和两条拼板，书架只是换了画法。
    assert.ok(r.count(textured, 'box') + r.count(textured, 'localBox') < r.count(flat, 'box') + r.count(flat, 'localBox'));
    // 书、抽屉、桌腿、书脊这些小部件两种画法下完全相同。
    const small = list => list.filter(c => c.name === 'localBox' && c.args[7] * c.args[6] < 60).length;
    if (make === shelf) assert.equal(r.count(textured, 'localBox') - small(textured) <= r.count(flat, 'localBox') - small(flat), true);
  }
});

test('rendered desks and shelves gain wood detail at the same overall brightness, from every side', () => {
  const lamps = [lamp(240, 380)], empty = stage({ lamps }).frame();
  const body = image => { const list = []; for (let k = 0; k < image.length; k += 4) if (image[k] !== empty[k] || image[k + 1] !== empty[k + 1] || image[k + 2] !== empty[k + 2]) list.push([image[k], image[k + 1], image[k + 2]]); return list; };
  const tones = list => new Set(list.map(c => c.join())).size, mean = list => list.reduce((sum, c) => sum + c[0] * .3 + c[1] * .59 + c[2] * .11, 0) / list.length;
  // 书架正对镜头时，贴图面只有顶板那一窄条（书和层板挡住了其余部分），色阶只要求不减少；
  // 从背后和侧面看，背板和侧板是画面主体。
  for (const [label, prop, minimum, gain] of [['desk', desk(), 400, 1.15], ['shelf front', shelf(), 150, 1],
    ['shelf from behind', shelf({ rot: Math.PI }), 1200, 1.15], ['shelf side-on', shelf({ rot: Math.PI / 2 }), 300, 1.15]]) {
    const textured = stage({ lamps, props: [{ ...prop }] }), flat = stage({ lamps, props: [{ ...prop }] });
    const fine = textured.frame(), stats = textured.G.Render3D.stats();
    assert.ok(stats.propSurfaces >= 1 && stats.propPixels >= minimum, `${label}: ${stats.propSurfaces} faces, ${stats.propPixels} pixels`);
    delete flat.port.texturedQuad;
    const plain = flat.frame(), a = body(fine), b = body(plain);
    assert.equal(flat.G.Render3D.stats().propSurfaces, 0);
    assert.ok(Math.abs(a.length - b.length) < b.length * .06, `${label}: same silhouette ${a.length} vs ${b.length}`);
    assert.ok(tones(a) >= tones(b) * gain, `${label}: tones ${tones(a)} vs ${tones(b)}`);
    assert.ok(mean(a) > mean(b) * .85 && mean(a) < mean(b) * 1.12, `${label}: brightness ${mean(a)} vs ${mean(b)}`);
    assert.deepEqual(Buffer.from(textured.frame()), Buffer.from(fine), label + ': stable between frames');
  }
});

test('textured panels are not speckled by the coplanar ends of the shelf boards', () => {
  const lamps = [lamp(240, 380)];
  for (const rot of [Math.PI, Math.PI / 2, -Math.PI / 2, 2.6]) {
    const full = stage({ lamps, props: [shelf({ rot })] }), only = stage({ lamps, props: [shelf({ rot })] });
    // 第二个场景只留贴图面：纯色图元全部换成空函数。
    for (const name of ['box', 'localBox', 'localBar', 'face', 'tri', 'octagonal']) only.port[name] = () => {};
    full.frame(); only.frame();
    const b = full.world.props[0], c = Math.cos(rot), s = Math.sin(rot), bx = 1.2 * 32 * .94, by = .8 * 32 * .42;
    const local = (lx, ly, z) => [b.x + lx * c - ly * s, b.y + lx * s + ly * c, z];
    let compared = 0;
    // 高度只取到 36：再往上，顶部的压顶木条本来就比侧板宽，会挡住侧板的上沿。
    // 横向离板边留 3/16：紧贴轮廓的那一个像素可能落在相邻的纯色窄面上，那不是深度冲突。
    for (let i = 3; i <= 13; i++) for (let j = 1; j < 14; j++) {
      const u = i / 16, v = j / 16;
      // 背板外表面与两块侧板外表面上的点，各带一个朝外的局部法线。背向镜头的面被剔除了，跳过。
      for (const [lx, ly, nx, ny] of [[(u - .5) * bx, -by * .5 - .04, 0, -1], [bx * .5 + .04, (u - .5) * by, 1, 0], [-bx * .5 - .04, (u - .5) * by, -1, 0]]) {
        const point = local(lx, ly, v * 42), outward = local(lx + nx, ly + ny, v * 42);
        if (full.G.Render3D.project(...outward).depth >= full.G.Render3D.project(...point).depth) continue;
        assert.deepEqual(full.at(...point), only.at(...point), `rot ${rot} at ${point.map(n => n.toFixed(1))}`);
        compared++;
      }
    }
    assert.ok(compared >= 140, 'visible panel samples: ' + compared);
    assert.ok(only.G.Render3D.stats().propPixels > 300);
  }
});

/* ---------------- 梯形面、八边形面与木桶 ---------------- */
// 竖直梯形：下边 40 宽，上边是下边的 k 倍并居中，朝 +y。v3 是真实的左上角。
const trapezoid = k => ({ n: [0, 1, 0], v0: [300, 330, 6], v1: [340, 330, 6], v3: [300 + 20 * (1 - k), 330, 30], k });
const onTrapezoid = (q, u, v) => {
  const s = .5 + (u - .5) * (1 + (q.k - 1) * v);
  return [300 + 40 * s, 330, q.v0[2] + (q.v3[2] - q.v0[2]) * v];
};
const drawTrapezoid = (port, q, levels, base = [150, 120, 80]) => port.texturedQuad(...q.n, ...base, ...q.v0, ...q.v1, ...q.v3, levels, q.k);

test('a tapered quad covers exactly its trapezoid and stretches every texture row to the full width', () => {
  const W = 6, H = 4;
  for (const k of [.6, 1.4]) {
    const q = trapezoid(k), levels = [{ width: W, height: H, rgb: new Uint8Array(W * H * 3) }];
    for (let i = 0; i < W * H; i++) levels[0].rgb.fill(30 + i * 8, i * 3, i * 3 + 3);
    const s = stage({ lamps: [lamp(240, 380)] }), before = s.frame();
    drawTrapezoid(s.port, q, levels);
    const covered = s.changed(before).length;
    // 覆盖范围与同样四个角的纯色面一致，比外接矩形小。
    const flat = stage({ lamps: [lamp(240, 380)] }), blank = flat.frame();
    drawTrapezoid(flat.port, q, null);
    const reference = flat.changed(blank).length, wide = Math.max(1, k);
    assert.ok(Math.abs(covered - reference) <= Math.sqrt(reference) * 3, `k=${k}: ${covered} vs ${reference}`);
    const box = stage({ lamps: [lamp(240, 380)] }), empty = box.frame();
    box.port.texturedQuad(0, 1, 0, 150, 120, 80, 320 - 20 * wide, 330, 6, 320 + 20 * wide, 330, 6, 320 - 20 * wide, 330, 30, flatLevels(1, 1, 128));
    assert.ok(covered < box.changed(empty).length * .9, 'smaller than the bounding rectangle');
    // 每个纹素都落在梯形里对应的位置：包括最窄一行的最左、最右两列。
    for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) {
      const single = stage({ lamps: [lamp(240, 380)] }); single.frame();
      drawTrapezoid(single.port, q, flatLevels(1, 1, 30 + (ty * W + tx) * 8));
      const point = onTrapezoid(q, (tx + .5) / W, (ty + .5) / H);
      assert.deepEqual(s.at(...point), single.at(...point), `k=${k} texel ${tx},${ty}`);
    }
  }
  // taper 省略或为 1 时与原来的平行四边形逐像素相同。
  const a = stage({ lamps: [lamp(240, 380)] }), b = stage({ lamps: [lamp(240, 380)] }); a.frame(); b.frame();
  const levels = flatLevels(4, 4, 90);
  drawQuad(a.port, TURNED, levels); b.port.texturedQuad(...TURNED.n, 150, 120, 80, ...TURNED.v0, ...TURNED.v1, ...TURNED.v3, levels, 1);
  assert.deepEqual(Buffer.from(a.snapshot()), Buffer.from(b.snapshot()));
});

test('a textured octagon matches the plain octagon cap and leaves the corners of its square untouched', () => {
  const lamps = [lamp(240, 380)], args = [320, 310, 24, 16, 12, .5, 150, 120, 80];
  const s = stage({ lamps }), before = s.frame();
  s.port.texturedOctagon(...args, flatLevels(8, 8, 128));
  const textured = s.changed(before);
  const plain = stage({ lamps }), blank = plain.frame();
  plain.port.texturedOctagon(...args, null);
  const reference = plain.changed(blank);
  assert.ok(reference.length > 400 && Math.abs(textured.length - reference.length) <= Math.sqrt(reference.length) * 3, `${textured.length} vs ${reference.length}`);
  assert.equal(new Set(reference.map(c => c.slice(0, 3).join())).size, 1, 'plain cap is one colour');
  const mean = list => [0, 1, 2].map(i => list.reduce((sum, c) => sum + c[i], 0) / list.length);
  mean(textured).forEach((value, i) => assert.ok(Math.abs(value - mean(reference)[i]) <= Math.max(6, mean(reference)[i] * .12)));
  // 与渲染器自己的八棱台顶面是同一圈顶点。
  const cap = stage({ lamps }), clean = cap.frame();
  cap.port.octagonal(320, 310, 23.999, 16, 12, .001, 1, 1, .5, 150, 120, 80, true);
  assert.ok(Math.abs(cap.changed(clean).length - reference.length) <= Math.sqrt(reference.length) * 3);
  // 贴图铺在外接正方形上：u 沿局部 +x，v 沿局部 -y。四个象限各一种倍率。
  const quadrants = [{ width: 2, height: 2, rgb: Uint8Array.from([40, 40, 40, 90, 90, 90, 150, 150, 150, 220, 220, 220]) }];
  const q = stage({ lamps }); q.frame(); q.port.texturedOctagon(...args, quadrants);
  const c = Math.cos(.5), sn = Math.sin(.5), hx = 16 * Math.cos(Math.PI / 8), hy = 12 * Math.cos(Math.PI / 8);
  const local = (u, v) => { const lx = (u - .5) * 2 * hx, ly = (.5 - v) * 2 * hy; return [320 + lx * c - ly * sn, 310 + lx * sn + ly * c, 24]; };
  [[.3, .3, 40], [.7, .3, 90], [.3, .7, 150], [.7, .7, 220]].forEach(([u, v, ratio]) => {
    const one = stage({ lamps }); one.frame(); one.port.texturedOctagon(...args, flatLevels(1, 1, ratio));
    assert.deepEqual(q.at(...local(u, v)), one.at(...local(u, v)), `quadrant ${u},${v}`);
  });
  // 正方形的四个角在八边形之外：那里还是地面。
  const ground = stage({ lamps }); ground.frame();
  for (const [u, v] of [[.02, .02], [.98, .02], [.02, .98], [.98, .98]]) assert.deepEqual(q.at(...local(u, v)), ground.at(...local(u, v)));
  // 掩体透视时整面混合一次。
  const fade = stage({ lamps }); fade.frame(); const floor = fade.at(320, 310, 24);
  fade.port.beginCover(.5); fade.port.texturedOctagon(...args, flatLevels(8, 8, 128)); fade.port.endCover();
  const full = s.at(320, 310, 24), half = fade.at(320, 310, 24);
  half.forEach((value, i) => assert.ok(Math.abs(value - (floor[i] + full[i]) / 2) <= 3, `cover channel ${i}`));
});

const barrel = (extra = {}) => ({ kind: 'barrel', x: 320, y: 300, tw: 1, th: 1, solidNow: true, ...extra });

test('barrel textures are small, mipped, continuous across the bulge and inside the shared budget', () => {
  const a = recorder(), b = recorder();
  assert.equal(a.props.propTextureStats().barrel, false);
  const skin = a.props.barrelTexture(), other = b.props.barrelTexture();
  assert.equal(a.props.barrelTexture(), skin, 'generated once');
  assert.equal(skin.lower.length, 4); assert.equal(skin.upper.length, 4);
  for (let face = 0; face < 4; face++) for (const half of ['lower', 'upper']) {
    const levels = skin[half][face];
    assert.deepEqual(Array.from(levels, l => [l.width, l.height]), [[8, 12], [4, 6]]);
    assert.ok(levels.every(l => !l.normalU), 'staves carry no relief: a face is only about ten pixels wide');
    levels.forEach((level, n) => assert.deepEqual(Array.from(level.rgb), Array.from(other[half][face][n].rgb)));
    const rgb = levels[0].rgb, mean = rgb.reduce((sum, v) => sum + v, 0) / rgb.length / 128;
    assert.ok(mean > .82 && mean < 1.02, `${half} ${face} mean ratio ${mean}`);
    // 一条贯通的板缝：第 4 列每一行都明显比两侧的桶板深（第 1–3 列可能有木节，取第 0 列比较）。
    for (let y = 0; y < 12; y++) assert.ok(rgb[(y * 8 + 4) * 3] < rgb[y * 8 * 3] - 20 && rgb[(y * 8 + 4) * 3] < rgb[(y * 8 + 6) * 3] - 20);
  }
  // 上下两半取自同一张画布：下半最上一行和上半最下一行是相邻的两行木纹，板缝对齐、板色相近。
  for (let face = 0; face < 4; face++) for (let x = 0; x < 8; x++) {
    const below = skin.lower[face][0].rgb[(11 * 8 + x) * 3], above = skin.upper[face][0].rgb[x * 3];
    assert.ok(Math.abs(below - above) <= 24, `face ${face} column ${x}: ${below} vs ${above}`);
  }
  assert.deepEqual(Array.from(skin.lid, l => [l.width, l.height]), [[16, 16], [8, 8], [4, 4]]);
  assert.ok(skin.lid[0].normalU, 'the lid keeps its relief');
  const stats = a.props.propTextureStats();
  assert.equal(stats.barrel, true);
  assert.equal(stats.bytes, 8 * (96 + 24) * 3 + (256 + 64 + 16) * 5);
  assert.ok(stats.bytes + 95520 <= stats.budget, 'fits beside the crate, desk and shelf textures');
});

test('a barrel submits sixteen trapezoid staves on the original octagon rings plus a textured lid', () => {
  const r = recorder(), ring = i => [Math.cos((i + .5) * Math.PI / 4), Math.sin((i + .5) * Math.PI / 4)];
  const same = (actual, expected, label) => actual.forEach((v, n) => assert.ok(near(v, expected[n], 1e-9), label + ': ' + actual + ' vs ' + expected));
  for (const [rot, yaw] of [[undefined, .3927], [1.1, 1.1]]) {
    const p = barrel(rot === undefined ? {} : { rot }), calls = r.draw(p), skin = r.props.barrelTexture();
    const quads = calls.filter(c => c.name === 'texturedQuad'), radius = 32 * .66 * .54, c = Math.cos(yaw), s = Math.sin(yaw);
    assert.equal(quads.length, 16);
    const at = (i, scale, z) => { const [x, y] = ring(i); return [p.x + (x * c - y * s) * radius * scale, p.y + (x * s + y * c) * radius * scale, z]; };
    quads.forEach((call, index) => {
      const [nx, ny, nz, cr, cg, cb, x0, y0, z0, x1, y1, z1, x3, y3, z3, levels, taper] = call.args;
      const upper = index >= 8, i = index % 8, j = (i + 1) % 8, bottom = upper ? 1 : .86, top = upper ? .86 : 1, zb = upper ? 11 : 0;
      same([x0, y0, z0], at(j, bottom, zb), `stave ${index} v0`);
      same([x1, y1, z1], at(i, bottom, zb), `stave ${index} v1`);
      same([x3, y3, z3], at(j, top, zb + 11), `stave ${index} v3`);
      assert.ok(near(taper, top / bottom, 1e-12));
      assert.deepEqual([cr, cg, cb], [126, 102, 71]);
      // 法线：单位长度，垂直于下边和侧边，指向桶外；下半圈朝下倾、上半圈朝上倾。
      const a = [x1 - x0, y1 - y0, z1 - z0], b = [x3 - x0, y3 - y0, z3 - z0];
      assert.ok(near(Math.hypot(nx, ny, nz), 1, 1e-12) && near(a[0] * nx + a[1] * ny + a[2] * nz, 0, 1e-9) && near(b[0] * nx + b[1] * ny + b[2] * nz, 0, 1e-9));
      assert.ok(nx * ((x0 + x1) / 2 - p.x) + ny * ((y0 + y1) / 2 - p.y) > 0 && (upper ? nz > 0 : nz < 0));
      const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      assert.ok(cross[0] * nx + cross[1] * ny + cross[2] * nz < 0, 'not mirrored');
      assert.ok((upper ? skin.upper : skin.lower).includes(levels));
    });
    // 同一个面的上下两半用同一种桶板；相邻的面用不同的桶板。
    for (let i = 0; i < 8; i++) {
      assert.equal(skin.lower.indexOf(quads[i].args[15]), skin.upper.indexOf(quads[i + 8].args[15]));
      assert.notEqual(quads[i].args[15], quads[(i + 1) % 8].args[15]);
    }
    const caps = calls.filter(call => call.name === 'texturedOctagon');
    assert.equal(caps.length, 2);
    assert.equal(caps[0].args[9], null); assert.ok(near(caps[0].args[2], 22) && near(caps[0].args[3], radius * .86));
    assert.equal(caps[1].args[9], skin.lid); assert.ok(near(caps[1].args[2], 23.2) && near(caps[1].args[3], 32 * .66 * .46 * .94));
    assert.ok(near(caps[1].args[5], yaw) && near(caps[1].args[6], 126 * 1.16));
    // 三道深色箍、桶盖侧沿、三道铜箍和桶塞照旧；桶盖侧沿不再自己封顶。
    const rings = calls.filter(call => call.name === 'octagonal');
    assert.equal(rings.length, 8);
    assert.equal(rings.filter(call => near(call.args[2], 22) && call.args[12] === false).length, 1);
    assert.equal(r.count(calls, 'localBox'), 0, 'no stave strips');
  }
  // 回退：性能档、没有 texturedOctagon 或 texturedQuad 的端口，都画原来的八棱桶加八根板条。
  r.state.quality = 0;
  const flat = r.draw(barrel());
  assert.equal(r.count(flat, 'texturedQuad') + r.count(flat, 'texturedOctagon'), 0);
  assert.equal(r.count(flat, 'octagonal'), 10); assert.equal(r.count(flat, 'localBox'), 8);
  r.state.quality = 2;
  for (const name of ['texturedOctagon', 'texturedQuad']) {
    const saved = r.port[name]; delete r.port[name]; r.props.init(r.port);
    assert.deepEqual(r.draw(barrel()), flat, 'without ' + name);
    r.port[name] = saved; r.props.init(r.port);
  }
  assert.equal(r.count(r.draw(barrel({ color: [40, 60, 80], h: 30 })), 'texturedQuad'), 16);
});

test('a rendered barrel keeps its silhouette and brightness while its staves and lid gain detail', () => {
  const lamps = [lamp(240, 380)], empty = stage({ lamps }).frame();
  const body = image => { const list = []; for (let k = 0; k < image.length; k += 4) if (image[k] !== empty[k] || image[k + 1] !== empty[k + 1] || image[k + 2] !== empty[k + 2]) list.push([image[k], image[k + 1], image[k + 2]]); return list; };
  const tones = list => new Set(list.map(c => c.join())).size, mean = list => list.reduce((sum, c) => sum + c[0] * .3 + c[1] * .59 + c[2] * .11, 0) / list.length;
  for (const rot of [undefined, 1.1]) {
    const prop = barrel(rot === undefined ? {} : { rot });
    const textured = stage({ lamps, props: [{ ...prop }] }), flat = stage({ lamps, props: [{ ...prop }] });
    const fine = textured.frame(), stats = textured.G.Render3D.stats();
    // 朝镜头的一半桶身（上下各三到五个面）加桶盖。
    assert.ok(stats.propSurfaces >= 7 && stats.propSurfaces <= 11 && stats.propPixels > 500, `${stats.propSurfaces} faces, ${stats.propPixels} pixels`);
    delete flat.port.texturedQuad;
    const plain = flat.frame(), a = body(fine), b = body(plain);
    assert.equal(flat.G.Render3D.stats().propSurfaces, 0);
    assert.ok(Math.abs(a.length - b.length) < b.length * .04, `silhouette ${a.length} vs ${b.length}`);
    assert.ok(tones(a) > tones(b) * 1.3, `tones ${tones(a)} vs ${tones(b)}`);
    assert.ok(mean(a) > mean(b) * .85 && mean(a) < mean(b) * 1.15, `brightness ${mean(a)} vs ${mean(b)}`);
    assert.deepEqual(Buffer.from(textured.frame()), Buffer.from(fine), 'stable between frames');
  }
  const low = stage({ lamps, props: [barrel()], quality: 'performance' }); low.frame();
  assert.equal(low.G.Render3D.stats().propSurfaces, 0);
});
