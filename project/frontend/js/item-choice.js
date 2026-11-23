/* 道具交互共用窗口。只收集明确选择；剧情与消耗由确认后的回调提交。 */
(function (window) {
  'use strict';
  var G = window.G;
  var root = null, pending = null, selected = null, previousFocus = null;
  var stageWasInert = false;
  function $(name) { return document.getElementById('choice-' + name); }
  function number(value) { return Math.max(0, Math.floor(Number(value) || 0)); }
  function owned() { return G.Inventory ? G.Inventory.owned() : []; }
  function options() {
    if (!pending) return [];
    var held = owned();
    return (pending.spec.items || []).map(function (option) {
      if (typeof option === 'string') option = { item: option };
      var item = held.find(function (it) { return it.id === option.item; });
      var quantity = item && (item.quantity === undefined ? 1 : number(item.quantity));
      var cost = number(option.consume);
      if (!item || quantity < Math.max(1, cost) || (option.cond && !G.Story.test(option.cond))) return null;
      // Unbacked custom inventory sources must provide their own commit callback.
      return { option: option, item: item, quantity: quantity, cost: cost };
    }).filter(function (option) { return !!option; });
  }
  function available(id) { return options().find(function (entry) { return entry.item.id === id; }) || null; }
  function message(text) { $('hint').textContent = text; }
  function detail(id, hovering) {
    var entry = id && available(id), item = entry && entry.item;
    var art = $('inventory-art'); art.replaceChildren(); art.classList.toggle('has-item', !!item);
    var icon = item && G.Inventory.icon(item.icon); if (icon) art.appendChild(icon);
    $('inventory-name').textContent = item ? item.name : '尚未选择道具';
    $('inventory-type').textContent = item ? item.type || '物品' : '等待选择';
    $('inventory-description').textContent = item ? item.description || '' : '从左侧选择一件道具。仅查看或选中道具，都不会触发交互。';
    $('inventory-note').textContent = item ? entry.option.use || item.note || '' : '交互对象：' + pending.spec.label;
    $('inventory-use').textContent = item
      ? (entry.cost ? '确认后消耗 ' + entry.cost + ' 件。' : '使用后保留在背包中。') + (hovering ? '当前仅查看，尚未选中。' : '确认使用后才会执行。')
      : '尚未选择，交互未执行。';
    if (!options().length) {
      $('inventory-name').textContent = '没有可用道具'; $('inventory-type').textContent = '交互未执行';
      $('inventory-description').textContent = owned().length
        ? '当前携带的物品不适用于此对象。请返回探索，寻找合适的道具。'
        : '背包是空的。先返回探索，找到合适的道具再来。';
      $('inventory-note').textContent = '没有使用或消耗任何道具。';
      $('inventory-use').textContent = pending.spec.label + '保持原样。';
    }
  }
  function choose(id) {
    var entry = available(id); if (!entry) return false;
    selected = id;
    root.querySelectorAll('[data-choice-item]').forEach(function (row) {
      row.setAttribute('aria-checked', String(row.dataset.choiceItem === id));
    });
    $('confirm').disabled = false; $('clear').disabled = false;
    message('已选择「' + entry.item.name + '」，等待确认。'); detail(id, false);
    return true;
  }
  function clearChoice() {
    if (!pending) return;
    selected = null;
    root.querySelectorAll('[data-choice-item]').forEach(function (row) { row.setAttribute('aria-checked', 'false'); });
    $('confirm').disabled = true; $('clear').disabled = true;
    message('尚未选择道具，交互不会执行。'); detail(null, false);
  }
  function render() {
    var list = $('list'), entries = options(); list.replaceChildren();
    $('inventory-place').textContent = '交互对象：' + pending.spec.label;
    $('count').textContent = entries.length + ' 种可选';
    entries.forEach(function (entry) {
      var item = entry.item, row = document.createElement('button');
      row.type = 'button'; row.className = 'choice-row'; row.dataset.choiceItem = item.id;
      row.setAttribute('role', 'radio'); row.setAttribute('aria-checked', 'false');
      row.setAttribute('aria-label', item.name + '，' + entry.quantity + ' 件，' + (entry.cost ? '消耗 ' + entry.cost + ' 件' : '使用后保留'));
      var art = document.createElement('span'); art.className = 'choice-item-art';
      var icon = G.Inventory.icon(item.icon); if (icon) art.appendChild(icon);
      var copy = document.createElement('span'); copy.className = 'choice-item-copy';
      var name = document.createElement('strong'); name.textContent = item.name;
      var note = document.createElement('small'); note.textContent = entry.cost ? '使用后消耗 ' + entry.cost + ' 件' : '使用后保留';
      copy.append(name, note);
      var quantity = document.createElement('span'); quantity.className = 'choice-item-qty'; quantity.textContent = '× ' + entry.quantity;
      row.append(art, copy, quantity); list.appendChild(row);
      row.addEventListener('click', function () { choose(item.id); });
      row.addEventListener('pointerenter', function () { if (pending) detail(item.id, selected !== item.id); });
      row.addEventListener('pointerleave', function () { if (pending) detail(selected, false); });
    });
    if (!entries.length) {
      var empty = document.createElement('div'); empty.className = 'choice-empty';
      var title = document.createElement('strong'); title.textContent = '没有可用道具';
      var text = document.createElement('p'); text.textContent = owned().length ? '背包中的物品不适用于此对象。' : '背包为空，无法完成本次交互。';
      var unchanged = document.createElement('p'); unchanged.textContent = '未使用道具，' + pending.spec.label + '保持原样。';
      empty.append(title, text, unchanged); list.appendChild(empty);
    }
    clearChoice();
    if (!entries.length) message('无可用道具，请返回探索。');
  }
  function dismiss() {
    if (!pending) return false;
    var session = pending; pending = null; selected = null;
    if (root.contains(document.activeElement) && document.activeElement.blur) document.activeElement.blur();
    root.classList.add('hidden'); root.setAttribute('aria-hidden', 'true');
    var stage = document.querySelector('.stage-wrap'); if (stage) stage.inert = stageWasInert;
    if (session.game.state === 'item-choice') session.game.state = 'playing';
    G.Input.clear(); session.game.lastTs = performance.now();
    if (previousFocus && previousFocus.isConnected && previousFocus !== document.body && previousFocus.focus) previousFocus.focus();
    previousFocus = null; return true;
  }
  function cancel() {
    if (!pending) return false;
    var game = pending.game, label = pending.spec.label;
    dismiss(); game.toast('已取消交互。未使用或消耗道具，' + label + '保持原样。');
    return true;
  }
  function valid() {
    if (!pending) return false;
    var game = pending.game;
    return game.state === 'item-choice' && game.world === pending.world && game.player === pending.player &&
      (!pending.spec.validate || pending.spec.validate());
  }
  function confirm() {
    if (!pending) return false;
    if (!valid()) {
      var game = pending.game; dismiss(); game.toast('交互条件已变化，未使用道具。请重新交互。'); return false;
    }
    if (!selected) {
      message(options().length ? '请先选择道具。本次交互未执行。' : '没有可用道具，本次交互未执行。请返回探索。');
      return false;
    }
    var entry = available(selected);
    if (!entry) { render(); message('所选道具已不可用，未执行交互。请重新选择。'); return false; }
    var session = pending;
    // Close first: repeated clicks/keys cannot submit the same session again.
    dismiss();
    if (session.spec.onConfirm(entry.option, entry.item) === false) {
      session.game.toast('交互未执行，未使用道具。请重新交互。'); return false;
    }
    session.game.toast('已使用「' + entry.item.name + '」。' + (entry.cost ? '消耗 ' + entry.cost + ' 件。' : '道具已保留。'));
    return true;
  }
  function open(game, spec) {
    if (!root || pending || !game || game.state !== 'playing' || !spec || typeof spec.onConfirm !== 'function') return false;
    previousFocus = document.activeElement;
    pending = { game: game, spec: spec, world: game.world, player: game.player };
    selected = null; G.Input.clear(); G.Story.setPrompt('');
    if (G.Audio) G.Audio.unlock();
    game.state = 'item-choice'; render();
    root.classList.remove('hidden'); root.setAttribute('aria-hidden', 'false');
    var stage = document.querySelector('.stage-wrap');
    stageWasInert = !!(stage && stage.inert); if (stage) stage.inert = true;
    var body = root.querySelector('.inventory-body'); if (body) body.scrollTop = 0;
    var text = root.querySelector('.inventory-tip-text'); if (text) text.scrollTop = 0;
    $('inventory-close').focus(); return true;
  }
  function init() {
    if (root) return;
    var inventory = document.getElementById('inventory'); if (!inventory) return;
    root = inventory.cloneNode(true); root.id = 'item-choice-picker';
    root.setAttribute('aria-labelledby', 'choice-inventory-title');
    root.querySelectorAll('[id]').forEach(function (node) { node.id = 'choice-' + node.id; });
    root.querySelectorAll('[aria-labelledby]').forEach(function (node) { node.setAttribute('aria-labelledby', 'choice-' + node.getAttribute('aria-labelledby')); });
    document.getElementById('app').appendChild(root);
    $('inventory-title').textContent = '选择道具';
    var list = $('inventory-grid'); list.id = 'choice-list'; list.className = 'choice-list';
    list.setAttribute('role', 'radiogroup'); list.setAttribute('aria-label', '可用于本次交互的道具');
    var header = root.querySelector('.inventory-pack-head'); header.replaceChildren();
    var label = document.createElement('span'); label.textContent = '本次可用道具';
    var count = document.createElement('span'); count.id = 'choice-count'; count.className = 'choice-count'; header.append(label, count);
    var hint = $('inventory-space'); hint.id = 'choice-hint'; hint.setAttribute('role', 'status'); hint.setAttribute('aria-live', 'polite');
    hint.className = 'choice-status'; root.querySelector('.inventory-frame').appendChild(hint);
    root.querySelector('.inventory-pack-foot').remove();
    root.querySelector('.inventory-foot').remove();
    var actions = document.createElement('div'); actions.className = 'choice-buttons';
    [['clear', '清除选择', 'choice-clear', clearChoice], ['cancel', '取消返回', 'choice-button', cancel], ['confirm', '确认使用', 'choice-button', confirm]].forEach(function (spec) {
      var button = document.createElement('button'); button.type = 'button'; button.id = 'choice-' + spec[0]; button.textContent = spec[1]; button.className = spec[2];
      button.addEventListener('click', spec[3]); actions.appendChild(button);
    });
    root.querySelector('.inventory-frame').appendChild(actions);
    $('inventory-close').setAttribute('aria-label', '取消交互并关闭'); $('inventory-close').addEventListener('click', cancel);
    root.addEventListener('click', function (event) { if (event.target === root) cancel(); });
    root.addEventListener('keydown', function (event) {
      if (!pending) return;
      event.stopPropagation();
      if (event.key === 'Escape' || event.code === 'KeyB') { event.preventDefault(); cancel(); return; }
      if (event.repeat && (event.key === 'Enter' || event.code === 'Space')) { event.preventDefault(); return; }
      if (event.key === 'Tab') {
        var ring = Array.from(root.querySelectorAll('button')).filter(function (b) { return !b.disabled && b.getClientRects().length; });
        var index = ring.indexOf(document.activeElement), next = (index + (event.shiftKey ? -1 : 1) + ring.length) % ring.length;
        event.preventDefault(); ring[next].focus(); return;
      }
      var rows = Array.from(root.querySelectorAll('[data-choice-item]'));
      if (/^Arrow(Up|Down|Left|Right)$/.test(event.key) && rows.length) {
        event.preventDefault();
        var at = rows.findIndex(function (row) { return row.dataset.choiceItem === selected; });
        var forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
        var nextIndex = at < 0 ? forward ? 0 : rows.length - 1 : (at + (forward ? 1 : -1) + rows.length) % rows.length;
        choose(rows[nextIndex].dataset.choiceItem); rows[nextIndex].focus(); return;
      }
      if (event.key === 'Enter' && ![$('cancel'), $('clear'), $('inventory-close'), $('confirm')].includes(event.target)) {
        event.preventDefault(); confirm();
      }
    });
    root.addEventListener('keyup', function (event) { if (pending) event.stopPropagation(); });
  }
  G.ItemChoice = { init: init, open: open, cancel: cancel, dismiss: dismiss, choose: choose, confirm: confirm,
    capture: function () {
      return pending && pending.spec.eventId ? { eventId: pending.spec.eventId, selected: selected } : null;
    },
    restore: function (game, saved) {
      var event = saved && G.Story.find(saved.eventId);
      if (!event || !Array.isArray(event.itemChoices) || !G.Story.test(event.cond) ||
          event.once !== false && G.Story.hasSeen(event.id) || event.map && event.map !== game.world.mapId) return false;
      var at = event.at && G.Story.anchor(event.at, game.world);
      if (event.at && (!at || Math.hypot(at.x - game.player.x, at.y - game.player.y) > (event.radius || 62) + 1)) return false;
      if (!G.Story.start(event, game)) return false;
      if (saved.selected) choose(saved.selected);
      return true;
    },
    isOpen: function () { return !!pending; },
    update: function () {
      if (pending && !valid()) { var game = pending.game; dismiss(); game.toast('交互条件已变化，未使用道具。请重新交互。'); }
    },
    ui: function () { return { open: !!pending, selected: selected, count: options().length }; }
  };
})(window);
