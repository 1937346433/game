'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime, speech, thought } = require('./helpers/portrait-runtime.cjs');

function show(r, cmd = speech()) { r.P.setNode(cmd, r.game); r.loads.at(-1).load(); assert.equal(r.P.visible(), true); }
function hidden(r) {
  assert.equal(r.P.visible(), false);
  assert.equal(r.P.current().id, null);
  assert.equal(r.e.portrait.classList.contains('show'), false);
  assert.equal(r.e.portrait.getAttribute('aria-hidden'), 'true');
  assert.equal(r.e.dialogue.classList.contains('with-portrait'), false);
}

test('initial loading is not visible and does not reserve a portrait column', () => {
  const r = runtime();
  assert.equal(r.P.setNode(thought(), r.game), false); hidden(r);
  assert.equal(r.P.current().status, 'loading');
  assert.equal(r.P.current().targetId, 'wanderer');
  assert.equal(r.e['dialogue-scene'].classList.contains('has-portrait'), false);
  assert.match(r.loads[0].src, /cape-swordsman-lantern\.png$/);
  r.loads[0].load();
  assert.equal(r.P.current().status, 'shown');
  assert.equal(r.P.current().state, 'thinking');
  assert.equal(r.e.portrait.getAttribute('aria-hidden'), 'false');
  assert.equal(r.e.dialogue.classList.contains('with-portrait'), true);
});

test('the same character and image reuse the image and entrance across lines', () => {
  const r = runtime(); show(r); r.e.portrait.classList.remove('entering');
  r.P.setNode(speech({ who: '改名后的主角', t: 'choice' }), r.game);
  assert.equal(r.loads.length, 1);
  assert.equal(r.e.portrait.classList.contains('entering'), false);
  assert.equal(r.P.current().state, 'listening');
});

test('normal exit clears identity and accessibility immediately, releasing layout after 190 ms', () => {
  const r = runtime(); show(r); r.P.clear(); hidden(r);
  assert.equal(r.P.current().status, 'exiting');
  assert.equal(r.P.current().targetId, null);
  assert.equal(r.e.portrait.classList.contains('hidden'), false);
  assert.equal(r.e['dialogue-scene'].classList.contains('has-portrait'), true);
  r.advance(100); r.P.clear(); r.P.refresh();
  assert.equal(r.e.portrait.classList.contains('hidden'), false);
  r.advance(90);
  assert.equal(r.P.current().status, 'hidden');
  assert.equal(r.e['dialogue-scene'].classList.contains('has-portrait'), false);
});

test('a new line cancels an old exit timer', () => {
  const r = runtime(); show(r); r.P.clear(); r.advance(80);
  r.P.setNode(speech(), r.game); r.advance(300);
  assert.equal(r.P.visible(), true);
  assert.equal(r.e.portrait.classList.contains('hidden'), false);
});

test('narration, unknown and unregistered names never fall back to the map or protagonist', () => {
  const r = runtime({ reduced: true });
  for (const map of ['ch1.hall', 'ch1.cellar', 'ch1.courtyard', 'ch1.forest']) {
    r.game.world.mapId = map; r.P.setScene(map);
    for (const who of ['', '旁白', '石柱', '???', '？？？', '未登记的人物']) { r.P.showFor(who, map); hidden(r); }
  }
  assert.equal(r.loads.length, 0);
  r.P.setNode(thought(), r.game); r.loads.at(-1).load();
  assert.equal(r.P.visible(), true);
  r.P.setNode({ t: 'say', dialogueType: 'narration', speakerId: null, portrait: { mode: 'show', targetId: 'wanderer' } }, r.game);
  assert.equal(r.P.visible(), true); assert.equal(r.P.current().state, 'thinking');
});

test('null, false and id:null have the same hiding meaning', () => {
  const r = runtime({ reduced: true }); show(r);
  for (const portrait of [null, false, { id: null }, { mode: 'hide' }]) { r.P.setNode(speech({ portrait }), r.game); hidden(r); }
  r.P.setNode(speech({ portrait: true }), r.game); assert.equal(r.P.visible(), true);
});

test('NPC resources are owned by their character; missing and mismatched resources hide', () => {
  const r = runtime({ reduced: true });
  r.P.define({ sources: { keeper: null }, characters: { keeper: { identityPublic: true, visualized: true, portraitId: 'keeper' } } });
  const cmd = speech({ speakerId: 'keeper', who: '阿衡' });
  r.P.setNode(cmd, r.game); hidden(r); assert.equal(r.P.current().reason, 'asset_missing');
  r.P.setNode({ ...cmd, portrait: 'wanderer' }, r.game); hidden(r);
  assert.equal(r.P.current().reason, 'asset_owner_mismatch');
  r.P.define({ sources: { keeper: 'keeper.png' } });
  r.P.setNode(cmd, r.game); r.loads.at(-1).load(); assert.equal(r.P.current().id, 'keeper');
});

test('a cross-character load hides the previous portrait and never crossfades identities', () => {
  const r = runtime(); show(r);
  r.P.define({ sources: { keeper: 'keeper.png' }, characters: { keeper: { identityPublic: true, visualized: true, portraitId: 'keeper' } } });
  r.P.setNode(speech({ speakerId: 'keeper', who: '阿衡' }), r.game); hidden(r);
  assert.equal(r.P.current().targetCharacterId, 'keeper');
  assert.equal(r.P.current().status, 'loading');
  assert.equal(r.e.portrait.classList.contains('hidden'), true);
  r.loads.at(-1).load();
  assert.equal(r.P.current().characterId, 'keeper');
  assert.equal(r.e['portrait-previous'].getAttribute('src'), null);
  assert.equal(r.e.portrait.classList.contains('switching'), false);
});

test('same-character expression loading may retain the old expression with the new state and side', () => {
  const r = runtime();
  r.P.define({ sources: { wanderer: { src: 'neutral.png', expressions: { worried: 'worried.png' } } } }); show(r);
  r.P.setNode(speech({ portrait: { expression: 'worried', state: 'tense', side: 'right' } }), r.game);
  assert.equal(r.P.visible(), true); assert.equal(r.P.current().targetStatus, 'loading');
  assert.equal(r.e['portrait-image'].getAttribute('src'), 'neutral.png');
  assert.equal(r.e['dialogue-scene'].classList.contains('portrait-right'), true);
  assert.equal(r.e.portrait.getAttribute('data-state'), 'tense');
  r.loads.at(-1).load();
  assert.equal(r.e['portrait-previous'].getAttribute('src'), 'neutral.png');
  assert.equal(r.e['portrait-image'].getAttribute('src'), 'worried.png');
  assert.equal(r.e.portrait.classList.contains('switching'), true);
  r.advance(200); assert.equal(r.e['portrait-previous'].getAttribute('src'), null);
});

test('an unregistered expression uses the character neutral asset; a registered failed expression hides', () => {
  const r = runtime();
  r.P.setNode(thought({ portrait: { expression: 'nonexistent' } }), r.game);
  assert.match(r.loads[0].src, /cape-swordsman-lantern\.png$/);
  r.loads[0].load(); assert.equal(r.P.current().expression, 'neutral');
  r.P.define({ sources: { wanderer: { src: 'neutral.png', expressions: { broken: 'broken.png' } } } });
  r.P.setNode(thought({ portrait: { expression: 'broken' } }), r.game);
  r.loads.at(-1).fail(); hidden(r); assert.equal(r.P.current().reason, 'asset_error');
});

test('hidden, superseded and scene-stale load callbacks cannot revive portraits', () => {
  const r = runtime(); r.P.setNode(speech(), r.game);
  const closed = r.loads.at(-1).onload; r.P.clear(true); closed(); hidden(r);
  r.P.setNode(speech(), r.game);
  const switched = r.loads.at(-1).onload;
  r.P.setNode({ t: 'say', dialogueType: 'system', speakerId: null }, r.game); switched(); hidden(r);
  r.P.setNode(speech(), r.game);
  const previousScene = r.loads.at(-1).onload;
  r.game.world.mapId = 'ch1.cellar'; r.P.setScene('ch1.cellar'); previousScene(); hidden(r);
  r.loads.at(-1).load(); assert.equal(r.P.current().scene, 'ch1.cellar'); assert.equal(r.P.visible(), true);
});

test('unrevealed identities and voice-only actors hide even with explicit show and refresh when allowed', () => {
  const r = runtime({ reduced: true });
  r.P.define({ sources: { keeper: 'keeper.png' }, characters: { keeper: { identityPublic: true,
    identityWhen: 'revealed', visualized: true, visualWhen: 'onstage', portraitId: 'keeper' } } });
  r.P.setNode(speech({ speakerId: 'keeper', portrait: { mode: 'show' } }), r.game);
  assert.equal(r.P.current().reason, 'identity_unrevealed');
  r.G.Story.setFlag('revealed', 1); assert.equal(r.P.current().reason, 'voice_only');
  r.G.Story.setFlag('onstage', 1); r.loads.at(-1).load(); assert.equal(r.P.visible(), true);
  r.G.Story.setFlag('revealed', 0); hidden(r);
});

test('mobile NPC layout hides at 700 and re-evaluates at 701; ordinary narrow dialogue remains eligible', () => {
  const r = runtime(); show(r, thought({ sessionType: 'npc' }));
  r.resize(700); hidden(r); assert.equal(r.P.current().reason, 'layout_blocked');
  r.resize(701); assert.equal(r.P.visible(), true);
  r.resize(390); r.P.setNode(thought({ sessionType: 'story' }), r.game); assert.equal(r.P.visible(), true);
});

test('presentation state changes, transition and dialogue closing revoke the active portrait', () => {
  const r = runtime(); show(r);
  r.game.doorTransition = {}; r.P.update(r.game); hidden(r);
  r.game.doorTransition = null; r.P.update(r.game); assert.equal(r.P.visible(), true);
  r.game.state = 'menu'; r.P.update(r.game); hidden(r);
  r.game.state = 'story'; r.P.update(r.game); assert.equal(r.P.visible(), true);
  r.e.dialogue.classList.add('hidden'); r.P.refresh(); hidden(r);
  r.e.dialogue.classList.remove('hidden'); r.P.refresh(); assert.equal(r.P.visible(), true);
  r.setActive(false); r.P.refresh(); hidden(r);
});

test('scene restrictions and character presence are re-evaluated from a previously hidden node', () => {
  const r = runtime();
  r.P.define({ sources: { keeper: 'keeper.png' }, characters: { keeper: { identityPublic: true, map: 'ch1.cellar', portraitId: 'keeper' } },
    scenes: { 'ch1.cellar': { portraitAllowed: false } } });
  r.P.setNode(speech({ speakerId: 'keeper' }), r.game); assert.equal(r.P.current().reason, 'voice_only');
  r.game.world.mapId = 'ch1.cellar'; r.P.setScene('ch1.cellar'); assert.equal(r.P.current().reason, 'story_blocked');
  r.P.define({ scenes: { 'ch1.cellar': null } }); r.loads.at(-1).load(); assert.equal(r.P.current().id, 'keeper');
  r.P.clear(true); r.game.world.mapId = 'ch1.hall'; r.P.setScene('ch1.hall'); hidden(r);
});

test('scene presentation overrides still evaluate identity and visual conditions', () => {
  const r = runtime({ reduced: true });
  r.P.define({ sources: { keeper: 'keeper.png' }, characters: { keeper: { identityPublic: true, map: 'elsewhere', portraitId: 'keeper' } },
    scenes: { 'ch1.hall': { characters: { keeper: { visualized: true, identityWhen: 'revealed', visualWhen: 'onstage' } } } } });
  r.P.setNode(speech({ speakerId: 'keeper' }), r.game); assert.equal(r.P.current().reason, 'identity_unrevealed');
  r.G.Story.setFlag('revealed', 1); assert.equal(r.P.current().reason, 'voice_only');
  r.G.Story.setFlag('onstage', 1); r.loads.at(-1).load(); assert.equal(r.P.current().id, 'keeper');
});

test('reduced motion skips exit delays and expression crossfades', () => {
  const r = runtime({ reduced: true });
  r.P.define({ sources: { wanderer: { src: 'base.png', expressions: { tense: 'tense.png' } } } }); show(r);
  r.P.setNode(speech({ portrait: { expression: 'tense' } }), r.game); r.loads.at(-1).load();
  assert.equal(r.e.portrait.classList.contains('switching'), false);
  r.P.clear(); assert.equal(r.P.current().status, 'hidden');
});

test('headless and unavailable image environments fail closed without throwing', () => {
  const r = runtime({ headless: true });
  assert.equal(r.P.setNode(thought(), r.game), false); r.P.setState('thinking'); r.P.setScene('ch1.cellar'); r.P.clear(true);
  assert.equal(r.P.visible(), false);
  const unavailable = runtime({ image: false }); unavailable.P.setNode(thought(), unavailable.game);
  hidden(unavailable); assert.equal(unavailable.P.current().reason, 'asset_error');
});
