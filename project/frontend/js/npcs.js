/* Neutral NPCs share Story's proximity / line-of-sight interactions. Definitions
   live outside map geometry, so adding a character does not invalidate saves.
   Their fixed bodies participate in Physics at the same anchors as the models. */
(function (window) {
  'use strict';
  var G = window.G, definitions = [], ids = Object.create(null);
  if (!G) return;
  var MARKER_STATES = ['ready', 'objective', 'available', 'active', 'locked', 'completed'];
  var MARKER_LABELS = { ready: '可交付', objective: '任务交谈', available: '可接取', active: '进行中',
    locked: '未解锁', completed: '已完成', talk: '交谈' };

  // Only explicit quest ownership can advertise acceptance or turn-in. A talk
  // objective points to a conversation partner, never to an alternate giver.
  function marker(id) {
    if (typeof id !== 'string') return null;
    var npc = ids[id] || ids[id.indexOf('npc.') === 0 ? id.slice(4) : ''];
    if (!npc) return null;
    var quests = G.Quests && G.Quests.list ? G.Quests.list() : [], owned = npc.quests || [];
    var buckets = { ready: [], objective: [], available: [], active: [], locked: [], completed: [] }, associated = 0;
    quests.forEach(function (quest) {
      var giver = owned.indexOf(quest.id) !== -1;
      if (giver) {
        associated++;
        if (quest.status === 'ready' && quest.canComplete) buckets.ready.push(quest.id);
        else if (quest.canAccept) buckets.available.push(quest.id);
        else if (quest.status === 'active' || quest.status === 'ready') buckets.active.push(quest.id);
        else if (quest.status === 'completed') buckets.completed.push(quest.id);
        else buckets.locked.push(quest.id);
      }
      if (quest.status !== 'active') return;
      var goals = quest.definition && quest.definition.objectives || [];
      if (goals.some(function (goal) {
        return goal.type === 'talk' && (goal.target === npc.id || goal.target === '*') &&
          (quest.progress[goal.id] || 0) < goal.count;
      })) buckets.objective.push(quest.id);
    });
    // A completed conversation is not a completed quest. Keep the check mark
    // only when every explicit commission owned by this NPC has been completed.
    if (buckets.completed.length !== associated) buckets.completed.length = 0;
    for (var i = 0; i < MARKER_STATES.length; i++) {
      var state = MARKER_STATES[i], matches = buckets[state];
      if (matches.length) return { state: state, label: MARKER_LABELS[state], questId: matches[0], count: matches.length };
    }
    return { state: 'talk', label: MARKER_LABELS.talk, questId: null, count: 0 };
  }

  G.NPCs = {
    define: function (list) {
      list.forEach(function (npc) {
        if (!npc || typeof npc.id !== 'string' || ids[npc.id] || !npc.map || !npc.at || !npc.dialogue) throw new Error('NPC 定义无效或 ID 重复');
        var copy = JSON.parse(JSON.stringify(npc));
        if (copy.quests !== undefined && (!Array.isArray(copy.quests) || copy.quests.length > 128 ||
            !copy.quests.every(function (quest, index) { return typeof quest === 'string' && quest.length > 0 && copy.quests.indexOf(quest) === index; })))
          throw new Error('NPC 任务关联必须是唯一的任务 ID 列表');
        definitions.push(copy); ids[copy.id] = copy;
        var aliases = {}; aliases[copy.name] = copy.id;
        if (G.Portrait) {
          var actor = { identityPublic: true, portraitId: copy.id, map: copy.map };
          ['identityPublic', 'identityWhen', 'visualized', 'visualWhen', 'portraitAllowed', 'portraitWhen', 'portraitId'].forEach(function (key) {
            if (copy[key] !== undefined) actor[key] = copy[key];
          });
          var cast = {}; cast[copy.id] = actor;
          G.Portrait.define({ characters: cast, speakers: aliases });
        } else if (G.PortraitRules) G.PortraitRules.defineSpeakers(aliases);
        G.Story.define([{ id: 'npc.' + copy.id, map: copy.map, at: copy.at,
          trigger: 'interact', once: false, radius: 58, label: copy.name,
          npcId: copy.id, sessionType: 'npc', hintZ: 52,
          prompt: '按 E 交谈', cmds: [{ t: 'dialogue', id: copy.dialogue }] }]);
      });
    },
    marker: marker,
    list: function (game) {
      if (!game || !game.world) return [];
      return definitions.filter(function (npc) { return npc.map === game.world.mapId; }).map(function (npc) {
        var point = G.Story.anchor(npc.at, game.world);
        return point ? { id: npc.id, name: npc.name, x: point.x, y: point.y,
          kind: 'npc', r: 12, immovable: true,
          robe: npc.robe || [76, 100, 100], yaw: npc.yaw || 0 } : null;
      }).filter(Boolean);
    }
  };
})(window);
