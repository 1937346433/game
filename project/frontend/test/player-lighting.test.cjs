'use strict';
/* 角色模型的立绘还原与光影规则：比例、配色、遮蔽烘焙、自阴影、高光和分层地影。
   渲染相关的用例在 Node 里用真实的 render3d / lights / entities 画进内存缓冲再量像素，不需要浏览器。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '../js', file), 'utf8');

function player(x = 0, y = 0) {
  return { kind: 'player', x, y, z: 0, vx: 0, vy: 0, speed: 140, dirX: 0, dirY: 1, grounded: true, walkPhase: 0,
    attacking: 0, hurtFlash: 0, invuln: 0, justLanded: false, landImpact: 0, r: 11, hp: 100 };
}
function rigOnly() {
  const context = vm.createContext({ console });
  vm.runInContext('var window = globalThis; var G = { Views: {} };', context);
  for (const file of ['core.js', 'player-rig.js', 'lights.js']) vm.runInContext(read(file), context);
  return context.G;
}
// 按材质量模型相对石板表面（z=.5）的比例，去除运行时的整体地面偏移。
function bindPose(G) {
  const p = player(); p.dirX = 1; p.dirY = 0;
  const source = G.PlayerRig.sample(p), pose = { ...source,
    positions: Float64Array.from(source.positions, (v, i) => i % 3 === 2 ? v - .5 : v) }, ranges = new Map();
  for (let t = 0; t < pose.weaponTriangleStart; t++) {
    const material = pose.materials[t];
    if (!ranges.has(material)) ranges.set(material, { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity });
    const r = ranges.get(material);
    for (let corner = 0; corner < 3; corner++) {
      const k = pose.indices[t * 3 + corner] * 3;
      r.minX = Math.min(r.minX, pose.positions[k]); r.maxX = Math.max(r.maxX, pose.positions[k]);
      r.minY = Math.min(r.minY, pose.positions[k + 1]); r.maxY = Math.max(r.maxY, pose.positions[k + 1]);
      r.minZ = Math.min(r.minZ, pose.positions[k + 2]); r.maxZ = Math.max(r.maxZ, pose.positions[k + 2]);
    }
  }
  return { pose, ranges, player: p };
}
function triangleCenter(pose, t) {
  const out = [0, 0, 0];
  for (let corner = 0; corner < 3; corner++) for (let axis = 0; axis < 3; axis++) out[axis] += pose.positions[pose.indices[t * 3 + corner] * 3 + axis] / 3;
  return out;
}

/* ---------------- 渲染台：真实渲染器 + 灯光 + 角色视图，地面是一整块浅灰 ---------------- */
function stage(options = {}) {
  const buffers = [];
  const context = vm.createContext({ console, performance, document: { createElement() { return { getContext() { return {
    createImageData(w, h) { const data = { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; buffers.push(data); return data; },
    putImageData() {} }; } }; } } });
  context.window = context;
  vm.runInContext('var G = { Views: {} };', context);
  for (const file of ['core.js', 'player-rig.js', 'cape.js', 'lights.js', 'views/entities.js']) vm.runInContext(read(file), context);
  const G = context.G;
  let port = null, drawBody = true, floor = 200;
  const realEntities = G.Views.entities;
  G.Views.scene = { init(p) { port = p; }, ready: () => true, drawTorchGlow() {}, drawTorchFlame() {}, drawFadedWalls() {},
    drawWorld() { port.flatQuad(0, 0, 640, 640, 0, floor, floor, floor); } };
  G.Views.forestBoundary = { init() {}, items: () => [], draw() {} };
  G.Views.entities = { init(p) { realEntities.init(p); }, ready: () => true, drawNPC() {}, drawEnemy() {}, drawBullet() {}, drawPickup() {},
    drawPlayer(p, time) { if (drawBody) realEntities.drawPlayer(p, time); } };
  vm.runInContext(read('render3d.js'), context);
  G.Render3D.emitters = world => world.sources;
  const noop = () => {}, ctx = { setTransform: noop, save: noop, restore: noop, drawImage: noop, translate: noop, scale: noop, fillRect: noop,
    createRadialGradient: () => ({ addColorStop: noop }), fillText: noop, strokeText: noop };
  const world = { W: 20, H: 20, seed: 1, floor: 1, light: 1, outdoors: !!options.outdoors, showPortal: false, props: [],
    sources: options.lamps || [], grid: new Uint8Array(400), isWall: () => false };
  const p = player(320, 320);
  const game = { state: 'playing', canvas: { width: 960 }, ctx, dpr: 1, world, player: p, enemies: [], pickups: [], bullets: [], time: 3 };
  G.Render3D.setQuality('fine');
  function frame() {
    G.PlayerRig.reset(); G.PlayerRig.update(game, 1 / 60);
    G.Render3D.snap(p.x, p.y); G.Render3D.render(game, 1 / 60);
    const fine = buffers.find(b => b.width === 640);
    return new Uint8ClampedArray(fine.data);
  }
  return { G, game, player: p, world, frame, get port() { return port; },
    body(on) { drawBody = on; },
    pixel(image, x, y, z) {
      const q = G.Render3D.project(x, y, z), k = (Math.round(q.y) * 640 + Math.round(q.x)) * 4;
      return [image[k], image[k + 1], image[k + 2]];
    },
    // 有角色与没有角色两帧的差是角色、披风和地影覆盖的像素；再换一种地面颜色画一帧，
    // 颜色跟着地面变的是地影（ground），不变的才是角色本身。
    silhouette() {
      drawBody = false; const empty = frame(); drawBody = true; const full = frame();
      floor = 120; const other = frame(); floor = 200;
      const pixels = [];
      for (let k = 0; k < full.length; k += 4) {
        if (full[k] !== empty[k] || full[k + 1] !== empty[k + 1] || full[k + 2] !== empty[k + 2]) {
          pixels.push({ x: k / 4 % 640, y: Math.floor(k / 4 / 640), r: full[k], g: full[k + 1], b: full[k + 2],
            ground: full[k] !== other[k] || full[k + 1] !== other[k + 1] || full[k + 2] !== other[k + 2] });
        }
      }
      return { pixels, full, empty };
    } };
}
const lamp = (x, y, z = 46, k = 1.6) => ({ x, y, z, R: 320, k, r: 1, g: .78, b: .5 });
const luminance = c => c.r * .3 + c.g * .59 + c.b * .11;

test('bind pose follows the portrait landmarks from sole to cap', () => {
  const G = rigOnly(), { ranges, player: p } = bindPose(G), rig = G.PlayerRig;
  const z = name => rig.joint(p, name).z - .5;
  let top = -Infinity, bottom = Infinity;
  for (const r of ranges.values()) { top = Math.max(top, r.maxZ); bottom = Math.min(bottom, r.minZ); }
  assert.ok(Math.abs(top - 38) < .05 && bottom > 0 && bottom < .3, 'Figure stands 38 units tall on the floor');
  // 立绘（帽顶 15px → 鞋底约 1450px）量出的纵向比例：下巴以下按立绘等比，头部放大到 1.4 倍。
  const chin = z('head') - .35, portrait = { shoulder: .9565, belt: .726, hem: .481, knee: .321, ankle: .08 };
  const belt = z('pelvis') + 5.6;                           // 腰带中线：骨盆骨骼上方 5.0–6.2
  const close = (actual, fraction, tolerance, label) => assert.ok(Math.abs(actual / chin - fraction) < tolerance, `${label}: ${(actual / chin).toFixed(3)} vs ${fraction}`);
  assert.ok(chin > 30.8 && chin < 31.4, 'Chin sits at ' + chin);
  close(z('upperArm.L'), portrait.shoulder, .035, 'shoulder line');
  close(belt, portrait.belt, .02, 'belt');
  close(ranges.get(22).minZ, portrait.hem, .02, 'tunic hem');
  close(z('shin.L'), portrait.knee, .02, 'knee');
  close(z('foot.L'), portrait.ankle, .02, 'ankle');
  // 头身比：立绘约 7.8 头身；俯视像素尺度下放大头部后是 5.4–5.8 头身，不再是旧模型的 3 头身。
  const heads = top / (top - chin);
  assert.ok(heads > 5.3 && heads < 5.9, 'head count ' + heads.toFixed(2));
  // 腿长（髋到地面）占身高 46%，肘在腰线、腕在胯部，都是立绘的比例关系。
  assert.ok(Math.abs(z('thigh.L') / top - .46) < .015);
  assert.ok(Math.abs(z('forearm.L') - belt) < .6, 'elbow at the belt');
  assert.ok(Math.abs(z('hand.L') - z('thigh.L')) < .6, 'wrist at the hip');
  // 横向：肩宽（含肩甲）不到身高的一半，仍落在碰撞半径 11 之内。
  let half = 0;
  for (const r of ranges.values()) half = Math.max(half, Math.abs(r.minY), Math.abs(r.maxY));
  assert.ok(half > 8 && half < 11, 'half width ' + half);
});

test('costume parts sit where the portrait shows them', () => {
  const G = rigOnly(), { ranges } = bindPose(G), part = id => ranges.get(id);
  // +y 是角色的左手侧。右肩钢甲、右胯腰包；左胸甲片、左胯提灯；帽徽在右前。
  assert.ok(part(10).minY < -8.5 && part(0).minY < -8, 'pauldron on the right shoulder');
  assert.ok(part(23).maxY < -3 && part(23).minZ > 19 && part(23).maxZ < 22.5, 'pouch hangs from the belt on the right hip');
  assert.ok(part(24).minY > 3 && part(24).minX > 1 && part(24).maxZ < 22, 'unlit lantern at the left hip, in front of the arm');
  assert.ok(part(15).minZ > 35 && part(16).maxX > 4.4, 'cap crown above a visor that projects past the face');
  assert.ok(part(3).maxX < part(16).maxX - 1.2, 'visor overhangs the face, nose included');
  assert.ok(part(9).maxY > 8 && part(9).minZ > 27.5 && part(9).maxZ < 30.5, 'mantle drapes over the left shoulder');
  assert.ok(part(11).maxZ < 23 && part(11).minZ > 20 && part(21).minZ < 15.5, 'cream undersleeve between the navy sleeve and the gauntlet');
  assert.ok(part(18).maxZ < 19 && part(18).minZ > 8 && part(19).maxZ < 9.5, 'trousers tuck into knee-high boots');
  assert.ok(part(20).minZ < .2 && part(22).minZ < 15, 'soles on the floor and silver-blue trim down to the tabard tails');
  // 下摆把大腿顶部完全罩住：裤腿任何一点都不超出下摆外轮廓。
  assert.ok(part(18).maxY < part(1).maxY && part(18).minY > -part(1).maxY);
});

test('palette reproduces the portrait colours and only metals, glass and oiled leather are glossy', () => {
  const context = vm.createContext({ console });
  vm.runInContext('var window = globalThis; var G = { Views: {} };', context);
  for (const file of ['core.js', 'player-rig.js', 'cape.js', 'views/entities.js']) vm.runInContext(read(file), context);
  const G = context.G, colours = new Map(), gloss = new Map(), calls = [];
  let current = null;
  const noop = () => {};
  G.Views.entities.init({ shadowDisc: noop, localBox: noop, box: noop, octahedron: noop, localToWorld: (x, y) => ({ x, y }),
    surface(...args) { current = args.length ? args : null; },
    tri(...args) { calls.push({ colour: args.slice(3, 6), surface: current }); } });
  const p = player(); p.attacking = .2;
  const pose = G.PlayerRig.sample(p);
  G.Views.entities.drawPlayer(p, 0);
  const body = calls.slice(48, 48 + pose.materials.length);       // 披风 48 次提交在前
  body.forEach((call, t) => { colours.set(pose.materials[t], call.colour); gloss.set(pose.materials[t], call.surface[3]); });
  // 立绘各部位的受光中间调（PNG 区域取样的 p75 左右），允许 ±28 的逐通道差。
  const portrait = { 1: [66, 79, 109], 0: [140, 146, 164], 9: [181, 66, 64], 6: [198, 155, 110], 3: [224, 171, 142], 8: [110, 68, 55],
    11: [219, 200, 189], 18: [67, 59, 62], 19: [82, 63, 57], 4: [117, 79, 66], 21: [99, 81, 83], 15: [70, 78, 98] };
  for (const [id, expected] of Object.entries(portrait)) {
    const actual = colours.get(+id);
    expected.forEach((value, channel) => assert.ok(Math.abs(actual[channel] - value) <= 28, `material ${id} channel ${channel}: ${actual} vs ${expected}`));
  }
  const navy = colours.get(1), steel = colours.get(0), cape = colours.get(9), brass = colours.get(6);
  assert.ok(navy[2] > navy[1] && navy[1] > navy[0], 'tunic is navy, not the old grey-teal');
  assert.ok(steel[2] > steel[0] && steel[2] - steel[0] < 40, 'armour is cool steel');
  assert.ok(cape[0] > cape[1] * 2.5 && cape[0] > cape[2] * 2.5, 'cape is crimson');
  assert.ok(brass[0] > brass[1] && brass[1] > brass[2] + 40, 'fittings are brass');
  for (const [id, value] of gloss) {
    const shiny = [0, 4, 5, 6, 10, 13, 16, 19, 21, 22, 23, 24, 25].includes(id);
    assert.equal(value > 0, shiny, 'material ' + id + ' gloss ' + value);
  }
  assert.ok(gloss.get(13) > gloss.get(0) && gloss.get(0) > gloss.get(19), 'blade > plate > leather');
});

test('directional occlusion table is bounded, mirrors the lights.js layout and darkens real crevices', () => {
  const G = rigOnly(), { pose } = bindPose(G), occ = G.PlayerRig.occlusion(), layout = G.Lights.occlusionLayout();
  assert.deepEqual({ azimuths: occ.azimuths, rings: Array.from(occ.rings), stride: occ.stride }, { ...layout, rings: Array.from(layout.rings) });
  assert.equal(occ.table.length, pose.materials.length * occ.stride);
  assert.ok(occ.table.every(v => v >= 0 && v <= 1) && occ.ambient.every(v => v >= 0 && v <= 1));
  const mean = list => list.reduce((sum, v) => sum + v, 0) / list.length;
  const where = test => { const list = []; for (let t = 0; t < pose.weaponTriangleStart; t++) if (test(t, pose.materials[t], triangleCenter(pose, t))) list.push(t); return list; };
  const ao = list => mean(list.map(t => occ.ambient[t]));
  const body = where(() => true);
  assert.ok(ao(body) > .78 && ao(body) < .92, 'open surfaces stay bright: ' + ao(body));
  // 帽檐下的眼睛、下摆里的大腿、贴着躯干的上臂内侧、贴地的鞋底，都比各自敞开的邻居暗。
  const eyes = where((t, m) => m === 7), crown = where((t, m, c) => m === 15 && c[2] > 36.5);
  assert.ok(ao(eyes) < ao(crown) - .08, `eyes ${ao(eyes)} vs crown ${ao(crown)}`);
  const upperThigh = where((t, m, c) => m === 18 && c[2] > 13.5 && c[2] < 15.3), knee = where((t, m, c) => m === 10 && c[2] < 12 && c[0] > 2);
  assert.ok(ao(upperThigh) < ao(knee) - .15, `thigh ${ao(upperThigh)} vs knee ${ao(knee)}`);
  const innerArm = where((t, m, c) => m === 1 && c[1] > 4.3 && c[1] < 4.7 && c[2] > 23 && c[2] < 27);
  const outerArm = where((t, m, c) => m === 1 && c[1] > 7.2 && c[2] > 23 && c[2] < 26);
  assert.ok(innerArm.length && outerArm.length && ao(innerArm) < ao(outerArm) - .2, `inner ${ao(innerArm)} vs outer ${ao(outerArm)}`);
  const soles = where((t, m, c) => m === 20 && c[2] < .2);
  assert.ok(ao(soles) < .2, 'undersides touching the floor receive almost no ambient light');
  // 自阴影有方向：正前上方 70° 的光被帽檐挡在眼睛外，平视的光照得到；背后的光被披风挡在后背外。
  const visible = (list, ring, azimuth) => mean(list.map(t => occ.table[t * occ.stride + ring * 8 + azimuth]));
  assert.ok(visible(eyes, 3, 0) < .25 && visible(eyes, 1, 0) > .95, `brim: ${visible(eyes, 3, 0)} / ${visible(eyes, 1, 0)}`);
  const back = where((t, m, c) => m === 1 && c[0] < -2 && Math.abs(c[1]) < 2 && c[2] > 23 && c[2] < 27);
  assert.ok(back.length && visible(back, 1, 4) < .1, 'cape shades the back from behind');
  const chest = where((t, m, c) => m === 1 && c[0] > 2 && Math.abs(c[1]) < 2 && c[2] > 23.5 && c[2] < 26);
  assert.ok(chest.length && visible(chest, 1, 0) > .95, 'chest is open to a light in front');
  // 武器不参与烘焙（收剑时不画），整段保持不遮挡。
  for (let t = pose.weaponTriangleStart; t < pose.weaponTriangleEnd; t++) assert.equal(occ.ambient[t], 1);
});

test('occlusion lookup interpolates continuously between baked directions', () => {
  const G = rigOnly(), out = new Float64Array(8), layout = G.Lights.occlusionLayout(), rad = Math.PI / 180;
  layout.rings.forEach((degrees, ring) => {
    for (let azimuth = 0; azimuth < 8; azimuth++) {
      const e = degrees * rad, a = azimuth * Math.PI / 4;
      G.Lights.occlusionWeights(Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e), out);
      let weight = 0;
      for (let i = 0; i < 4; i++) if (out[i] === ring * 8 + azimuth) weight += out[4 + i];
      assert.ok(Math.abs(weight - 1) < 1e-9, `ring ${ring} azimuth ${azimuth}: ${Array.from(out)}`);
    }
  });
  G.Lights.occlusionWeights(0, 0, 1, out); assert.equal(out[2], layout.stride - 2); assert.ok(Math.abs(out[6] - 1) < 1e-9);
  G.Lights.occlusionWeights(0, 0, -1, out); assert.equal(out[2], layout.stride - 1); assert.ok(Math.abs(out[6] - 1) < 1e-9);
  // 任意方向：权重非负、和为 1；方向扫过一整圈时相邻两步的插值结果不跳变。
  const table = Float64Array.from({ length: layout.stride }, (_, i) => (i * 7 % 11) / 10);
  let previous = null;
  for (let step = 0; step <= 720; step++) {
    const a = step * rad / 2, e = Math.sin(step * .013) * 1.5;
    G.Lights.occlusionWeights(Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e), out);
    const sum = out[4] + out[5] + out[6] + out[7];
    assert.ok(Math.abs(sum - 1) < 1e-9 && out.slice(4).every(w => w >= -1e-12));
    const value = table[out[0]] * out[4] + table[out[1]] * out[5] + table[out[2]] * out[6] + table[out[3]] * out[7];
    if (previous !== null) assert.ok(Math.abs(value - previous) < .12, `step ${step}: ${previous} -> ${value}`);
    previous = value;
  }
});

test('surface shading is opt-in: every other face keeps the exact original colour', () => {
  const s = stage({ lamps: [lamp(250, 330)] });
  s.body(false); const before = s.frame();
  s.body(true); s.frame();
  // 画过角色之后再画一帧没有角色的画面：表面状态没有泄漏到地面等其他几何体。
  s.body(false); const after = s.frame();
  assert.deepEqual(Buffer.from(after), Buffer.from(before));
});

test('the rendered figure is tall, lit from the lamp side, and keeps portrait colours on screen', () => {
  const s = stage({ lamps: [lamp(250, 350)] });           // 灯在画面左前方
  const { pixels } = s.silhouette(), figure = pixels.filter(c => !c.ground);
  assert.ok(figure.length > 500, 'figure covers ' + figure.length + ' pixels');
  const xs = figure.map(c => c.x), ys = figure.map(c => c.y);
  const width = Math.max(...xs) - Math.min(...xs) + 1, height = Math.max(...ys) - Math.min(...ys) + 1;
  assert.ok(height / width > 1.5 && height > 40, `silhouette ${width}x${height}`);
  const centre = s.G.Render3D.project(s.player.x, s.player.y, 20).x;
  const mean = list => list.reduce((sum, c) => sum + luminance(c), 0) / list.length;
  const left = figure.filter(c => c.x < centre - 2), right = figure.filter(c => c.x > centre + 2);
  assert.ok(mean(left) > mean(right) * 1.25, `lamp side ${mean(left)} vs far side ${mean(right)}`);
  // 面向镜头：能看到肤色的脸、藏青外衣和冷色钢甲；转身背对镜头：绯红披风占主导。
  const skin = figure.filter(c => c.r > c.g * 1.2 && c.g > c.b * 1.1 && c.r > 90).length;
  const navy = figure.filter(c => c.b > c.r * 1.25 && c.b > 24).length;
  assert.ok(skin >= 8 && navy > 60, `skin ${skin}, navy ${navy}`);
  s.player.dirY = -1;
  const backView = s.silhouette().pixels.filter(c => !c.ground);
  const red = backView.filter(c => c.r > c.g * 2 && c.r > c.b * 2 && c.r > 40).length;
  assert.ok(red > backView.length * .35, `cape pixels ${red} of ${backView.length}`);
});

test('surface shading adds tonal steps and metal highlights without simply brightening; self-shadow only removes light', () => {
  const figure = s => s.silhouette().pixels.filter(c => !c.ground);
  const stats = list => {
    const values = list.map(luminance), mean = values.reduce((sum, v) => sum + v, 0) / values.length;
    return { mean, deviation: Math.sqrt(values.reduce((sum, v) => sum + (v - mean) * (v - mean), 0) / values.length),
      peak: Math.max(...values), tones: new Set(list.map(c => c.r + ',' + c.g + ',' + c.b)).size };
  };
  // 三种环境：灯在左前方、没有任何灯的室内、室外阴天。flat 是关掉表面参数后的旧式逐面着色。
  for (const options of [{ lamps: [lamp(250, 350)] }, {}, { outdoors: true }]) {
    const s = stage(options), lit = figure(s), surface = s.port.surface;
    s.port.surface = undefined;
    const flat = figure(s);
    s.port.surface = surface;
    const a = stats(lit), b = stats(flat), label = JSON.stringify(options).slice(0, 24);
    assert.equal(lit.length, flat.length, 'same silhouette');
    assert.ok(a.tones > b.tones * 1.15, `${label} tones ${a.tones} vs ${b.tones}`);
    assert.ok(a.deviation > b.deviation, `${label} contrast ${a.deviation} vs ${b.deviation}`);
    assert.ok(a.mean < b.mean * 1.25 && a.mean > b.mean * .9, `${label} mean ${a.mean} vs ${b.mean}`);
  }
  // 灯在右后方：正对镜头的面几乎不受漫反射光，钢甲和黄铜的高光是唯一的亮点。
  const rim = stage({ lamps: [lamp(400, 260)] }), glossy = stats(figure(rim)), surface = rim.port.surface;
  rim.port.surface = undefined;
  const matte = stats(figure(rim));
  rim.port.surface = surface;
  assert.ok(glossy.peak > matte.peak * 1.2, `highlight ${glossy.peak} vs ${matte.peak}`);
  // 只去掉方向遮蔽表：有表时受光总量下降（帽檐、手臂、披肩投在身上的影子），不会有面因此变亮。
  const s = stage({ lamps: [lamp(250, 350)] }), shadowed = figure(s), weights = s.G.Lights.occlusionWeights;
  s.G.Lights.occlusionWeights = undefined;
  const open = figure(s);
  s.G.Lights.occlusionWeights = weights;
  const sum = list => list.reduce((total, c) => total + luminance(c), 0);
  assert.ok(sum(shadowed) < sum(open) * .97, `self shadow ${sum(shadowed)} vs ${sum(open)}`);
  const at = new Map(open.map(c => [c.y * 640 + c.x, luminance(c)]));
  assert.ok(shadowed.every(c => luminance(c) <= at.get(c.y * 640 + c.x) + 1.5), 'no pixel gains light from occlusion');
});

test('ground shadow has a dark core, a soft penumbra and a directional cast shadow away from the lamp', () => {
  const s = stage({ lamps: [lamp(200, 320, 46, 2)] });       // 灯在角色正左侧
  const { full, empty } = s.silhouette(), p = s.player;
  const ratio = (x, y) => { const a = s.pixel(full, x, y, 0), b = s.pixel(empty, x, y, 0); return (a[0] + a[1] + a[2]) / (b[0] + b[1] + b[2]); };
  // 两脚之间朝镜头方向（+y）往外：身下最深，过了靴尖变浅，碰撞半径边缘几乎淡完，再远不受影响。
  const core = ratio(p.x, p.y + 3), mid = ratio(p.x, p.y + 5.5), edge = ratio(p.x, p.y + 9), clear = ratio(p.x - 6, p.y + 24);
  assert.ok(core < mid - .08 && mid < edge - .05 && edge < clear - .01 && clear > .995, `core ${core}, mid ${mid}, edge ${edge}, clear ${clear}`);
  assert.ok(core > .5, 'even the core stays a shadow, not a black hole');
  // 长影落在背灯一侧（+x），同样距离的向灯一侧没有。
  const away = ratio(p.x + 26, p.y + 4), toward = ratio(p.x - 26, p.y + 4);
  assert.ok(away < toward - .05 && toward > .97, `away ${away}, toward ${toward}`);
  // 室外阴天没有固定灯具：只剩接触影，不出现长影。
  const sky = stage({ outdoors: true }), outside = sky.silhouette();
  const far = sky.pixel(outside.full, sky.player.x + 26, sky.player.y + 4, 0), bare = sky.pixel(outside.empty, sky.player.x + 26, sky.player.y + 4, 0);
  assert.deepEqual(far, bare);
});
