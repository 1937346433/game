'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const MAPS = ['ch1.hall', 'ch1.courtyard', 'ch1.town', 'ch1.office', 'ch1.antique'];

function runtime() {
  const c = vm.createContext({ console, performance, setTimeout, clearTimeout,
    document: { getElementById: () => null } });
  c.window = c; c.addEventListener = () => {};
  for (const name of ['core', 'world', 'physics', 'entities', 'map', 'story', 'story-data', 'map-data',
    'inventory', 'quests', 'dialogue', 'npcs', 'quest-data', 'chapter1-data']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', name + '.js'), 'utf8'), c, { filename: name + '.js' });
  }
  const G = c.G, controls = { x: 0, y: 0, run: false, jump: false };
  G.Audio.play = G.Audio.blip = () => {};
  G.Story.load({ story: { flags: {}, seen: {}, interactions: {} } });
  G.Map.define('npc.collision', { spawn: [6, 10], tiles: Array.from({ length: 20 }, (_, y) =>
    y === 0 || y === 19 ? '#'.repeat(24) : '#' + '.'.repeat(22) + '#') });
  G.NPCs.define([{ id: 'collision', name: '碰撞测试', dialogue: 'keeper', map: 'npc.collision', at: { x: 320, y: 320 } }]);
  const game = { state: 'playing', world: G.Map.build('npc.collision'), player: G.createPlayer(260, 320),
    enemies: [], pickups: [], bullets: [], stats: { coins: 0, kills: 0, dealt: 0, taken: 0 },
    input: { axis: () => controls, down: a => a === 'run' && controls.run, pressed: a => a === 'jump' && controls.jump } };
  return { G, game, controls, p: game.player, npc: () => G.NPCs.list(game)[0],
    step(dt = 1 / 60) { G.Ent.updatePlayer(game, dt); G.Physics.step(game, dt); } };
}
function clear(G, unit, npc) {
  assert.ok(Math.hypot(unit.x - npc.x, unit.y - npc.y) >= unit.r + npc.r - G.Physics.SLOP - 1e-6,
    `overlap: (${unit.x}, ${unit.y}) and ${npc.id}`);
}
function fixed(r) { assert.equal(r.npc().x, 320); assert.equal(r.npc().y, 320); }

test('all six visible NPCs use their model anchors as fixed bodies and change with the map', () => {
  const { G, game } = runtime(), ids = [];
  for (const map of MAPS) {
    game.world = G.Map.build(map);
    const npcs = G.NPCs.list(game), bodies = G.Physics.collect(game, []).filter(e => e.kind === 'npc');
    assert.equal(bodies.length, npcs.length);
    for (const npc of npcs) {
      const at = G.Story.anchor(G.Story.find('npc.' + npc.id).at, game.world);
      assert.equal(npc.x, at.x); assert.equal(npc.y, at.y);
      assert.equal(npc.r, 12); assert.equal(npc.immovable, true); ids.push(npc.id);
    }
  }
  assert.deepEqual(ids.sort(), ['antiquarian', 'chief', 'gardener', 'gatekeeper', 'keeper', 'mother']);
  game.world = G.Map.build('ch1.cellar');
  assert.equal(G.Physics.collect(game, []).filter(e => e.kind === 'npc').length, 0, 'portraits do not create invisible bodies');
  game.world = null; assert.equal(G.NPCs.list(game).length, 0);
});

test('walking, running and jumping cannot overlap an NPC from eight directions at different frame rates', () => {
  for (const fps of [30, 60, 120]) for (const run of [false, true]) for (let direction = 0; direction < 8; direction++) {
    const r = runtime(), angle = direction * Math.PI / 4, dx = Math.cos(angle), dy = Math.sin(angle);
    r.p.x = 320 - dx * 60; r.p.y = 320 - dy * 60;
    Object.assign(r.controls, { x: dx, y: dy, run });
    let closest = Infinity;
    for (let frame = 0; frame < fps; frame++) {
      r.controls.jump = frame === Math.floor(fps / 4); r.step(1 / fps);
      clear(r.G, r.p, r.npc()); fixed(r);
      closest = Math.min(closest, Math.hypot(r.p.x - 320, r.p.y - 320));
    }
    assert.ok(closest < r.p.r + r.npc().r + 1, 'reached the body');
    if (direction % 2 === 0) assert.ok((r.p.x - 320) * dx + (r.p.y - 320) * dy < 0, 'stopped on approach side');
  }
});

test('high speed moves and actual hit knockback stop on the approach side of NPCs', () => {
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const r = runtime(); r.p.x = 320 - dx * 60; r.p.y = 320 - dy * 60;
    r.G.Physics.moveUnit(r.p, dx * 90, dy * 90, r.game);
    clear(r.G, r.p, r.npc()); fixed(r);
    assert.ok((r.p.x - 320) * dx + (r.p.y - 320) * dy < 0);
    r.p.x = 320 - dx * 30; r.p.y = 320 - dy * 30;
    r.G.Ent.hurtPlayer(r.game, 20, dx, dy);
    for (let frame = 0; frame < 30; frame++) {
      r.step(.05); clear(r.G, r.p, r.npc()); fixed(r);
      assert.ok((r.p.x - 320) * dx + (r.p.y - 320) * dy < 0);
    }
    assert.equal(r.p.knockX, 0); assert.equal(r.p.knockY, 0);
  }
});

test('contact allows tangential movement and stops drifting when input is released', () => {
  const r = runtime(); r.p.x = 320 - r.p.r - r.npc().r;
  r.controls.y = 1;
  for (let i = 0; i < 10; i++) { r.step(); clear(r.G, r.p, r.npc()); }
  assert.ok(r.p.y > 340); fixed(r);
  r.controls.y = 0; const x = r.p.x, y = r.p.y;
  for (let i = 0; i < 60; i++) r.step();
  assert.equal(r.p.x, x); assert.equal(r.p.y, y);
});

test('spawn overlap applies all correction to the player, including velocity and knockback', () => {
  const r = runtime(); Object.assign(r.p, { x: 315, vx: 80, vy: 40, knockX: 200, knockY: 20 });
  r.G.Physics.step(r.game, 1 / 60);
  clear(r.G, r.p, r.npc()); fixed(r);
  assert.ok(r.p.x < 300); assert.equal(r.p.y, 320);
  assert.equal(r.p.vx, 0); assert.equal(r.p.vy, 40);
  assert.equal(r.p.knockX, 0); assert.equal(r.p.knockY, 20);
  const x = r.p.x; for (let i = 0; i < 60; i++) r.G.Physics.step(r.game, 1 / 60);
  assert.equal(r.p.x, x); fixed(r);
  r.p.x = r.p.y = 320; r.G.Physics.step(r.game, 1 / 60);
  clear(r.G, r.p, r.npc()); fixed(r);
});

test('enemies are blocked and overlapping fixed bodies cannot starve other collision pairs', () => {
  const r = runtime(), enemy = r.G.createEnemy('slime', 1);
  r.p.x = 200; enemy.x = 260; enemy.y = 320; r.game.enemies.push(enemy);
  r.G.Physics.moveUnit(enemy, 90, 0, r.game); clear(r.G, enemy, r.npc());
  assert.ok(enemy.x < 320); fixed(r);
  enemy.x = 315; r.G.Physics.step(r.game, 1 / 60); clear(r.G, enemy, r.npc()); fixed(r);
  enemy.alive = false;
  r.G.NPCs.define([{ id: 'overlapping', name: '重叠站位', dialogue: 'keeper', map: 'npc.collision', at: { x: 320, y: 320 } }]);
  r.p.x = 315; r.p.y = 320; r.G.Physics.step(r.game, 1 / 60);
  clear(r.G, r.p, r.npc()); fixed(r);
  r.p.x = 315; r.game.state = 'paused'; r.G.Physics.step(r.game, 1 / 60); assert.equal(r.p.x, 315);
  r.game.state = 'playing'; r.p.hp = 0; r.G.Physics.step(r.game, 1 / 60); assert.equal(r.p.x, 315);
});

test('fixed NPCs do not get pushed by walls, and collision disappears when leaving their map', () => {
  const r = runtime(); r.game.world.blocks.push({ x0: 332, x1: 350, y0: 250, y1: 400 });
  Object.assign(r.controls, { x: 1, run: true });
  for (let i = 0; i < 90; i++) { r.step(); clear(r.G, r.p, r.npc()); fixed(r); }
  const body = r.npc(); r.G.Physics.moveUnit(body, 100, 100, r.game);
  assert.equal(body.x, 320); assert.equal(body.y, 320);
  r.game.world.blocks.length = 0; r.game.world.mapId = 'no.npcs';
  for (let i = 0; i < 60; i++) r.step();
  assert.ok(r.p.x > 400, 'no stale collision after changing maps');
});

test('each shipped NPC can be approached to contact in its real scene without entering props or walls', () => {
  const r = runtime(); let checked = 0;
  for (const map of MAPS) {
    r.game.world = r.G.Map.build(map); const world = r.game.world;
    const standable = (x, y) => { const at = world.resolveCircle(x, y, r.p.r); return Math.hypot(at.x - x, at.y - y) < .01; };
    for (const npc of r.G.NPCs.list(r.game)) {
      let approaches = 0;
      for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
        const gap = r.p.r + npc.r;
        if (!Array.from({ length: 17 }, (_, i) => gap + i).every(d => standable(npc.x + dx * d, npc.y + dy * d))) continue;
        r.p.x = npc.x + dx * (gap + 16); r.p.y = npc.y + dy * (gap + 16);
        for (let frame = 0; frame < 30; frame++) {
          r.G.Physics.moveUnit(r.p, -dx * 3, -dy * 3, r.game); r.G.Physics.step(r.game, 1 / 60);
          clear(r.G, r.p, npc); assert.ok(standable(r.p.x, r.p.y), npc.id + ' outside scenery');
        }
        assert.ok(Math.hypot(r.p.x - npc.x, r.p.y - npc.y) < gap + 1, npc.id + ' reached contact');
        assert.ok(Math.hypot(r.p.x - npc.x, r.p.y - npc.y) < r.G.Story.find('npc.' + npc.id).radius, 'dialogue remains in range');
        approaches++;
      }
      assert.ok(approaches > 0, npc.id + ' has an accessible side'); checked++;
    }
  }
  assert.equal(checked, 6);
});

test('existing player and enemy collision self tests still pass', () => {
  const { G } = runtime();
  for (const result of G.Physics.selfTest().cases) assert.ok(result.pass, result.name + ': ' + result.detail);
});
