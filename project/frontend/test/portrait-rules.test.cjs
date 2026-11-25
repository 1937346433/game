'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime, speech, thought, copy } = require('./helpers/portrait-runtime.cjs');
const R = runtime().R;
const context = (changes = {}) => Object.assign({
  node: speech(), gameState: 'story', storyActive: true, dialogueVisible: true,
  transitioning: false, modalBlocksDialogue: false, layoutAllowsPortrait: true, storyAllowsPortrait: true,
  characters: { wanderer: { identityPublic: true, visualized: true, portraitId: 'wanderer' } },
  sources: { wanderer: { ownerId: 'wanderer', src: 'hero.png' } }, assetStates: { 'hero.png': 'ready' }
}, changes);

test('legacy policy inputs have a single consistent meaning', () => {
  const cases = [[undefined, 'auto'], [true, 'auto'], [{}, 'auto'], [{ side: 'right' }, 'auto'],
    [null, 'hide'], [false, 'hide'], [{ id: null }, 'hide'], [{ mode: 'hide' }, 'hide'],
    ['wanderer', 'show'], [{ id: 'wanderer' }, 'show'], [{ targetId: 'wanderer' }, 'show'],
    ['', 'invalid'], [4, 'invalid'], [[], 'invalid'], [{ mode: 'bogus' }, 'invalid'],
    [{ mode: 'auto', id: 'wanderer' }, 'invalid'], [{ mode: 'hide', targetId: 'wanderer' }, 'invalid']];
  for (const [value, expected] of cases) assert.equal(R.normalizePolicy(value).mode, expected, String(value));
});

test('only undefined inherits and policies override as a whole object', () => {
  const defaults = { portrait: { mode: 'auto', side: 'right', state: 'tense' } };
  const inherited = R.normalizeNode(thought(), defaults);
  assert.deepEqual(copy(inherited.portrait), defaults.portrait);
  const overridden = R.normalizeNode(thought({ portrait: { expression: 'worried' } }), defaults);
  assert.deepEqual(copy(overridden.portrait), { expression: 'worried', mode: 'auto' });
  assert.equal(R.normalizeNode(speech({ portrait: null }), defaults).portrait.mode, 'hide');
  assert.equal(R.normalizeNode(speech({ portrait: true }), { portrait: false }).portrait.mode, 'auto');
});

test('explicit type and stable speaker identity take precedence over display labels', () => {
  for (const who of ['', '旁白', '???', '阿衡的新称呼']) {
    const node = R.normalizeNode(thought({ who }));
    assert.equal(node.speakerId, 'wanderer'); assert.equal(node.dialogueType, 'thought'); assert.equal(node.who, who);
  }
  assert.equal(R.normalizeNode({ t: 'say', who: '旁白' }).speakerId, null);
  assert.equal(R.normalizeNode({ t: 'say', who: '？？？' }).speakerId, 'unknown');
  assert.equal(R.normalizeNode({ t: 'say', who: '陌生人' }).speakerId, null);
  assert.equal(R.normalizeNode(speech({ speakerId: undefined })).speakerId, null, 'typed dialogue cannot recover identity from its display label');
});

test('NPC default identity requires an omitted speaker and name; explicit empty or null is preserved', () => {
  const defaults = { npcId: 'keeper', name: '守灯人', sessionType: 'npc' };
  const ordinary = R.normalizeNode({ t: 'say', text: '你好' }, defaults);
  assert.equal(ordinary.speakerId, 'keeper'); assert.equal(ordinary.who, '守灯人'); assert.equal(ordinary.dialogueType, 'speech');
  const anonymous = R.normalizeNode({ t: 'say', who: '' }, defaults);
  assert.equal(anonymous.speakerId, null); assert.equal(anonymous.who, ''); assert.equal(anonymous.dialogueType, 'narration');
  assert.equal(R.normalizeNode({ t: 'say', speakerId: null }, defaults).speakerId, null);
  assert.equal(R.normalizeNode({ t: 'say', dialogueType: 'document' }, defaults).speakerId, null);
  assert.equal(R.normalizeNode({ t: 'say', who: '守灯人' }, defaults).speakerId, 'keeper');
  assert.equal(R.normalizeNode(thought({ sessionType: 'story' }), defaults).sessionType, 'npc');
  assert.equal(R.validNode(thought({ sessionType: 'story' }), defaults), false, 'a reply cannot override the NPC session layout');
});

test('explicit show cannot bypass dialogue, identity, presentation or asset ownership gates', () => {
  const cases = [
    [{ gameState: 'menu' }, 'dialogue_inactive'], [{ storyActive: false }, 'dialogue_inactive'],
    [{ dialogueVisible: false }, 'dialogue_inactive'], [{ transitioning: true }, 'presentation_blocked'],
    [{ modalBlocksDialogue: true }, 'presentation_blocked'], [{ layoutAllowsPortrait: false }, 'layout_blocked'],
    [{ storyAllowsPortrait: false }, 'story_blocked'],
    [{ characters: { wanderer: { identityPublic: false, visualized: true } } }, 'identity_unrevealed'],
    [{ characters: { wanderer: { identityPublic: true, visualized: false } } }, 'voice_only'],
    [{ characters: { wanderer: { identityPublic: true, visualized: true, portraitAllowed: false } } }, 'character_blocked'],
    [{ sources: { wanderer: { src: 'hero.png', ownerId: 'keeper' } } }, 'asset_owner_mismatch']
  ];
  for (const [changes, reason] of cases) {
    const result = R.decide(context({ node: speech({ portrait: { mode: 'show', id: 'wanderer' } }), ...changes }));
    assert.equal(result.visible, false); assert.equal(result.reason, reason);
  }
});

test('text-only and unknown dialogue always hide; narration needs a declared visual focus', () => {
  for (const dialogueType of ['document', 'system']) {
    const result = R.decide(context({ node: speech({ dialogueType, portrait: { mode: 'show', targetId: 'wanderer' } }) }));
    assert.equal(result.reason, 'text_only');
  }
  assert.equal(R.decide(context({ node: speech({ speakerId: 'unknown', portrait: 'wanderer' }) })).reason, 'unknown_speaker');
  assert.equal(R.decide(context({ node: speech({ dialogueType: 'narration', speakerId: null }) })).reason, 'narration_without_focus');
  const focused = R.decide(context({ node: speech({ dialogueType: 'narration', speakerId: null, portrait: { mode: 'show', targetId: 'wanderer' } }) }));
  assert.equal(focused.visible, true); assert.equal(focused.characterId, 'wanderer'); assert.equal(focused.state, 'thinking');
  assert.equal(R.decide(context({ node: speech({ portrait: { mode: 'show', targetId: 'keeper' } }) })).reason, 'subject_mismatch');
});

test('choice and thought states preserve explicit valid state and use semantic defaults for invalid state', () => {
  const cases = [[speech(), 'speaking'], [speech({ t: 'choice' }), 'listening'], [thought(), 'thinking'],
    [thought({ t: 'choice' }), 'thinking'], [speech({ t: 'choice', portrait: { state: 'tense' } }), 'tense'],
    [thought({ t: 'choice', portrait: { state: 'invalid' } }), 'thinking'],
    [speech({ t: 'choice', portrait: { state: 'invalid' } }), 'listening']];
  for (const [node, expected] of cases) assert.equal(R.decide(context({ node })).state, expected);
});

test('eligibility and loading are distinct; conditions may revoke eligibility', () => {
  assert.equal(R.decide(context({ assetStates: {} })).status, 'loading');
  assert.equal(R.decide(context({ assetStates: {} })).visible, false);
  assert.equal(R.decide(context({ assetStates: { 'hero.png': 'failed' } })).reason, 'asset_error');
  const node = speech({ portrait: { visibleWhen: 'revealed' } });
  assert.equal(R.decide(context({ node })).reason, 'condition_context_missing');
  assert.equal(R.decide(context({ node, testCondition: () => false })).reason, 'condition_false');
  assert.equal(R.decide(context({ node, testCondition: () => true })).visible, true);
  assert.equal(R.decide(context({ node, testCondition: () => { throw Error('bad condition'); } })).reason, 'condition_error');
});

test('malformed and nonserializable policies fail closed before a save can change their meaning', () => {
  const cyclic = {}; cyclic.visibleWhen = cyclic;
  assert.equal(R.normalizePolicy(cyclic).mode, 'invalid');
  assert.equal(R.normalizePolicy({ visibleWhen: () => false }).mode, 'invalid');
  assert.equal(R.validNode(speech({ speakerId: null })), false);
  assert.equal(R.validNode(speech({ portrait: { targetId: 'keeper' } })), false);
  assert.equal(R.validNode({ t: 'say', dialogueType: 'unsupported' }), false);
});
