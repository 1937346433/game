'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runtime({ reduced = false, headless = false, story = false, width = 1280, image = true } = {}) {
  const timers = new Map(), loads = [], elements = {}, keys = new Set(), listeners = new Map();
  let clock = 0, serial = 0, active = true;
  const document = { activeElement: null, hidden: false, getElementById: id => elements[id] || null };
  const ids = ['portrait', 'portrait-image', 'portrait-previous', 'dialogue', 'dialogue-scene',
    'dlg-who', 'dlg-text', 'dlg-next', 'dlg-choices', 'prompt', 'dlg-input-row', 'dlg-input-label', 'dlg-input'];
  for (const id of ids) {
    const classes = new Set(['portrait', 'dialogue', 'dlg-choices', 'dlg-input-row', 'prompt'].includes(id) ? ['hidden'] : []);
    const attrs = new Map(), events = new Map();
    elements[id] = {
      value: '', textContent: '', innerHTML: '', scrollTop: 0,
      classList: {
        add: (...names) => names.forEach(name => classes.add(name)),
        remove: (...names) => names.forEach(name => classes.delete(name)),
        contains: name => classes.has(name),
        toggle(name, on) { on = arguments.length === 1 ? !classes.has(name) : !!on; if (on) classes.add(name); else classes.delete(name); return on; }
      },
      getAttribute: name => attrs.has(name) ? attrs.get(name) : null,
      setAttribute: (name, value) => attrs.set(name, String(value)),
      removeAttribute: name => attrs.delete(name),
      addEventListener: (name, fn) => events.set(name, fn),
      querySelector: () => null,
      dispatch: (name, event = {}) => events.get(name)?.(event),
      focus() { document.activeElement = this; }, blur() { document.activeElement = null; }
    };
  }
  elements.portrait.setAttribute('aria-hidden', 'true');
  class Image {
    constructor() { loads.push(this); this.complete = false; }
    load() { this.complete = true; this.naturalWidth = 1024; this.onload?.(); }
    fail() { this.complete = true; this.naturalWidth = 0; this.onerror?.(); }
  }
  const context = vm.createContext({ console: { log() {}, warn() {} }, performance,
    document: headless ? undefined : document,
    localStorage: { getItem: () => null, setItem() {} },
    Image: image ? Image : undefined, innerWidth: width,
    matchMedia: () => ({ matches: reduced }),
    addEventListener(name, fn) { const list = listeners.get(name) || []; list.push(fn); listeners.set(name, list); },
    setTimeout(fn, delay) { const id = ++serial; timers.set(id, { fn, at: clock + delay }); return id; },
    clearTimeout: id => timers.delete(id)
  });
  vm.runInContext('var window=globalThis;', context);
  function load(name) { vm.runInContext(fs.readFileSync(path.join(__dirname, '../../js/' + name + '.js'), 'utf8'), context, { filename: name + '.js' }); }
  load('core'); load('portrait-rules');
  const G = context.G;
  const game = { state: story ? 'playing' : 'story', world: { mapId: 'ch1.hall', rooms: [], markers: {} },
    player: { x: 0, y: 0, hp: 6 }, stats: { coins: 0 }, toasts: [], toast(text) { this.toasts.push(text); } };
  G.Game = game;
  G.Input.pressed = key => keys.has(key); G.Input.consume = key => keys.delete(key);
  if (story) load('story');
  else {
    const flags = {};
    G.Story = { isRunning: () => active, test: condition => typeof condition === 'string' ? !!flags[condition] : !!condition,
      ui: () => ({}), setFlag(key, value) { flags[key] = value; G.Portrait.refresh(); } };
    elements.dialogue.classList.remove('hidden');
  }
  load('portrait');
  function press(key = 'confirm', dt = 1 / 60) { keys.add(key); G.Story.update(game, dt); keys.clear(); }
  function start(cmds, extra = {}) {
    const event = Object.assign({ id: 'portrait.case.' + (++serial), once: false, cmds }, extra);
    G.Story.define([event]); G.Story.start(event.id, game); return event.id;
  }
  return {
    P: G.Portrait, R: G.PortraitRules, G, game, context, e: elements, loads, load, press, start,
    setActive(value) { active = value; },
    resize(value) { context.innerWidth = value; for (const fn of listeners.get('resize') || []) fn(); },
    advance(ms) {
      clock += ms;
      for (const [id, timer] of timers) if (timer.at <= clock) { timers.delete(id); timer.fn(); }
    },
    finishLine() { G.Story.update(game, 10); press(); }
  };
}
const speech = (extra = {}) => Object.assign({ t: 'say', dialogueType: 'speech', speakerId: 'wanderer', who: '你', text: '你好。' }, extra);
const thought = (extra = {}) => speech(Object.assign({ dialogueType: 'thought', who: '' }, extra));
const copy = value => JSON.parse(JSON.stringify(value));
module.exports = { runtime, speech, thought, copy };
