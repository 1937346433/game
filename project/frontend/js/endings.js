/* ============================================================
   endings.js —— 多结局结算与跨周目结局图鉴系统
   ------------------------------------------------------------
   负责三件事：
   1) 纯数据注册表（G.Endings.define）：管理真/普通/坏/隐藏结局定义。
   2) 跨周目持久化收藏（save.endings）：记录已解锁结局、达成次数与路线选择，
      独立于单周目剧情进度（重置剧情不会清空图鉴）。
   3) 结算画面（#ending-screen）与结局图鉴（#endings-gallery）UI 控制器，
      全部 DOM 操作均做空值保护，无头 Node 环境也可完整测试。
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  if (!G) return;

  var CATEGORIES = {
    true:   { id: 'true',   label: '真结局',   short: 'TRUE',   order: 1 },
    normal: { id: 'normal', label: '普通结局', short: 'NORMAL', order: 2 },
    bad:    { id: 'bad',    label: '坏结局',   short: 'BAD',    order: 3 },
    hidden: { id: 'hidden', label: '隐藏结局', short: 'HIDDEN', order: 4 }
  };

  var CATEGORY_ORDER = ['true', 'normal', 'bad', 'hidden'];

  var defs = [];
  var byId = Object.create(null);
  var unlocked = Object.create(null);
  var listeners = [];
  var lastErr = '';

  var boundGame = null;
  var el = null;
  var domBound = false;

  var endingOpen = false;
  var activeEnding = null;
  var galleryOpen = false;
  var galleryFilter = 'all';
  var gallerySelectedId = null;
  var galleryReturnFocus = null;
  var galleryReturnOverlay = null; // 'menu' | 'settings' | 'ending' | null

  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function idOK(value) {
    return typeof value === 'string' && /^[A-Za-z0-9_\u4e00-\u9fff][A-Za-z0-9_.:/\-\u4e00-\u9fff]{0,119}$/.test(value);
  }

  function fail(message) {
    lastErr = message;
    if (window.console && window.console.warn) window.console.warn('[endings] ' + message);
    return false;
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function normalizeParagraphs(input) {
    if (Array.isArray(input)) {
      return input.map(function (line) { return String(line === undefined || line === null ? '' : line).trim(); })
        .filter(Boolean);
    }
    if (typeof input === 'string') {
      var trimmed = input.trim();
      if (!trimmed) return [];
      return trimmed.split(/\n{2,}/).map(function (p) { return p.trim(); }).filter(Boolean);
    }
    return [];
  }

  function normalizeChoices(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    for (var i = 0; i < list.length && out.length < 32; i++) {
      var c = list[i];
      if (!c || typeof c !== 'object') continue;
      var label = c.label === undefined || c.label === null ? '' : String(c.label).trim();
      if (!label) continue;
      out.push({
        id: c.id ? String(c.id) : null,
        label: label,
        tag: c.tag ? String(c.tag) : '',
        tone: c.tone ? String(c.tone) : ''
      });
    }
    return out;
  }

  function normalizeDef(raw, index) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (!idOK(raw.id)) return null;
    var title = raw.title === undefined || raw.title === null ? '' : String(raw.title).trim();
    if (!title) return null;
    var cat = raw.category && CATEGORIES[raw.category] ? raw.category : 'normal';
    var order = typeof raw.order === 'number' && isFinite(raw.order) ? raw.order : (index + 1);
    return {
      id: raw.id,
      code: raw.code ? String(raw.code).trim() : ('END ' + pad2(index + 1)),
      title: title,
      lockedTitle: raw.lockedTitle ? String(raw.lockedTitle).trim() : '？？？',
      category: cat,
      subtitle: raw.subtitle ? String(raw.subtitle).trim() : '',
      epilogue: normalizeParagraphs(raw.epilogue),
      hint: raw.hint ? String(raw.hint).trim() : '',
      secret: !!raw.secret,
      order: order,
      _regIndex: index
    };
  }

  function notifyChange() {
    var snap = progress();
    listeners.slice().forEach(function (fn) {
      try { fn(snap); }
      catch (err) { if (window.console && window.console.warn) window.console.warn('[endings listener]', err); }
    });
  }

  /* ============================================================
     数据注册
     ============================================================ */
  function define(list) {
    lastErr = '';
    if (!Array.isArray(list) || list.length > 256) return fail('结局定义必须是数组（最多 256 项）。');
    var seenIds = Object.create(null);
    var staged = [];
    for (var i = 0; i < list.length; i++) {
      var item = normalizeDef(list[i], defs.length + i);
      if (!item) return fail('第 ' + (i + 1) + ' 条结局定义缺少合法的 id 或 title。');
      if (byId[item.id] || seenIds[item.id]) return fail('结局 id 重复：' + item.id);
      seenIds[item.id] = true;
      staged.push(item);
    }
    for (var j = 0; j < staged.length; j++) {
      byId[staged[j].id] = staged[j];
      defs.push(staged[j]);
    }
    notifyChange();
    return true;
  }

  function clear() {
    defs.length = 0;
    byId = Object.create(null);
    lastErr = '';
    notifyChange();
  }

  function sortedDefs() {
    return defs.slice().sort(function (a, b) {
      if (a.order !== b.order) return a.order - b.order;
      return a._regIndex - b._regIndex;
    });
  }

  function get(id) {
    return byId[id] ? copy(byId[id]) : null;
  }

  function list() {
    return sortedDefs().map(copy);
  }

  /* ============================================================
     跨周目持久化收藏
     ============================================================ */
  function sanitizeRecord(rec) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return null;
    var count = Math.max(1, Math.floor(Number(rec.count) || 1));
    var at = Number(rec.unlockedAt);
    return {
      unlockedAt: isFinite(at) && at > 0 ? Math.floor(at) : 0,
      count: count,
      choices: normalizeChoices(rec.choices)
    };
  }

  function load(save) {
    unlocked = Object.create(null);
    var src = save && save.endings && typeof save.endings === 'object' && !Array.isArray(save.endings)
      ? save.endings : null;
    if (src) {
      Object.keys(src).forEach(function (id) {
        if (!idOK(id)) return;
        var clean = sanitizeRecord(src[id]);
        if (clean) unlocked[id] = clean;
      });
    }
    notifyChange();
    return records();
  }

  function flush(save) {
    if (!save || typeof save !== 'object') return false;
    var out = {};
    Object.keys(unlocked).forEach(function (id) {
      out[id] = copy(unlocked[id]);
    });
    save.endings = out;
    return true;
  }

  function isUnlocked(id) {
    return !!unlocked[id];
  }

  function record(id) {
    return unlocked[id] ? copy(unlocked[id]) : null;
  }

  function records() {
    var out = {};
    Object.keys(unlocked).forEach(function (id) {
      out[id] = copy(unlocked[id]);
    });
    return out;
  }

  function progress() {
    var all = sortedDefs();
    var byCategory = {};
    CATEGORY_ORDER.forEach(function (cat) { byCategory[cat] = { unlocked: 0, total: 0 }; });
    var unlockedCount = 0;
    for (var i = 0; i < all.length; i++) {
      var def = all[i];
      byCategory[def.category].total++;
      if (unlocked[def.id]) {
        unlockedCount++;
        byCategory[def.category].unlocked++;
      }
    }
    return {
      unlocked: unlockedCount,
      total: all.length,
      percent: all.length ? Math.round((unlockedCount / all.length) * 100) : 0,
      byCategory: byCategory
    };
  }

  function unlock(id, meta) {
    meta = meta || {};
    var def = byId[id] || null;
    if (!def && !idOK(id)) {
      fail('无法解锁非法结局 id：' + id);
      return null;
    }
    var existing = unlocked[id] || null;
    var isNew = !existing;
    var now = typeof meta.unlockedAt === 'number' && isFinite(meta.unlockedAt) ? Math.floor(meta.unlockedAt) : Date.now();
    var choices = meta.choices ? normalizeChoices(meta.choices) : [];
    unlocked[id] = {
      unlockedAt: existing && existing.unlockedAt ? existing.unlockedAt : now,
      count: existing ? existing.count + 1 : 1,
      choices: choices.length ? choices : (existing ? existing.choices : [])
    };
    var resolved = def ? copy(def) : {
      id: id,
      code: meta.code || 'END',
      title: meta.title || id,
      lockedTitle: '？？？',
      category: meta.category && CATEGORIES[meta.category] ? meta.category : 'normal',
      subtitle: meta.subtitle || '',
      epilogue: normalizeParagraphs(meta.epilogue),
      hint: '',
      secret: false,
      order: 999
    };
    if (meta.title) resolved.title = String(meta.title);
    if (meta.subtitle) resolved.subtitle = String(meta.subtitle);
    if (meta.epilogue !== undefined) {
      var overrideEp = normalizeParagraphs(meta.epilogue);
      if (overrideEp.length) resolved.epilogue = overrideEp;
    }
    if (meta.category && CATEGORIES[meta.category]) resolved.category = meta.category;
    notifyChange();
    return { ending: resolved, isNew: isNew, record: copy(unlocked[id]) };
  }

  function resetUnlocked(save) {
    unlocked = Object.create(null);
    if (save) flush(save);
    if (galleryOpen) renderGallery();
    notifyChange();
    return true;
  }

  function onChange(fn) {
    if (typeof fn !== 'function') return function () {};
    if (listeners.indexOf(fn) < 0) listeners.push(fn);
    return function () {
      var idx = listeners.indexOf(fn);
      if (idx >= 0) listeners.splice(idx, 1);
    };
  }

  /* ============================================================
     DOM 层（空值保护，允许无头测试）
     ============================================================ */
  function $(id) {
    return window.document && window.document.getElementById ? window.document.getElementById(id) : null;
  }

  function ensureDom() {
    if (el) return el;
    el = {
      screen: $('ending-screen'),
      panel: $('ending-panel'),
      code: $('ending-code'),
      category: $('ending-category'),
      badgeNew: $('ending-new-badge'),
      title: $('ending-title'),
      subtitle: $('ending-subtitle'),
      epilogue: $('ending-epilogue'),
      choicesSection: $('ending-choices-section'),
      choicesList: $('ending-choices-list'),
      progress: $('ending-progress-text'),
      btnGallery: $('btn-ending-gallery'),
      btnReplay: $('btn-ending-replay'),
      btnMenu: $('btn-ending-menu'),

      gallery: $('endings-gallery'),
      galleryPanel: $('endings-gallery-panel'),
      galleryClose: $('btn-gallery-close'),
      galleryCount: $('gallery-progress-count'),
      galleryBar: $('gallery-progress-bar'),
      galleryTabs: $('gallery-tabs'),
      galleryList: $('gallery-list'),
      galleryDetail: $('gallery-detail'),
      galleryFoot: $('gallery-foot-summary'),

      menuBtn: $('btn-endings'),
      menuCount: $('menu-endings-count'),
      settingsCount: $('set-endings')
    };
    bindDomEvents();
    return el;
  }

  function formatDate(ts) {
    if (!ts || !isFinite(ts)) return '已记录';
    try {
      var d = new Date(ts);
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
        ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    } catch (err) {
      return '已记录';
    }
  }

  function visibleFocusables(container) {
    if (!container || !container.querySelectorAll) return [];
    return Array.prototype.filter.call(container.querySelectorAll('button, [tabindex="0"]'), function (node) {
      return !node.disabled && node.getClientRects && node.getClientRects().length > 0;
    });
  }

  function bindDomEvents() {
    if (domBound || !el) return;
    domBound = true;

    if (el.btnGallery) {
      el.btnGallery.addEventListener('click', function () {
        openGallery(boundGame || G.Game, { from: 'ending', returnFocus: el.btnGallery });
      });
    }
    if (el.btnReplay) {
      el.btnReplay.addEventListener('click', function () {
        var g = boundGame || G.Game;
        hideEnding();
        if (g && g.startNewStoryPlaythrough) g.startNewStoryPlaythrough();
        else if (g && g.startStory) g.startStory();
      });
    }
    if (el.btnMenu) {
      el.btnMenu.addEventListener('click', function () {
        var g = boundGame || G.Game;
        hideEnding();
        if (g && g.toMenu) g.toMenu();
      });
    }
    if (el.screen) {
      el.screen.addEventListener('keydown', function (event) {
        if (!endingOpen || galleryOpen) return;
        event.stopPropagation();
        if (event.key === 'Tab') {
          var controls = visibleFocusables(el.screen);
          if (!controls.length) return;
          var idx = controls.indexOf(document.activeElement);
          if (event.shiftKey && idx <= 0) {
            event.preventDefault(); controls[controls.length - 1].focus();
          } else if (!event.shiftKey && (idx < 0 || idx === controls.length - 1)) {
            event.preventDefault(); controls[0].focus();
          }
        }
      });
    }

    if (el.galleryClose) {
      el.galleryClose.addEventListener('click', function () { closeGallery(); });
    }
    if (el.galleryTabs) {
      el.galleryTabs.addEventListener('click', function (event) {
        var btn = event.target && event.target.closest ? event.target.closest('button[data-filter]') : null;
        if (!btn) return;
        galleryFilter = btn.getAttribute('data-filter') || 'all';
        renderGallery();
        var activeTab = el.galleryTabs.querySelector('button[data-filter="' + cssEscape(galleryFilter) + '"]');
        if (activeTab) activeTab.focus({ preventScroll: true });
      });
    }
    if (el.galleryList) {
      el.galleryList.addEventListener('click', function (event) {
        var card = event.target && event.target.closest ? event.target.closest('button[data-ending-id]') : null;
        if (!card) return;
        gallerySelectedId = card.getAttribute('data-ending-id');
        renderGallery();
        var activeCard = el.galleryList.querySelector('button[data-ending-id="' + cssEscape(gallerySelectedId) + '"]');
        if (activeCard) activeCard.focus({ preventScroll: true });
      });
    }
    if (el.gallery) {
      el.gallery.addEventListener('click', function (event) {
        if (event.target === el.gallery) closeGallery();
      });
      el.gallery.addEventListener('keydown', function (event) {
        if (!galleryOpen) return;
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          if (!event.repeat) closeGallery();
          return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          var items = filteredDefs();
          if (!items.length) return;
          event.preventDefault();
          var cur = -1;
          for (var i = 0; i < items.length; i++) {
            if (items[i].id === gallerySelectedId) { cur = i; break; }
          }
          var step = event.key === 'ArrowUp' ? -1 : 1;
          var next = cur < 0 ? 0 : (cur + step + items.length) % items.length;
          gallerySelectedId = items[next].id;
          renderGallery();
          var activeBtn = el.galleryList && el.galleryList.querySelector('button[data-ending-id="' + cssEscape(gallerySelectedId) + '"]');
          if (activeBtn) activeBtn.focus({ preventScroll: true });
          return;
        }
        if (event.key === 'Tab') {
          var controls = visibleFocusables(el.gallery);
          if (!controls.length) return;
          var idx = controls.indexOf(document.activeElement);
          if (event.shiftKey && idx <= 0) {
            event.preventDefault(); controls[controls.length - 1].focus();
          } else if (!event.shiftKey && (idx < 0 || idx === controls.length - 1)) {
            event.preventDefault(); controls[0].focus();
          }
        }
      });
    }
  }

  function cssEscape(str) {
    return String(str).replace(/["\\]/g, '\\$&');
  }

  function clearChildren(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function renderParagraphs(container, paragraphs, fallbackText) {
    if (!container) return;
    clearChildren(container);
    var doc = window.document;
    if (!paragraphs || !paragraphs.length) {
      var empty = doc.createElement('p');
      empty.className = 'ending-epilogue-placeholder';
      empty.textContent = fallbackText || '（暂未填写结局正文，可在 js/endings-data.js 中补充。）';
      container.appendChild(empty);
      return;
    }
    for (var i = 0; i < paragraphs.length; i++) {
      var p = doc.createElement('p');
      p.textContent = paragraphs[i];
      container.appendChild(p);
    }
  }

  function renderChoiceList(container, section, choices) {
    if (!container) return;
    clearChildren(container);
    if (!choices || !choices.length) {
      if (section) section.classList.add('hidden');
      return;
    }
    if (section) section.classList.remove('hidden');
    var doc = window.document;
    for (var i = 0; i < choices.length; i++) {
      var li = doc.createElement('li');
      li.className = 'ending-choice-item';
      if (choices[i].tone) li.setAttribute('data-tone', choices[i].tone);
      var label = doc.createElement('span');
      label.className = 'ending-choice-label';
      label.textContent = choices[i].label;
      li.appendChild(label);
      if (choices[i].tag) {
        var badge = doc.createElement('span');
        badge.className = 'ending-choice-tag';
        badge.textContent = choices[i].tag;
        li.appendChild(badge);
      }
      container.appendChild(li);
    }
  }

  /* ============================================================
     多结局结算画面
     ============================================================ */
  function renderEndingScreen(result, choices) {
    var d = ensureDom();
    if (!d.screen) return;
    var ending = result.ending;
    var cat = CATEGORIES[ending.category] || CATEGORIES.normal;
    if (d.panel) d.panel.setAttribute('data-category', cat.id);
    if (d.code) d.code.textContent = ending.code || 'END';
    if (d.category) {
      d.category.textContent = cat.label;
      d.category.setAttribute('data-category', cat.id);
    }
    if (d.badgeNew) {
      d.badgeNew.textContent = result.isNew ? '★ 新结局解锁' : ('已达成 ' + result.record.count + ' 次');
      d.badgeNew.classList.toggle('is-new', result.isNew);
    }
    if (d.title) d.title.textContent = ending.title;
    if (d.subtitle) {
      d.subtitle.textContent = ending.subtitle || '';
      d.subtitle.classList.toggle('hidden', !ending.subtitle);
    }
    renderParagraphs(d.epilogue, ending.epilogue);
    renderChoiceList(d.choicesList, d.choicesSection, choices);

    var p = progress();
    if (d.progress) d.progress.textContent = '结局收集 ' + p.unlocked + ' / ' + p.total + '（' + p.percent + '%）';
  }

  function trigger(idOrSpec, game, opts) {
    opts = opts || {};
    var g = game || boundGame || G.Game;
    var spec = typeof idOrSpec === 'string' ? { id: idOrSpec } : (idOrSpec || {});
    var id = spec.id || spec.ending || '';
    if (!id) { fail('trigger 缺少结局 id。'); return null; }

    var choices = Array.isArray(opts.choices)
      ? opts.choices
      : (G.Story && G.Story.choices ? G.Story.choices() : []);

    var result = unlock(id, {
      title: spec.title,
      subtitle: spec.subtitle,
      epilogue: spec.epilogue,
      category: spec.category,
      choices: choices
    });
    if (!result) return null;

    activeEnding = { result: result, choices: normalizeChoices(choices) };
    endingOpen = true;

    if (g) {
      if (g.state !== 'ending') g.state = 'ending';
      // 结局达成后清空本周目自动续玩快照，下次从主菜单进入可开启新周目，
      // 跨周目结局图鉴 save.endings 保留并立即落盘。
      g._activeSession = false;
      if (g.save) {
        if (g.save.sessions) g.save.sessions.story = null;
        if (g.save.resumeSlot === 'story') g.save.resumeSlot = null;
        flush(g.save);
        if (G.Save && G.Save.write) G.Save.write(g.save);
      }
      if (g.syncStoryButton) g.syncStoryButton();
      if (g.syncStoryProgress) g.syncStoryProgress();
      if (g.syncEndingsProgress) g.syncEndingsProgress();
      if (G.Inventory && G.Inventory.isOpen && G.Inventory.isOpen()) G.Inventory.close(g);
      if (G.QuestUI && G.QuestUI.close) G.QuestUI.close();
      if (G.ItemChoice && G.ItemChoice.dismiss) G.ItemChoice.dismiss();
      if (G.SceneTitle && G.SceneTitle.clear) G.SceneTitle.clear();
      if (G.Input && G.Input.clear) G.Input.clear();
    }

    var d = ensureDom();
    if (d.screen) {
      var hud = $('hud');
      if (hud) hud.classList.add('hidden');
      var over = $('over');
      if (over) over.classList.add('hidden');
      var pause = $('pause');
      if (pause) { pause.classList.add('hidden'); pause.inert = true; pause.setAttribute('aria-hidden', 'true'); }
      renderEndingScreen(result, activeEnding.choices);
      d.screen.inert = false;
      d.screen.setAttribute('aria-hidden', 'false');
      d.screen.classList.remove('hidden');
      if (d.btnGallery) d.btnGallery.focus({ preventScroll: true });
    }

    if (G.Audio && G.Audio.play) {
      try { G.Audio.play(result.ending.category === 'bad' ? 'hurt' : 'portal'); } catch (err) { /* ignore */ }
    }
    return result;
  }

  function hideEnding() {
    endingOpen = false;
    activeEnding = null;
    var d = ensureDom();
    if (d.screen) {
      if (document.activeElement && d.screen.contains(document.activeElement)) document.activeElement.blur();
      d.screen.inert = true;
      d.screen.setAttribute('aria-hidden', 'true');
      d.screen.classList.add('hidden');
    }
  }

  /* ============================================================
     跨周目结局图鉴
     ============================================================ */
  function filteredDefs() {
    var all = sortedDefs();
    if (galleryFilter === 'all') return all;
    if (galleryFilter === 'unlocked') {
      return all.filter(function (item) { return !!unlocked[item.id]; });
    }
    return all.filter(function (item) {
      if (item.secret && !unlocked[item.id]) return galleryFilter === 'hidden';
      return item.category === galleryFilter;
    });
  }

  function renderGalleryTabs(prog) {
    var d = ensureDom();
    if (!d.galleryTabs) return;
    clearChildren(d.galleryTabs);
    var doc = window.document;
    var tabSpecs = [
      { id: 'all', label: '全部', count: prog.total },
      { id: 'unlocked', label: '已解锁', count: prog.unlocked }
    ];
    CATEGORY_ORDER.forEach(function (cat) {
      if (prog.byCategory[cat].total > 0) {
        tabSpecs.push({ id: cat, label: CATEGORIES[cat].label, count: prog.byCategory[cat].total });
      }
    });
    tabSpecs.forEach(function (spec) {
      var btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'gallery-tab' + (galleryFilter === spec.id ? ' is-active' : '');
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(galleryFilter === spec.id));
      btn.setAttribute('data-filter', spec.id);
      btn.textContent = spec.label + ' (' + spec.count + ')';
      d.galleryTabs.appendChild(btn);
    });
  }

  function renderGalleryDetail(def) {
    var d = ensureDom();
    if (!d.galleryDetail) return;
    clearChildren(d.galleryDetail);
    var doc = window.document;

    if (!def) {
      var empty = doc.createElement('div');
      empty.className = 'gallery-empty-detail';
      var h = doc.createElement('h3');
      h.textContent = galleryFilter === 'unlocked' ? '尚未解锁任何结局' : '暂无结局记录';
      var p = doc.createElement('p');
      p.textContent = galleryFilter === 'unlocked'
        ? '在探索宅邸与关键分歧中做出抉择，达成的结局会永久收录于此。'
        : '可在 js/endings-data.js 中注册结局条目。';
      empty.appendChild(h);
      empty.appendChild(p);
      d.galleryDetail.appendChild(empty);
      return;
    }

    var rec = unlocked[def.id] || null;
    var cat = CATEGORIES[def.category] || CATEGORIES.normal;

    var head = doc.createElement('div');
    head.className = 'gallery-detail-head';
    var codeEl = doc.createElement('span');
    codeEl.className = 'gallery-detail-code';
    codeEl.textContent = def.code;
    head.appendChild(codeEl);

    var catEl = doc.createElement('span');
    catEl.className = 'gallery-badge';
    catEl.setAttribute('data-category', (!rec && def.secret) ? 'hidden' : cat.id);
    catEl.textContent = (!rec && def.secret) ? '隐藏结局' : cat.label;
    head.appendChild(catEl);

    var statusEl = doc.createElement('span');
    statusEl.className = 'gallery-status' + (rec ? ' is-unlocked' : ' is-locked');
    statusEl.textContent = rec ? ('已解锁 · 第 ' + rec.count + ' 次') : '未解锁';
    head.appendChild(statusEl);
    d.galleryDetail.appendChild(head);

    var titleEl = doc.createElement('h3');
    titleEl.className = 'gallery-detail-title';
    titleEl.textContent = rec ? def.title : def.lockedTitle;
    d.galleryDetail.appendChild(titleEl);

    if (rec) {
      if (def.subtitle) {
        var sub = doc.createElement('p');
        sub.className = 'gallery-detail-sub';
        sub.textContent = def.subtitle;
        d.galleryDetail.appendChild(sub);
      }

      var body = doc.createElement('div');
      body.className = 'gallery-detail-epilogue';
      renderParagraphs(body, def.epilogue);
      d.galleryDetail.appendChild(body);

      if (rec.choices && rec.choices.length) {
        var cTitle = doc.createElement('h4');
        cTitle.className = 'gallery-section-label';
        cTitle.textContent = '达成路线关键选择';
        d.galleryDetail.appendChild(cTitle);
        var ul = doc.createElement('ul');
        ul.className = 'ending-choices-list';
        renderChoiceList(ul, null, rec.choices);
        d.galleryDetail.appendChild(ul);
      }

      var meta = doc.createElement('div');
      meta.className = 'gallery-detail-meta';
      meta.textContent = '首次解锁：' + formatDate(rec.unlockedAt) + ' · 累计达成 ' + rec.count + ' 次';
      d.galleryDetail.appendChild(meta);
    } else {
      var hintBox = doc.createElement('div');
      hintBox.className = 'gallery-hint-box';
      var hintLabel = doc.createElement('div');
      hintLabel.className = 'gallery-section-label';
      hintLabel.textContent = '达成条件提示';
      var hintText = doc.createElement('p');
      hintText.className = 'gallery-hint-text';
      hintText.textContent = def.hint || '继续探索旧宅并收集更多线索，在关键剧情点尝试不同的分支选择。';
      hintBox.appendChild(hintLabel);
      hintBox.appendChild(hintText);
      d.galleryDetail.appendChild(hintBox);
    }
  }

  function renderGallery() {
    var d = ensureDom();
    if (!d.gallery) return;
    var prog = progress();
    if (d.galleryCount) d.galleryCount.textContent = prog.unlocked + ' / ' + prog.total;
    if (d.galleryBar) d.galleryBar.style.width = prog.percent + '%';
    if (d.galleryFoot) d.galleryFoot.textContent = '收集进度 ' + prog.unlocked + ' / ' + prog.total + '（' + prog.percent + '%）';
    renderGalleryTabs(prog);

    var items = filteredDefs();
    var selected = null;
    for (var i = 0; i < items.length; i++) {
      if (items[i].id === gallerySelectedId) { selected = items[i]; break; }
    }
    if (!selected && items.length) {
      selected = items[0];
      gallerySelectedId = selected.id;
    }

    if (d.galleryList) {
      clearChildren(d.galleryList);
      var doc = window.document;
      if (!items.length) {
        var emptyList = doc.createElement('p');
        emptyList.className = 'gallery-empty-list';
        emptyList.textContent = galleryFilter === 'unlocked' ? '当前分类下还没有已解锁的结局。' : '当前分类暂无条目。';
        d.galleryList.appendChild(emptyList);
      } else {
        items.forEach(function (item) {
          var rec = unlocked[item.id] || null;
          var cat = CATEGORIES[item.category] || CATEGORIES.normal;
          var card = doc.createElement('button');
          card.type = 'button';
          card.className = 'gallery-card' +
            (rec ? ' is-unlocked' : ' is-locked') +
            (selected && selected.id === item.id ? ' is-selected' : '');
          card.setAttribute('data-ending-id', item.id);
          card.setAttribute('aria-pressed', String(!!(selected && selected.id === item.id)));

          var top = doc.createElement('span');
          top.className = 'gallery-card-top';
          var code = doc.createElement('span');
          code.className = 'gallery-card-code';
          code.textContent = item.code;
          var badge = doc.createElement('span');
          badge.className = 'gallery-badge';
          badge.setAttribute('data-category', (!rec && item.secret) ? 'hidden' : cat.id);
          badge.textContent = (!rec && item.secret) ? '隐藏结局' : cat.label;
          top.appendChild(code);
          top.appendChild(badge);

          var title = doc.createElement('span');
          title.className = 'gallery-card-title';
          title.textContent = rec ? item.title : item.lockedTitle;

          var foot = doc.createElement('span');
          foot.className = 'gallery-card-meta';
          foot.textContent = rec ? ('已达成 ×' + rec.count) : '未解锁 · 查看提示';

          card.appendChild(top);
          card.appendChild(title);
          card.appendChild(foot);
          d.galleryList.appendChild(card);
        });
      }
    }

    renderGalleryDetail(selected);
  }

  function openGallery(game, opts) {
    opts = opts || {};
    boundGame = game || boundGame || G.Game;
    galleryOpen = true;
    galleryFilter = opts.filter || 'all';
    if (opts.selectId) gallerySelectedId = opts.selectId;
    galleryReturnFocus = opts.returnFocus || (window.document ? window.document.activeElement : null);
    galleryReturnOverlay = opts.from || (endingOpen ? 'ending' : null);

    var d = ensureDom();
    if (d.gallery) {
      if (galleryReturnOverlay === 'menu') {
        var menu = $('menu');
        if (menu) menu.inert = true;
      } else if (galleryReturnOverlay === 'settings') {
        var settings = $('settings');
        if (settings) settings.inert = true;
      } else if (galleryReturnOverlay === 'ending' && d.screen) {
        d.screen.inert = true;
      }
      renderGallery();
      d.gallery.inert = false;
      d.gallery.setAttribute('aria-hidden', 'false');
      d.gallery.classList.remove('hidden');
      if (G.Input && G.Input.clear) G.Input.clear();
      var focusTarget = (d.galleryList && d.galleryList.querySelector('.gallery-card.is-selected')) || d.galleryClose;
      if (focusTarget) focusTarget.focus({ preventScroll: true });
    }
    return true;
  }

  function closeGallery() {
    if (!galleryOpen) return false;
    galleryOpen = false;
    var d = ensureDom();
    if (d.gallery) {
      if (document.activeElement && d.gallery.contains(document.activeElement)) document.activeElement.blur();
      d.gallery.inert = true;
      d.gallery.setAttribute('aria-hidden', 'true');
      d.gallery.classList.add('hidden');
    }
    if (galleryReturnOverlay === 'menu') {
      var menu = $('menu');
      if (menu) menu.inert = false;
    } else if (galleryReturnOverlay === 'settings') {
      var settings = $('settings');
      if (settings) settings.inert = false;
    } else if (galleryReturnOverlay === 'ending' && d.screen && endingOpen) {
      d.screen.inert = false;
    }
    if (G.Input && G.Input.clear) G.Input.clear();
    if (galleryReturnFocus && galleryReturnFocus.focus) {
      try { galleryReturnFocus.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
    }
    galleryReturnFocus = null;
    galleryReturnOverlay = null;
    return true;
  }

  function syncCounters() {
    var d = ensureDom();
    var p = progress();
    var label = p.unlocked + '/' + p.total;
    if (d.menuCount) d.menuCount.textContent = label;
    if (d.settingsCount) d.settingsCount.textContent = label;
  }

  function init(game) {
    boundGame = game || G.Game;
    ensureDom();
    syncCounters();
  }

  onChange(syncCounters);

  G.Endings = {
    init: init,
    define: define,
    clear: clear,
    get: get,
    list: list,
    categories: function () { return copy(CATEGORIES); },
    lastError: function () { return lastErr; },

    load: load,
    flush: flush,
    unlock: unlock,
    isUnlocked: isUnlocked,
    record: record,
    records: records,
    progress: progress,
    resetUnlocked: resetUnlocked,
    onChange: onChange,

    trigger: trigger,
    hideEnding: hideEnding,
    openGallery: openGallery,
    closeGallery: closeGallery,
    syncCounters: syncCounters,
    isEndingOpen: function () { return endingOpen; },
    isGalleryOpen: function () { return galleryOpen; },
    isOpen: function () { return endingOpen || galleryOpen; },
    activeEnding: function () { return activeEnding ? copy(activeEnding) : null; }
  };
})(window);
