'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../js/portrait.js'), 'utf8');

function runtime({ reduced = false, headless = false } = {}) {
  const timers = new Map(), loads = [], elements = {};
  let clock = 0, serial = 0;
  for (const id of ['portrait', 'portrait-image', 'portrait-previous', 'dialogue', 'dialogue-scene']) {
    const classes = new Set(id === 'portrait' ? ['hidden'] : []);
    const attrs = new Map();
    elements[id] = {
      classList: {
        add: (...names) => names.forEach(name => classes.add(name)),
        remove: (...names) => names.forEach(name => classes.delete(name)),
        contains: name => classes.has(name),
        toggle(name, on) { if (on) classes.add(name); else classes.delete(name); }
      },
      getAttribute: name => attrs.has(name) ? attrs.get(name) : null,
      setAttribute: (name, value) => attrs.set(name, value),
      removeAttribute: name => attrs.delete(name)
    };
  }
  class Image {
    constructor() { loads.push(this); this.complete = false; }
    load() { this.complete = true; this.naturalWidth = 1024; if (this.onload) this.onload(); }
    fail() { if (this.onerror) this.onerror(); }
  }
  const window = {
    G: {}, Image,
    matchMedia: () => ({ matches: reduced }),
    setTimeout(fn, delay) { const id = ++serial; timers.set(id, { fn, at: clock + delay }); return id; },
    clearTimeout: id => timers.delete(id)
  };
  if (!headless) window.document = { getElementById: id => elements[id] };
  vm.runInNewContext(source, { window });
  return {
    P: window.G.Portrait, e: elements, loads,
    advance(ms) {
      clock += ms;
      for (const [id, timer] of timers) {
        if (timer.at <= clock) { timers.delete(id); timer.fn(); }
      }
    }
  };
}

function visible(r, who = '你', map = 'ch1.hall') {
  assert.equal(r.P.showFor(who, map), true);
  r.loads.at(-1).load();
}

test('legacy mappings preload the local image and reserve a separate dialogue column', () => {
  const r = runtime();
  assert.equal(r.P.showFor('你', 'ch1.hall'), true);
  assert.equal(r.e.portrait.classList.contains('loading'), true);
  assert.match(r.loads[0].src, /cape-swordsman-lantern\.png$/);
  r.loads[0].load();
  assert.match(r.e['portrait-image'].getAttribute('src'), /cape-swordsman-lantern\.png$/);
  assert.equal(r.e.portrait.classList.contains('loading'), false);
  assert.equal(r.e['dialogue-scene'].classList.contains('has-portrait'), true);
  assert.equal(r.e.dialogue.classList.contains('with-portrait'), true);
});

test('same portrait across lines does not load again or replay entrance', () => {
  const r = runtime(); visible(r);
  r.e.portrait.classList.remove('entering');
  r.P.showFor('主角', 'ch1.hall');
  assert.equal(r.loads.length, 1);
  assert.equal(r.e.portrait.classList.contains('entering'), false);
});

test('hide fades before display:none and releases the column after 190ms', () => {
  const r = runtime(); visible(r);
  r.P.hide();
  assert.equal(r.P.visible(), false);
  assert.equal(r.e.portrait.getAttribute('aria-hidden'), 'true');
  assert.equal(r.e.portrait.classList.contains('show'), false);
  assert.equal(r.e.portrait.classList.contains('hidden'), false);
  assert.equal(r.e['dialogue-scene'].classList.contains('has-portrait'), true);
  r.advance(100); r.P.hide(); // repeated shutdown must not truncate the fade
  assert.equal(r.e.portrait.classList.contains('hidden'), false);
  r.advance(90);
  assert.equal(r.e.portrait.classList.contains('hidden'), true);
  assert.equal(r.e['dialogue-scene'].classList.contains('has-portrait'), false);
});

test('a new line cancels pending exit instead of being hidden by the old timer', () => {
  const r = runtime(); visible(r);
  r.P.hide(); r.advance(80); r.P.showFor('你', 'ch1.hall'); r.advance(300);
  assert.equal(r.P.visible(), true);
  assert.equal(r.e.portrait.classList.contains('hidden'), false);
  assert.equal(r.e['dialogue-scene'].classList.contains('has-portrait'), true);
});

test('narration and choices use subdued states; invalid state falls back safely', () => {
  const r = runtime(); visible(r, '旁白');
  assert.equal(r.P.current().state, 'thinking');
  r.P.showFor('你', 'ch1.hall');
  assert.equal(r.P.current().state, 'speaking');
  r.P.setState('listening');
  assert.equal(r.e.portrait.getAttribute('data-state'), 'listening');
  r.P.setState('unknown');
  assert.equal(r.P.current().state, 'speaking');
});

test('expression resources crossfade using two images and preserve old string definitions', () => {
  const r = runtime(); visible(r);
  const original = r.e['portrait-image'].getAttribute('src');
  r.P.define({ sources: { npc: { src: 'npc.png', side: 'right', expressions: { worried: 'npc-worried.png' } } } });
  r.P.showFor('访客', 'ch1.hall', { id: 'npc', expression: 'worried', state: 'tense' });
  assert.equal(r.loads.at(-1).src, 'npc-worried.png');
  assert.equal(r.e['portrait-image'].getAttribute('src'), original);
  r.loads.at(-1).load();
  assert.equal(r.e['portrait-previous'].getAttribute('src'), original);
  assert.equal(r.e['portrait-image'].getAttribute('src'), 'npc-worried.png');
  assert.equal(r.e.portrait.classList.contains('switching'), true);
  assert.equal(r.e['dialogue-scene'].classList.contains('portrait-right'), true);
  assert.equal(r.P.current().expression, 'worried');
  assert.equal(r.P.current().state, 'tense');
  r.advance(200);
  assert.equal(r.e['portrait-previous'].getAttribute('src'), null);
  assert.equal(r.e.portrait.classList.contains('switching'), false);
});

test('missing expressions fall back to neutral without fabricated image paths', () => {
  const r = runtime();
  r.P.showFor('你', 'ch1.hall', { expression: 'nonexistent' });
  assert.match(r.loads[0].src, /cape-swordsman-lantern\.png$/);
  assert.equal(r.P.current().expression, 'neutral');
});

test('late loads and failures cannot revive a hidden or superseded portrait', () => {
  const r = runtime();
  r.P.showFor('你', 'ch1.hall');
  const stale = r.loads[0].onload;
  r.P.hide(); stale();
  assert.equal(r.e['portrait-image'].getAttribute('src'), null);
  r.P.define({ sources: { npc: 'npc.png' } });
  r.P.show('wanderer');
  const superseded = r.loads.at(-1).onload;
  r.P.show('npc'); superseded();
  assert.equal(r.e['portrait-image'].getAttribute('src'), null);
  r.loads.at(-1).fail();
  assert.equal(r.P.visible(), false);
});

test('explicit suppression survives map changes and unmapped speakers follow scene defaults', () => {
  const r = runtime(); visible(r);
  r.P.showFor('石柱', 'ch1.hall'); r.P.setScene('ch1.cellar');
  assert.equal(r.P.visible(), false);
  r.P.define({ sources: { npc: 'npc.png' }, scenes: { other: 'npc' } });
  r.P.showFor('未映射', 'ch1.hall');
  r.P.setScene('other');
  assert.equal(r.P.current().id, 'npc');
  r.P.showFor('未映射', 'ch1.hall', { side: 'right' });
  r.P.setScene('other');
  assert.equal(r.P.current().id, 'npc');
  assert.equal(r.P.current().side, 'right');
  r.P.showFor('???', 'other');
  assert.equal(r.P.visible(), false);
});

test('explicit per-line null and false suppress portraits without changing global mappings', () => {
  const r = runtime(); visible(r);
  assert.equal(r.P.showFor('你', 'ch1.hall', { id: null }), false);
  assert.equal(r.P.showFor('你', 'ch1.hall', false), false);
  assert.equal(r.P.showFor('你', 'ch1.hall'), true);
});

test('reduced motion skips delayed hiding and image crossfade', () => {
  const r = runtime({ reduced: true }); visible(r);
  r.P.define({ sources: { npc: 'npc.png' } });
  r.P.show('npc'); r.loads.at(-1).load();
  assert.equal(r.e.portrait.classList.contains('switching'), false);
  r.P.hide();
  assert.equal(r.e.portrait.classList.contains('hidden'), true);
  assert.equal(r.e['dialogue-scene'].classList.contains('has-portrait'), false);
});

test('headless story environments can call the full API safely', () => {
  const r = runtime({ headless: true });
  assert.equal(r.P.showFor('你', 'ch1.hall'), false);
  r.P.setState('thinking'); r.P.setScene('ch1.cellar'); r.P.hide();
  r.P.define({ speakers: { '访客': null } });
  assert.equal(r.P.visible(), false);
});
