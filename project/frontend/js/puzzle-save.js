/* Puzzle snapshots stay independent of DOM, map loading and the browser storage API. */
(function (window) {
  'use strict';

  function valid(snapshot) {
    if (!snapshot || (snapshot.version !== 1 && snapshot.version !== 2)) return false;
    if (!['clues', 'items', 'solved'].every(function (key) {
      return Array.isArray(snapshot[key]) && snapshot[key].every(function (id) { return typeof id === 'string'; });
    })) return false;
    if (snapshot.version === 2 && (!snapshot.switches || Array.isArray(snapshot.switches) || typeof snapshot.switches !== 'object' ||
      !Object.keys(snapshot.switches).every(function (id) { return typeof snapshot.switches[id] === 'boolean'; }))) return false;
    if (snapshot.room !== undefined && typeof snapshot.room !== 'string') return false;
    if (snapshot.player !== undefined && (!snapshot.player ||
      !['x', 'y', 'dirX', 'dirY'].every(function (key) { return Number.isFinite(snapshot.player[key]); }))) return false;
    if (snapshot.lowLight !== undefined && typeof snapshot.lowLight !== 'boolean') return false;
    if (snapshot.completed !== undefined && typeof snapshot.completed !== 'boolean') return false;
    if (snapshot.interacted !== undefined && (!Array.isArray(snapshot.interacted) ||
      !snapshot.interacted.every(function (id) { return typeof id === 'string'; }))) return false;
    if (snapshot.movement !== undefined && (!snapshot.movement ||
      !Number.isFinite(snapshot.movement.stamina) || snapshot.movement.stamina < 0 ||
      !Number.isFinite(snapshot.movement.recoveryDelay) || snapshot.movement.recoveryDelay < 0 ||
      typeof snapshot.movement.exhausted !== 'boolean')) return false;
    return true;
  }

  function create(getStorage, keys) {
    return {
      read: function (slot) {
        if (!Object.hasOwn(keys, slot)) return { status: 'invalid' };
        var raw;
        try { raw = getStorage().getItem(keys[slot]); }
        catch (error) { return { status: 'unavailable' }; }
        if (raw === null) return { status: 'empty' };
        try {
          var saved = JSON.parse(raw);
          // The original lab wrote a raw v1 snapshot to its automatic save key.
          if (slot === 'auto' && saved && saved.version === 1 && !saved.format && valid(saved)) {
            return { status: 'ok', snapshot: saved, savedAt: null };
          }
          if (!saved || saved.format !== 'abyss.puzzle-save' || saved.version !== 1 ||
            !Number.isFinite(saved.savedAt) || !valid(saved.snapshot)) return { status: 'invalid' };
          return { status: 'ok', snapshot: saved.snapshot, savedAt: saved.savedAt };
        } catch (error) { return { status: 'invalid' }; }
      },
      write: function (slot, snapshot) {
        if (!Object.hasOwn(keys, slot) || !valid(snapshot)) return { status: 'invalid' };
        var savedAt = Date.now();
        try {
          getStorage().setItem(keys[slot], JSON.stringify({ format: 'abyss.puzzle-save', version: 1, savedAt: savedAt, snapshot: snapshot }));
          return { status: 'ok', savedAt: savedAt };
        } catch (error) { return { status: 'unavailable' }; }
      },
      clear: function () {
        try {
          var storage = getStorage();
          Object.keys(keys).forEach(function (slot) { storage.removeItem(keys[slot]); });
          return { status: 'ok' };
        } catch (error) { return { status: 'unavailable' }; }
      }
    };
  }

  window.G.PuzzleSaves = { create: create };
})(window);
