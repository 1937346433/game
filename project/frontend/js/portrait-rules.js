/* One dialogue portrait policy for Story, NPCs, restored sessions and layout.
   This module only normalizes data and decides; portrait.js owns rendering. */
(function (window) {
  'use strict';
  var G = window.G;
  if (!G) return;
  function normalizePortraitPolicy(value) {
    const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    const invalid = () => ({ mode: 'invalid' });
    const nonempty = v => typeof v === 'string' && v.trim().length > 0;
    const data = (v, depth, parents) => {
      if (depth > 32) return false;
      if (v === undefined || v === null || ['string', 'boolean'].includes(typeof v)) return true;
      if (typeof v === 'number') return Number.isFinite(v);
      if (typeof v !== 'object' || parents.includes(v)) return false;
      return Object.keys(v).every(key => data(v[key], depth + 1, parents.concat([v])));
    };

    if (value === undefined || value === true) return { mode: 'auto' };
    if (value === null || value === false) return { mode: 'hide' };
    if (typeof value === 'string') return nonempty(value)
      ? { mode: 'show', id: value } : invalid();
    if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
    try { if (!data(value, 0, [])) return invalid(); } catch (e) { return invalid(); }

    const p = Object.assign({}, value);
    if (p.mode === undefined) {
      if (own(p, 'id') && p.id === null) return { mode: 'hide' };
      p.mode = own(p, 'id') || own(p, 'targetId') ? 'show' : 'auto';
    }
    if (!['auto', 'show', 'hide'].includes(p.mode)) return invalid();
    if (p.mode !== 'show' && (own(p, 'id') || own(p, 'targetId'))) return invalid();
    if (own(p, 'id') && !nonempty(p.id)) return invalid();
    if (own(p, 'targetId') && !nonempty(p.targetId)) return invalid();
    return p;
  }

  function decidePortrait(c) {
    const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    const hidden = reason => ({
      shouldDisplay: false, visible: false, status: 'hidden', reason,
      characterId: null, portraitId: null, renderedPortraitId: null
    });
    const n = c.node;
    if (c.gameState !== 'story' || !c.storyActive || !c.dialogueVisible || !n)
      return hidden('dialogue_inactive');
    if (!['say', 'choice'].includes(n.t)) return hidden('no_display_node');
    if (c.transitioning || c.modalBlocksDialogue) return hidden('presentation_blocked');
    if (c.layoutAllowsPortrait !== true) return hidden('layout_blocked');

    const raw = n.portrait === undefined ? c.defaultPortrait : n.portrait;
    const p = normalizePortraitPolicy(raw);
    if (p.mode === 'invalid') return hidden('invalid_policy');
    if (p.mode === 'hide') return hidden('explicit_hide');
    if (!['speech', 'thought', 'narration', 'document', 'system'].includes(n.dialogueType))
      return hidden('invalid_dialogue_type');
    if (['document', 'system'].includes(n.dialogueType)) return hidden('text_only');
    if (n.speakerId === 'unknown') return hidden('unknown_speaker');

    let characterId;
    if (n.dialogueType === 'narration') {
      if (p.mode !== 'show' || !p.targetId) return hidden('narration_without_focus');
      characterId = p.targetId;
    } else {
      if (typeof n.speakerId !== 'string' || !n.speakerId.trim())
        return hidden('speaker_missing');
      characterId = n.speakerId;
      if (p.targetId && p.targetId !== characterId) return hidden('subject_mismatch');
    }
    if (own(p, 'visibleWhen')) {
      if (typeof c.testCondition !== 'function') return hidden('condition_context_missing');
      try {
        if (!c.testCondition(p.visibleWhen)) return hidden('condition_false');
      } catch (e) { return hidden('condition_error'); }
    }
    if (c.storyAllowsPortrait === false) return hidden('story_blocked');

    const characters = c.characters || {};
    const actor = own(characters, characterId) ? characters[characterId] : null;
    if (!actor) return hidden('character_unregistered');
    if (actor.identityPublic !== true) return hidden('identity_unrevealed');
    if (actor.visualized !== true) return hidden('voice_only');
    if (actor.portraitAllowed === false) return hidden('character_blocked');

    const portraitId = p.id || actor.portraitId;
    const sources = c.sources || {};
    const asset = typeof portraitId === 'string' && own(sources, portraitId)
      ? sources[portraitId] : null;
    if (!asset || typeof asset.src !== 'string' || !asset.src.trim())
      return hidden('asset_missing');
    if (asset.ownerId !== characterId) return hidden('asset_owner_mismatch');

    const requested = typeof p.expression === 'string' && p.expression
      ? p.expression : 'neutral';
    const expressions = asset.expressions || {};
    const alternative = own(expressions, requested) ? expressions[requested] : null;
    const hasExpression = typeof alternative === 'string' && !!alternative.trim();
    const src = hasExpression ? alternative : asset.src;
    const assetState = (c.assetStates || {})[src] || 'unrequested';
    if (assetState === 'failed') return hidden('asset_error');
    if (!['unrequested', 'loading', 'ready'].includes(assetState))
      return hidden('invalid_asset_state');

    const defaultState = n.dialogueType === 'thought' || n.dialogueType === 'narration'
      ? 'thinking' : n.t === 'choice' ? 'listening' : 'speaking';
    const state = ['speaking', 'listening', 'thinking', 'tense'].includes(p.state)
      ? p.state : defaultState;
    const side = ['left', 'right'].includes(p.side) ? p.side
      : asset.side === 'right' ? 'right' : 'left';
    const ready = assetState === 'ready';
    return {
      shouldDisplay: true, visible: ready, status: ready ? 'shown' : 'loading',
      reason: ready ? 'eligible' : 'asset_loading',
      characterId, portraitId, renderedPortraitId: ready ? portraitId : null,
      src, expression: hasExpression ? requested : 'neutral', state, side
    };
  }

  var speakerAliases = {
    '你': 'wanderer', '主角': 'wanderer', '剑士': 'wanderer', '旅人': 'wanderer'
  };
  var types = ['speech', 'thought', 'narration', 'document', 'system'];
  function own(value, key) { return Object.prototype.hasOwnProperty.call(value, key); }
  function aliasOf(who) {
    var label = typeof who === 'string' ? who.trim() : '';
    if (!label || label === '旁白') return { type: 'narration', id: null };
    if (['石柱', '石碑', '碑文', '书信'].indexOf(label) !== -1)
      return { type: 'document', id: null };
    if (['???', '？？？', '不明声音', '未知声音'].indexOf(label) !== -1)
      return { type: 'speech', id: 'unknown' };
    if (['系统', '系统测试', '教程'].indexOf(label) !== -1)
      return { type: 'system', id: null };
    return { type: 'speech', id: own(speakerAliases, label) ? speakerAliases[label] : null };
  }
  function normalizeNode(cmd, defaults) {
    cmd = cmd || {}; defaults = defaults || {};
    var hasSpeaker = cmd.speakerId !== undefined, hasType = cmd.dialogueType !== undefined;
    var hasWho = cmd.who !== undefined;
    var legacy = aliasOf(cmd.who), type = hasType ? cmd.dialogueType : legacy.type;
    var speaker = hasSpeaker ? cmd.speakerId : hasType ? null : legacy.id;
    if (!hasSpeaker && !hasType && hasWho && typeof cmd.who === 'string' && cmd.who.trim() &&
        defaults.npcId && cmd.who.trim() === String(defaults.name || '').trim()) {
      speaker = defaults.npcId;
      if (!hasType) type = 'speech';
    }
    if (!hasType && hasSpeaker) type = speaker === null ? 'narration' : 'speech';
    if (!hasSpeaker && !hasWho && defaults.npcId &&
        (!hasType || type === 'speech' || type === 'thought')) {
      speaker = defaults.npcId;
      if (!hasType) type = 'speech';
    }
    if (!hasSpeaker && ['narration', 'document', 'system'].indexOf(type) !== -1) speaker = null;
    var who = hasWho && typeof cmd.who === 'string' ? cmd.who :
      speaker && speaker === defaults.npcId ? defaults.name || '' : '';
    var portrait = cmd.portrait === undefined ? defaults.portrait : cmd.portrait;
    return {
      t: cmd.t, dialogueType: type, speakerId: speaker, who: who,
      text: cmd.text === undefined || cmd.text === null ? '' : String(cmd.text),
      portrait: normalizePortraitPolicy(portrait),
      sessionType: cmd.sessionType === 'npc' || defaults.sessionType === 'npc' ? 'npc' : 'story'
    };
  }
  function validNode(cmd, defaults) {
    if (!cmd || typeof cmd !== 'object') return false;
    if (cmd.dialogueType !== undefined && types.indexOf(cmd.dialogueType) === -1) return false;
    if (cmd.speakerId !== undefined && cmd.speakerId !== null &&
        (typeof cmd.speakerId !== 'string' || !cmd.speakerId.trim())) return false;
    if (cmd.who !== undefined && typeof cmd.who !== 'string') return false;
    if (cmd.sessionType !== undefined && ['npc', 'story'].indexOf(cmd.sessionType) === -1) return false;
    if (defaults && defaults.sessionType === 'npc' && cmd.sessionType === 'story') return false;
    var node = normalizeNode(cmd, defaults);
    if (node.portrait.mode === 'invalid') return false;
    if (['speech', 'thought'].indexOf(node.dialogueType) !== -1 &&
        (typeof node.speakerId !== 'string' || !node.speakerId.trim())) return false;
    if (['speech', 'thought'].indexOf(node.dialogueType) !== -1 &&
        node.portrait.targetId && node.portrait.targetId !== node.speakerId) return false;
    return true;
  }
  function defineSpeakers(map) {
    if (!map) return;
    Object.keys(map).forEach(function (who) {
      if (map[who] === null || typeof map[who] === 'string') speakerAliases[who] = map[who];
    });
  }
  function layoutFor(node, width) {
    return node && node.sessionType === 'npc' && typeof width === 'number' && width <= 700
      ? 'npc-fullscreen' : 'inline';
  }
  G.PortraitRules = {
    normalizePolicy: normalizePortraitPolicy, normalizeNode: normalizeNode,
    validNode: validNode, defineSpeakers: defineSpeakers, layoutFor: layoutFor,
    decide: decidePortrait
  };

})(window);
