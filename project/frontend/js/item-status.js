/* 道具 HUD 只读取效果的真实寿命；不拥有计时器，不受渲染档位或相机影响。 */
(function (window) {
  'use strict';
  var G = window.G, root = null, entries = [], visible = false;
  var states = ['playing', 'paused', 'inventory', 'story', 'item-choice'];

  function init(node) {
    root = node; entries = []; visible = false;
    if (!root || !G.Inventory) return;
    root.classList.add('hidden');
    var badges = root.querySelectorAll('[data-item-flag]');
    for (var i = 0; i < badges.length; i++) {
      var badge = badges[i], item = G.Inventory.byFlag(badge.getAttribute('data-item-flag'));
      badge.classList.add('hidden');
      if (!item || !item.effect || !(item.duration > 0)) continue;
      var base = badge.querySelector('.item-status-base'), fill = badge.querySelector('.item-status-fill');
      if (!base || !fill) continue;
      base.replaceChildren(); fill.replaceChildren();
      base.appendChild(G.Inventory.icon(item.icon));
      fill.appendChild(G.Inventory.icon(item.icon));
      badge.setAttribute('aria-label', item.name + '剩余时间');
      badge.setAttribute('aria-valuemin', '0');
      badge.setAttribute('aria-valuemax', String(item.duration));
      entries.push({ badge: badge, fill: fill, time: badge.querySelector('.item-status-time'), item: item,
        active: false, cut: '', seconds: -1 });
    }
  }

  function render(game) {
    if (!root) return;
    var allowed = !!(game && game.world && game.player && game.player.hp > 0 &&
      states.indexOf(game.state) !== -1 && !(G.EditorRuntime && G.EditorRuntime.isEditing()));
    var any = false;
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i], item = entry.item, effect = G[item.effect];
      var left = allowed && effect && effect.remaining ? effect.remaining(game) : 0;
      left = Number.isFinite(left) ? Math.max(0, Math.min(item.duration, left)) : 0;
      var active = left > 0;
      if (entry.active !== active) { entry.badge.classList.toggle('hidden', !active); entry.active = active; }
      // 保持底部剩余区域，已消耗部分自顶向下清空；只改裁切，不压缩图标。
      var cut = ((1 - left / item.duration) * 100).toFixed(3);
      if (entry.cut !== cut) { entry.fill.style.setProperty('--item-elapsed', cut + '%'); entry.cut = cut; }
      var seconds = Math.ceil(left);
      if (entry.seconds !== seconds) {
        var minutes = Math.floor(seconds / 60), rest = seconds % 60;
        if (entry.time) entry.time.textContent = (minutes < 10 ? '0' : '') + minutes + ':' + (rest < 10 ? '0' : '') + rest;
        entry.badge.setAttribute('aria-valuenow', String(seconds));
        entry.badge.setAttribute('aria-valuetext', '剩余 ' + seconds + ' 秒');
        entry.badge.title = item.name + ' · 剩余 ' + seconds + ' 秒';
        entry.seconds = seconds;
      }
      any = any || active;
    }
    if (visible !== any) { root.classList.toggle('hidden', !any); visible = any; }
  }

  G.ItemStatus = { init: init, render: render };
})(window);
