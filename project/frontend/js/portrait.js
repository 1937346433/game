/* Dialogue portraits: one policy, explicit character ownership and cancellable rendering.
   Source strings remain supported; object sources accept ownerId, side and expressions.
   Scene entries may override character presentation, never supply a default portrait. */
(function (window) {
  'use strict';
  var G = window.G, Rules = G && G.PortraitRules;
  if (!Rules) return;
  var sources = {
    wanderer: { ownerId: 'wanderer', src: 'assets/portraits/cape-swordsman-lantern.png' },
    keeper: { ownerId: 'keeper', src: 'assets/portraits/阿衡.png' },
    gardener: { ownerId: 'gardener', src: 'assets/portraits/青禾.png' },
    chief: { ownerId: 'chief', src: 'assets/portraits/沈鹤亭.png' },
    antiquarian: { ownerId: 'antiquarian', src: 'assets/portraits/岑九.png' },
    gatekeeper: { ownerId: 'gatekeeper', src: 'assets/portraits/老冯.png' },
    mother: { ownerId: 'mother', src: 'assets/portraits/杜婶.png' },
    master: { ownerId: 'master', src: 'assets/portraits/陆廷舟.png' },
    remnant: { ownerId: 'remnant', src: 'assets/portraits/残魂.png' }
  };
  var characters = { wanderer: { identityPublic: true, portraitId: 'wanderer', player: true } };
  var scenes = Object.create(null), assetStates = Object.create(null);
  var node = null, game = null, sceneId = null, target = null, rendered = null;
  var phase = 'hidden', reason = 'dialogue_inactive';
  var generation = 0, pendingImage = null, pendingSrc = null, hideTimer = null, switchTimer = null;
  var errors = [], reported = Object.create(null);
  var lastPresentation = [];

  function own(value, key) { return Object.prototype.hasOwnProperty.call(value, key); }
  function clone(value) { return value ? JSON.parse(JSON.stringify(value)) : value; }
  function dom() {
    var d = window.document;
    if (!d || !d.getElementById) return null;
    return { root: d.getElementById('portrait'), image: d.getElementById('portrait-image'),
      previous: d.getElementById('portrait-previous'), dialogue: d.getElementById('dialogue'),
      scene: d.getElementById('dialogue-scene') };
  }
  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function cancelTimer(timer) { if (timer !== null) window.clearTimeout(timer); }
  function cancelLoad() {
    generation++;
    if (pendingImage) pendingImage.onload = pendingImage.onerror = null;
    if (pendingSrc && assetStates[pendingSrc] === 'loading') delete assetStates[pendingSrc];
    pendingImage = null; pendingSrc = null;
  }
  function finishSwitch(e) {
    cancelTimer(switchTimer); switchTimer = null;
    if (!e || !e.root) return;
    e.root.classList.remove('switching');
    if (e.previous) e.previous.removeAttribute('src');
  }
  function mark(e) {
    if (e && e.root) {
      e.root.setAttribute('data-phase', phase);
      e.root.setAttribute('data-reason', reason);
    }
  }
  function report(value) {
    if (['invalid_policy', 'invalid_dialogue_type', 'speaker_missing', 'subject_mismatch', 'asset_owner_mismatch',
        'condition_context_missing', 'condition_error', 'invalid_asset_state', 'asset_error'].indexOf(value) === -1) return;
    var key = value + ':' + (node && node.speakerId || '') + ':' + (target && target.src || '');
    if (reported[key]) return;
    reported[key] = true;
    if (errors.length < 20) errors.push(key);
    if (window.console && window.console.warn) window.console.warn('[portrait] ' + key);
  }
  function renderHide(value, immediate) {
    reason = value;
    if (!immediate && phase === 'exiting' && hideTimer !== null) { mark(dom()); return; }
    var wasShown = phase === 'shown', e = dom();
    rendered = null;
    cancelTimer(hideTimer); hideTimer = null;
    finishSwitch(e);
    if (!e || !e.root) { phase = 'hidden'; return; }
    e.root.classList.remove('show', 'entering', 'loading');
    e.root.onanimationend = null;
    e.root.setAttribute('aria-hidden', 'true');
    if (e.dialogue) e.dialogue.classList.remove('with-portrait');
    function finish() {
      e.root.classList.add('hidden');
      if (e.scene) e.scene.classList.remove('has-portrait', 'portrait-right');
      phase = 'hidden'; hideTimer = null; mark(e);
    }
    if (!immediate && wasShown && !reducedMotion() && window.setTimeout) {
      phase = 'exiting';
      hideTimer = window.setTimeout(function () { if (phase === 'exiting') finish(); }, 190);
      mark(e);
    } else finish();
  }
  function test(condition) {
    return !!(G.Story && G.Story.test && G.Story.test(condition));
  }
  function currentCharacters(currentGame) {
    var result = Object.create(null), map = currentGame && currentGame.world && currentGame.world.mapId;
    var scene = map && scenes[map], cast = scene && scene.characters;
    Object.keys(characters).forEach(function (id) {
      var override = cast && own(cast, id) && cast[id] && typeof cast[id] === 'object' ? cast[id] : null;
      var config = Object.assign({}, characters[id], override), actor = Object.assign({}, config);
      actor.identityPublic = config.identityPublic === true;
      if (config.identityWhen !== undefined) actor.identityPublic = actor.identityPublic && test(config.identityWhen);
      actor.visualized = config.visualized !== undefined ? config.visualized === true :
        config.player ? !!(currentGame && currentGame.world && currentGame.player && currentGame.player.hp > 0) :
        !!(map && config.map === map);
      if (config.visualWhen !== undefined) actor.visualized = actor.visualized && test(config.visualWhen);
      if (config.portraitWhen !== undefined && !test(config.portraitWhen)) actor.portraitAllowed = false;
      result[id] = actor;
    });
    return result;
  }
  function context() {
    var currentGame = game || G.Game, e = dom();
    var map = currentGame && currentGame.world && currentGame.world.mapId;
    var scene = map && scenes[map];
    return {
      node: node, gameState: currentGame && currentGame.state,
      storyActive: !!(G.Story && G.Story.isRunning && G.Story.isRunning()),
      dialogueVisible: !!(e && e.dialogue && !e.dialogue.classList.contains('hidden')),
      transitioning: !!(currentGame && currentGame.doorTransition),
      modalBlocksDialogue: !!(currentGame && currentGame.modalBlocksDialogue ||
        G.EditorRuntime && G.EditorRuntime.isEditing && G.EditorRuntime.isEditing()),
      layoutAllowsPortrait: Rules.layoutFor(node, window.innerWidth) === 'inline',
      storyAllowsPortrait: !scene || scene.portraitAllowed !== false,
      characters: currentCharacters(currentGame), sources: sources, assetStates: assetStates,
      testCondition: test
    };
  }
  function commit(value) {
    var e = dom();
    if (!e || !e.root || !e.image) { renderHide('dom_unavailable', true); return false; }
    var same = rendered && rendered.characterId === value.characterId && rendered.src === value.src;
    var old = rendered && rendered.characterId === value.characterId ? rendered.src : null;
    var entering = phase !== 'shown' || !rendered || rendered.characterId !== value.characterId;
    cancelTimer(hideTimer); hideTimer = null;
    if (!same) {
      finishSwitch(e);
      if (old && old !== value.src && e.previous) e.previous.setAttribute('src', old);
      e.image.setAttribute('src', value.src);
      if (old && old !== value.src && e.previous && !reducedMotion()) {
        e.root.classList.add('switching');
        switchTimer = window.setTimeout(function () { finishSwitch(e); }, 200);
      }
    }
    rendered = value; phase = 'shown'; reason = 'eligible';
    e.root.classList.remove('hidden', 'loading');
    e.root.classList.add('show');
    if (entering && !reducedMotion()) {
      e.root.classList.add('entering');
      e.root.onanimationend = function (event) {
        if (event.target === e.root) e.root.classList.remove('entering');
      };
    }
    e.root.setAttribute('data-state', value.state);
    e.root.setAttribute('aria-hidden', 'false');
    if (e.dialogue) e.dialogue.classList.add('with-portrait');
    if (e.scene) {
      e.scene.classList.add('has-portrait');
      e.scene.classList.toggle('portrait-right', value.side === 'right');
    }
    mark(e);
    return true;
  }
  function preload(src) {
    if (pendingImage && pendingSrc === src) return;
    cancelLoad();
    var token = generation;
    if (!window.Image) { assetStates[src] = 'failed'; refresh(); return; }
    var image = new window.Image();
    pendingImage = image; pendingSrc = src; assetStates[src] = 'loading';
    var completed = false;
    function complete(ok) {
      if (completed || token !== generation) return;
      completed = true;
      image.onload = image.onerror = null;
      pendingImage = null; pendingSrc = null;
      assetStates[src] = ok ? 'ready' : 'failed';
      refresh();
    }
    image.onload = function () { complete(true); };
    image.onerror = function () { complete(false); };
    image.src = src;
    if (image.complete && image.naturalWidth > 0) complete(true);
  }
  function refresh() {
    if (!node) {
      var inactiveGame = game || G.Game;
      if (phase === 'exiting' && inactiveGame && (!['playing', 'story'].includes(inactiveGame.state) ||
          inactiveGame.doorTransition || inactiveGame.modalBlocksDialogue ||
          G.EditorRuntime && G.EditorRuntime.isEditing && G.EditorRuntime.isEditing())) renderHide('dialogue_inactive', true);
      return false;
    }
    var value = Rules.decide(context());
    target = value; reason = value.reason;
    if (!value.shouldDisplay) {
      report(value.reason);
      cancelLoad();
      var switchedSpeaker = rendered && node.speakerId && node.speakerId !== rendered.characterId;
      var immediate = !!switchedSpeaker || ['dialogue_inactive', 'presentation_blocked', 'layout_blocked',
        'unknown_speaker', 'identity_unrevealed', 'voice_only', 'asset_owner_mismatch', 'asset_error'].indexOf(value.reason) !== -1;
      renderHide(value.reason, immediate);
      return false;
    }
    if (value.visible) return commit(value);
    var sameCharacter = rendered && rendered.characterId === value.characterId && phase === 'shown';
    if (!sameCharacter) {
      renderHide('asset_loading', true);
      phase = 'loading'; reason = 'asset_loading';
      var e = dom();
      if (e && e.root) e.root.classList.add('loading');
      mark(e);
    } else {
      rendered.state = value.state; rendered.side = value.side;
      var elements = dom();
      if (elements && elements.root) elements.root.setAttribute('data-state', value.state);
      if (elements && elements.scene) elements.scene.classList.toggle('portrait-right', value.side === 'right');
      mark(elements);
    }
    preload(value.src);
    return phase === 'shown';
  }
  function setNode(value, currentGame) {
    cancelLoad();
    node = Rules.normalizeNode(value);
    game = currentGame || G.Game || null;
    sceneId = game && game.world && game.world.mapId || sceneId;
    return refresh();
  }
  function clear(immediate) {
    node = null; game = null; target = null;
    cancelLoad();
    renderHide('dialogue_inactive', immediate === true);
    return false;
  }
  function showFor(who, mapId, options) {
    var ui = G.Story && G.Story.ui ? G.Story.ui() : {};
    sceneId = mapId || null;
    return setNode({ t: 'say', who: who || '', portrait: options, sessionType: ui.sessionType }, G.Game);
  }
  function show(id, options) {
    if (!node) return false;
    var next = clone(node), portrait = Object.assign({}, options || {}, { mode: 'show', id: id });
    next.portrait = portrait;
    return setNode(next, game || G.Game);
  }
  function setState(value) {
    if (!node) return;
    var next = clone(node), p = Object.assign({}, next.portrait);
    if (['speaking', 'listening', 'thinking', 'tense'].indexOf(value) !== -1) p.state = value;
    else delete p.state;
    next.portrait = p;
    return setNode(next, game || G.Game);
  }
  function setScene(value) {
    if (sceneId !== value) {
      cancelLoad();
      if (!node) renderHide('dialogue_inactive', true);
    }
    sceneId = value || null;
    refresh();
  }
  function define(options) {
    if (!options) return;
    cancelLoad();
    Object.keys(options.sources || {}).forEach(function (id) {
      var input = options.sources[id];
      var config = typeof input === 'string' ? { ownerId: id, src: input } : input;
      sources[id] = config && Object.assign({ ownerId: id }, clone(config));
      if (config) {
        delete assetStates[config.src];
        Object.keys(config.expressions || {}).forEach(function (name) { delete assetStates[config.expressions[name]]; });
      }
    });
    Object.keys(options.characters || {}).forEach(function (id) {
      var config = options.characters[id];
      if (config === null) delete characters[id];
      else characters[id] = Object.assign({}, characters[id] || {}, clone(config));
    });
    Object.keys(options.scenes || {}).forEach(function (id) {
      var scene = options.scenes[id];
      if (scene === null) delete scenes[id];
      else if (scene && typeof scene === 'object' && !Array.isArray(scene)) scenes[id] = clone(scene);
    });
    Rules.defineSpeakers(options.speakers);
    refresh();
  }
  function update(currentGame) {
    var current = currentGame || game || G.Game;
    var presentation = [current && current.state, current && current.world,
      current && current.world && current.world.mapId, !!(current && current.doorTransition),
      !!(current && current.modalBlocksDialogue), !!(current && current.player && current.player.hp > 0),
      !!(G.EditorRuntime && G.EditorRuntime.isEditing && G.EditorRuntime.isEditing())];
    if (presentation.some(function (value, index) { return value !== lastPresentation[index]; })) {
      lastPresentation = presentation;
      if (node && current) game = current;
      refresh();
    }
  }
  if (window.addEventListener) window.addEventListener('resize', refresh);
  G.Portrait = {
    define: define, setNode: setNode, refresh: refresh, update: update, clear: clear,
    show: show, showFor: showFor, hide: function () { return clear(false); },
    setScene: setScene, setState: setState,
    visible: function () { return phase === 'shown'; },
    errors: function () { return errors.slice(); },
    current: function () {
      return { id: rendered ? rendered.portraitId : null, who: node ? node.who : '',
        scene: sceneId, visible: phase === 'shown', status: phase, reason: reason,
        characterId: rendered ? rendered.characterId : null,
        targetId: target && target.shouldDisplay ? target.portraitId : null,
        targetCharacterId: target && target.shouldDisplay ? target.characterId : null,
        targetStatus: target ? target.status : 'hidden',
        expression: rendered ? rendered.expression : target && target.expression || 'neutral',
        side: rendered ? rendered.side : target && target.side || 'left',
        state: rendered ? rendered.state : target && target.state || 'speaking' };
    }
  };
})(window);
