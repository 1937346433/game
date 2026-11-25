/* ============================================================
   game.js —— 编排层：状态机 / 主循环 / 楼层 / HUD
   ============================================================ */
(function (window) {
  'use strict';

  var G = window.G;
  var T = G.TILE;

  var DIFF = {
    easy:   { label: '轻松', hp: 0.78, dmg: 0.72, count: 0.8, speed: 0.92 },
    normal: { label: '标准', hp: 1.0,  dmg: 1.0,  count: 1.0, speed: 1.0 },
    hard:   { label: '残酷', hp: 1.32, dmg: 1.38, count: 1.35, speed: 1.1 }
  };

  var el = {};
  function $(id) { return document.getElementById(id); }

  var Game = {
    mode: G.PlayMode || null,
    state: 'menu',
    world: null,
    player: null,
    enemies: [],
    bullets: [],
    pickups: [],
    floor: 1,
    elapsed: 0,
    stats: null,
    time: 0,
    save: null,
    seedBase: 0,
    lastTs: 0,
    canvas: null,
    ctx: null,
    dpr: 1,
    scale: 1,             // 960x540 坐标系 → 真实画布的折算系数（见 resize）
    input: G.Input,
    portalReady: false,
    currentMap: null,     // 当前手工地图的 id（程序化地牢时是 null）
    sceneStates: Object.create(null), // 本局各手工场景的独立实例，离开时暂停。
    _activeSession: false,
    _saveSuppressed: false,
    _autosaveElapsed: 0,
    _saveFailed: false,
    _storyScope: 'story',
    doorTransition: null,
    deathMap: null,       // 死在哪张手工地图上，"再来一局"回到这里
    _hudMapMode: undefined  // HUD 当前是"剧情口径"还是"地牢口径"，见 syncHudMode
  };

  function freshStats() {
    return { kills: 0, coins: 0, dealt: 0, taken: 0 };
  }

  /* ---------------- 初始化 ---------------- */
  Game.init = function () {
    el = {
      canvas: $('stage'),
      hud: $('hud'),
      floorText: $('floor-text'),
      coinText: $('coin-text'),
      killText: $('kill-text'),
      timeText: $('time-text'),
      // 手工地图专用的那一枚：显示地名，替代地牢那排统计
      mapChip: $('map-chip'),
      mapText: $('map-text'),
      endlessChip: $('endless-chip'),
      runChips: document.querySelectorAll('.chip-run'),
      toast: $('toast'),
      toastText: $('toast-text'),
      lootPopup: $('loot-popup'),
      lootIcon: $('loot-popup-icon'),
      lootName: $('loot-popup-name'),
      lootDesc: $('loot-popup-desc'),
      lootType: $('loot-popup-type'),
      menu: $('menu'),
      pause: $('pause'),
      over: $('over'),
      settings: $('settings'),
      overBest: $('over-best'),
      volRange: $('vol-range'),
      volVal: $('vol-val'),
      diffGroup: $('diff-group'),
      setStory: $('set-story'),
      btnStory: $('btn-story')
    };

    this.canvas = el.canvas;
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    if (G.StaminaRing) G.StaminaRing.init($('stamina-ring'), $('stamina-fill'));
    if (G.HealthBar) G.HealthBar.init($('hp-bar'), $('hp-fill'));
    if (G.SceneTitle) G.SceneTitle.init();
    if (G.ItemStatus) G.ItemStatus.init($('item-status'));
    this.save = G.Save.read();
    if (!this.save.sessions || typeof this.save.sessions !== 'object' || Array.isArray(this.save.sessions)) {
      this.save.sessions = { story: null, endless: null };
    }

    // 剧情层接管存档：变量、一次性事件与地点交互记录随存档走，跨局保留
    if (G.Story) {
      G.Story.load(this.save);
      G.Story.onChange(function () {
        /* 变量一变，手工地图上的"条件障碍"可能就换态了（钥匙到手 → 门开）。
           重建障碍表比每帧重新求值便宜得多：flag 的变化频率是人类按键级的。 */
        if (Game.world && Game.world.props && G.Map) G.Map.refreshBlocks(Game.world);
        if (G.Quests) G.Quests.sync(Game);
        if (Game.save) Game.persist();
      });
    }
    // 跨周目结局图鉴：独立于单周目剧情进度，重置剧情时保留
    if (G.Endings) {
      G.Endings.load(this.save);
      G.Endings.init(this);
    }

    G.Input.init();
    this.resize();
    window.addEventListener('resize', this.resize.bind(this));

    this.syncStoryProgress();
    this.syncStoryButton();
    this.syncEndingsProgress();

    el.volRange.value = Math.round(this.save.volume * 100);
    el.volVal.textContent = Math.round(this.save.volume * 100) + '%';
    G.Audio.setVolume(this.save.volume);
    this.syncDiffButtons();

    this.bindUI();
    if (G.Inventory) G.Inventory.init(this);
    if (G.ItemChoice) G.ItemChoice.init(this);
    if (G.QuestUI) G.QuestUI.init(this);
    if (this.mode) this.mode.init(this);
    else if (!(G.EditorRuntime && G.EditorRuntime.isPreview)) {
      this.bindPersistence();
      // 已发布地图在后续 DOMContentLoaded 回调中注册，等注册完成再恢复。
      setTimeout(function () {
        if (Game.state !== 'menu' || Game._activeSession) return;
        if (G.EditorRuntime && G.EditorRuntime.canResume && !G.EditorRuntime.canResume()) return;
        var slot = Game.save.resumeSlot;
        if ((slot === 'story' || slot === 'endless') && Game.save.sessions[slot]) Game.continueSession(slot, false);
      }, 0);
    }
    this.lastTs = performance.now();
    requestAnimationFrame(this.frame.bind(this));
  };

  /* canvas 的后备缓冲直接开到元素的真实像素尺寸，而不是固定的 960x540。
     旧做法是后备缓冲恒为 960 宽、再由 CSS 拉满元素 —— 于是每帧都要过两次
     重采样：内部缓冲→960（最近邻，可控）和 960→元素宽度（浏览器自己决定，默认
     双线性）。第二次就是"画面发虚"的元凶；只加 image-rendering: pixelated
     能把它从模糊换成"块宽差 1px"，但仍然是我们说了不算的一步。
     把后备缓冲对齐元素之后只剩一次重采样，而且完全捏在自己手里。
     叠加层照旧按 960x540 的坐标系写（G.VIEW_W/H 不变），靠 scale 折算过去。 */
  Game.resize = function () {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = this.canvas.clientWidth || G.VIEW_W;
    this.dpr = dpr;
    this.scale = w / G.VIEW_W;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round((this.canvas.clientHeight || G.VIEW_H) * dpr);
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    if (this.ctx) this.ctx.imageSmoothingEnabled = false;
  };

  /* 所有画布的绘制都走这个变换：dpr 之外再乘 scale，
     让按 960x540 写的坐标铺满真实画布。 */
  Game.layerTransform = function (ctx) {
    var s = this.dpr * (this.scale || 1);
    ctx.setTransform(s, 0, 0, s, 0, 0);
  };

  Game.bindUI = function () {
    var self = this;

    $('btn-story').addEventListener('click', function () { self.startStory(); });
    $('btn-start').addEventListener('click', function () { self.startRun(); });
    $('btn-settings').addEventListener('click', function () { self.openSettings(); });
    var btnEndings = $('btn-endings');
    if (btnEndings) btnEndings.addEventListener('click', function () {
      if (G.Endings) G.Endings.openGallery(self, { from: 'menu', returnFocus: btnEndings });
    });
    $('btn-settings-close').addEventListener('click', function () { self.closeSettings(); });
    el.settings.addEventListener('keydown', function (event) {
      // 保留滑块的方向键和按钮的原生确认行为，避免按键传到游戏输入层。
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!event.repeat) self.closeSettings();
      } else if (event.key === 'Tab') {
        var controls = Array.prototype.filter.call(el.settings.querySelectorAll('input, button'), function (control) {
          return !control.disabled && control.getClientRects().length;
        });
        var index = controls.indexOf(document.activeElement);
        if (!controls.length) return;
        if (event.shiftKey && index <= 0) {
          event.preventDefault(); controls[controls.length - 1].focus();
        } else if (!event.shiftKey && (index < 0 || index === controls.length - 1)) {
          event.preventDefault(); controls[0].focus();
        }
      }
    });
    $('btn-resume').addEventListener('click', function () { self.resume(); });
    $('btn-restart-layer').addEventListener('click', function () { self.restartLayer(); self.resume(); });
    $('btn-to-menu').addEventListener('click', function () { self.toMenu(); });
    el.pause.addEventListener('keydown', function (event) {
      if (self.state !== 'paused') return;
      var buttons = Array.prototype.filter.call(el.pause.querySelectorAll('button'), function (button) {
        return !button.disabled && button.getClientRects().length;
      });
      var index = buttons.indexOf(document.activeElement);
      if (event.key === 'Escape' || event.code === 'KeyP') {
        event.preventDefault(); event.stopPropagation();
        if (!event.repeat) self.resume();
      } else if (event.key === 'Tab' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault(); event.stopPropagation();
        if (!buttons.length) return;
        var step = event.key === 'ArrowUp' || (event.key === 'Tab' && event.shiftKey) ? -1 : 1;
        var next = index < 0 ? (step < 0 ? buttons.length - 1 : 0) : (index + step + buttons.length) % buttons.length;
        buttons[next].focus();
      } else if ((event.key === 'Enter' || event.code === 'Space') && index >= 0) {
        // 世界输入把空格当作攻击；菜单自行确认，避免恢复后顺带出刀。
        event.preventDefault(); event.stopPropagation();
        if (!event.repeat) buttons[index].click();
      }
    });
    /* "再来一局"要回到玩家刚刚所在的那张图：在剧情里死掉又被丢进随机地牢，
       是很难理解的一次跳转。 */
    $('btn-again').addEventListener('click', function () {
      if (self.deathMap && G.Map && G.Map.has(self.deathMap)) self.startStory(self.deathMap);
      else self.startRun(true);
    });
    $('btn-over-menu').addEventListener('click', function () { self.toMenu(); });
    $('btn-reset-story').addEventListener('click', function () {
      self._saveSuppressed = true;
      if (self.save.sessions) {
        self.save.sessions.story = null;
      }
      if (self.save.resumeSlot === 'story') self.save.resumeSlot = null;
      self._activeSession = false;
      self._storyScope = 'story';
      if (G.Story.suspendRuntime) G.Story.suspendRuntime();
      G.Story.reset();
      self._saveSuppressed = false;
      self.persist();
      self.syncStoryProgress();
      self.syncStoryButton();
      self.toast('剧情进度已重置');
    });
    var resetEndless = $('btn-reset-endless');
    if (resetEndless) resetEndless.addEventListener('click', function () {
      self.save.sessions.endless = null;
      if (self.save.resumeSlot === 'endless') self.save.resumeSlot = null;
      self.persist(); self.syncStoryButton();
      self.toast('无尽续玩记录已重置，下次将从第 1 层开始。');
    });
    var btnSettingsEndings = $('btn-settings-endings');
    if (btnSettingsEndings) btnSettingsEndings.addEventListener('click', function () {
      if (G.Endings) G.Endings.openGallery(self, { from: 'settings', returnFocus: btnSettingsEndings });
    });
    var btnResetEndings = $('btn-reset-endings');
    if (btnResetEndings) btnResetEndings.addEventListener('click', function () {
      if (!G.Endings) return;
      G.Endings.resetUnlocked(self.save);
      G.Save.write(self.save);
      self.syncEndingsProgress();
      self.toast('结局图鉴已清空');
    });

    el.volRange.addEventListener('input', function () {
      var v = Number(this.value) / 100;
      el.volVal.textContent = Math.round(v * 100) + '%';
      G.Audio.setVolume(v);
      self.save.volume = v;
      G.Save.write(self.save);
    });

    el.diffGroup.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('button[data-diff]') : null;
      if (!btn) return;
      self.save.difficulty = btn.getAttribute('data-diff');
      G.Save.write(self.save);
      self.syncDiffButtons();
      self.toast('难度：' + DIFF[self.save.difficulty].label);
    });
  };

  Game.syncDiffButtons = function () {
    var btns = el.diffGroup.querySelectorAll('button[data-diff]');
    for (var i = 0; i < btns.length; i++) {
      var selected = btns[i].getAttribute('data-diff') === this.save.difficulty;
      btns[i].classList.toggle('active', selected);
      btns[i].setAttribute('aria-pressed', String(selected));
    }
  };

  /* 运行期错误落点：index.html 里的 #errlog 已经是既有的错误可视化面板 */
  function showRuntimeError(msg) {
    if (window.console && window.console.warn) window.console.warn('[game] ' + msg);
    var box = $('errlog');
    if (!box) return;
    box.hidden = false;
    box.textContent = String(msg).slice(0, 600);
  }

  /* ---------------- 自动存档与续玩 ---------------- */
  Game.persist = function () {
    if (this._saveSuppressed || !this.save) return true;
    if (this.mode) return this.mode.persist();
    if (G.EditorRuntime && G.EditorRuntime.isPreview) return true;
    var ok = false;
    try {
      if (this._activeSession && G.SessionSave && G.SessionSave.states.includes(this.state)) {
        var snapshot = G.SessionSave.capture(this);
        if (!snapshot) throw new Error('无法生成完整的游玩快照');
        this.save.sessions[snapshot.kind] = snapshot;
        this.save.resumeSlot = snapshot.kind;
      }
      // 无尽回廊在自己的快照中保存事件，不覆盖章节的持久进度。
      if (G.Story && this._storyScope !== 'endless') G.Story.flush(this.save);
      if (G.Endings) G.Endings.flush(this.save);
      ok = G.Save.write(this.save);
    } catch (error) {
      if (window.console) window.console.warn('[save]', error);
    }
    this._autosaveElapsed = 0;
    if (!ok && !this._saveFailed) this.toast('自动存档未成功，请检查浏览器存储空间；本次进度仍保留在内存中。');
    this._saveFailed = !ok;
    return ok;
  };

  Game.bindPersistence = function () {
    function saveOnLeave() { Game.persist(); G.Input.clear(); }
    function unlockAudio() { G.Audio.unlock(); }
    window.addEventListener('keydown', unlockAudio, { capture: true, once: true });
    window.addEventListener('pointerdown', unlockAudio, { capture: true, once: true });
    window.addEventListener('pagehide', saveOnLeave);
    window.addEventListener('beforeunload', saveOnLeave);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) saveOnLeave();
      else { G.Input.clear(); Game.lastTs = performance.now(); }
    });
    window.addEventListener('pageshow', function () { G.Input.clear(); Game.lastTs = performance.now(); });
  };

  Game.tickAutosave = function (dt) {
    if (!this._activeSession || this.mode || this._saveSuppressed || document.hidden ||
        !G.SessionSave || !G.SessionSave.states.includes(this.state) || G.EditorRuntime && G.EditorRuntime.isPreview) return;
    this._autosaveElapsed += dt;
    if (this._autosaveElapsed >= 2) this.persist();
  };

  Game.continueSession = function (slot, unlockAudio) {
    if (this._activeSession) this.persist();
    var snapshot = this.save.sessions && this.save.sessions[slot];
    if (!snapshot || !G.SessionSave || this.mode || G.EditorRuntime && G.EditorRuntime.isPreview) return false;
    var prepared;
    try {
      if (snapshot.kind !== slot) throw new Error('存档玩法不匹配，原存档已保留。');
      prepared = G.SessionSave.prepare(snapshot);
    }
    catch (error) { this.toast('无法继续：' + error.message); return false; }
    this._saveSuppressed = true;
    try {
      if (G.Inventory && G.Inventory.isOpen()) G.Inventory.close(this);
      if (G.ItemChoice) G.ItemChoice.dismiss();
      G.Story.suspendRuntime();
      G.Story.load({ story: prepared.snapshot.story });
      this._storyScope = slot;
      G.FX.reset();
      if (G.Breakables) G.Breakables.reset();
      var s = prepared.snapshot, current = prepared.current;
      Object.keys(prepared.scenes).forEach(function (id) { G.Map.refreshBlocks(prepared.scenes[id].world); });
      G.Map.refreshBlocks(current.world);
      // 正常读档直接恢复浮点坐标，不再使用门前落点或出生点寻找逻辑。
      var p = prepared.player, resolved = current.world.resolveCircle(p.x, p.y, p.r);
      if (Math.hypot(resolved.x - p.x, resolved.y - p.y) > .1) {
        throw new Error('保存位置与当前碰撞不兼容，原存档已保留。');
      }
      this.sceneStates = prepared.scenes;
      this.world = current.world; this._sceneWorld = this.world.handmade ? this.world : null;
      this.currentMap = s.currentMap; this.floor = this.world.floor; this.player = p;
      this.enemies = current.enemies; this.bullets = current.bullets; this.pickups = current.pickups;
      this.stats = s.stats; this.seedBase = s.seedBase; this.elapsed = s.elapsed; this.time = s.time;
      if (G.Quests && G.Quests.seedHistory) G.Quests.seedHistory('kill', '*', this.stats.kills);
      this.layerStartHp = s.restart.hp; this.layerStartMovement = s.restart.movement;
      this.layerStartAt = s.restart.at; this.layerStartFace = s.restart.face;
      this.carryHp = undefined; this.deathMap = null; this.doorTransition = null;
      this.portalReady = this.world.gate === false || !this.enemies.some(function (enemy) { return enemy.alive; });
      if (G.Breakables) G.Breakables.enter(this, current.breakables);
      if (G.Blood) G.Blood.restore(this, current.blood);
      if (G.PlayerRig) G.PlayerRig.reset();
      if (G.Cape) G.Cape.reset();
      if (G.Render3D && G.Render3D.coverFade) G.Render3D.coverFade.reset();
      if (G.Portrait && G.Portrait.setScene) G.Portrait.setScene(this.currentMap);
      if (G.SceneTitle) G.SceneTitle.clear();
      this.hideItemGet();
      G.Camera.shake = 0; G.Camera.snapTo(p.x, p.y, this.world); G.Input.clear();
      el.menu.classList.add('hidden'); el.over.classList.add('hidden'); hidePause(); el.hud.classList.remove('hidden');
      this.state = 'playing';
      G.Story.restoreRuntime(s.runtime, this);
      if (G.Fireflies) G.Fireflies.restore(this, s.effects.fireflies);
      if (G.BottledFlame) G.BottledFlame.restore(this, s.effects.flame);
      if (s.state === 'paused' && unlockAudio === false && this.state === 'playing') this.pause();
      else if (s.state === 'inventory' && this.state === 'playing' && G.Inventory) G.Inventory.open(this);
      else if (s.state === 'quests' && this.state === 'playing' && G.QuestUI) G.QuestUI.open(this);
      else if (s.state === 'item-choice' && this.state === 'playing' && s.itemChoice) G.ItemChoice.restore(this, s.itemChoice);
      if (G.EditorRuntime) G.EditorRuntime.onMapLoaded(this.currentMap);
      this._activeSession = true; this.save.resumeSlot = slot; this._autosaveElapsed = 0;
      this.syncStoryProgress(); this.syncStoryButton(); this.updateHud();
      if (G.ItemStatus) G.ItemStatus.render(this);
      this.lastTs = performance.now();
      if (unlockAudio !== false) G.Audio.unlock();
      this.toast('已恢复上次进度 · ' + (this.world.mapName || '第 ' + this.floor + ' 层'));
      return true;
    } catch (error) {
      this._activeSession = false;
      G.Story.suspendRuntime();
      G.Story.load(this.save);
      this._storyScope = 'story';
      this.toMenu();
      this.toast('无法恢复进度：' + error.message);
      return false;
    } finally { this._saveSuppressed = false; }
  };

  Game.syncStoryProgress = function () {
    if (!G.Story) return;
    var p = G.Story.progress();
    var text = p.done + '/' + p.total;
    if (el.setStory) el.setStory.textContent = text;
  };

  Game.syncEndingsProgress = function () {
    if (G.Endings && G.Endings.syncCounters) G.Endings.syncCounters();
  };

  /* 主菜单的主按钮指向哪里，由"有没有剧本地图"决定。
     第一章的地图没定义时不能留一个按下去没反应的按钮。 */
  Game.syncStoryButton = function () {
    if (!el.btnStory || this.mode) return;
    var entry = G.Map ? G.Map.entry() : null;
    var def = entry && G.Map.get(entry);
    var storySave = this.save.sessions && this.save.sessions.story;
    el.btnStory.textContent = storySave ? '继续上次探索' : def ? (def.label || def.name || entry) : '开始探索';
    el.btnStory.setAttribute('data-entry', entry || '');
    var endless = $('btn-start');
    if (endless && !this.mode) endless.textContent = this.save.sessions && this.save.sessions.endless ? '继续无尽回廊' : '无尽回廊';
  };

  /* ---------------- 提示 ---------------- */
  var toastTimer = 0;
  Game.toast = function (msg) {
    if (!el.toast) return;
    (el.toastText || el.toast).textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('show'); }, 1800);
  };

  /* 道具获得弹窗：只是 HUD 上的一层通知，不改 state、不吃输入、不暂停世界。
     连续获得时排队展示，避免后一条把前一条的图标和名字直接覆盖掉。 */
  var lootQueue = [];
  var lootTimer = 0;
  var lootVisible = false;

  function presentLoot(item) {
    if (!el.lootPopup) return;
    lootVisible = true;
    if (el.lootIcon) {
      el.lootIcon.textContent = '';
      var sprite = G.Inventory && G.Inventory.icon && G.Inventory.icon(item.icon);
      if (sprite) el.lootIcon.appendChild(sprite);
    }
    if (el.lootName) el.lootName.textContent = item.name || '未知物品';
    if (el.lootDesc) el.lootDesc.textContent = item.description || '';
    if (el.lootType) el.lootType.textContent = item.type || '物品';
    el.lootPopup.classList.add('show');
    lootTimer = setTimeout(hideLoot, 2600);
  }

  function hideLoot(immediate) {
    clearTimeout(lootTimer);
    lootTimer = 0;
    if (!el.lootPopup) { lootVisible = false; lootQueue.length = 0; return; }
    if (immediate) {
      lootQueue.length = 0;
      lootVisible = false;
      el.lootPopup.classList.remove('show');
      return;
    }
    if (!lootVisible) return;
    lootVisible = false;
    el.lootPopup.classList.remove('show');
    lootTimer = setTimeout(function () {
      lootTimer = 0;
      if (lootQueue.length) presentLoot(lootQueue.shift());
    }, 280);
  }

  Game.showItemGet = function (item) {
    if (!item || !el.lootPopup) return;
    // 淡出间隔也占用通知通道，防止旧回调覆盖刚获得的下一件道具。
    if (lootVisible || lootTimer || lootQueue.length) lootQueue.push(item);
    else presentLoot(item);
  };

  Game.hideItemGet = function () { hideLoot(true); };

  /* ---------------- 流程 ---------------- */
  Game.startRun = function (forceNew) {
    if (this.mode) { this.mode.exit(); return; }
    if (!forceNew && this.save.sessions && this.save.sessions.endless) { this.continueSession('endless'); return; }
    if (this._activeSession) this.persist();
    this._activeSession = false;
    this._storyScope = 'endless';
    if (G.Story && G.Story.suspendRuntime) G.Story.suspendRuntime();
    if (G.Story) G.Story.load({ story: { flags: {}, seen: {}, interactions: {} } });
    if (G.Inventory && G.Inventory.isOpen()) G.Inventory.close(this);
    Game.hideItemGet();
    G.Audio.unlock();
    G.Audio.play('start');
    this.seedBase = (Date.now() % 100000) >>> 0;
    this.floor = 1;
    this.elapsed = 0;
    this.carryHp = undefined;
    this.stats = freshStats();
    this.clearSceneStates();
    if (G.Breakables) G.Breakables.reset();
    this.bullets = [];
    this.pickups = [];
    G.FX.reset();
    this.save.runs = (this.save.runs || 0) + 1;

    this.loadFloor(1);

    el.menu.classList.add('hidden');
    el.over.classList.add('hidden');
    hidePause();
    el.hud.classList.remove('hidden');
    this.state = 'playing';
    this._activeSession = true;
    this.persist();
    this.syncStoryButton();
    this.toast('第 1 层 · 清空敌人后进入传送门');
  };

  // hpOverride：本层起始血量。跨层由 nextFloor 传入，重开本层沿用进入时的血量。
  Game.loadFloor = function (floor, hpOverride, movement) {
    if (G.ItemChoice) G.ItemChoice.dismiss();
    this.rememberScene();
    this._sceneWorld = null;
    this.doorTransition = null;
    this.floor = floor;
    var seed = (this.seedBase + floor * 7919) >>> 0;

    this.world = G.World.generate(seed, floor);
    if (G.Breakables) G.Breakables.enter(this);
    this.currentMap = null;
    if (G.Portrait && G.Portrait.setScene) G.Portrait.setScene(null);
    this.player = G.createPlayer(this.world.spawn.x, this.world.spawn.y);
    G.Movement.restore(this.player, movement);

    var startHp = hpOverride;
    if (startHp === undefined && this.carryHp !== undefined) startHp = this.carryHp;

    this.enemies = [];
    this.bullets = [];
    this.pickups = [];
    this.spawnEnemies(floor);
    this.portalReady = false;
    G.Camera.snapTo(this.player.x, this.player.y, this.world);

    // 排队本层的 auto 事件。这里不直接触发：loadFloor 被 startRun / nextFloor 调用时
    // state 还没切回 playing，此刻开跑会被随后的 state 赋值顶掉。见 story.js 的 queueAuto。
    if (G.Story) G.Story.queueAuto(this);

    // 轻松难度略微提高玩家容错上限（不改数值流派，只调血条）
    var d = DIFF[this.save.difficulty] || DIFF.normal;
    this.player.maxHp = Math.round(100 + (d.hp < 1 ? 20 : 0));

    if (startHp !== undefined) {
      this.player.hp = G.clamp(Math.round(startHp), 1, this.player.maxHp);
    }

    // 记录本层起始血量，供"重开本层"精确还原
    this.layerStartHp = this.player.hp;
    this.layerStartMovement = G.Movement.capture(this.player);
    this.layerStartAt = null;
    this.layerStartFace = null;

    this.syncHudMode();
    this.updateHealthHud();
    this.updateStaminaHud();
    if (G.SceneTitle) G.SceneTitle.enter(this.world);
  };

  Game.spawnEnemies = function (floor) {
    var d = DIFF[this.save.difficulty] || DIFF.normal;
    var rnd = G.mulberry32((this.seedBase + floor * 104729) >>> 0);
    var rooms = this.world.rooms;

    var baseCount = 3 + Math.floor(floor * 0.9);
    var count = Math.max(2, Math.round(baseCount * d.count));

    var pool = ['slime'];
    if (floor >= 2) pool.push('crawler');
    if (floor >= 3) pool.push('crawler', 'shooter');
    if (floor >= 5) pool.push('shooter', 'slime');
    if (floor >= 7) pool.push('crawler', 'shooter');

    var placed = 0;
    var guard = 0;
    while (placed < count && guard < 400) {
      guard++;
      // 跳过出生房与传送门房，避免开局贴脸
      var ri = 1 + Math.floor(rnd() * Math.max(1, rooms.length - 1));
      var room = rooms[ri % rooms.length];
      var pos = this.world.randomFloorInRoom(room, rnd);
      if (G.dist(pos.x, pos.y, this.world.spawn.x, this.world.spawn.y) < 260) continue;

      var type = pool[Math.floor(rnd() * pool.length)];
      var e = G.createEnemy(type, floor);
      e.x = pos.x;
      e.y = pos.y;
      e.maxHp = Math.round(e.maxHp * d.hp);
      e.hp = e.maxHp;
      e.dmg = Math.round(e.dmg * d.dmg);
      e.speed *= d.speed;
      e.knockX = 0;
      e.knockY = 0;
      this.enemies.push(e);
      placed++;
    }
  };

  /* ============================================================
     手工地图（map.js）
     与 loadFloor 的关系：loadFloor 生成一张随机地牢，loadMap 装一张画好的图。
     装完之后，world 的接口完全一致，所以下面的敌人生成 / 传送门 / 渲染
     都不需要分两套代码 —— 真正不同的只有"这张图从哪来"。
     ============================================================ */

  Game.clearSceneStates = function () {
    if (G.SceneTitle) G.SceneTitle.clear();
    this.sceneStates = Object.create(null);
    this._sceneWorld = null;
    this.doorTransition = null;
  };

  Game.rememberScene = function () {
    var w = this.world;
    if (this.mode || !w || !w.handmade || this._sceneWorld !== w) return;
    this.sceneStates[w.mapId] = {
      world: w, enemies: this.enemies, bullets: this.bullets, pickups: this.pickups,
      blood: G.Blood && G.Blood.capture(this),
      breakables: G.Breakables && G.Breakables.capture(this)
    };
  };

  // 优先使用门前锚点。被家具或返回时的敌人占住时，只在同侧附近找落点。
  function mapArrival(w, target, enemies, bullets, face) {
    var r = 11, origin = w.resolveCircle(target.x, target.y, r);
    function reachable(x, y) {
      var count = Math.ceil(Math.hypot(x - origin.x, y - origin.y) / 4);
      for (var i = 1; i <= count; i++) {
        var sx = origin.x + (x - origin.x) * i / count, sy = origin.y + (y - origin.y) * i / count;
        var at = w.resolveCircle(sx, sy, r);
        if (Math.hypot(at.x - sx, at.y - sy) > .05) return false;
      }
      return true;
    }
    function clear(x, y) {
      if (w.isSolidAt(x, y) || w.blocksIn(x, y)) return false;
      var resolved = w.resolveCircle(x, y, r);
      if (Math.hypot(resolved.x - x, resolved.y - y) > .05) return false;
      for (var i = 0; i < enemies.length; i++) {
        var e = enemies[i];
        if (e.alive && Math.hypot(e.x - x, e.y - y) < r + e.r + 10) return false;
      }
      for (var j = 0; j < bullets.length; j++) {
        var b = bullets[j];
        if (b.life > 0 && Math.hypot(b.x - x, b.y - y) < r + b.r + 10) return false;
      }
      return true;
    }
    if (clear(origin.x, origin.y)) return origin;
    var angle = face ? Math.atan2(face[1], face[0]) : Math.PI / 2;
    for (var distance = 8; distance <= T * 3; distance += 8) {
      for (var step = 0; step < 9; step++) {
        var offset = Math.ceil(step / 2) * (step % 2 ? 1 : -1);
        var a = angle + offset * Math.PI / 8;
        var x = origin.x + Math.cos(a) * distance, y = origin.y + Math.sin(a) * distance;
        if (clear(x, y) && reachable(x, y)) return { x: x, y: y };
      }
    }
    return null;
  }

  function sceneDoorAt(world, anchor) {
    if (!world || !anchor || !G.Story || !G.Story.anchor) return null;
    var at = G.Story.anchor(anchor, world), props = world.props || [];
    if (!at) return null;
    for (var i = 0; i < props.length; i++) {
      var p = props[i];
      if (p.kind === 'door' && p.doorway && Math.hypot(p.x - at.x, p.y - at.y) < 1) return p;
    }
    return null;
  }

  Game.travelDoor = function (id, options) {
    if (this.doorTransition || !this.player || this.player.hp <= 0 || !['playing', 'story'].includes(this.state)) return false;
    if (!G.Map || !G.Map.has(id)) { this.toast('目的地暂时无法进入。'); return false; }
    if (G.SceneTitle) G.SceneTitle.clear();
    options = options || {};
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var sourceDoor = sceneDoorAt(this.world, options.from);
    this.doorTransition = { id: id, options: options, phase: !reduce && sourceDoor ? 'opening' : 'out',
      elapsed: 0, alpha: 0, doorProgress: 0, openingDuration: .18,
      duration: reduce ? .04 : .18, animateDoor: !reduce,
      sourceDoor: sourceDoor, arrivalDoor: null };
    if (G.Portrait && G.Portrait.refresh) G.Portrait.refresh();
    G.Input.consume('interact');
    G.Story.setPrompt('');
    this.hideItemGet();
    G.Audio.play('door');
    return true;
  };

  Game.updateDoorTransition = function (dt) {
    var transition = this.doorTransition;
    if (!transition) return;
    // 保持 held，避免长按 E 的键盘重复事件在到达后再次触发门。
    G.Input.endFrame();
    if (transition.phase === 'load') {
      var options = transition.options;
      // 只保存实例引用，开合进度独立于黑幕，不把临时开门状态写入场景缓存。
      transition.arrivalDoor = transition.sourceDoor;
      try {
        if (this.loadMap(transition.id, { at: options.at, face: options.face, via: 'door' })) {
          transition.arrivalDoor = sceneDoorAt(this.world, options.entryDoor);
          this.persist();
        } else this.toast('门前暂时没有可用落点，请稍后再试。');
      } catch (err) {
        showRuntimeError('场景切换失败：' + (err && err.message || err));
      }
      transition.phase = 'in'; transition.elapsed = 0; transition.alpha = 1;
      transition.doorProgress = 1;
      return;
    }
    transition.elapsed += Math.max(0, Math.min(dt, .05));
    var opening = transition.phase === 'opening';
    var duration = opening ? transition.openingDuration : transition.duration;
    var t = Math.min(1, transition.elapsed / duration), fade = t * t * (3 - 2 * t);
    if (opening) {
      transition.doorProgress = fade;
      // 完整绘出一帧全开门，再从下一帧开始淡出；进入事件只能在之后的 load 阶段执行。
      if (t === 1) { transition.phase = 'out'; transition.elapsed = 0; }
      return;
    }
    transition.alpha = transition.phase === 'out' ? fade : 1 - fade;
    if (transition.phase === 'in') transition.doorProgress = 1 - fade;
    if (t < 1) return;
    // 完整绘出一帧黑幕，再实例化目标并准备其光照，避免露出半加载画面。
    if (transition.phase === 'out') transition.phase = 'load';
    else {
      this.doorTransition = null;
      if (G.Portrait && G.Portrait.refresh) G.Portrait.refresh();
    }
  };

  /* opts.at    落点锚点（'marker:门口' / {room:'门厅'} / …），默认用地图的 enter
     opts.hp    起始血量，默认沿用当前血量（跨房间不该回血）
     opts.face  到达后的朝向向量；opts.via === 'door' 表示通过门切图。 */
  Game.loadMap = function (id, opts) {
    opts = opts || {};
    if (!G.Map) { showRuntimeError('map.js 未加载'); return false; }
    if (!G.Map.has(id)) {
      showRuntimeError('没有名为 "' + id + '" 的手工地图');
      return false;
    }

    var previous = this.player, prevHp = previous ? previous.hp : undefined;
    var prevMovement = G.Movement.capture(this.player);
    this.rememberScene();
    var saved = !this.mode && this.sceneStates[id];
    if (saved && saved.world._mapDefinition !== G.Map.get(id)) { delete this.sceneStates[id]; saved = null; }
    var w = saved ? saved.world : G.Map.build(id);
    if (!w) {
      showRuntimeError('地图 "' + id + '" 载入失败：' + G.Map.errors().join('；'));
      return false;
    }
    // 地图定义里报出来的问题（悬空锚点、出生点埋在墙里……）照样要浮上来，
    // 否则作者只会看到"某个道具不见了"，查半天。
    if (G.Map.errors().length) showRuntimeError('地图 ' + id + ' 有问题：' + G.Map.errors().join('；'));

    G.Map.refreshBlocks(w);
    var enemies = saved ? saved.enemies : [], bullets = saved ? saved.bullets : [], pickups = saved ? saved.pickups : [];
    if (!saved) this.spawnMapEnemies(w, enemies);
    var start = null;
    if (opts.at && G.Story && G.Story.anchor) start = G.Story.anchor(opts.at, w);
    if (opts.at && !start) { showRuntimeError('地图 ' + id + ' 缺少指定的到达位置'); return false; }
    if (!start) start = w.enter || w.spawn;
    start = mapArrival(w, start, enemies, bullets, opts.face);
    if (!start) return false; // 目标准备成功之前不替换当前世界。

    if (G.ItemChoice) G.ItemChoice.dismiss();
    if (opts.via !== 'door') this.doorTransition = null;
    this.world = w;
    this._sceneWorld = this.mode ? null : w;
    this.floor = w.floor;
    this.player = G.createPlayer(start.x, start.y);
    var d = DIFF[this.save.difficulty] || DIFF.normal;
    this.player.maxHp = Math.round(100 + (d.hp < 1 ? 20 : 0));
    if (opts.via === 'door' && previous) {
      this.player.maxHp = previous.maxHp;
      this.player.maxStamina = previous.maxStamina;
    }
    G.Movement.restore(this.player, opts.movement !== undefined ? opts.movement : opts.fullHp ? null : prevMovement);
    var face = opts.face || (!opts.fullHp && previous ? [previous.dirX, previous.dirY] : [1, 0]);
    var direction = G.norm(face[0], face[1]);
    if (direction.x || direction.y) {
      this.player.dirX = direction.x; this.player.dirY = direction.y;
      this.player.facing = Math.atan2(direction.y, direction.x);
    }
    if (opts.via === 'door') {
      this.player.attackCd = previous ? previous.attackCd : 0;
      this.player.invuln = Math.max(.5, previous ? previous.invuln : 0);
    }

    /* 血量三种来源，优先级从高到低：
         fullHp  满血（从菜单进本章、或者死在本章里重来）
         hp      调用方指定（跨房间带血、重开本层还原）
         prevHp  沿用当前血量（默认：走门进下一张图）
       注意 startStory 走的是 fullHp：上一局的 player.hp 可能是 0。 */
    var hp;
    if (opts.fullHp) hp = this.player.maxHp;
    else if (opts.hp !== undefined) hp = opts.hp;
    else hp = prevHp;
    if (hp !== undefined) this.player.hp = G.clamp(Math.round(hp), 1, this.player.maxHp);

    this.enemies = enemies;
    this.bullets = bullets;
    this.pickups = pickups;
    if (G.Breakables) G.Breakables.enter(this, saved && saved.breakables);
    if (G.Blood) G.Blood.restore(this, saved && saved.blood);
    this.portalReady = false;
    G.FX.reset({ keepPlayerEffects: true });
    if (G.PlayerRig) G.PlayerRig.reset();
    if (G.Cape) G.Cape.reset();
    if (G.Render3D && G.Render3D.coverFade) G.Render3D.coverFade.reset();
    G.Camera.shake = 0;
    G.Camera.snapTo(this.player.x, this.player.y, w);

    // 与 loadFloor 同理：此刻 state 可能还不是 playing，auto 事件要排队
    if (G.Story) G.Story.queueAuto(this);

    this.layerStartHp = this.player.hp;
    this.layerStartMovement = G.Movement.capture(this.player);
    this.layerStartAt = { x: start.x, y: start.y };
    this.layerStartFace = [this.player.dirX, this.player.dirY];
    this.currentMap = id;
    if (G.Portrait && G.Portrait.setScene) G.Portrait.setScene(id);
    this.syncHudMode();
    this.updateHealthHud();
    this.updateStaminaHud();
    if (G.EditorRuntime) G.EditorRuntime.onMapLoaded(id);
    if (G.SceneTitle) G.SceneTitle.enter(w);
    return true;
  };

  /* 手工地图上的敌人由地图数据指名道姓地摆，不随机刷 */
  Game.spawnMapEnemies = function (w, output) {
    var d = DIFF[this.save.difficulty] || DIFF.normal;
    output = output || this.enemies;
    var list = w.spawnDefs || [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      // 出生点可以挂条件：同一张图，第一次来有埋伏，第二次来是空的
      if (s.cond && G.Story && !G.Story.test(s.cond)) continue;

      var e = G.createEnemy(s.kind, w.floor);
      // 落在桌子/书架里的出生点会被推出来，而不是卡在里面原地抽搐
      var pos = w.resolveCircle(s.x, s.y, e.r);
      e.x = pos.x;
      e.y = pos.y;
      e.maxHp = Math.round(e.maxHp * d.hp);
      e.hp = e.maxHp;
      e.dmg = Math.round(e.dmg * d.dmg);
      e.speed *= d.speed;
      e.knockX = 0;
      e.knockY = 0;
      if (s.faceX !== undefined && s.faceY !== undefined) {
        e.faceYaw = Math.atan2(s.faceY - e.y, s.faceX - e.x);
      }
      output.push(e);
    }
  };

  /* 剧情刷怪（story.js 的 spawn 指令）：
       { t:'spawn', tag:'ch1.rite', flag:'ch1_守影已清',
         list:[{ kind:'slime', at:{room:'祭坛',dx:-96}, hp:1.5, dmg:1.2, speed:1, r:1.3 }] }
     tag   这一波的名字。同名的一波还有活口时不再重复刷 —— 重复交互、读档续玩都安全；
           一个不剩时（死亡重来会重建场景）原样补上，所以"打到一半死了"不会卡住剧情。
     flag  这一波被清空时置 1 的剧情变量（见 entities.js 的 killEnemy），
           剧情那边用 trigger:'when' 接着往下播。
     hp / dmg / speed / r 是相对该兵种基础值的倍率，用来捏"头目"，不必新增兵种。 */
  Game.spawnWave = function (cmd) {
    if (!cmd || !this.world || !this.player || !Array.isArray(cmd.list)) return 0;
    var tag = cmd.tag ? String(cmd.tag) : '';
    if (tag && this.enemies.some(function (e) { return e.alive && e.tag === tag; })) return 0;
    var d = DIFF[this.save && this.save.difficulty] || DIFF.normal, made = 0;
    for (var i = 0; i < cmd.list.length; i++) {
      var s = cmd.list[i];
      // 兵种表之外的名字不生成：存档校验只认 ENEMY_TYPES，放进来会让整份快照作废。
      if (!s || !Object.prototype.hasOwnProperty.call(G.ENEMY_TYPES, s.kind)) continue;
      var at = G.Story && G.Story.anchor ? G.Story.anchor(s.at, this.world) : null;
      if (!at) continue;
      var e = G.createEnemy(s.kind, this.world.floor);
      if (s.r > 0) e.r = Math.max(4, Math.round(e.r * s.r));
      var pos = this.world.resolveCircle(at.x, at.y, e.r);
      e.x = pos.x;
      e.y = pos.y;
      e.maxHp = Math.max(1, Math.round(e.maxHp * d.hp * (s.hp > 0 ? s.hp : 1)));
      e.hp = e.maxHp;
      e.dmg = Math.max(1, Math.round(e.dmg * d.dmg * (s.dmg > 0 ? s.dmg : 1)));
      e.speed *= d.speed * (s.speed > 0 ? s.speed : 1);
      e.knockX = 0;
      e.knockY = 0;
      e.attackCd = 0.7;   // 现身后留一拍，不贴脸就咬
      e.faceYaw = Math.atan2(this.player.y - e.y, this.player.x - e.x);
      if (tag) e.tag = tag;
      if (cmd.flag) e.clearFlag = String(cmd.flag);
      this.enemies.push(e);
      G.FX.burst(e.x, e.y, 14, e.color, 190, 3.2);
      made++;
    }
    if (made) {
      G.Audio.play('thud');
      G.Camera.kick(7);
    }
    return made;
  };

  Game.startStory = function (mapId) {
    if (this.mode) { this.mode.start(); return; }
    if (!mapId && this.save.sessions && this.save.sessions.story) { this.continueSession('story'); return; }
    if (this._activeSession) this.persist();
    this._activeSession = false;
    this._storyScope = 'story';
    if (G.Story && G.Story.suspendRuntime) G.Story.suspendRuntime();
    if (G.Story) G.Story.load(this.save);
    if (G.Inventory && G.Inventory.isOpen()) G.Inventory.close(this);
    var id = mapId || (G.Map ? G.Map.entry() : null);
    if (!id) { this.startRun(); return; }   // 没有剧本地图时退回无尽地牢

    G.Audio.unlock();
    G.Audio.play('start');
    this.seedBase = (Date.now() % 100000) >>> 0;
    this.elapsed = 0;
    this.carryHp = undefined;
    this.stats = freshStats();
    this.clearSceneStates();
    if (G.Breakables) G.Breakables.reset();
    this.bullets = [];
    this.pickups = [];
    G.FX.reset();
    this.save.runs = (this.save.runs || 0) + 1;

    /* 只有首次进入、旧格式存档或死亡后重来才走出生点。
       有可继续快照时已在函数入口还原；真正从头开始由设置中的重置负责。 */
    if (!this.loadMap(id, { fullHp: true })) return;
    this.deathMap = null;

    el.menu.classList.add('hidden');
    el.over.classList.add('hidden');
    hidePause();
    el.hud.classList.remove('hidden');
    this.state = 'playing';
    this._activeSession = true;
    this.persist();
    this.syncStoryButton();
    this.syncStoryProgress();
  };

  /* 开启新周目：清空本周目的剧情标记、对话分支与续玩快照，但永久保留已解锁的结局图鉴。 */
  Game.startNewStoryPlaythrough = function () {
    if (G.Endings) {
      G.Endings.closeGallery();
      G.Endings.hideEnding();
    }
    this._saveSuppressed = true;
    if (this.save && this.save.sessions) this.save.sessions.story = null;
    if (this.save && this.save.resumeSlot === 'story') this.save.resumeSlot = null;
    this._activeSession = false;
    this._storyScope = 'story';
    if (G.Story && G.Story.suspendRuntime) G.Story.suspendRuntime();
    if (G.Story) G.Story.reset();
    this._saveSuppressed = false;
    this.persist();
    this.syncStoryProgress();
    this.syncStoryButton();
    this.syncEndingsProgress();
    this.startStory();
  };

  Game.onPlayerDeath = function () {
    if (G.SceneTitle) G.SceneTitle.clear();
    if (G.ItemChoice) G.ItemChoice.dismiss();
    if (G.Fireflies) G.Fireflies.reset();
    if (G.BottledFlame) G.BottledFlame.reset();
    if (G.Inventory && G.Inventory.isOpen()) G.Inventory.close(this);
    this.state = 'over';
    this._activeSession = false;
    var slot = this.world && this.world.handmade ? 'story' : 'endless';
    if (this.save.sessions) this.save.sessions[slot] = null;
    if (this.save.resumeSlot === slot) this.save.resumeSlot = null;
    G.Audio.play('over');
    G.FX.burst(this.player.x, this.player.y, 40, '#ff9a8f', 260, 3.6);
    G.Camera.kick(16);

    this.save.coins = (this.save.coins || 0) + this.stats.coins;
    if (this.floor > this.save.best) this.save.best = this.floor;
    this.persist();
    this.syncStoryProgress();

    this.deathMap = this.world && this.world.handmade ? this.world.mapId : null;

    $('over-title').textContent = '你倒下了';
    $('over-sub').textContent = this.deathMap
      ? '你在' + (this.world.mapName || this.deathMap) + '里停下了。'
      : '第 ' + this.floor + ' 层的地板很凉，但比你的血条暖。';
    $('stat-floor').textContent = this.floor;
    $('stat-kills').textContent = this.stats.kills;
    $('stat-coins').textContent = this.stats.coins;
    $('stat-time').textContent = fmtTime(this.elapsed);
    $('stat-dealt').textContent = this.stats.dealt;
    $('stat-taken').textContent = this.stats.taken;
    $('over-best').textContent = this.save.best;

    el.over.classList.remove('hidden');
  };

  Game.nextFloor = function () {
    /* 手工地图自己去哪，写在数据里（map 的 next 字段）。
       没写 next 的图 = 这一章的终点，出口不做任何事 ——
       该发生什么由剧情事件负责，不该由引擎猜。 */
    var w = this.world;
    if (w && w.handmade) {
      if (!w.next) return;
      var nextHp = this.player.hp + (w.healHp || 0);
      G.Audio.play('portal');
      G.FX.reset({ keepPlayerEffects: true });
      if (this.loadMap(w.next, { hp: nextHp, via: 'exit' })) {
        this.carryHp = this.player.hp;
        this.persist();
      }
      return;
    }

    G.Audio.play('portal');
    var hp2 = this.player.hp + 26; // 每层补一点，保持推进节奏
    G.FX.reset({ keepPlayerEffects: true });
    this.loadFloor(this.floor + 1, hp2, G.Movement.capture(this.player));
    this.carryHp = this.player.hp;
    this.persist();
  };

  Game.restartLayer = function () {
    if (this.mode) { this.mode.restart(); return; }
    // 精确还原进入本层时的血量，而不是继承可能已过期的 carryHp
    var w = this.world;
    if (w && w.handmade) {
      var id = w.mapId;
      if (this.loadMap(id, { at: this.layerStartAt, face: this.layerStartFace, hp: this.layerStartHp, movement: this.layerStartMovement, via: 'restart' })) {
        this.persist();
        this.toast('重开 ' + (this.world.mapName || id));
      }
      return;
    }
    this.loadFloor(this.floor, this.layerStartHp, this.layerStartMovement);
    this.persist();
    this.toast('重开第 ' + this.floor + ' 层');
  };

  Game.pause = function () {
    if (G.PlayerAttack) G.PlayerAttack.clearBuffer(this.player);
    if (this.state !== 'playing' || this.doorTransition) return;
    this.state = 'paused';
    $('pause-place').textContent = this.world && this.world.handmade
      ? (this.world.mapName || this.currentMap || '未知区域') : '无尽回廊 · 第 ' + this.floor + ' 层';
    $('pause-time').textContent = fmtTime(this.elapsed);
    if (!this.mode) $('btn-restart-layer').textContent = this.world && this.world.handmade ? '重新进入本区域' : '重开本层';
    el.pause.inert = false;
    el.pause.setAttribute('aria-hidden', 'false');
    el.pause.classList.remove('hidden');
    G.Input.consume('pause');
    $('btn-resume').focus({ preventScroll: true });
    this.persist();
  };

  function hidePause() {
    if (el.pause.contains(document.activeElement)) document.activeElement.blur();
    el.pause.inert = true;
    el.pause.setAttribute('aria-hidden', 'true');
    el.pause.classList.add('hidden');
  }

  Game.resume = function () {
    if (this.state !== 'paused') return;
    if (G.PlayerAttack) G.PlayerAttack.clearBuffer(this.player);
    this.state = 'playing';
    hidePause();
    G.Input.consume('pause');
    G.Input.consume('confirm');
    G.Input.consume('attack');
    this.canvas.focus({ preventScroll: true });
    this.lastTs = performance.now();
  };

  Game.toMenu = function () {
    // 先保存仍完整的场景、对白与随身效果，再清理菜单背后的临时对象。
    this.persist();
    this._activeSession = false;
    if (G.SceneTitle) G.SceneTitle.clear();
    this.doorTransition = null;
    if (G.ItemChoice) G.ItemChoice.dismiss();
    if (G.Fireflies) G.Fireflies.reset();
    if (G.BottledFlame) G.BottledFlame.reset();
    if (G.Inventory && G.Inventory.isOpen()) G.Inventory.close(this);
    // 剧情必须先收摊：否则解释器还活着，它结束时会把 state 又写回 playing
    if (G.Story) {
      if (!this.mode && G.Story.suspendRuntime) G.Story.suspendRuntime();
      else if (G.Story.isRunning()) G.Story.stop(null);
      if (!this.mode && this._storyScope === 'endless') {
        G.Story.load(this.save);
        this._storyScope = 'story';
      }
    }
    if (G.Endings) {
      G.Endings.closeGallery();
      G.Endings.hideEnding();
    }
    this.state = 'menu';
    hidePause();
    el.over.classList.add('hidden');
    el.hud.classList.add('hidden');
    el.menu.inert = false;
    el.menu.classList.remove('hidden');
    this.syncStoryProgress();
    this.syncStoryButton();
    this.syncEndingsProgress();
    G.Input.clear();
  };

  Game.openSettings = function () {
    this.syncStoryProgress();
    this.syncEndingsProgress();
    el.settings.inert = false;
    el.settings.setAttribute('aria-hidden', 'false');
    el.settings.classList.remove('hidden');
    el.menu.inert = true;
    G.Input.clear();
    el.settings.querySelector('.settings-fields').scrollTop = 0;
    el.volRange.focus({ preventScroll: true });
  };

  Game.closeSettings = function () {
    if (el.settings.contains(document.activeElement)) document.activeElement.blur();
    el.settings.inert = true;
    el.settings.setAttribute('aria-hidden', 'true');
    el.settings.classList.add('hidden');
    el.menu.inert = false;
    G.Input.clear();
    $('btn-settings').focus({ preventScroll: true });
  };

  /* ---------------- 主循环 ---------------- */
  Game.frame = function (ts) {
    var dt = (ts - Game.lastTs) / 1000;
    Game.lastTs = ts;
    if (!isFinite(dt) || dt < 0) dt = 0;
    dt = Math.min(dt, 0.05); // 防止切标签页后瞬移穿墙
    if (document.hidden) dt = 0;

    Game.update(dt);
    Game.tickAutosave(dt);
    Game.render(dt);
    G.Input.endFrame();

    requestAnimationFrame(Game.frame);
  };

  Game.update = function (dt) {
    if (G.Portrait && G.Portrait.update) G.Portrait.update(this);
    if (G.PlayerAttack && (this.state !== 'playing' || document.hidden || this.doorTransition ||
        G.ItemChoice && G.ItemChoice.isOpen())) G.PlayerAttack.clearBuffer(this.player);
    if (G.EditorRuntime && G.EditorRuntime.isEditing()) return;
    if (document.hidden) return; // 后台保持离开时的状态，避免保存后继续移动或被攻击。
    if (G.QuestUI) G.QuestUI.update(this);
    if (this.state === 'quests') return;
    if (this.doorTransition) { this.updateDoorTransition(dt); return; }
    if (G.ItemChoice && G.ItemChoice.isOpen()) {
      G.ItemChoice.update(this);
      if (G.ItemChoice.isOpen()) return;
    }
    this.time += dt;
    if (this.mode && this.mode.beforeUpdate()) return;

    if (this.state === 'paused') {
      if (G.Input.pressed('pause')) this.resume();
      return;
    }

    if (this.state === 'ending') return;

    /* 剧情层先跑：它会读取本帧的按键边沿，并可能在同帧把 state 切成 'story'
       （对话中世界冻结）。放在最前面，才能保证它优先消费掉 E / 回车 / 空格。

       之所以包 try/catch：剧本是手写数据，以后会长期增删，
       而 rAF 只在 frame 末尾重新排程 —— update 抛出去 = 整个游戏冻住。
       一条写坏的指令不该有这种杀伤力，所以中止剧情、报出来、继续跑。 */
    if (G.Story) {
      try {
        G.Story.update(this, dt);
      } catch (err) {
        G.Story.stop(this);
        showRuntimeError('剧情指令出错（已中止该事件）：' + (err && err.message ? err.message : err));
      }
    }

    if (this.doorTransition) return;
    if (G.Chests && (this.state === 'playing' || this.state === 'story')) G.Chests.update(this, dt);

    if (this.state === 'inventory') {
      if (G.Input.pressed('inventory') || G.Input.pressed('pause')) G.Inventory.close(this);
      return;
    }

    if (this.state === 'playing') {
      if (G.Input.pressed('inventory') && G.Inventory && G.Inventory.open(this)) return;
      this.elapsed += dt;

      if (G.Input.pressed('pause')) { this.pause(); return; }
      if (G.Input.pressed('restart')) { this.restartLayer(); return; }

      var p = this.player;
      if (G.Blood) G.Blood.update(this, dt);
      if (G.Breakables) G.Breakables.update(this, dt);
      G.Ent.updatePlayer(this, dt);
      if (this.state !== 'playing') return; // 玩家可能在本帧死亡

      for (var i = 0; i < this.enemies.length; i++) {
        if (this.enemies[i].alive) G.Ent.updateEnemy(this, this.enemies[i], dt);
      }
      this.enemies = this.enemies.filter(function (e) { return e.alive; });

      /* 单位间碰撞的帧末求解。必须在所有单位都移动完之后：
         移动阶段的阻挡只能保证"我不走进别人身体"，但对方随后
         也会移动，这一帧结束时仍可能重叠。这里统一分开一次。
         放在子弹之前 —— 子弹的命中判定要用分离后的最终位置。 */
      if (G.Physics) G.Physics.step(this, dt);
      if (G.PlayerRig) G.PlayerRig.update(this, dt);
      if (G.Cape) G.Cape.update(this, dt);
      if (G.FootDust) G.FootDust.update(this, dt);
      if (G.Fireflies) G.Fireflies.update(this, dt);
      if (G.BottledFlame) G.BottledFlame.update(this, dt);

      G.Ent.updateBullets(this, dt);

      /* 出口开不开：程序化地牢默认要清场（这是它的玩法）；
         手工地图可以在数据里写 gate:false —— 解谜图不该逼玩家把敌人清光才能走动。
         注意 story.update 在本帧更早的地方跑，它若用 E 做了交互会先把边沿吃掉，
         所以"门"和"出口"重叠时以剧情为准。 */
      var gated = !this.world || this.world.gate !== false;
      this.portalReady = !gated || this.enemies.length === 0;
      if (this.portalReady && (!this.world.handmade || this.world.next) && G.Input.pressed('interact')) {
        if (G.dist(p.x, p.y, this.world.portal.x, this.world.portal.y) < 64) {
          this.nextFloor();
          return;
        }
      }

      G.Camera.follow(p.x, p.y, dt, this.world);
      G.Camera.update(dt);
      G.FX.update(dt);
      this.updateHud();
      if (this.mode) this.mode.afterUpdate(dt);
    } else {
      G.FX.update(dt * 0.6);
      if (G.FootDust) G.FootDust.update(this, dt * 0.6);
      G.Camera.update(dt);
      if (this.state === 'menu') {
        var modalOpen = (G.Endings && G.Endings.isOpen()) ||
          (el.settings && !el.settings.classList.contains('hidden'));
        // 菜单上的回车进剧情：这是主线入口，无尽地牢要点按钮
        if (!modalOpen && G.Input.pressed('confirm')) this.startStory();
      }
    }
  };

  Game.updateHud = function () {
    this.updateHealthHud();
    this.updateStaminaHud();

    this.syncHudMode();
    if (!(this.world && this.world.handmade)) {
      el.floorText.textContent = this.floor;
      el.coinText.textContent = this.stats.coins;
      el.killText.textContent = this.stats.kills;
      el.timeText.textContent = fmtTime(this.elapsed);
    }
  };

  Game.updateHealthHud = function () {
    if (G.HealthBar) G.HealthBar.sync(this.player);
  };

  Game.updateStaminaHud = function () {
    if (G.StaminaRing) G.StaminaRing.sync(this.player);
  };

  /* 手工地图换成剧情口径。地牢那排（层 / 金币 / 击杀 / 用时）是给"一局一局往下刷"
     设计的，放在剧情房间里既没用又出戏 —— 此时玩家真正需要的只有"我在哪"。
     两组读数互斥，同屏出现两套坐标系只会更乱。

     单独拎成一个函数、并且在 loadMap / loadFloor 里也调一次，是因为它必须
     在"换了地图"那一刻就生效：剧情地图进门都带开场对白，那几秒世界是冻结的，
     updateHud 根本不跑 —— 等世界解冻再换，玩家会先看到上一张图的地名。 */
  Game.syncHudMode = function () {
    var handmade = !!(this.world && this.world.handmade);
    if (handmade !== this._hudMapMode) {
      this._hudMapMode = handmade;
      for (var i = 0; i < el.runChips.length; i++) {
        el.runChips[i].classList.toggle('hidden', handmade);
      }
      if (el.mapChip) el.mapChip.classList.toggle('hidden', !handmade);
      if (el.endlessChip) el.endlessChip.classList.toggle('hidden', handmade);
    }
    if (handmade && el.mapText) {
      var name = this.world.mapName || this.world.mapId || '';
      if (el.mapText.textContent !== name) {
        el.mapText.textContent = name;
        el.mapChip.title = name;
      }
    }
  };

  /* ---------------- 渲染 ---------------- */
  /* 3D 像素管线：由 render3d.js 负责美术（低分辨率缓冲 + z-buffer + 平面着色），
     game.js 只保留 HUD / 暗角 / 楼层角标这些屏幕空间叠加层。 */
  Game.render = function (dt) {
    if (G.QuestUI) G.QuestUI.update(this);
    var ctx = this.ctx;
    if (!ctx) return;

    if (G.Render3D) {
      G.Render3D.render(this, dt || 1 / 60);
    } else {
      this.renderFallback(ctx);
    }

    this.layerTransform(ctx);
    this.drawVignette(ctx);
    this.drawFloorBadge(ctx);
    this.drawStoryFx(ctx);
    if (this.doorTransition) {
      ctx.save();
      ctx.globalAlpha = this.doorTransition.alpha;
      ctx.fillStyle = '#050908';
      ctx.fillRect(0, 0, G.VIEW_W, G.VIEW_H);
      ctx.restore();
    }
    // 对白中的治疗和死亡帧也要刷新血量，即使 playing 状态的 updateHud 没有执行。
    this.updateHealthHud();
    if (G.HealthBar) G.HealthBar.render(dt);
    if (G.ItemStatus) G.ItemStatus.render(this);
    // 使用本帧已求解的 3D 相机与角色骨架，不能在 updateHud 中投影上一帧的位置。
    if (G.StaminaRing) G.StaminaRing.render(this, dt);
    // 使用最终 UI 状态与本帧交互标记，标题避让对白/弹窗，切场黑幕结束后才开始。
    if (G.SceneTitle) G.SceneTitle.render(this, dt);
  };

  /* 剧情演出：目前只有闪屏。放屏幕空间是因为它必须盖住 HUD 之外的一切，
     但又不能盖住对话框 —— 对话框是 DOM，天然在这一层之上。 */
  Game.drawStoryFx = function (ctx) {
    if (!G.Story) return;
    var f = G.Story.flashState();
    if (f.a <= 0.002) return;
    ctx.save();
    ctx.globalAlpha = G.clamp(f.a, 0, 1) * 0.88;
    ctx.fillStyle = 'rgb(' + f.color + ')';
    ctx.fillRect(0, 0, G.VIEW_W, G.VIEW_H);
    ctx.restore();
  };

  /* 兜底：渲染器不可用时退回纯色背景，避免整屏黑掉 */
  Game.renderFallback = function (ctx) {
    this.layerTransform(ctx);
    ctx.fillStyle = '#070a10';
    ctx.fillRect(0, 0, G.VIEW_W, G.VIEW_H);
    ctx.save();
    ctx.fillStyle = 'rgba(240, 201, 135, 0.75)';
    ctx.font = '600 14px "GamePixel", "Segoe UI", sans-serif';
    ctx.fillText('3D 渲染器未就绪', 24, 28);
    ctx.restore();
  };

  Game.drawBackdrop = function (ctx) {
    var g = ctx.createRadialGradient(G.VIEW_W / 2, G.VIEW_H * 0.42, 40, G.VIEW_W / 2, G.VIEW_H * 0.42, 520);
    g.addColorStop(0, '#151d2c');
    g.addColorStop(1, '#05070b');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, G.VIEW_W, G.VIEW_H);
  };

  Game.drawVignette = function (ctx) {
    var g = ctx.createRadialGradient(
      G.VIEW_W / 2, G.VIEW_H / 2, G.VIEW_H * 0.42,
      G.VIEW_W / 2, G.VIEW_H / 2, G.VIEW_H * 1.0
    );
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.42)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, G.VIEW_W, G.VIEW_H);

    // 低血量红边
    if (this.player && this.state === 'playing') {
      var low = 1 - G.clamp(this.player.hp / this.player.maxHp, 0, 1);
      if (low > 0.55) {
        var a = (low - 0.55) / 0.45 * (0.32 + Math.sin(this.time * 7) * 0.08);
        var rg = ctx.createRadialGradient(
          G.VIEW_W / 2, G.VIEW_H / 2, G.VIEW_H * 0.3,
          G.VIEW_W / 2, G.VIEW_H / 2, G.VIEW_H * 0.86
        );
        rg.addColorStop(0, 'rgba(180,20,20,0)');
        rg.addColorStop(1, 'rgba(190,30,25,' + Math.max(0, a).toFixed(3) + ')');
        ctx.fillStyle = rg;
        ctx.fillRect(0, 0, G.VIEW_W, G.VIEW_H);
      }
    }
  };

  Game.drawFloorBadge = function (ctx) {
    // 手工场景已经由右上角地图名标识，不在纸页与操作卡片下叠地牢调试式角标。
    if (this.state !== 'playing' || (this.world && this.world.handmade)) return;
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.textAlign = 'center';
    ctx.font = '600 11px "GamePixel", "Segoe UI", sans-serif';
    ctx.fillStyle = '#ced6bc';
    var label = 'FLOOR ' + this.floor + (this.portalReady ? ' · GATE OPEN' : '');
    ctx.fillText(label, G.VIEW_W / 2, G.VIEW_H - 34);
    ctx.restore();
  };

  function fmtTime(s) {
    s = Math.max(0, Math.floor(s));
    var m = Math.floor(s / 60);
    var ss = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (ss < 10 ? '0' : '') + ss;
  }

  G.Game = Game;
  G.DIFF = DIFF;

  window.addEventListener('DOMContentLoaded', function () {
    try {
      Game.init();
    } catch (err) {
      var box = document.getElementById('errlog');
      if (box) { box.hidden = false; box.textContent = '初始化失败: ' + (err && err.message ? err.message : err); }
    }
  });

  // 供自动化验证读取
  G.debugRun = function (seconds) {
    var steps = Math.round((seconds || 3) * 60);
    for (var i = 0; i < steps; i++) {
      Game.update(1 / 60);
      G.Input.endFrame();
    }
    Game.render(1 / 60);
    return {
      state: Game.state,
      floor: Game.floor,
      enemies: Game.enemies.length,
      hp: Game.player ? Game.player.hp : 0,
      fx: G.FX.count()
    };
  };
})(window);
