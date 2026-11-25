/* 任务日志。依赖 quests.js；Game.init 调 init，Game.update 调 update。
   使用 Q 开关（J 保持攻击），game.state = 'quests' 时世界应暂停。
   接取与提交通过 NPC 完成；此处仅提供追踪、目标查看与确认放弃。 */
(function (window) {
  'use strict';
  var G = window.G;
  if (!G) return;
  var game = null, root = null, panel = null, list = null, detail = null, tabs = null;
  var hud = null, tracker = null, launch = null, statusLine = null, summary = null;
  var selected = null, filter = 'active', confirmAbandon = null, previousFocus = null;
  var dirty = true, lastState = '', lastWorld = null, unsubscribe = null;
  var dialogueScene = null, dialogueParent = null, dialogueNext = null, mobileDialogue = false;
  var STATUS = { locked: '尚未解锁', available: '可接取', active: '进行中', ready: '可提交', completed: '已完成', abandoned: '已放弃' };
  var FILTERS = [ ['active', '进行中'], ['available', '待接取'], ['completed', '已完成'], ['all', '全部'] ];

  function node(tag, className, text) {
    var result = document.createElement(tag);
    if (className) result.className = className;
    if (text !== undefined) result.textContent = String(text);
    return result;
  }
  function button(text, className, action, focusKey) {
    var result = node('button', className || 'quest-button', text);
    result.type = 'button';
    if (focusKey) result.setAttribute('data-quest-focus', focusKey);
    result.addEventListener('click', action);
    return result;
  }
  function clear(nodeToClear) { while (nodeToClear.firstChild) nodeToClear.removeChild(nodeToClear.firstChild); }
  function active(quest) { return quest.status === 'active' || quest.status === 'ready'; }
  function title(quest) { return quest.definition.title || quest.id; }
  function all() { return G.Quests ? G.Quests.list() : []; }
  function tracked() { return G.Quests && G.Quests.tracked ? G.Quests.tracked() : []; }
  function itemName(id) {
    var item = G.Inventory && G.Inventory.byId ? G.Inventory.byId(id) : null;
    if (!item && G.Inventory && G.Inventory.owned) item = G.Inventory.owned().find(function (entry) { return entry.id === id; });
    return item ? item.name : id;
  }
  function goalLabel(goal) {
    if (goal.label) return goal.label;
    if (goal.type === 'collect') return '收集' + itemName(goal.target);
    if (goal.type === 'kill') return '击败' + goal.target;
    if (goal.type === 'flag') return goal.target;
    return '与' + goal.target + '交谈';
  }
  function conditionText(condition) {
    if (!condition || condition === true) return '';
    if (typeof condition !== 'object') return '满足剧情条件';
    if (condition.all) return condition.all.map(conditionText).filter(Boolean).join('，且');
    if (condition.any) return '满足其一：' + condition.any.map(conditionText).filter(Boolean).join(' / ');
    if (condition.not) return '尚未' + conditionText(condition.not);
    if (condition.item) return '持有' + itemName(condition.item) + ' × ' + (condition.count === undefined ? 1 : condition.count);
    if (condition.reputation !== undefined) return '声望至少 ' + condition.reputation;
    if (condition.quest) {
      var quest = G.Quests.get(condition.quest);
      return '「' + (quest ? title(quest) : condition.quest) + '」' + (STATUS[condition.status || 'completed'] || '已完成');
    }
    return '满足剧情条件';
  }
  function value(quest, goal) { return Math.min(goal.count, Math.max(0, Number(quest.progress[goal.id]) || 0)); }
  function message(text) { if (statusLine) statusLine.textContent = text; }
  function scripted(quest) { return !!(quest && quest.definition && quest.definition.scripted); }
  function matches(quest) {
    // 剧情委托由剧情交到玩家手上：接到之前不进任何列表，免得标题先把后面的事说破。
    if (scripted(quest) && !active(quest) && quest.status !== 'completed') return false;
    if (filter === 'active') return active(quest);
    if (filter === 'available') return ['available', 'locked', 'abandoned'].indexOf(quest.status) !== -1;
    if (filter === 'completed') return quest.status === 'completed';
    return true;
  }
  function retainFocus(callback) {
    var current = document.activeElement;
    var key = current && current.getAttribute && current.getAttribute('data-quest-focus');
    callback();
    if (!key || !root || root.hidden) return;
    var choices = root.querySelectorAll('[data-quest-focus]');
    for (var i = 0; i < choices.length; i++) {
      if (choices[i].getAttribute('data-quest-focus') === key) { choices[i].focus(); return; }
    }
    if (!document.activeElement || document.activeElement === document.body || !root.contains(document.activeElement)) panel.focus();
  }

  function renderList(quests) {
    clear(list);
    var ids = tracked();
    quests.forEach(function (quest) {
      var entry = button('', 'quest-entry' + (selected === quest.id ? ' is-selected' : ''), function () {
        selected = quest.id; confirmAbandon = null; message(''); render();
      }, 'quest:' + quest.id);
      entry.setAttribute('data-quest-id', quest.id);
      entry.setAttribute('aria-pressed', String(selected === quest.id));
      var row = node('span', 'quest-entry-top');
      row.appendChild(node('span', 'quest-entry-title', title(quest)));
      if (ids.indexOf(quest.id) !== -1) row.appendChild(node('span', 'quest-track-mark', '◆'));
      entry.appendChild(row);
      var footer = node('span', 'quest-entry-meta');
      footer.appendChild(node('span', 'quest-state state-' + quest.status, STATUS[quest.status]));
      var goals = quest.definition.objectives;
      if (active(quest) || quest.status === 'completed') {
        var completed = goals.filter(function (goal) { return value(quest, goal) >= goal.count; }).length;
        footer.appendChild(node('span', '', completed + ' / ' + goals.length + ' 项目标'));
      }
      entry.appendChild(footer);
      list.appendChild(entry);
    });
    if (!quests.length) list.appendChild(node('p', 'quest-empty-list', filter === 'completed' ? '尚未完成任何委托。' : filter === 'active' ? '暂无进行中的委托。\n与旅途中遇见的人交谈。' : '这里还没有委托。'));
  }

  function renderGoal(quest, goal) {
    var current = value(quest, goal), done = current >= goal.count;
    var li = node('li', 'quest-objective' + (done ? ' is-done' : ''));
    var head = node('div', 'quest-objective-head');
    var label = node('span', 'quest-objective-label', (done ? '✓ ' : '◇ ') + goalLabel(goal));
    head.appendChild(label);
    head.appendChild(node('span', 'quest-objective-count', current + ' / ' + goal.count));
    li.appendChild(head);
    var bar = node('progress', 'quest-progress');
    bar.max = goal.count; bar.value = current;
    bar.setAttribute('aria-label', goalLabel(goal));
    li.appendChild(bar);
    if (goal.type === 'collect') li.appendChild(node('span', 'quest-objective-note', goal.consume ? '按当前持有量计算 · 提交时交付物品' : '按当前持有量计算 · 提交后保留物品'));
    return li;
  }

  function renderDetail(quest) {
    clear(detail);
    if (!quest) {
      var empty = node('div', 'quest-empty-detail');
      var emblem = node('span', 'quest-empty-emblem');
      emblem.setAttribute('aria-hidden', 'true');
      if (G.UIFrames) G.UIFrames.mount(emblem, 'quest-empty');
      else emblem.textContent = '◇';
      empty.appendChild(emblem);
      empty.appendChild(node('h3', '', '旅途尚在继续'));
      detail.appendChild(empty); return;
    }
    var def = quest.definition;
    detail.appendChild(node('span', 'quest-state quest-detail-state state-' + quest.status, STATUS[quest.status]));
    detail.appendChild(node('h3', 'quest-detail-title', title(quest)));
    if (def.giver) detail.appendChild(node('p', 'quest-giver', '委托人 · ' + def.giver));
    detail.appendChild(node('p', 'quest-description', def.description || ''));
    detail.appendChild(node('h4', 'quest-section-label', '任务目标'));
    var objectives = node('ul', 'quest-objectives');
    def.objectives.forEach(function (goal) { objectives.appendChild(renderGoal(quest, goal)); });
    detail.appendChild(objectives);
    var rewards = def.rewards || {}, chips = node('div', 'quest-rewards');
    if (rewards.coins) chips.appendChild(node('span', 'quest-reward', '金币 +' + rewards.coins));
    if (rewards.reputation) chips.appendChild(node('span', 'quest-reward', '声望 +' + rewards.reputation));
    (rewards.items || []).forEach(function (item) { chips.appendChild(node('span', 'quest-reward', (item.name || itemName(item.id)) + ' × ' + item.count)); });
    if (chips.childNodes.length) { detail.appendChild(node('h4', 'quest-section-label', '委托奖励')); detail.appendChild(chips); }
    if (def.prerequisites && def.prerequisites.length) {
      var names = def.prerequisites.map(function (id) { var other = G.Quests.get(id); return other ? title(other) : id; });
      detail.appendChild(node('p', 'quest-requirements', '前置委托：' + names.join('、')));
    }
    if (def.condition) detail.appendChild(node('p', 'quest-requirements', '接取条件：' + conditionText(def.condition)));
    if (def.completionCondition) detail.appendChild(node('p', 'quest-requirements', '提交条件：' + conditionText(def.completionCondition)));
    if (quest.status === 'ready') detail.appendChild(node('p', 'quest-return-note', scripted(quest) ? '目标已达成，随剧情推进自动结清。' : '目标已达成。返回委托人处对话，提交并领取奖励。'));
    else if (quest.status === 'available' || quest.status === 'abandoned') detail.appendChild(node('p', 'quest-return-note', quest.canAccept === false ? '接取条件尚未满足。完成前置委托或提升声望后再来。' : '与委托人交谈即可接取。'));
    else if (quest.status === 'locked') detail.appendChild(node('p', 'quest-return-note', '接取条件尚未满足。完成前置委托或提升声望后再来。'));
    else if (quest.status === 'completed') detail.appendChild(node('p', 'quest-return-note', '委托已完成，奖励已领取。'));
    if (active(quest)) {
      var actions = node('div', 'quest-detail-actions');
      var following = tracked().indexOf(quest.id) !== -1;
      var trackButton = button(following ? '取消追踪' : '追踪任务', 'quest-button quest-button-primary', function () {
        if (!G.Quests.track(quest.id, !following)) message(G.Quests.lastError() || '最多同时追踪 3 项委托。');
        else { message(following ? '已取消追踪。' : '已显示在旅途追踪中。'); render(); }
      }, 'track:' + quest.id);
      trackButton.setAttribute('aria-pressed', String(following));
      trackButton.id = 'quest-track'; actions.appendChild(trackButton);
      // 剧情委托不能放弃：它由剧情指令结清，丢了就再也接不回来。
      if (scripted(quest)) { detail.appendChild(actions); return; }
      var abandon = button('放弃任务', 'quest-button quest-button-quiet', function () {
        confirmAbandon = quest.id; render();
        var cancel = document.getElementById('quest-abandon-cancel'); if (cancel) cancel.focus();
      }, 'abandon:' + quest.id);
      abandon.id = 'quest-abandon'; actions.appendChild(abandon); detail.appendChild(actions);
      if (confirmAbandon === quest.id) {
        var confirmation = node('div', 'quest-abandon-confirm');
        confirmation.setAttribute('role', 'group'); confirmation.setAttribute('aria-label', '确认放弃任务');
        confirmation.appendChild(node('p', '', '放弃后将清空本次目标进度。之后可再次向委托人接取。'));
        var buttons = node('div', 'quest-confirm-actions');
        var cancelButton = button('继续任务', 'quest-button', function () { confirmAbandon = null; render(); var target = document.getElementById('quest-abandon'); if (target) target.focus(); }, 'cancel:' + quest.id);
        cancelButton.id = 'quest-abandon-cancel'; buttons.appendChild(cancelButton);
        var acceptButton = button('确认放弃', 'quest-button quest-button-danger', function () {
          confirmAbandon = null;
          if (G.Quests.abandon(quest.id, game)) { message('已放弃「' + title(quest) + '」。'); render(); panel.focus(); }
          else message(G.Quests.lastError() || '当前无法放弃此任务。');
        }, 'confirm:' + quest.id);
        acceptButton.id = 'quest-abandon-confirm'; buttons.appendChild(acceptButton);
        confirmation.appendChild(buttons); detail.appendChild(confirmation);
      }
    }
  }

  function renderTracker(quests) {
    clear(tracker);
    var ids = tracked();
    quests.filter(function (quest) { return active(quest) && ids.indexOf(quest.id) !== -1; }).slice(0, 3).forEach(function (quest) {
      var card = button('', 'quest-tracker-card', function () { selected = quest.id; filter = 'active'; open(game); }, '');
      card.setAttribute('aria-label', '查看任务：' + title(quest));
      card.appendChild(node('span', 'quest-tracker-title', (quest.status === 'ready' ? '✓ ' : '◇ ') + title(quest)));
      if (quest.status === 'ready') card.appendChild(node('span', 'quest-tracker-goal is-ready', scripted(quest) ? '目标已达成' : '返回委托人处提交'));
      else {
        var goals = quest.definition.objectives.filter(function (goal) { return value(quest, goal) < goal.count; });
        goals.slice(0, 2).forEach(function (goal) { card.appendChild(node('span', 'quest-tracker-goal', goalLabel(goal) + '  ' + value(quest, goal) + '/' + goal.count)); });
        if (goals.length > 2) card.appendChild(node('span', 'quest-tracker-more', '另有 ' + (goals.length - 2) + ' 项目标'));
      }
      if (G.UIFrames) G.UIFrames.mount(card, 'quest-tracker');
      tracker.appendChild(card);
    });
    var count = quests.filter(active).length;
    launch.textContent = '任务日志' + (count ? ' · ' + count : '') + '  [Q]';
  }

  function render() {
    if (!root || !G.Quests) return;
    retainFocus(function () {
      var quests = all(), shown = quests.filter(matches);
      if (!shown.some(function (quest) { return quest.id === selected; })) selected = shown.length ? shown[0].id : null;
      if (confirmAbandon !== selected) confirmAbandon = null;
      var selectedQuest = shown.find(function (quest) { return quest.id === selected; });
      summary.textContent = '声望 ' + (Number(G.Story && G.Story.flag('npc_reputation')) || 0) + '  ·  金币 ' + (game && game.stats ? game.stats.coins || 0 : 0);
      var tabButtons = tabs.querySelectorAll('button');
      for (var i = 0; i < tabButtons.length; i++) {
        var tabFilter = FILTERS[i][0], previous = filter; filter = tabFilter;
        var count = quests.filter(matches).length; filter = previous;
        tabButtons[i].querySelector('.quest-tab-label').textContent = FILTERS[i][1] + ' ' + count;
        tabButtons[i].classList.toggle('is-active', tabFilter === filter);
        tabButtons[i].setAttribute('aria-pressed', String(tabFilter === filter));
      }
      renderList(shown); renderDetail(selectedQuest); renderTracker(quests);
      dirty = false;
    });
  }

  function keyboard(event) {
    if (!game || !root) return;
    var typing = event.target && (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) || event.target.isContentEditable);
    if (event.altKey || event.ctrlKey || event.metaKey || typing) return;
    if (event.code === 'KeyQ' && (game.state === 'playing' || game.state === 'quests')) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (!event.repeat) toggle(game); return;
    }
    if (root.hidden || game.state !== 'quests') return;
    // Capture at window level prevents the underlying combat key listener from
    // consuming Space/arrow keys while preserving native button activation.
    event.stopImmediatePropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!event.repeat) {
        if (confirmAbandon) { confirmAbandon = null; render(); var cancel = document.getElementById('quest-abandon'); if (cancel) cancel.focus(); }
        else close(game);
      }
    } else if (event.key === 'Tab') {
      var focusable = Array.prototype.filter.call(root.querySelectorAll('button:not([disabled]), [tabindex="0"]'), function (entry) { return entry.getClientRects().length > 0; });
      if (!focusable.length) { event.preventDefault(); panel.focus(); return; }
      var first = focusable[0], last = focusable[focusable.length - 1], current = document.activeElement;
      if (event.shiftKey && (current === first || !root.contains(current) || current === panel)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (current === last || !root.contains(current) || current === panel)) { event.preventDefault(); first.focus(); }
    }
  }

  function init(currentGame) {
    game = currentGame;
    if (root || !G.Quests) return;
    root = node('div', 'quest-overlay'); root.id = 'quest-journal'; root.hidden = true;
    root.setAttribute('aria-hidden', 'true');
    panel = node('section', 'quest-panel'); panel.tabIndex = -1;
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-labelledby', 'quest-journal-title');
    var header = node('header', 'quest-header'), heading = node('div', 'quest-heading');
    var titleNode = node('h2', '', '任务日志'); titleNode.id = 'quest-journal-title'; heading.appendChild(titleNode);
    header.appendChild(heading);
    var meta = node('div', 'quest-header-meta'); summary = node('p', 'quest-player-summary'); meta.appendChild(summary);
    var closeButton = button('关闭 ×', 'quest-close', function () { close(game); }, 'close'); closeButton.id = 'quest-close'; meta.appendChild(closeButton);
    header.appendChild(meta); panel.appendChild(header);
    tabs = node('nav', 'quest-tabs'); tabs.setAttribute('aria-label', '任务筛选');
    FILTERS.forEach(function (entry) {
      var tab = button('', 'quest-tab', function () { filter = entry[0]; confirmAbandon = null; message(''); render(); }, 'filter:' + entry[0]);
      if (G.UIFrames) ['normal', 'hover', 'selected'].forEach(function (state) {
        var art = node('span', 'quest-tab-art quest-tab-art-' + state);
        art.setAttribute('aria-hidden', 'true');
        G.UIFrames.mount(art, 'quest-tab-' + state); tab.appendChild(art);
      });
      tab.appendChild(node('span', 'quest-tab-label', entry[1]));
      tab.setAttribute('data-quest-filter', entry[0]); tabs.appendChild(tab);
    }); panel.appendChild(tabs);
    var content = node('div', 'quest-content');
    list = node('div', 'quest-list'); list.setAttribute('aria-label', '委托列表'); content.appendChild(list);
    detail = node('article', 'quest-detail'); detail.setAttribute('aria-label', '委托详情'); detail.tabIndex = 0; detail.setAttribute('data-quest-focus', 'detail'); content.appendChild(detail);
    panel.appendChild(content);
    var footer = node('footer', 'quest-footer'); statusLine = node('span', 'quest-feedback'); statusLine.id = 'quest-feedback'; statusLine.setAttribute('role', 'status'); statusLine.setAttribute('aria-live', 'polite');
    footer.appendChild(statusLine); footer.appendChild(node('span', 'quest-key-hint', 'Q / Esc 返回旅途 · Tab 选择')); panel.appendChild(footer);
    if (G.UIFrames) { G.UIFrames.mount(panel, 'quest'); G.UIFrames.mount(heading, 'quest-heading'); }
    root.appendChild(panel); document.body.appendChild(root);
    hud = node('div', 'quest-hud'); hud.id = 'quest-hud';
    launch = button('任务日志  [Q]', 'quest-launch', function () { open(game); }, ''); launch.id = 'quest-open';
    hud.appendChild(launch); tracker = node('div', 'quest-tracker'); tracker.id = 'quest-tracker'; tracker.setAttribute('aria-label', '正在追踪的任务'); hud.appendChild(tracker);
    var hudHost = document.querySelector('.hud-info') || document.getElementById('hud');
    if (hudHost) hudHost.appendChild(hud);
    window.addEventListener('keydown', keyboard, { capture: true, passive: false });
    if (G.Quests.on) unsubscribe = G.Quests.on('change', function () { dirty = true; });
    update(game);
  }

  function open(currentGame) {
    currentGame = currentGame || game;
    if (!root || !currentGame || currentGame.state !== 'playing' || currentGame.doorTransition || !currentGame.player || currentGame.player.hp <= 0) return false;
    if (G.EditorRuntime && G.EditorRuntime.isEditing()) return false;
    game = currentGame; previousFocus = document.activeElement; confirmAbandon = null;
    game.state = 'quests'; root.hidden = false; root.setAttribute('aria-hidden', 'false');
    message(''); render(); if (G.Input) G.Input.clear();
    var chosen = list.querySelector('.is-selected'); (chosen || document.getElementById('quest-close')).focus();
    update(game); return true;
  }

  function close(currentGame) {
    currentGame = currentGame || game;
    if (!root || root.hidden || !currentGame || currentGame.state !== 'quests') return false;
    root.hidden = true; root.setAttribute('aria-hidden', 'true'); currentGame.state = 'playing'; confirmAbandon = null;
    if (G.Input) G.Input.clear(); currentGame.lastTs = performance.now();
    if (previousFocus && previousFocus.isConnected && previousFocus.focus) previousFocus.focus();
    else if (currentGame.canvas && currentGame.canvas.focus) currentGame.canvas.focus();
    previousFocus = null; update(currentGame); return true;
  }

  function update(currentGame) {
    if (!root) return;
    game = currentGame || game;
    syncDialogue();
    if (lastState !== game.state || lastWorld !== game.world) {
      lastState = game.state; lastWorld = game.world;
      var visible = game.state === 'playing' && game.world && game.player && game.player.hp > 0 && !(G.EditorRuntime && G.EditorRuntime.isEditing());
      hud.hidden = !visible;
      if (game.state !== 'quests' && !root.hidden) { root.hidden = true; root.setAttribute('aria-hidden', 'true'); confirmAbandon = null; previousFocus = null; }
      dirty = true;
    }
    if (dirty) render();
  }

  function syncDialogue(currentGame) {
    game = currentGame || game;
    if (!game) return;
    var ui = G.Story && G.Story.ui ? G.Story.ui() : null;
    var npc = game.state === 'story' && G.Story && G.Story.isRunning() && ui && ui.sessionType === 'npc';
    document.body.classList.toggle('npc-dialogue-open', npc);
    if (!dialogueScene) dialogueScene = document.getElementById('dialogue-scene');
    if (!dialogueScene) return;
    var mobile = !!(npc && G.PortraitRules && G.PortraitRules.layoutFor(ui, window.innerWidth) === 'npc-fullscreen');
    if (mobile === mobileDialogue) return;
    mobileDialogue = mobile;
    dialogueScene.classList.toggle('npc-dialogue-mobile', mobile);
    if (mobile) {
      // #app is a size container and clips its children. Reparent this existing
      // scene for NPC dialogue only, so fixed positioning uses the real viewport.
      dialogueParent = dialogueScene.parentNode; dialogueNext = dialogueScene.nextSibling;
      document.body.appendChild(dialogueScene);
    } else if (dialogueParent) {
      if (dialogueNext && dialogueNext.parentNode === dialogueParent) dialogueParent.insertBefore(dialogueScene, dialogueNext);
      else dialogueParent.appendChild(dialogueScene);
      dialogueParent = null; dialogueNext = null;
    }
    if (G.Portrait && G.Portrait.refresh) G.Portrait.refresh();
  }

  function toggle(currentGame) { return root && !root.hidden ? close(currentGame) : open(currentGame); }
  if (window.addEventListener) window.addEventListener('resize', function () { syncDialogue(); });
  G.QuestUI = { init: init, update: update, open: open, close: close, toggle: toggle, syncDialogue: syncDialogue,
    isOpen: function () { return !!root && !root.hidden; }, refresh: function () { dirty = true; } };
})(window);
