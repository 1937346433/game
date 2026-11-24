/* 可继续的游玩快照：只保存玩法数据，世界方法、DOM 和渲染缓存由当前版本重建。 */
(function (window) {
  'use strict';
  var G = window.G, signatures = new WeakMap();
  var PROP_STATE = ['open', 'lit', 'solid', 'broken', 'barrelHp', 'breakFlash', 'breakId', 'chestEmpty', 'chestOpen'];
  var STATES = ['playing', 'paused', 'inventory', 'story', 'item-choice', 'quests'];

  function object(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
  function finite(value) { return typeof value === 'number' && Number.isFinite(value); }
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function scalars(value, keys) {
    var out = {};
    (keys || Object.keys(value)).forEach(function (key) {
      if (key[0] === '_' || key === 'constructor' || key === 'prototype') return;
      var v = value[key];
      if (finite(v) || typeof v === 'boolean' || typeof v === 'string') out[key] = v;
    });
    return out;
  }
  function scalarRecord(value) {
    return object(value) && Object.keys(value).length <= 100 && Object.keys(value).every(function (key) {
      var v = value[key];
      return key !== '__proto__' && key !== 'constructor' && key !== 'prototype' &&
        (finite(v) || typeof v === 'boolean' || typeof v === 'string' && v.length <= 2000);
    });
  }
  function flagRecord(value) {
    return object(value) && Object.keys(value).length <= 10000 && Object.keys(value).every(function (key) {
      return key !== '__proto__' && key !== 'constructor' && key !== 'prototype' &&
        (value[key] === null || finite(value[key]) || typeof value[key] === 'boolean' || typeof value[key] === 'string');
    });
  }
  function list(value, max, check) { return Array.isArray(value) && value.length <= max && value.every(check); }
  function point(value) { return object(value) && finite(value.x) && finite(value.y); }
  function movable(value) { return scalarRecord(value) && point(value); }
  function numbers(value, keys) { return keys.every(function (key) { return finite(value[key]); }); }
  function validPlayer(p) {
    if (!scalarRecord(p)) return false;
    var defaults = G.createPlayer(0, 0);
    return Object.keys(defaults).every(function (key) {
      return typeof defaults[key] === 'number' ? finite(p[key]) : typeof p[key] === typeof defaults[key];
    }) && p.kind === 'player' && p.r > 0 && p.r <= G.TILE && p.speed > 0 && p.z >= 0;
  }
  function sourceSignature(source) {
    var text = JSON.stringify(source), hash = 2166136261;
    for (var i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return text.length + ':' + (hash >>> 0);
  }
  function signature(id) {
    var def = G.Map.get(id);
    if (!def) return null;
    if (signatures.has(def)) return signatures.get(def);
    var result = sourceSignature(G.Map.source(id));
    signatures.set(def, result);
    return result;
  }
  function propKey(p) { return [p.kind, p.x, p.y, p.tw, p.th, p.rot || 0].join(':'); }
  // 只迁移已知庭院北门版本；反向还原后必须匹配完整旧地图摘要，编辑器改图仍拒绝恢复。
  function migrateCourtyardNorthGate(entry, world) {
    var courtyard = entry.id === 'ch1.courtyard', forest = entry.id === 'ch1.forest';
    if (!courtyard && !forest) return false;
    var beforeGate = courtyard && entry.definition === '3014:372417378';
    var woodenSignature = courtyard ? '3131:3015190746' : '8623:4116749194';
    if (!beforeGate && entry.definition !== woodenSignature) return false;
    var count = courtyard ? 27 : 76, gateIndex = courtyard ? 26 : 0, row = courtyard ? 0 : 55;
    if (entry.width !== 32 || entry.height !== (courtyard ? 20 : 56) || world.props.length !== count ||
        entry.props.length !== count - (beforeGate ? 1 : 0)) return false;
    var source = copy(G.Map.source(entry.id)), gate = source.props[gateIndex];
    if (source.tiles[row] !== '###############...##############' || gate.kind !== 'door' ||
        gate.doorStyle !== 'iron-double' || gate.tw !== 3 || gate.h !== 60 || gate.doorSwing !== (courtyard ? 1 : -1) ||
        Object.keys(gate).length !== 11) return false;
    source.tiles[row] = '################.###############';
    delete gate.doorStyle; delete gate.tw; delete gate.h; delete gate.doorSwing;
    if (sourceSignature(source) !== woodenSignature) return false;
    if (beforeGate) {
      source.tiles[0] = '################################';
      delete source.markers.森林门; delete source.markers.森林来向; source.props.pop();
      if (sourceSignature(source) !== entry.definition) return false;
    }
    if (!entry.props.every(function (stored, i) {
      var p = world.props[i];
      return stored.key === propKey(!beforeGate && i === gateIndex ? Object.assign({}, p, { tw: 1 }) : p);
    })) return false;
    if (beforeGate) entry.props.push({ key: propKey(world.props[gateIndex]), state: scalars(world.props[gateIndex], PROP_STATE) });
    else entry.props[gateIndex].key = propKey(world.props[gateIndex]);
    entry.definition = signature(entry.id);
    return true;
  }
  function sceneSnapshot(state) {
    var w = state.world;
    return {
      id: w.handmade ? w.mapId : null, definition: w.handmade ? signature(w.mapId) : null,
      seed: w.seed, floor: w.floor, width: w.W, height: w.H,
      weatherTime: w._weatherTime || 0,
      props: (w.props || []).map(function (p) { return { key: propKey(p), state: scalars(p, PROP_STATE) }; }),
      enemies: state.enemies.map(function (e) { return scalars(e); }),
      bullets: state.bullets.map(function (b) { return scalars(b); }),
      pickups: state.pickups.map(function (p) { return scalars(p); }),
      blood: state.blood ? { marks: state.blood.marks.map(function (m) { return scalars(m); }), sequence: state.blood.sequence } : null,
      shards: state.breakables ? state.breakables.shards.map(function (p) { return scalars(p); }) : []
    };
  }
  function validScene(s) {
    return object(s) && (s.id === null || typeof s.id === 'string') &&
      (s.id === null || typeof s.definition === 'string') && finite(s.seed) && Number.isInteger(s.floor) && s.floor > 0 &&
      Number.isInteger(s.width) && s.width > 0 && s.width <= 256 && Number.isInteger(s.height) && s.height > 0 && s.height <= 256 &&
      finite(s.weatherTime) && s.weatherTime >= 0 &&
      list(s.props, 4096, function (p) { return object(p) && typeof p.key === 'string' && scalarRecord(p.state); }) &&
      list(s.enemies, 4096, function (e) { return movable(e) && Object.hasOwn(G.ENEMY_TYPES, e.type) &&
        numbers(e, ['hp', 'maxHp', 'r', 'speed', 'dmg', 'aggro', 'attackCd', 'faceYaw', 'anim', 'wobble']) &&
        e.maxHp > 0 && e.r > 0 && typeof e.alive === 'boolean'; }) &&
      list(s.bullets, 4096, function (b) { return movable(b) && finite(b.vx) && finite(b.vy) && finite(b.r) && finite(b.dmg) && finite(b.life); }) &&
      list(s.pickups, 4096, function (p) { return movable(p) && ['coin', 'heart'].includes(p.type) && finite(p.life) && (p.type !== 'coin' || finite(p.value)); }) &&
      list(s.shards, 120, movable) && (!s.blood || object(s.blood) && finite(s.blood.sequence) && list(s.blood.marks, 48, movable));
  }
  function valid(s) {
    if (!object(s) || s.format !== 'abyss.session' || s.version !== 1 || !['story', 'endless'].includes(s.kind) ||
        !finite(s.savedAt) || !finite(s.seedBase) || !finite(s.elapsed) || s.elapsed < 0 || !finite(s.time) ||
        !STATES.includes(s.state) || !scalarRecord(s.stats) || !['kills', 'coins', 'dealt', 'taken'].every(function (k) { return finite(s.stats[k]) && s.stats[k] >= 0; }) ||
        !validPlayer(s.player) ||
        s.player.hp <= 0 || s.player.hp > s.player.maxHp || s.player.maxStamina <= 0 || s.player.stamina < 0 || s.player.stamina > s.player.maxStamina ||
        !object(s.story) || !flagRecord(s.story.flags) || !flagRecord(s.story.seen) || !flagRecord(s.story.interactions) ||
        !object(s.effects) || !['fireflies', 'flame'].every(function (k) { return s.effects[k] === null || finite(s.effects[k]) && s.effects[k] > 0 && s.effects[k] <= (k === 'fireflies' ? 60 : 120); }) ||
        !object(s.restart) || !finite(s.restart.hp) || s.restart.hp <= 0 || !scalarRecord(s.restart.movement) ||
        !numbers(s.restart.movement, ['stamina', 'recoveryDelay']) || typeof s.restart.movement.exhausted !== 'boolean' ||
        (s.itemChoice !== null && (!object(s.itemChoice) || typeof s.itemChoice.eventId !== 'string' ||
          s.itemChoice.selected !== null && typeof s.itemChoice.selected !== 'string')) ||
        (s.restart.at !== null && !point(s.restart.at)) || (s.restart.face !== null && (!list(s.restart.face, 2, finite) || s.restart.face.length !== 2)) ||
        !list(s.scenes, 256, validScene) || !s.scenes.length) return false;
    var current = s.scenes.filter(function (scene) { return scene.id === s.currentMap; });
    if (current.length !== 1 || (s.kind === 'story') !== (typeof s.currentMap === 'string') ||
        s.kind === 'endless' && s.scenes.length !== 1 || new Set(s.scenes.map(function (scene) { return scene.id; })).size !== s.scenes.length) return false;
    var w = current[0];
    return s.player.x >= 0 && s.player.y >= 0 && s.player.x < w.width * G.TILE && s.player.y < w.height * G.TILE &&
      (s.kind === 'story' ? s.scenes.every(function (scene) { return typeof scene.id === 'string'; }) : s.currentMap === null) &&
      (!G.Story.validRuntime || G.Story.validRuntime(s.runtime));
  }
  function capture(game) {
    if (!game.world || !game.player || game.player.hp <= 0 || !STATES.includes(game.state)) return null;
    game.rememberScene();
    var story = {}; G.Story.flush(story);
    var scenes = game.world.handmade ? Object.keys(game.sceneStates).filter(function (id) {
      return game.sceneStates[id].world._mapDefinition === G.Map.get(id);
    }).map(function (id) { return sceneSnapshot(game.sceneStates[id]); }) : [sceneSnapshot({
      world: game.world, enemies: game.enemies, bullets: game.bullets, pickups: game.pickups,
      blood: G.Blood && G.Blood.capture(game), breakables: G.Breakables && G.Breakables.capture(game)
    })];
    var result = {
      format: 'abyss.session', version: 1, savedAt: Date.now(), kind: game.world.handmade ? 'story' : 'endless',
      currentMap: game.currentMap, seedBase: game.seedBase, elapsed: game.elapsed, time: game.time,
      state: game.state, player: scalars(game.player, Object.keys(G.createPlayer(0, 0))), stats: scalars(game.stats),
      story: copy(story.story), runtime: G.Story.captureRuntime(), scenes: scenes,
      itemChoice: G.ItemChoice && G.ItemChoice.capture ? G.ItemChoice.capture() : null,
      effects: { fireflies: G.Fireflies ? G.Fireflies.remaining(game) || null : null,
        flame: G.BottledFlame ? G.BottledFlame.remaining(game) || null : null },
      restart: { hp: game.layerStartHp, movement: copy(game.layerStartMovement),
        at: game.layerStartAt ? copy(game.layerStartAt) : null, face: game.layerStartFace ? game.layerStartFace.slice() : null }
    };
    return valid(result) ? result : null;
  }
  function prepare(snapshot) {
    if (!valid(snapshot)) throw new Error('存档格式不完整，原存档已保留。');
    var s = copy(snapshot), scenes = Object.create(null), current;
    s.scenes.forEach(function (entry) {
      var w;
      if (entry.id !== null) {
        if (!G.Map.has(entry.id)) throw new Error('存档场景已被修改或移除，原存档已保留。');
        w = G.Map.build(entry.id);
        if (signature(entry.id) !== entry.definition && !migrateCourtyardNorthGate(entry, w))
          throw new Error('存档场景已被修改或移除，原存档已保留。');
      } else {
        w = Object.create(G.World);
        w.W = entry.width; w.H = entry.height;
        w.generate(entry.seed, entry.floor);
      }
      if (!w || w.W !== entry.width || w.H !== entry.height || w.props.length !== entry.props.length ||
          !w.props.every(function (p, i) { return propKey(p) === entry.props[i].key; })) throw new Error('存档与当前场景布局不匹配，原存档已保留。');
      w.props.forEach(function (p, i) { Object.assign(p, scalars(entry.props[i].state, PROP_STATE)); });
      w._weatherTime = entry.weatherTime;
      var state = { world: w,
        enemies: entry.enemies.map(function (e) { return Object.assign(G.createEnemy(e.type, entry.floor), scalars(e)); }),
        bullets: entry.bullets, pickups: entry.pickups,
        breakables: { world: w, grid: w.grid, shards: entry.shards },
        blood: { world: w, grid: w.grid, marks: entry.blood ? entry.blood.marks : [], sequence: entry.blood ? entry.blood.sequence : 0 }
      };
      if (entry.id !== null) scenes[entry.id] = state;
      if (entry.id === s.currentMap) current = state;
    });
    var player = Object.assign(G.createPlayer(s.player.x, s.player.y), scalars(s.player, Object.keys(G.createPlayer(0, 0))));
    // A half-finished strike has transient contacts/input; never replay it on load.
    if (G.PlayerAttack) G.PlayerAttack.reset(player);
    return { snapshot: s, scenes: scenes, current: current, player: player };
  }
  G.SessionSave = { capture: capture, prepare: prepare, valid: valid, states: STATES };
})(window);
