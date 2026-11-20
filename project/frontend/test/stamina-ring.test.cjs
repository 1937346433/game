'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime() {
  const attributes = {}, classes = new Set(), motion = { matches: false };
  const root = { style: {}, setAttribute: (key, value) => { attributes[key] = String(value); },
    classList: { toggle(key, on) { if (on) classes.add(key); else classes.delete(key); } } };
  const fill = { style: {} }, camera = { x: 0, y: 0 }, projected = [];
  const G = { VIEW_W: 960, clamp: (n, lo, hi) => Math.max(lo, Math.min(hi, n)),
    Render3D: { ready: true, SW: 320, SH: 180, project(x, y, z) {
      projected.push({ x, y, z }); return { x: (x - camera.x) / 3, y: (y - camera.y - z) / 3, depth: 100 };
    } } };
  const context = vm.createContext({ window: { G, matchMedia: () => motion } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/stamina-ring.js'), 'utf8'), context);
  G.StaminaRing.init(root, fill);
  const game = { state: 'playing', world: {}, player: { x: 480, y: 300, z: 0, hp: 100, stamina: 100, maxStamina: 100 },
    canvas: { clientWidth: 960, clientHeight: 540 } };
  return { G, game, root, fill, attributes, classes, camera, motion, projected,
    draw(dt = 1 / 60) { G.StaminaRing.render(game, dt); },
    advance(seconds, fps = 60) { for (let left = seconds; left > 1e-9;) { const dt = Math.min(left, 1 / fps); this.draw(dt); left -= dt; } },
    alpha() { return Number(root.style.opacity); },
    visible() { return root.style.visibility === 'visible' && attributes['aria-hidden'] === 'false'; }
  };
}
function near(a, b, tolerance = 1e-7) { assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`); }

test('a full fresh player stays hidden; the first fractional consumption appears immediately', () => {
  const r = runtime(); r.advance(2);
  assert.equal(r.visible(), false); assert.equal(r.alpha(), 0);
  r.game.player.stamina = 99.9; r.draw();
  assert.equal(r.visible(), true); assert.equal(r.alpha(), 1);
  near(Number(r.fill.style.strokeDashoffset), .1);
  assert.equal(r.attributes['aria-valuemax'], '100');
});

test('the arc follows the actual maximum and recovery values without mutating the player', () => {
  const r = runtime(); r.game.player.maxStamina = 200;
  for (const stamina of [150, 0, 5, 100, 199.99]) {
    r.game.player.stamina = stamina; const before = JSON.stringify(r.game.player); r.advance(1);
    assert.equal(JSON.stringify(r.game.player), before);
    near(Number(r.fill.style.strokeDashoffset), (1 - stamina / 200) * 100);
    assert.equal(r.alpha(), 1); assert.equal(r.visible(), true);
    assert.equal(r.fill.style.opacity, stamina ? '1' : '0');
    assert.equal(r.classes.has('low'), stamina <= 40);
  }
  assert.equal(r.attributes['aria-valuemax'], '200');
  r.game.player.runExhausted = true; r.draw(); assert.equal(r.classes.has('exhausted'), true);
  r.game.player.runExhausted = false; r.draw(); assert.equal(r.classes.has('exhausted'), false);
});

test('full recovery holds briefly, smoothly fades, then removes the ring from view and accessibility', () => {
  const r = runtime(); r.game.player.stamina = 50; r.draw(); r.game.player.stamina = 100;
  r.advance(.25); near(r.alpha(), 1);
  r.advance(.325); near(r.alpha(), .5); assert.equal(r.visible(), true);
  r.advance(.325); near(r.alpha(), 0);
  r.draw(); assert.equal(r.visible(), false);
  r.advance(2); assert.equal(r.visible(), false);
});

test('new consumption during fading or after hiding immediately cancels the old fade', () => {
  const r = runtime(); r.game.player.stamina = 90; r.draw(); r.game.player.stamina = 100;
  r.advance(.6); assert.ok(r.alpha() > 0 && r.alpha() < 1);
  r.game.player.stamina = 99; r.draw(); assert.equal(r.alpha(), 1);
  r.advance(2); assert.equal(r.alpha(), 1);
  r.game.player.stamina = 100; r.advance(1); assert.equal(r.visible(), false);
  r.game.player.stamina = 60; r.draw(); assert.equal(r.visible(), true); assert.equal(r.alpha(), 1);
});

test('fade timing agrees at 30/60/120/144 FPS and ignores invalid or stalled frame deltas', () => {
  const values = [30, 60, 120, 144].map(fps => {
    const r = runtime(); r.game.player.stamina = 50; r.draw(); r.game.player.stamina = 100;
    r.advance(.6, fps); return r.alpha();
  });
  values.forEach(a => near(a, values[0]));
  const r = runtime(); r.game.player.stamina = 50; r.draw(); r.game.player.stamina = 100; r.advance(.4);
  const before = r.alpha(); for (const dt of [0, -1, NaN, Infinity, undefined]) r.G.StaminaRing.render(r.game, dt);
  near(r.alpha(), before);
  r.draw(100); assert.ok(r.alpha() > 0 && r.alpha() < before);
});

test('modal UI and editor preview hide the ring and freeze its fade until play resumes', () => {
  for (const state of ['paused', 'story', 'inventory', 'editing']) {
    const r = runtime(); r.game.player.stamina = 90; r.draw(); r.game.player.stamina = 100; r.advance(.5);
    const before = r.alpha();
    if (state === 'editing') r.G.EditorRuntime = { isEditing: () => true }; else r.game.state = state;
    r.advance(2); assert.equal(r.visible(), false);
    r.game.state = 'playing'; r.G.EditorRuntime = null; r.draw(0);
    assert.equal(r.visible(), true); near(r.alpha(), before);
  }
});

test('new characters and restored saves derive visibility from their own stamina, including death and menu return', () => {
  const r = runtime(); r.game.player.stamina = 30; r.draw();
  r.game.player = { ...r.game.player, stamina: 100 }; r.draw(); assert.equal(r.visible(), false);
  r.game.player = { ...r.game.player, stamina: 63 }; r.draw(); assert.equal(r.visible(), true);
  near(Number(r.fill.style.strokeDashoffset), 37);
  r.game.player.hp = 0; r.draw(); assert.equal(r.visible(), false);
  r.game.player.hp = 100; r.game.state = 'menu'; r.draw(); assert.equal(r.visible(), false);
  r.game.state = 'playing'; r.draw(); assert.equal(r.visible(), true);
  r.game.player = null; assert.doesNotThrow(() => r.draw()); assert.equal(r.visible(), false);
});

test('projection uses the animated chest and current camera, follows jumping, and scales with CSS pixels', () => {
  const r = runtime(); r.game.player.stamina = 80; r.draw();
  const ground = r.root.style.transform;
  r.game.player.z = 30; r.draw(); assert.notEqual(r.root.style.transform, ground);
  assert.equal(r.projected.at(-1).z, 50);
  r.G.PlayerRig = { joint: (p, name) => { assert.equal(name, 'chest'); return { x: p.x + 2, y: p.y - 1, z: 55 }; } };
  r.draw(); assert.deepEqual(r.projected.at(-1), { x: 482, y: 299, z: 55 });
  const before = r.root.style.transform; r.camera.x = 80; r.draw(); assert.notEqual(r.root.style.transform, before);
  r.game.canvas.clientWidth = 480; r.game.canvas.clientHeight = 270; r.draw();
  assert.equal(r.root.style.width, '14px'); assert.equal(r.root.style.height, '14px');
  const resized = r.root.style.transform;
  r.game.canvas.width = 960; r.game.canvas.height = 540; r.game.dpr = 2; r.draw();
  assert.equal(r.root.style.transform, resized, 'backing resolution cannot change DOM positioning');
});

test('offscreen, behind-camera, invalid and unavailable targets never leave a floating indicator', () => {
  const r = runtime(); r.game.player.stamina = 80; r.draw(); assert.equal(r.visible(), true);
  for (const project of [() => ({ x: -20, y: 90, depth: 100 }), () => ({ x: 160, y: 90, depth: -1 }),
    () => ({ x: NaN, y: 90, depth: 100 })]) {
    r.G.Render3D.project = project; r.draw(); assert.equal(r.visible(), false);
  }
  r.G.Render3D = null; r.draw(); assert.equal(r.visible(), false);
  r.game.player.maxStamina = 0; assert.doesNotThrow(() => r.draw());
  r.game.player.stamina = NaN; assert.doesNotThrow(() => r.draw()); assert.equal(r.visible(), false);
});

test('right-edge anchors place the ring on the left and reduced motion still ends hidden', () => {
  const r = runtime(); r.game.player.stamina = 80; r.game.player.x = 940; r.draw();
  const x = Number(r.root.style.transform.match(/translate3d\(([^p]+)/)[1]);
  assert.ok(x < r.game.player.x && x > 800);
  r.motion.matches = true; r.game.player.stamina = 100; r.advance(.4);
  assert.equal(r.visible(), false);
});
