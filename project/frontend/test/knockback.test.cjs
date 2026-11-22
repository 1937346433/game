'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime(physics = true) {
  const c = vm.createContext({ console, performance });
  vm.runInContext('var window = globalThis;', c);
  const files = ['core', 'world', 'map', ...(physics ? ['physics'] : []), 'breakables', 'blood', 'entities', 'foot-dust'];
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8'), c, { filename: file + '.js' });
  }
  const G = c.G, sounds = [], controls = { x: 0, y: 0, run: false, jump: false, attack: false };
  G.Audio.play = name => sounds.push(name);
  G.Audio.blip = () => {};
  G.Map.define('knockback.verify', {
    name: '击退测试', spawn: [8, 8], showExit: false,
    tiles: Array.from({ length: 16 }, (_, y) => y === 0 || y === 15 ? '#'.repeat(20) : '#' + 'A'.repeat(18) + '#')
  });
  const world = G.Map.build('knockback.verify');
  const game = {
    state: 'playing', world, player: G.createPlayer(256, 256), enemies: [], pickups: [], bullets: [],
    stats: { coins: 0, kills: 0, dealt: 0, taken: 0 },
    input: {
      axis: () => ({ x: controls.x, y: controls.y }),
      down: action => action === 'run' && controls.run,
      pressed: action => action === 'jump' ? controls.jump : action === 'attack' && controls.attack
    },
    deaths: 0,
    onPlayerDeath() { this.deaths++; this.state = 'over'; }
  };
  G.Breakables.enter(game);
  return {
    G, c, game, world, sounds, controls, p: game.player,
    hit(damage = 9, dx = 1, dy = 0) { G.Ent.hurtPlayer(game, damage, dx, dy); },
    step(dt = 1 / 60) {
      G.Ent.updatePlayer(game, dt);
      if (G.Physics) G.Physics.step(game, dt);
      G.FootDust.update(game, dt);
    },
    advance(seconds, fps = 60) { for (let i = 0; i < Math.round(seconds * fps); i++) this.step(1 / fps); }
  };
}

function near(actual, expected, tolerance = 1e-7) {
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' != ' + expected);
}

test('actual melee hits move away from the attacker in all eight directions without teleporting', () => {
  for (let i = 0; i < 8; i++) {
    const r = runtime(), angle = i * Math.PI / 4, dx = Math.cos(angle), dy = Math.sin(angle);
    const enemy = r.G.createEnemy('slime', 1);
    enemy.x = r.p.x - dx * 24; enemy.y = r.p.y - dy * 24; enemy.speed = 0;
    r.game.enemies = [enemy];
    r.G.Ent.updateEnemy(r.game, enemy, 1 / 60);
    assert.equal(r.p.hp, 91);
    assert.equal(r.p.x, 256); assert.equal(r.p.y, 256);
    r.step();
    const x = r.p.x - 256, y = r.p.y - 256;
    assert.ok(x * dx + y * dy > 0, 'direction ' + i);
    near(x * -dy + y * dx, 0);
  }
});

test('projectile hits use their flight direction and impulse strength is independent of vector length', () => {
  for (const [dx, dy] of [[1, 0], [0, -1], [-Math.SQRT1_2, Math.SQRT1_2]]) {
    const r = runtime();
    r.game.bullets.push({ x: r.p.x - dx * 13, y: r.p.y - dy * 13,
      vx: dx * 205, vy: dy * 205, r: 5, dmg: 6, life: 3, color: '#c2b0ff' });
    r.G.Ent.updateBullets(r.game, 1 / 60);
    assert.equal(r.game.bullets.length, 0); assert.equal(r.p.hp, 94);
    r.step();
    assert.ok((r.p.x - 256) * dx + (r.p.y - 256) * dy > 0);
  }
  const distances = [1, 205, 10000].map(length => {
    const r = runtime(); r.hit(6, length, 0); r.advance(1); return r.p.x - 256;
  });
  distances.forEach(distance => near(distance, distances[0]));
});

test('knockback decelerates smoothly, stops within a short interval, and does not create footsteps', () => {
  const r = runtime(); r.hit();
  let lastX = r.p.x, lastStep = Infinity;
  for (let i = 0; i < 70; i++) {
    r.step(.01);
    const distance = r.p.x - lastX;
    assert.ok(distance >= -1e-9 && distance <= lastStep + 1e-9);
    lastX = r.p.x; lastStep = distance;
    assert.equal(r.p.vx, 0); assert.equal(r.p.vy, 0);
    assert.equal(r.p.movementState, 'idle'); assert.equal(r.p.walkPhase, 0);
  }
  assert.ok(r.p.x - 256 > 25 && r.p.x - 256 < 36);
  assert.equal(r.p.knockX, 0); assert.equal(r.p.knockY, 0);
  assert.equal(r.G.FootDust.stats().emitted, 0);
  assert.equal(r.p.stamina, 100);
  const stopped = r.p.x; r.advance(1); assert.equal(r.p.x, stopped);
});

test('total displacement agrees at 30, 60, 120, 144 FPS and irregular frame intervals', () => {
  const results = [30, 60, 120, 144].map(fps => {
    const r = runtime(); r.hit(10, 3, 4); r.advance(1, fps);
    assert.equal(r.p.knockX, 0); assert.equal(r.p.knockY, 0);
    return [r.p.x, r.p.y];
  });
  const r = runtime(), frames = [1 / 144, .047, .008, .021, 1 / 30];
  r.hit(10, 3, 4);
  for (let time = 0, i = 0; time < 1; i++) {
    const dt = Math.min(frames[i % frames.length], 1 - time); r.step(dt); time += dt;
  }
  results.push([r.p.x, r.p.y]);
  results.forEach(result => result.forEach((value, i) => near(value, results[0][i])));
});

test('running, jumping, attacking and stamina retain their existing behavior while knockback is active', () => {
  const pushed = runtime(), normal = runtime();
  for (const r of [pushed, normal]) Object.assign(r.controls, { y: 1, run: true, jump: true, attack: true });
  pushed.hit();
  for (let i = 0; i < 24; i++) {
    pushed.step(); normal.step();
    pushed.controls.jump = normal.controls.jump = false;
    near(pushed.p.y, normal.p.y); near(pushed.p.vx, normal.p.vx); near(pushed.p.vy, normal.p.vy);
    near(pushed.p.z, normal.p.z); near(pushed.p.stamina, normal.p.stamina);
    near(pushed.p.walkPhase, normal.p.walkPhase); near(pushed.p.attacking, normal.p.attacking);
    assert.equal(pushed.p.running, normal.p.running);
  }
  assert.ok(pushed.p.x > normal.p.x + 20);
  assert.equal(pushed.p.facing, normal.p.facing);
  const opposite = runtime(); opposite.controls.x = -1; opposite.hit(10); opposite.step();
  assert.ok(opposite.p.x > 256, 'the initial hit overcomes opposite walking input');
  near(opposite.p.vx, -140);
});

test('walls, void and closed or thin prop barriers block the entire player collider, including without physics.js', () => {
  for (const physics of [true, false]) {
    for (const barrier of ['wall', 'void', 'closed-door', 'thin-door', 'table']) {
      for (const dy of [0, 1]) {
        const r = runtime(physics); r.p.x = 148; r.p.y = 176;
        if (barrier === 'wall' || barrier === 'void') {
          for (let y = 1; y < r.world.H - 1; y++) r.world.grid[y * r.world.W + 5] = barrier === 'wall' ? 1 : 2;
        } else {
          r.world.blocks.push({ x0: 160, x1: barrier === 'thin-door' ? 160.2 : barrier === 'closed-door' ? 161 : 190,
            y0: 32, y1: r.world.pixelH - 32 });
        }
        r.hit(20, 1, dy);
        for (let frame = 0; frame < 20; frame++) {
          r.step(.05);
          assert.ok(r.p.x + r.p.r <= 160 + .02, [physics, barrier, dy, frame, r.p.x].join(', '));
          assert.equal(r.world.isSolidAt(r.p.x, r.p.y), false);
          assert.equal(r.world.blocksIn(r.p.x, r.p.y), false);
        }
      }
    }
  }
});

test('diagonal hits slide along a wall, corners contain the player, and opened barriers allow displacement', () => {
  const slide = runtime(); slide.p.x = 148; slide.p.y = 176;
  slide.world.blocks = [{ x0: 160, x1: 161, y0: 32, y1: 480 }];
  slide.hit(20, 1, 1); slide.step(.05); slide.step(.05);
  assert.ok(slide.p.y > 181); assert.ok(slide.p.x + slide.p.r <= 160);
  assert.equal(slide.p.knockX, 0); assert.ok(slide.p.knockY > 0);
  const corner = runtime(); corner.p.x = 148; corner.p.y = 180;
  corner.world.blocks = [{ x0: 160, x1: 161, y0: 32, y1: 480 }, { x0: 32, x1: 608, y0: 192, y1: 193 }];
  corner.hit(20, 1, 1); corner.advance(1, 20);
  assert.ok(corner.p.x + corner.p.r <= 160); assert.ok(corner.p.y + corner.p.r <= 192);
  const open = runtime(); open.p.x = 148; open.p.y = 176;
  open.hit(20); open.advance(1, 20); assert.ok(open.p.x > 170);
});

test('other living units stop knockback without tunneling or leaving a persistent inward impulse', () => {
  const r = runtime(), guard = r.G.createEnemy('slime', 1);
  guard.x = 286; guard.y = 256; guard.speed = 0; r.game.enemies = [guard];
  r.hit(20); r.advance(1, 20);
  assert.ok(r.p.x < guard.x);
  assert.ok(Math.hypot(r.p.x - guard.x, r.p.y - guard.y) >= r.p.r + guard.r - r.G.Physics.SLOP);
  assert.equal(r.p.knockX, 0); assert.equal(r.p.knockY, 0);
});

test('simultaneous actual monster attacks choose the strongest direction while applying damage and feedback once', () => {
  for (const reverse of [false, true]) {
    const r = runtime(), weak = r.G.createEnemy('slime', 1), strong = r.G.createEnemy('slime', 1);
    Object.assign(weak, { x: 232, y: 256, dmg: 3, speed: 0 });
    Object.assign(strong, { x: 256, y: 280, dmg: 12, speed: 0 });
    r.game.enemies = reverse ? [strong, weak] : [weak, strong];
    for (const enemy of r.game.enemies) r.G.Ent.updateEnemy(r.game, enemy, 1 / 60);
    assert.equal(r.game.stats.taken, reverse ? 12 : 3);
    assert.equal(r.p.hp, reverse ? 88 : 97);
    assert.equal(r.sounds.filter(sound => sound === 'hurt').length, 1);
    assert.equal(r.G.Blood.stats().active, 1);
    near(r.p.invuln, .62);
    r.step(.01);
    near(r.p.x, 256); assert.ok(r.p.y < 256);
  }
});

test('repeated same-frame impacts are capped; later invulnerable hits cannot redirect or restart the impulse', () => {
  const r = runtime(); r.hit(3);
  r.hit(20, 0, -1);
  const effects = r.G.FX.count();
  for (let i = 0; i < 100; i++) r.hit(20, -1, 0);
  near(Math.hypot(r.p.knockX, r.p.knockY), r.G.PlayerKnockback.maxSpeed);
  assert.equal(r.p.knockX, 0); assert.ok(r.p.knockY < 0, 'equal strengths retain the first direction');
  assert.equal(r.G.FX.count(), effects); assert.equal(r.game.stats.taken, 3);
  r.step();
  const before = JSON.stringify(r.p); r.hit(40, 1, 0); assert.equal(JSON.stringify(r.p), before);
  r.advance(1); r.hit(6, -1, 0); assert.equal(r.p.hp, 91); assert.ok(r.p.knockX < 0);
});

test('pause, dialogue, inventory, menu and death freeze impulses and reject new damage', () => {
  for (const state of ['paused', 'story', 'inventory', 'menu', 'over']) {
    const r = runtime(); r.hit(); r.game.state = state;
    const before = JSON.stringify(r.p); r.advance(1); r.hit(20, 0, 1);
    assert.equal(JSON.stringify(r.p), before, state);
  }
  const dead = runtime(); dead.p.hp = 5; dead.hit(9);
  assert.equal(dead.p.hp, 0); assert.equal(dead.game.deaths, 1);
  assert.equal(dead.p.knockX, 0); assert.equal(dead.p.knockY, 0);
  dead.hit(9); assert.equal(dead.game.deaths, 1);
});

test('invalid damage and directions cannot corrupt movement; restoration clears transient impulses', () => {
  const r = runtime(), before = JSON.stringify(r.p);
  for (const damage of [0, -1, NaN, Infinity]) r.hit(damage);
  assert.equal(JSON.stringify(r.p), before);
  for (const [dx, dy] of [[0, 0], [NaN, 1], [1, Infinity]]) {
    const invalid = runtime(); invalid.hit(10, dx, dy); invalid.advance(1);
    assert.equal(invalid.p.hp, 90); assert.equal(invalid.p.x, 256); assert.equal(invalid.p.y, 256);
  }
  r.hit(); const saved = r.G.Movement.capture(r.p);
  assert.equal(Object.keys(saved).some(key => /knock/i.test(key)), false);
  r.G.Movement.restore(r.p, saved);
  assert.equal(r.p.knockX, 0); assert.equal(r.p.knockY, 0); assert.equal(r.p.knockHitPending, false);
  const fresh = r.G.createPlayer(10, 20); assert.equal(fresh.knockX, 0); assert.equal(fresh.knockY, 0);
});

test('the existing physics self-test still passes separation, velocity clipping and long-running collision checks', () => {
  const r = runtime();
  const failed = r.G.Physics.selfTest().cases.filter(entry => !entry.pass);
  assert.equal(failed.length, 0, JSON.stringify(failed));
});
