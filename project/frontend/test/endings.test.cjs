'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const copy = value => JSON.parse(JSON.stringify(value));

function runtime(opts = {}) {
  const storage = Object.create(null);
  const context = vm.createContext({
    console: { log() {}, warn() {} },
    performance,
    setTimeout,
    clearTimeout,
    document: { getElementById: () => null },
    localStorage: {
      getItem: k => (Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: k => { delete storage[k]; }
    }
  });
  vm.runInContext('var window = globalThis; window.addEventListener = function(){};', context);
  const files = ['core', 'story', 'dialogue', 'endings'];
  if (opts.withData) files.push('endings-data');
  for (const file of files) {
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '../js/' + file + '.js'), 'utf8'),
      context,
      { filename: file + '.js' }
    );
  }
  const G = context.G;
  const keys = new Set();
  G.Input.pressed = key => keys.has(key);
  G.Input.consume = key => keys.delete(key);

  const game = {
    state: 'playing',
    save: G.Save.defaults(),
    _activeSession: true,
    stats: { coins: 0 },
    world: { mapId: 'ch1.hall' },
    player: { x: 0, y: 0 },
    toasts: [],
    toast(text) { this.toasts.push(text); }
  };
  game.save.sessions.story = { stub: true };
  game.save.resumeSlot = 'story';
  G.Game = game;

  function press(key) {
    keys.add(key);
    G.Story.update(game, 1 / 60);
    keys.clear();
  }
  function advanceSay() {
    // 第一次 confirm 跳过打字机补全全文，第二次 confirm 推进到下一条指令
    press('confirm');
    if (G.Story.isRunning() && G.Story.ui().kind === 'say') press('confirm');
  }
  function select(index) {
    let guard = 0;
    while (G.Story.ui().choiceIndex !== index && guard++ < 40) press('down');
    assert.equal(G.Story.ui().choiceIndex, index);
    press('confirm');
  }
  return { G, game, press, advanceSay, select, storage };
}

test('G.Endings defines, validates atomically, sorts by order, unlocks and persists across saves', () => {
  const { G } = runtime();
  assert.equal(G.Endings.define([
    { id: 'end_b', code: 'END 02', title: '结局乙', category: 'bad', order: 20, hint: '提示乙' },
    { id: 'end_a', code: 'END 01', title: '结局甲', category: 'true', order: 10, epilogue: ['第一段', '第二段'] },
    { id: 'end_s', code: 'END ??', title: '隐藏结局', category: 'hidden', secret: true, order: 30 }
  ]), true);

  // 重复 id 原子拒绝，不破坏已注册数据
  assert.equal(G.Endings.define([
    { id: 'end_ok', title: '临时' },
    { id: 'end_a', title: '重复' }
  ]), false);
  assert.equal(G.Endings.get('end_ok'), null);
  assert.deepEqual(copy(G.Endings.list().map(e => e.id)), ['end_a', 'end_b', 'end_s']);

  assert.deepEqual(copy(G.Endings.progress()), {
    unlocked: 0,
    total: 3,
    percent: 0,
    byCategory: {
      true: { unlocked: 0, total: 1 },
      normal: { unlocked: 0, total: 0 },
      bad: { unlocked: 0, total: 1 },
      hidden: { unlocked: 0, total: 1 }
    }
  });

  const first = G.Endings.unlock('end_a', {
    unlockedAt: 1700000000000,
    choices: [{ id: 'c1', label: '指出关键物证', tag: '真相线索', tone: 'truth' }]
  });
  assert.equal(first.isNew, true);
  assert.equal(first.record.count, 1);
  assert.equal(first.record.choices.length, 1);

  const second = G.Endings.unlock('end_a', { unlockedAt: 1700000050000 });
  assert.equal(second.isNew, false);
  assert.equal(second.record.count, 2);
  assert.equal(second.record.unlockedAt, 1700000000000);
  assert.equal(second.record.choices.length, 1, 'keeps previously recorded choices when new unlock omits them');

  const save = G.Save.defaults();
  assert.equal(G.Endings.flush(save), true);
  assert.equal(save.endings.end_a.count, 2);

  // 模拟重启并从存档重新载入（含异常条目容错）
  save.endings['__bad id__'] = { count: 9 };
  save.endings.corrupt = 'not-an-object';
  G.Endings.load(save);
  assert.equal(G.Endings.isUnlocked('end_a'), true);
  assert.equal(G.Endings.record('end_a').count, 2);
  assert.equal(G.Endings.progress().unlocked, 1);
  assert.equal(G.Endings.progress().percent, 33);

  // 清空结局图鉴
  G.Endings.resetUnlocked(save);
  assert.equal(G.Endings.progress().unlocked, 0);
  assert.deepEqual(copy(save.endings), {});
});

test('G.Story supports clueCond hidden vs lockedHint choices, key choice logging, and ending command', () => {
  const { G, game, press, advanceSay } = runtime({ withData: true });

  const demo = G.EndingsData.demoEvent();
  assert.equal(G.Endings.list().length, 4);
  assert.equal(demo.id, 'demo.galgame_branch');
  G.Story.define([demo]);

  // 1) 无任何线索时：demo_clue_truth 隐藏不出现；demo_clue_secret 因带 lockedHint 显示为锁定
  assert.equal(G.Story.start(demo.id, game), true);
  assert.equal(game.state, 'story');
  assert.equal(G.Story.ui().kind, 'say');
  advanceSay(); // 进入选项
  let ui = G.Story.ui();
  assert.equal(ui.kind, 'choice');
  assert.equal(ui.labels.length, 3, 'hidden clue choice should not appear before clue is found');
  assert.deepEqual(copy(ui.disabled), [false, true, false]);
  assert.equal(ui.tags[0], '常规分支');
  assert.equal(ui.tags[1], '需线索');
  assert.equal(ui.tags[2], '高危选择');

  G.Story.stop(game);

  // 2) 获得两项线索后重新进入：隐藏项出现且两项均解锁为“线索解锁”
  G.Story.setFlag('demo_clue_truth', true);
  G.Story.setFlag('demo_clue_secret', true);
  assert.equal(G.Story.start(demo.id, game), true);
  advanceSay();
  ui = G.Story.ui();
  assert.equal(ui.labels.length, 4);
  assert.deepEqual(copy(ui.disabled), [false, false, false, false]);
  assert.equal(ui.tags[1], '线索解锁');
  assert.equal(ui.tags[2], '线索解锁');

  // 选到第 2 项（出示探索获得的真相线索），但在确认前撤销该线索：确认应被拦截
  let guard = 0;
  while (G.Story.ui().choiceIndex !== 1 && guard++ < 20) press('down');
  assert.equal(G.Story.ui().choiceIndex, 1);
  G.Story.setFlag('demo_clue_truth', false);
  press('confirm');
  assert.equal(game.state, 'story', 're-checking clueCond at confirm must block revoked clue choice');
  assert.equal(G.Endings.progress().unlocked, 0);

  // 恢复线索后确认选择，推进对话并触发真结局
  G.Story.setFlag('demo_clue_truth', true);
  press('confirm');
  assert.equal(G.Story.ui().kind, 'say');
  advanceSay(); // 结束对白 -> 执行 { t: 'ending', id: 'end_true_01' }

  assert.equal(game.state, 'ending');
  assert.equal(G.Endings.isEndingOpen(), true);
  assert.equal(G.Endings.isUnlocked('end_true_01'), true);
  assert.equal(G.Endings.progress().unlocked, 1);
  assert.equal(game.save.sessions.story, null, 'reaching ending clears mid-story session snapshot');
  assert.equal(game.save.resumeSlot, null);
  assert.equal(game.save.endings.end_true_01.count, 1);

  const recorded = copy(G.Story.choices());
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].branchId, 'demo_climax');
  assert.equal(recorded[0].label, '出示探索获得的真相线索');
  assert.equal(recorded[0].tag, '线索解锁');

  // 3) 重置单周目剧情进度：清空 choices 与 flags，但跨周目结局图鉴保留
  const storySave = {};
  G.Story.flush(storySave);
  assert.equal(storySave.story.choices.length, 1);

  G.Story.reset();
  assert.equal(G.Story.choices().length, 0);
  assert.equal(G.Story.flag('demo_clue_truth'), undefined);
  assert.equal(G.Endings.isUnlocked('end_true_01'), true, 'story reset must NOT erase unlocked endings');
  assert.equal(G.Endings.progress().unlocked, 1);
});

test('G.Story runtime snapshot validates and restores ending commands cleanly', () => {
  const { G, game, advanceSay } = runtime({ withData: true });
  G.Story.define([{
    id: 'test.snap_ending',
    once: false,
    cmds: [
      { t: 'say', text: '准备进入结局' },
      { t: 'ending', id: 'end_bad_01' }
    ]
  }]);
  assert.equal(G.Story.start('test.snap_ending', game), true);

  const snap = G.Story.captureRuntime();
  assert.equal(G.Story.validRuntime(snap), true);

  G.Story.suspendRuntime();
  assert.equal(G.Story.isRunning(), false);
  assert.equal(G.Story.restoreRuntime(snap, game), true);
  assert.equal(game.state, 'story');
  advanceSay();
  assert.equal(game.state, 'ending');
  assert.equal(G.Endings.isUnlocked('end_bad_01'), true);
});

test('G.Dialogue supports clueCond, flag action, choice recording, node.ending and ending action', () => {
  const { G, game, advanceSay, select } = runtime({ withData: true });

  assert.equal(G.Dialogue.define([{
    id: 'gal_tree',
    npc: 'narrator',
    name: '抉择节点',
    start: 'fork',
    nodes: {
      fork: {
        text: '你面前有两条路。',
        record: true,
        branchId: 'dlg_fork',
        choices: [
          {
            label: '走入暗门',
            choiceId: 'dark_door',
            tag: '危险',
            tone: 'danger',
            actions: [{ type: 'flag', flag: 'chose_dark', value: true }, { type: 'ending', ending: 'end_bad_01' }]
          },
          {
            label: '取出密信对质',
            choiceId: 'secret_letter',
            clueCond: 'has_letter',
            revealWhenLocked: true,
            lockedHint: '需要先在书房找到密信',
            tag: '关键线索',
            tone: 'truth',
            next: 'truth_end'
          }
        ]
      },
      truth_end: {
        text: '真相大白。',
        ending: 'end_true_01'
      }
    }
  }]), true, G.Dialogue.lastError());

  // 无密信时，第二项锁定；自动附加“结束对话”保底退出项
  assert.equal(G.Dialogue.start('gal_tree', game), true);
  assert.deepEqual(copy(G.Story.ui().disabled), [false, true, false]);
  G.Story.stop(game);

  // 拿到密信后选择第二项 -> 进入 truth_end -> 触发 node.ending = end_true_01
  G.Story.setFlag('has_letter', true);
  assert.equal(G.Dialogue.start('gal_tree', game), true);
  assert.deepEqual(copy(G.Story.ui().disabled), [false, false, false]);
  select(1);
  assert.equal(G.Story.ui().text, '真相大白。');
  advanceSay();
  assert.equal(game.state, 'ending');
  assert.equal(G.Endings.isUnlocked('end_true_01'), true);
  assert.equal(G.Story.choices().some(c => c.id === 'secret_letter' && c.branchId === 'dlg_fork'), true);

  // 再测试通过选项 actions 同时设置 flag 并触发结局
  G.Endings.hideEnding();
  game.state = 'playing';
  assert.equal(G.Dialogue.start('gal_tree', game), true);
  select(0);
  assert.equal(G.Story.flag('chose_dark'), true);
  assert.equal(game.state, 'ending');
  assert.equal(G.Endings.isUnlocked('end_bad_01'), true);
});
