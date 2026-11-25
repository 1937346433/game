'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime, speech, thought, copy } = require('./helpers/portrait-runtime.cjs');
const choice = extra => speech({ t: 'choice', options: [{ label: '继续', cmds: [] }], ...extra });
function scene(r, map) { r.game.world.mapId = map; r.P.setScene(map); }
function shipped(r) {
  r.G.Map = { define() {}, config() {} };
  r.load('map-data'); r.load('story-data'); r.G.Endings = { define() {} }; r.load('endings-data');
  r.load('chapter1-data');
}
function npcRuntime(options = {}) { const r = runtime({ story: true, ...options }); r.load('quests'); r.load('dialogue'); r.load('npcs'); return r; }
function defineNPC(r, nodes, extra = {}) {
  assert.equal(r.G.Dialogue.define([{ id: 'conversation', npc: 'keeper', name: '守灯人', start: 'root', nodes, ...extra }]), true, r.G.Dialogue.lastError());
  r.G.NPCs.define([{ id: 'keeper', name: '守灯人', map: 'ch1.hall', at: { x: 1, y: 1 }, dialogue: 'conversation' }]);
}

test('every shipped display node has explicit semantic metadata and valid policy', () => {
  const r = runtime({ story: true }); shipped(r);
  let count = 0, sample = 0;
  function walk(cmds) {
    for (const cmd of cmds) {
      if (['say', 'choice'].includes(cmd.t)) {
        assert.equal(typeof cmd.dialogueType, 'string', cmd.text);
        assert.notEqual(cmd.speakerId, undefined, cmd.text);
        assert.equal(r.R.validNode(cmd), true, cmd.text); count++;
      }
      if (cmd.t === 'if') { walk(cmd.then || []); walk(cmd.else || []); }
      if (cmd.t === 'choice') for (const option of cmd.options || []) walk(option.cmds || []);
    }
  }
  for (const event of r.G.Story.all()) {
    const before = count; walk(event.cmds);
    if (event.map === '__procedural') sample += count - before;
  }
  assert.equal(sample, 21, 'the procedural sample script keeps its 21 nodes');
  // The chapter script is edited constantly, so only its order of magnitude is pinned.
  assert.ok(count - sample > 250, 'chapter one and its scene interactions were walked: ' + (count - sample));
  assert.deepEqual(copy(r.G.Story.errors()), []);
});

test('first-chapter opening follows thought, narration, NPC speech, inner choice and tutorial rules through the actual interpreter', () => {
  const r = npcRuntime({ reduced: true }); r.load('quest-data'); shipped(r);
  const ui = () => r.G.Story.ui();
  r.G.Story.start('hall.awake', r.game);
  assert.equal(ui().dialogueType, 'thought'); assert.equal(ui().speakerId, 'wanderer');
  assert.equal(r.P.visible(), false); r.loads.at(-1).load(); assert.equal(r.P.current().state, 'thinking');
  r.finishLine(); assert.equal(ui().kind, 'wait'); assert.equal(r.P.visible(), true);
  r.G.Story.update(r.game, .5); assert.equal(ui().dialogueType, 'thought'); assert.equal(r.P.visible(), true);
  r.finishLine(); assert.equal(ui().dialogueType, 'narration'); assert.equal(r.P.visible(), false);
  r.finishLine(); assert.equal(ui().dialogueType, 'narration'); assert.equal(r.P.visible(), false);
  // The shipped keeper uses his own asset, including lines with a descriptive display name.
  r.finishLine(); assert.equal(ui().dialogueType, 'speech'); assert.equal(ui().speakerId, 'keeper');
  assert.equal(ui().who, '苍老的声音'); assert.equal(r.P.visible(), false); assert.equal(r.P.current().targetId, 'keeper');
  r.loads.at(-1).load(); assert.equal(r.P.current().id, 'keeper');
  r.finishLine(); assert.equal(ui().dialogueType, 'narration');
  r.finishLine(); assert.equal(ui().speakerId, 'keeper'); assert.equal(ui().who, '守灯人 · 阿衡');
  assert.equal(r.P.current().id, 'keeper');
  r.finishLine(); assert.equal(ui().kind, 'choice'); assert.equal(ui().dialogueType, 'thought'); assert.equal(ui().speakerId, 'wanderer');
  assert.equal(ui().choiceCount, 3); assert.equal(r.P.visible(), true); assert.equal(r.P.current().state, 'thinking');
  r.press();
  let replies = 0;
  for (; replies < 12 && ui().dialogueType !== 'system'; replies++) {
    assert.equal(ui().speakerId, 'keeper'); assert.equal(r.P.current().id, 'keeper'); r.finishLine();
  }
  assert.equal(replies, 4, 'one answer to the chosen opening line, then the three-line briefing');
  assert.equal(ui().dialogueType, 'system'); assert.equal(r.P.visible(), false);
  assert.equal(r.G.Story.flag('ch1_序章'), 1, 'the chapter gate opens once the briefing has been heard');
  r.finishLine(); assert.equal(r.G.Story.isRunning(), false); assert.equal(r.P.current().targetId, null);
});

test('thoughts display and text-only dialogue hides consistently across all four maps', () => {
  const r = runtime({ story: true, reduced: true });
  for (const map of ['ch1.hall', 'ch1.cellar', 'ch1.courtyard', 'ch1.forest']) {
    scene(r, map); r.start([thought()]); if (!r.P.visible()) r.loads.at(-1).load();
    assert.equal(r.P.current().id, 'wanderer'); assert.equal(r.P.current().state, 'thinking'); r.G.Story.stop(r.game);
    for (const dialogueType of ['narration', 'document', 'system']) {
      r.start([speech({ dialogueType, speakerId: null, portrait: { mode: 'show', id: 'wanderer' } })]);
      assert.equal(r.P.visible(), false, map + '/' + dialogueType); r.G.Story.stop(r.game);
    }
  }
});

test('actual stone, lamp, unknown-voice and ending demo content does not display the protagonist', () => {
  const r = runtime({ story: true, reduced: true }); shipped(r);
  for (const id of ['hall.desk', 'hall.tools', 'hall.fire-supplies', 'hall.fireflies', 'cellar.stele', 'cellar.altar', 'courtyard.bench', 'forest.bench']) {
    const event = copy(r.G.Story.find(id));
    scene(r, event.map); r.G.Story.start(event, r.game);
    assert.equal(r.P.visible(), false, id); assert.equal(r.P.current().targetId, null, id); r.G.Story.stop(r.game);
  }
  r.start([r.G.Story.find('hall.lamp').cmds.at(-1)]); assert.equal(r.P.visible(), false); r.G.Story.stop(r.game);
  r.start([speech({ speakerId: 'unknown', who: '？？？', portrait: 'wanderer' })]); assert.equal(r.P.visible(), false); r.G.Story.stop(r.game);
  const demo = r.G.EndingsData.demoEvent(); r.start(demo.cmds); assert.equal(r.P.visible(), false);
});

test('NPC compilation defaults to its own identity, preserves unnamed narration and separates protagonist replies', () => {
  const r = npcRuntime({ reduced: true });
  defineNPC(r, { root: { text: '愿意帮忙吗？', choices: [{ label: '回复', next: 'reply' }] },
    reply: { dialogueType: 'thought', speakerId: 'wanderer', who: '', text: '我该如何回答？', next: 'narration' },
    narration: { who: '', text: '灯光摇晃了一下。' } });
  r.G.Dialogue.start('conversation', r.game);
  assert.equal(r.G.Story.ui().speakerId, 'keeper'); assert.equal(r.G.Story.ui().who, '守灯人');
  assert.equal(r.P.current().reason, 'asset_loading'); assert.equal(r.P.visible(), false);
  r.loads.at(-1).load(); assert.equal(r.P.current().id, 'keeper');
  r.press(); assert.equal(r.G.Story.ui().speakerId, 'wanderer'); assert.equal(r.G.Story.ui().who, '');
  r.loads.at(-1).load(); assert.equal(r.P.current().state, 'thinking');
  r.finishLine(); assert.equal(r.G.Story.ui().who, ''); assert.equal(r.G.Story.ui().dialogueType, 'narration'); assert.equal(r.P.visible(), false);
});

test('tree hide defaults, true override and subsequent default nodes use one policy priority', () => {
  const r = npcRuntime({ reduced: true });
  defineNPC(r, { root: { text: '先说一句。', next: 'visible' }, visible: { text: '现在显示。', portrait: true, next: 'hidden' }, hidden: { text: '恢复树默认。' } }, { portrait: false });
  r.P.define({ sources: { keeper: 'keeper.png' } }); r.G.Dialogue.start('conversation', r.game);
  assert.equal(r.P.current().reason, 'explicit_hide');
  r.finishLine(); assert.equal(r.P.current().status, 'loading'); r.loads.at(-1).load(); assert.equal(r.P.current().id, 'keeper');
  r.finishLine(); assert.equal(r.P.current().reason, 'explicit_hide'); assert.equal(r.P.visible(), false);
});

test('event and called-event defaults survive branches and saves without field merging', () => {
  const r = runtime({ story: true, reduced: true });
  r.G.Story.define([{ id: 'portrait.callee', portrait: false, cmds: [thought()] }]);
  r.start([thought(), { t: 'if', cond: true, then: [thought({ portrait: { expression: 'missing' } })] },
    { t: 'call', id: 'portrait.callee' }, thought()], { portrait: { state: 'tense', side: 'right' } });
  r.loads.at(-1).load(); assert.equal(r.P.current().state, 'tense'); assert.equal(r.P.current().side, 'right');
  r.finishLine(); assert.equal(r.P.current().state, 'thinking'); assert.equal(r.P.current().side, 'left');
  r.finishLine(); assert.equal(r.P.current().reason, 'explicit_hide');
  const saved = r.G.Story.captureRuntime(); assert.equal(r.G.Story.validRuntime(saved), true);
  r.G.Story.suspendRuntime(); r.G.Story.restoreRuntime(saved, r.game); assert.equal(r.P.visible(), false);
  r.finishLine(); assert.equal(r.P.current().state, 'tense'); assert.equal(r.P.current().side, 'right');
});

test('new and restored choices agree on identity, explicit state, expression and side', () => {
  for (const [dialogueType, portrait, state] of [['speech', undefined, 'listening'], ['thought', undefined, 'thinking'],
    ['speech', { state: 'tense', side: 'right' }, 'tense'], ['thought', { state: 'tense' }, 'tense'],
    ['thought', { state: 'invalid' }, 'thinking']]) {
    const r = runtime({ story: true, reduced: true }); r.start([choice({ dialogueType, portrait })]); r.loads.at(-1).load();
    const before = r.P.current(); assert.equal(before.state, state);
    const saved = r.G.Story.captureRuntime(); assert.equal(saved.version, 2); assert.equal(saved.displayNode.t, 'choice');
    assert.equal(saved.displayNode.dialogueType, dialogueType); assert.equal(r.G.Story.validRuntime(saved), true);
    r.G.Story.suspendRuntime(); assert.equal(r.P.visible(), false);
    assert.equal(r.G.Story.restoreRuntime(saved, r.game), true);
    const after = r.P.current();
    for (const field of ['id', 'characterId', 'state', 'expression', 'side', 'visible']) assert.equal(after[field], before[field], field);
  }
});

test('old saves distinguish inherited null from explicit null without guessing a speaker from the map', () => {
  const r = runtime({ story: true, reduced: true }); r.start([choice()]); r.loads.at(-1).load();
  const legacy = r.G.Story.captureRuntime(); legacy.version = 1; delete legacy.displayNode;
  legacy.portrait = null; legacy.portraitDefault = true;
  assert.equal(r.G.Story.restoreRuntime(legacy, r.game), true); assert.equal(r.P.visible(), true); assert.equal(r.P.current().state, 'listening');
  assert.equal(legacy.stack.length, 1, 'restoration must not take ownership of the saved command stack');
  legacy.portraitDefault = false;
  assert.equal(r.G.Story.restoreRuntime(legacy, r.game), true); assert.equal(r.P.current().reason, 'explicit_hide');
  legacy.portraitDefault = true; legacy.who = '';
  assert.equal(r.G.Story.restoreRuntime(legacy, r.game), true); assert.equal(r.P.visible(), false); assert.equal(r.G.Story.ui().dialogueType, 'narration');
  legacy.who = '没有登记的旧称呼'; legacy.stack[0].cmds[0] = { t: 'choice', who: legacy.who, text: legacy.text, options: [{ label: '继续', cmds: [] }] };
  assert.equal(r.G.Story.restoreRuntime(legacy, r.game), true); assert.equal(r.P.visible(), false);
});

test('saved commands retain their NPC event scope when identity was inherited', () => {
  const r = npcRuntime({ reduced: true });
  r.P.define({ sources: { keeper: 'keeper.png' }, characters: { keeper: { identityPublic: true, visualized: true, portraitId: 'keeper' } } });
  r.start([{ t: 'choice', dialogueType: 'speech', text: '沿用事件人物。', options: [{ label: '继续',
    cmds: [{ t: 'say', dialogueType: 'speech', text: '继续沿用事件人物。' }] }] }], { npcId: 'keeper', name: '阿衡', sessionType: 'npc' });
  r.loads.at(-1).load(); assert.equal(r.P.current().id, 'keeper');
  const saved = r.G.Story.captureRuntime(); assert.equal(r.G.Story.validRuntime(saved), true);
  assert.equal(r.G.Story.restoreRuntime(saved, r.game), true); assert.equal(r.P.current().id, 'keeper');
  r.press(); assert.equal(r.G.Story.ui().kind, 'say'); assert.equal(r.P.current().id, 'keeper');
});

test('NPC session metadata, including protagonist replies, survives rename and save restoration', () => {
  const r = runtime({ story: true, reduced: true, width: 700 });
  r.start([choice({ speakerId: 'wanderer', who: '' })], { id: 'a-renamed-event', sessionType: 'npc' });
  assert.equal(r.G.Story.ui().sessionType, 'npc'); assert.equal(r.P.current().reason, 'layout_blocked');
  const saved = r.G.Story.captureRuntime(); r.G.Story.suspendRuntime(); r.G.Story.restoreRuntime(saved, r.game);
  assert.equal(r.P.current().reason, 'layout_blocked');
  r.resize(701); r.loads.at(-1).load(); assert.equal(r.P.current().id, 'wanderer');
  assert.equal(r.P.current().state, 'listening');
});

test('a wait before the first display node hides; later wait and effects retain the last semantic node', () => {
  const r = runtime({ story: true, reduced: true });
  r.start([{ t: 'wait', sec: .2 }, thought({ portrait: { state: 'tense' } }), { t: 'flash' }, { t: 'wait', sec: .5 }]);
  assert.equal(r.P.visible(), false); assert.equal(r.G.Story.captureRuntime().displayNode, null);
  r.G.Story.update(r.game, .2); r.loads.at(-1).load(); r.finishLine();
  assert.equal(r.G.Story.ui().kind, 'wait'); assert.equal(r.P.visible(), true); assert.equal(r.P.current().state, 'tense');
  const saved = r.G.Story.captureRuntime(); assert.equal(saved.displayNode.t, 'say');
  r.G.Story.suspendRuntime(); r.G.Story.restoreRuntime(saved, r.game);
  assert.equal(r.G.Story.ui().kind, 'wait'); assert.equal(r.P.current().state, 'tense'); assert.equal(r.P.visible(), true);
});

test('starting a new wait-only event clears the old display and invalidates its pending load', () => {
  const r = runtime({ story: true }); r.start([thought()]); const stale = r.loads.at(-1).onload;
  r.start([{ t: 'wait', sec: 1 }]); stale();
  assert.equal(r.P.visible(), false); assert.equal(r.P.current().id, null); assert.equal(r.G.Story.captureRuntime().displayNode, null);
});

test('flag and quest changes refresh a previously hidden current node after the transaction finishes', () => {
  const r = npcRuntime({ reduced: true });
  assert.equal(r.G.Quests.define([{ id: 'gate', title: '登场', objectives: [{ id: 'talk', type: 'talk', target: 'keeper', count: 1 }] }]), true);
  r.start([thought({ portrait: { visibleWhen: { all: [{ flag: 'revealed' }, { quest: 'gate', status: 'active' }] } } })]);
  assert.equal(r.P.visible(), false);
  r.G.Story.transaction(() => { r.G.Story.setFlag('revealed', 1); r.G.Quests.accept('gate', r.game); });
  assert.equal(r.P.current().status, 'loading'); r.loads.at(-1).load(); assert.equal(r.P.visible(), true);
  r.G.Story.setFlag('revealed', 0); assert.equal(r.P.visible(), false);
  r.G.Story.setFlag('revealed', 1); assert.equal(r.P.visible(), true);
  r.G.Quests.abandon('gate', r.game); assert.equal(r.P.visible(), false);
});

test('set commands followed by waits re-evaluate the retained node at transaction boundaries', () => {
  const r = runtime({ story: true, reduced: true });
  r.start([thought({ portrait: { visibleWhen: 'allowed' } }), { t: 'set', flag: 'allowed', value: 1 },
    { t: 'wait', sec: .2 }, { t: 'set', flag: 'allowed', value: 0 }, { t: 'wait', sec: .2 }]);
  assert.equal(r.P.visible(), false); r.finishLine(); r.loads.at(-1).load(); assert.equal(r.P.visible(), true);
  r.G.Story.update(r.game, .2); assert.equal(r.G.Story.ui().kind, 'wait'); assert.equal(r.P.visible(), false);
});

test('end, stop and suspension clear identity, display context and stale image callbacks', () => {
  for (const action of ['end', 'stop', 'suspend']) {
    const r = runtime({ story: true, reduced: true }); r.start([thought()]); const stale = r.loads.at(-1).onload;
    if (action === 'end') r.finishLine();
    else if (action === 'stop') r.G.Story.stop(r.game);
    else r.G.Story.suspendRuntime();
    stale(); assert.equal(r.P.visible(), false); assert.equal(r.P.current().id, null); assert.equal(r.P.current().targetId, null);
    assert.equal(r.G.Story.isRunning(), false);
  }
});

test('invalid semantic configs are rejected atomically and corrupted canonical saves cannot alter the live node', () => {
  const r = npcRuntime({ reduced: true });
  assert.equal(r.G.Dialogue.define([{ id: 'bad', npc: 'keeper', name: '坏配置', start: 'root', nodes: {
    root: { text: '不能显示别的人。', dialogueType: 'speech', speakerId: 'wanderer', portrait: { targetId: 'keeper' } }
  } }]), false);
  assert.equal(r.G.Dialogue.list().length, 0);
  assert.equal(r.R.normalizeNode({ t: 'say', who: '坏配置' }).speakerId, null);
  r.start([choice()]); r.loads.at(-1).load();
  const saved = r.G.Story.captureRuntime(); saved.displayNode.dialogueType = 'bogus';
  assert.equal(r.G.Story.validRuntime(saved), false); assert.equal(r.G.Story.restoreRuntime(saved, r.game), false);
  assert.equal(r.P.current().state, 'listening'); assert.equal(r.P.visible(), true);
});
