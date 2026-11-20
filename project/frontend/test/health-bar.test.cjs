'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const NS = 'http://www.w3.org/2000/svg';

function makeElement(name) {
  const attributes = Object.create(null);
  const node = {
    localName: name,
    style: {},
    children: [],
    parentNode: null,
    setAttribute(key, value) { attributes[key] = String(value); },
    getAttribute(key) { return Object.hasOwn(attributes, key) ? attributes[key] : null; },
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
    remove() {
      if (!this.parentNode) return;
      const siblings = this.parentNode.children;
      siblings.splice(siblings.indexOf(this), 1);
      this.parentNode = null;
    },
    querySelector(selector) {
      return descendants(this).find(child => child.localName === selector) || null;
    },
    querySelectorAll(selector) {
      return descendants(this).filter(child => child.localName === selector);
    }
  };
  Object.defineProperty(node, 'textContent', {
    get() { return this.children.map(child => child.textContent || '').join(''); },
    set(value) {
      if (value === '') {
        this.children.forEach(child => { child.parentNode = null; });
        this.children = [];
      }
    }
  });
  return node;
}

function descendants(node) {
  const result = [];
  for (const child of node.children) {
    result.push(child, ...descendants(child));
  }
  return result;
}

function runtime() {
  const motion = { matches: false };
  const bar = makeElement('div');
  const defs = bar.appendChild(makeElement('defs'));
  const fill = makeElement('g');
  const G = { clamp: (value, min, max) => Math.max(min, Math.min(max, value)) };
  const context = vm.createContext({
    window: { G, matchMedia: () => motion },
    document: { createElementNS: (namespace, name) => {
      assert.equal(namespace, NS);
      return makeElement(name);
    } }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/health-bar.js'), 'utf8'), context,
    { filename: 'health-bar.js' });
  G.HealthBar.init(bar, fill);

  const player = { hp: 100, maxHp: 100 };
  return {
    G, bar, defs, fill, motion, player,
    sync(hp, maxHp = player.maxHp) { player.hp = hp; player.maxHp = maxHp; G.HealthBar.sync(player); },
    render(dt = 1 / 60) { G.HealthBar.render(dt); },
    advance(seconds, step = 1 / 60) {
      for (let remaining = seconds; remaining > 1e-9;) {
        const dt = Math.min(step, remaining);
        this.render(dt);
        remaining -= dt;
      }
    },
    widths(className) {
      const nodes = descendants(fill).filter(node =>
        (node.getAttribute('class') || '').split(/\s+/).includes(className));
      const rects = [];
      for (const node of nodes) {
        const candidates = node.localName === 'rect' ? [node] : descendants(node).filter(child => child.localName === 'rect');
        const red = candidates.find(rect => rect.getAttribute('fill') === 'url(#hp-red)') || candidates[0];
        if (red && !rects.includes(red)) rects.push(red);
      }
      return rects.map(rect => {
        const raw = rect.style.width;
        if (typeof raw !== 'string' || !raw) return Number(rect.getAttribute('width')) || 0;
        const value = Number.parseFloat(raw);
        if (raw.endsWith('%')) return value / 100;
        const base = Number(rect.getAttribute('width')) || 1;
        return value / base;
      });
    },
    ratio(className) {
      const widths = this.widths(className);
      assert.equal(widths.length, 8, `expected eight ${className} cell widths, received ${widths.length}`);
      return widths.reduce((sum, width) => sum + width, 0) / 8;
    },
    complete(hp) {
      for (let elapsed = 0; elapsed < 4; elapsed += 1 / 60) {
        this.render(1 / 60);
        const body = this.ratio('health-body');
        const trail = this.ratio('health-trail');
        if (Math.abs(body - hp / player.maxHp) < .002 && trail < .002) return elapsed + 1 / 60;
      }
      assert.fail('health animation did not settle');
    }
  };
}

function near(actual, expected, tolerance = .005) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not near ${expected}`);
}

function beginFullBar() {
  const r = runtime();
  r.sync(100);
  r.render(0);
  near(r.ratio('health-body'), 1);
  near(r.ratio('health-trail'), 0);
  return r;
}

test('damage animates the guide first, holds the body, then eases both layers to the new value', () => {
  const r = beginFullBar();
  r.sync(60);
  assert.equal(r.bar.getAttribute('aria-valuenow'), '60');
  assert.equal(r.bar.getAttribute('aria-valuemax'), '100');

  const startBody = r.widths('health-body');
  r.render(1 / 60);
  assert.deepEqual(r.widths('health-body'), startBody, 'the body waits while the guide moves');
  assert.ok(r.ratio('health-trail') > 0, 'the transition band appears before the body moves');

  for (let frame = 0; frame < 240 && r.ratio('health-body') >= .999; frame++) r.render(1 / 60);
  const followingBody = r.ratio('health-body');
  assert.ok(followingBody < .999 && followingBody > .60,
    `the body should be partway toward the target, got ${followingBody}`);
  assert.ok(r.ratio('health-trail') > 0, 'the band stays visible while the body follows');

  r.complete(60);
  near(r.ratio('health-body'), .6);
  near(r.ratio('health-trail'), 0);
});

test('healing uses the same smooth two-stage transition in the increasing direction', () => {
  const r = beginFullBar();
  r.sync(45);
  r.complete(45);
  const startBody = r.widths('health-body');

  r.sync(82);
  const targetBody = r.widths('health-body');
  assert.deepEqual(targetBody, startBody, 'sync records the new value without snapping the body');
  r.render(1 / 60);
  assert.deepEqual(r.widths('health-body'), startBody, 'the healing guide starts before the body');
  assert.ok(r.ratio('health-trail') > 0);

  for (let frame = 0; frame < 240 && r.ratio('health-body') <= .45; frame++) r.render(1 / 60);
  const followingBody = r.ratio('health-body');
  assert.ok(followingBody > .45 && followingBody < .82,
    `the body should be partway toward the healed value, got ${followingBody}`);
  assert.ok(r.ratio('health-trail') > 0);

  r.complete(82);
  near(r.ratio('health-body'), .82);
  near(r.ratio('health-trail'), 0);
});

test('larger health changes take longer to settle than small changes', () => {
  const small = beginFullBar();
  small.sync(96);
  const smallDuration = small.complete(96);

  const large = beginFullBar();
  large.sync(50);
  const largeDuration = large.complete(50);
  assert.ok(largeDuration > smallDuration + .015,
    `large delta duration ${largeDuration}s should exceed small delta ${smallDuration}s`);
});

test('a new health value interrupts the old target without popping the visible body', () => {
  const r = beginFullBar();
  r.sync(50);
  for (let frame = 0; frame < 240 && r.ratio('health-body') >= .999; frame++) r.render(1 / 60);
  const beforeInterruption = r.widths('health-body');
  assert.ok(r.ratio('health-body') < .999 && r.ratio('health-body') > .5);

  r.sync(80);
  assert.deepEqual(r.widths('health-body'), beforeInterruption,
    'changing the target keeps the current display position');
  r.render(1 / 60);
  assert.ok(r.ratio('health-trail') > 0, 'the guide restarts from the interrupted position');
  r.complete(80);
  near(r.ratio('health-body'), .8);
  near(r.ratio('health-trail'), 0);
});

test('reduced motion applies changes immediately on render', () => {
  const r = beginFullBar();
  r.motion.matches = true;
  r.sync(35);
  r.render(0);
  near(r.ratio('health-body'), .35);
  near(r.ratio('health-trail'), 0);
  r.sync(90);
  r.render(1 / 60);
  near(r.ratio('health-body'), .9);
  near(r.ratio('health-trail'), 0);
});
