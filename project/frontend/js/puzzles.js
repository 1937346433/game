(function (window) {
  'use strict';

  var G = window.G;

  function create(definition, snapshot) {
    var state = { clues: new Set(), items: new Set(), solved: new Set() };
    var switches = Object.create(null);
    Object.keys(definition.switches || {}).forEach(function (id) {
      switches[id] = definition.switches[id].initial === true;
    });
    if (snapshot && (snapshot.version === 1 || snapshot.version === 2)) {
      Object.keys(state).forEach(function (kind) {
        if (!Array.isArray(snapshot[kind])) return;
        var catalog = kind === 'solved' ? definition.locks : definition[kind];
        snapshot[kind].forEach(function (id) {
          if (typeof id === 'string' && Object.hasOwn(catalog, id)) state[kind].add(id);
        });
      });
      if (snapshot.version === 2 && snapshot.switches && typeof snapshot.switches === 'object') {
        Object.keys(switches).forEach(function (id) {
          if (Object.hasOwn(snapshot.switches, id) && typeof snapshot.switches[id] === 'boolean') {
            switches[id] = snapshot.switches[id];
          }
        });
      }
    }

    function missingSwitches(id) {
      if (!Object.hasOwn(definition.locks, id)) return [];
      return (definition.locks[id].requires || []).filter(function (required) { return switches[required] !== true; });
    }

    return {
      isOn: function (id) { return switches[id] === true; },
      toggleSwitch: function (id) {
        if (!Object.hasOwn(switches, id)) return 'unknown';
        switches[id] = !switches[id];
        return switches[id];
      },
      isSolved: function (id) { return state.solved.has(id); },
      missingSwitches: missingSwitches,
      discover: function (id) {
        if (!Object.hasOwn(definition.clues, id) || state.clues.has(id)) return false;
        state.clues.add(id);
        return true;
      },
      collect: function (id) {
        if (!Object.hasOwn(definition.items, id) || state.items.has(id)) return false;
        state.items.add(id);
        return true;
      },
      attempt: function (id, input) {
        if (!Object.hasOwn(definition.locks, id)) return 'unknown';
        if (state.solved.has(id)) return 'open';
        if (missingSwitches(id).length) return 'condition';
        input = input || {};
        var lock = definition.locks[id];
        if (lock.item && (input.item !== lock.item || !state.items.has(lock.item))) return 'item';
        if (lock.code && input.code !== lock.code) return 'code';
        state.solved.add(id);
        return 'opened';
      },
      snapshot: function () {
        return { version: 2, clues: Array.from(state.clues), items: Array.from(state.items), solved: Array.from(state.solved),
          switches: Object.assign({}, switches) };
      }
    };
  }

  function nearby(targets, player, visible) {
    var best = null;
    var bestDistance = Infinity;
    targets.forEach(function (target) {
      var distance = Math.hypot(target.x - player.x, target.y - player.y);
      if (distance <= target.radius && distance < bestDistance && visible(target)) {
        best = target;
        bestDistance = distance;
      }
    });
    return best;
  }

  G.Puzzles = { create: create, nearby: nearby };
})(window);
