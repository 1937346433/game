/* Render study v2. Loaded only by render-comparison.html. */
(function (window) {
  'use strict';
  var G = window.G;
  if (!G || !G.RenderStudyRig || !G.RenderStudyLights) throw new Error('候选模型或灯光模块未加载');
  var mode = 'original', scope = 'both', frozen = false, scene = 'hall';
  var originalLights = G.Lights, candidateLights = G.RenderStudyLights;
  var originalSample = G.PlayerRig.sample, originalDraw = G.Views.entities.drawPlayer;
  var originalProp = G.Views.props.drawProp, originalFrame = G.Game.frame;
  var originalRender = G.Game.render, originalUpdate = G.Game.update;
  var originalSetQuality = G.Render3D.setQuality;
  var color = new Float64Array(3), eye = new Float64Array(3), specular = new Float64Array(3);
  var vx = 0, vy = 0, vz = 1, snx = 0, sny = 0, snz = 1, fresnel = 1;
  var materials = {
    stone: { name: 'stone', spec: 0, power: 8, wrap: 0, diffuse: 1, ao: 1 },
    wood: { name: 'wood', spec: .018, power: 8, wrap: .035, diffuse: .99, ao: .9 },
    cloth: { name: 'cloth', spec: 0, power: 8, wrap: .12, diffuse: 1, ao: .65 },
    skin: { name: 'skin', spec: .025, power: 16, wrap: .16, diffuse: .98, ao: .5 },
    leather: { name: 'leather', spec: .045, power: 12, wrap: .03, diffuse: .98, ao: .8 },
    steel: { name: 'steel', spec: .36, power: 24, wrap: 0, diffuse: .88, ao: .85 },
    brass: { name: 'brass', spec: .40, power: 28, wrap: 0, diffuse: .86, ao: .85 },
    edge: { name: 'edge', spec: .50, power: 40, wrap: 0, diffuse: .87, ao: .8 }
  };
  var playerMaterials = ['steel','cloth','cloth','skin','leather','steel','brass','cloth',
    'cloth','cloth','steel','cloth','skin','edge','cloth'];
  var material = materials.stone, api;
  var sampleCapacity = 240, cursor = 0, count = 0, warmup = 30, lastStamp = 0;
  var renderTimes = new Float64Array(sampleCapacity), workTimes = new Float64Array(sampleCapacity);
  var intervals = new Float64Array(sampleCapacity), updateMs = 0;
  var history = {}, contextKey = '', studyReady = false, lastMeasuredWorld = null;
  // Cached one-bounce diffuse approximation, incrementally built within 2 MiB.
  var probeWorld = null, probeBuild = -1, probes = null, ready = null, probeW = 0, probeH = 0;
  var probeStep = 16, probeCursor = 0, probeCount = 0, probeMs = 0, probeBytes = 0;
  var irradiance = new Float64Array(4), dirs = [[1,0],[-1,0],[0,1],[0,-1]];
  var probeBudget = 2 * 1024 * 1024;

  function modelEnabled() { return mode === 'enhanced' && scope !== 'lighting'; }
  function lightingEnabled() { return mode === 'enhanced' && scope !== 'model'; }
  function setMaterial(value) { material = value; api.material = value; }
  function clearSamples() { cursor = count = 0; warmup = 30; lastStamp = 0; }
  function percentile(values, n, f) {
    if (!n) return 0;
    var sorted = Array.from(values.subarray(0, n)).sort(function (a, b) { return a - b; });
    return sorted[Math.min(n - 1, Math.ceil(n * f) - 1)];
  }
  function captureSamples() {
    if (count < 30 || frozen || G.Game.state !== 'playing') return;
    history[mode] = { mode: mode, scope: scope, scene: scene, quality: G.Render3D.quality().level,
      render: percentile(renderTimes, count, .5), workP95: percentile(workTimes, count, .95),
      intervalP95: percentile(intervals, count, .95), samples: count };
  }
  function setMode(value) {
    captureSamples(); mode = value === 'enhanced' ? 'enhanced' : 'original';
    G.Lights = lightingEnabled() ? candidateLights : originalLights;
    clearSamples(); G.Input.clear(); return mode;
  }
  function setScope(value) {
    scope = value === 'model' || value === 'lighting' ? value : 'both';
    history = {}; G.Lights = lightingEnabled() ? candidateLights : originalLights;
    clearSamples(); return scope;
  }
  G.Render3D.setQuality = function (quality) {
    var changed = originalSetQuality.call(this, quality);
    if (changed) { history = {}; clearSamples(); }
    return changed;
  };

  function makeProbes(world, build) {
    probeWorld = world; probeBuild = build; probeCursor = probeCount = 0; probeStep = 16;
    do {
      probeW = Math.ceil(world.W * G.TILE / probeStep); probeH = Math.ceil(world.H * G.TILE / probeStep);
      if (probeW * probeH * 17 <= probeBudget) break; probeStep *= 2;
    } while (probeStep < 1024);
    probes = new Float32Array(probeW * probeH * 4); ready = new Uint8Array(probeW * probeH);
    probeBytes = probes.byteLength + ready.byteLength;
  }
  function bakeProbe(index) {
    var x = (index % probeW + .5) * probeStep, y = (Math.floor(index / probeW) + .5) * probeStep;
    var world = probeWorld, T = G.TILE, tx = Math.floor(x / T), ty = Math.floor(y / T), at = index * 4;
    if (world.isWall(tx, ty)) { ready[index] = 2; return; }
    var floor = candidateLights.studyProbe(x, y, .6, 0, 0, 1);
    var r = floor[0] * .20 * .72, g = floor[1] * .20 * .68, b = floor[2] * .20 * .58, enclosure = 0;
    for (var d = 0; d < 4; d++) {
      var dx = dirs[d][0], dy = dirs[d][1];
      for (var distance = 8; distance <= 48; distance += 8) {
        var sx = x + dx * distance, sy = y + dy * distance;
        if (!world.isWall(Math.floor(sx / T), Math.floor(sy / T))) continue;
        var weight = 1 - distance / 56; enclosure += weight;
        // First room-facing wall only; direct light has the same occlusion path.
        var wall = candidateLights.studyProbe(sx - dx * 6, sy - dy * 6, 18, -dx, -dy, 0);
        r += wall[0] * .09 * weight; g += wall[1] * .095 * weight; b += wall[2] * .09 * weight;
        break;
      }
    }
    probes[at] = Math.min(.13, r); probes[at + 1] = Math.min(.13, g); probes[at + 2] = Math.min(.13, b);
    probes[at + 3] = Math.min(.24, enclosure * .075); ready[index] = 1;
  }
  function buildProbes(game) {
    if (!game.world || !lightingEnabled()) return;
    var start = performance.now(), build = candidateLights.shadowStats().builds;
    if (probeWorld !== game.world || build !== probeBuild) makeProbes(game.world, build);
    if (probeCount === ready.length) { probeMs = 0; return; }
    var px = game.player ? Math.floor(game.player.x / probeStep) : 0;
    var py = game.player ? Math.floor(game.player.y / probeStep) : 0, work = 0;
    // Nearest probes first; at most 32 cells and a .7 ms cooperative time slice.
    near: for (var dy = -3; dy <= 3 && work < 16; dy++) for (var dx = -3; dx <= 3 && work < 16; dx++) {
      var gx = px + dx, gy = py + dy, near = gy * probeW + gx;
      if (gx < 0 || gy < 0 || gx >= probeW || gy >= probeH || ready[near]) continue;
      bakeProbe(near); probeCount++; work++;
      if (performance.now() - start >= .7) break near;
    }
    while (probeCursor < ready.length && work < 32 && performance.now() - start < .7) {
      if (!ready[probeCursor]) { bakeProbe(probeCursor); probeCount++; work++; }
      probeCursor++;
    }
    probeMs = performance.now() - start;
  }
  function sampleProbes(x, y, z, nx, ny) {
    irradiance.fill(0);
    if (!probes || !probeWorld) return;
    x += nx * 2; y += ny * 2;
    var tx = Math.floor(x / G.TILE), ty = Math.floor(y / G.TILE);
    if (probeWorld.isWall(tx, ty)) return;
    var u = x / probeStep - .5, v = y / probeStep - .5, ix = Math.floor(u), iy = Math.floor(v);
    var fx = u - ix, fy = v - iy, total = 0;
    for (var row = 0; row < 2; row++) for (var col = 0; col < 2; col++) {
      var cx = ix + col, cy = iy + row, id = cy * probeW + cx;
      if (cx < 0 || cy < 0 || cx >= probeW || cy >= probeH || ready[id] !== 1) continue;
      var gx = Math.floor((cx + .5) * probeStep / G.TILE), gy = Math.floor((cy + .5) * probeStep / G.TILE);
      // Interpolation cannot jump across a closed corner or solid cell.
      if (gx !== tx && probeWorld.isWall(gx, ty) || gy !== ty && probeWorld.isWall(tx, gy)) continue;
      if (probeStep > G.TILE && (gx !== tx || gy !== ty) && !candidateLights.rayClear(probeWorld, x, y, gx, gy)) continue;
      var weight = (col ? fx : 1 - fx) * (row ? fy : 1 - fy);
      var at = id * 4;
      irradiance[0] += probes[at] * weight; irradiance[1] += probes[at+1] * weight;
      irradiance[2] += probes[at+2] * weight; irradiance[3] += probes[at+3] * weight;
      total += weight;
    }
    var scale = total > .001 ? 1 / (total * (1 + Math.max(0, z) * .018)) : 0;
    irradiance[0] *= scale; irradiance[1] *= scale; irradiance[2] *= scale; irradiance[3] *= scale;
  }

  function beginLight(x, y, z, nx, ny, nz) {
    specular.fill(0); snx = nx; sny = ny; snz = nz;
    if (!material.spec) return;
    vx = eye[0] - x; vy = eye[1] - y; vz = eye[2] - z;
    var inv = 1 / Math.sqrt(vx * vx + vy * vy + vz * vz || 1);
    vx *= inv; vy *= inv; vz *= inv;
    var grazing = 1 - Math.max(0, nx * vx + ny * vy + nz * vz);
    fresnel = .72 + .28 * grazing * grazing * grazing * grazing * grazing;
  }
  function addLight(light, dx, dy, dz, d2, visibilityAttenuation) {
    if (!material.spec) return;
    var inv = 1 / Math.sqrt(Math.max(1, d2)), lx = dx * inv, ly = dy * inv, lz = dz * inv;
    var nl = snx * lx + sny * ly + snz * lz;
    if (nl <= 0) return;
    var hx = lx + vx, hy = ly + vy, hz = lz + vz;
    var nh = Math.max(0, (snx * hx + sny * hy + snz * hz) / Math.sqrt(hx * hx + hy * hy + hz * hz || 1));
    var k = Math.pow(nh, material.power) * material.spec * fresnel * nl * light.kf * visibilityAttenuation;
    specular[0] += light.r * k; specular[1] += light.g * k; specular[2] += light.b * k;
  }
  function shade(nx, ny, nz, cr, cg, cb, x, y, z, r, g, b) {
    sampleProbes(x, y, z, nx, ny);
    // AO attenuates ambient only. The renderer applies its normal visibility
    // mask after bounce/specular, preserving dark and occluded rooms.
    var ao = irradiance[3] * material.ao, L = G.Lights, bounce = .65 + .35 * Math.max(0, -nz);
    var metal = material === materials.steel || material === materials.brass || material === materials.edge;
    var tr = metal ? cr / 255 : 1, tg = metal ? cg / 255 : 1, tb = metal ? cb / 255 : 1;
    color[0] = Math.max(0, r * material.diffuse - cr * L.ambR * ao) + cr * irradiance[0] * bounce + 255 * Math.min(.45, specular[0]) * tr;
    color[1] = Math.max(0, g * material.diffuse - cg * L.ambG * ao) + cg * irradiance[1] * bounce + 255 * Math.min(.45, specular[1]) * tg;
    color[2] = Math.max(0, b * material.diffuse - cb * L.ambB * ao) + cb * irradiance[2] * bounce + 255 * Math.min(.45, specular[2]) * tb;
  }

  G.Views.entities.drawPlayer = function (player, time) {
    var previous = material;
    if (modelEnabled()) G.PlayerRig.sample = function (p) { return G.RenderStudyRig.deformFrom(originalSample(p)); };
    setMaterial(materials.cloth);
    try {
      originalDraw.call(this, player, time);
      if (lightingEnabled()) {
        var pose = originalSample(player), m = pose.matrices;
        for (var i = 0; i < 2; i++) {
          var at = (i ? 19 : 16) * 12, height = Math.max(0, m[at + 11]);
          G.RenderStudyPort.shadowDisc(m[at + 3], m[at + 7], 3.8 + height * .07, .38 * Math.exp(-height * .18));
        }
      }
    } finally { G.PlayerRig.sample = originalSample; setMaterial(previous); }
  };
  G.Views.props.drawProp = function (prop, time) {
    var previous = material;
    setMaterial(prop.kind === 'lamp' ? materials.brass :
      /^(crate|shelf|desk|chair|bench|door|chest)$/.test(prop.kind) ? materials.wood : materials.stone);
    try { return originalProp.call(this, prop, time); } finally { setMaterial(previous); }
  };
  var candidateFrame = candidateLights.frame;
  candidateLights.frame = function (game, cx, cy) {
    var result = candidateFrame.call(this, game, cx, cy);
    buildProbes(game); return result;
  };

  G.Game.frame = function (ts) {
    var start = performance.now(), interval = lastStamp ? ts - lastStamp : 0;
    lastStamp = ts;
    originalFrame.call(this, ts);
    var work = performance.now() - start;
    if (frozen || !studyReady) return;
    if (document.hidden || G.Game.state !== 'playing' || G.Game.doorTransition) { clearSamples(); return; }
    if (interval <= 0) return;
    // Count visible long frames too: dropping them would hide actual stalls.
    var actualMap = G.Game.currentMap || scene;
    var actualScene = actualMap === 'preview.render-study' ? 'studio' : actualMap.replace(/^ch1\./, '');
    if (/^(hall|cellar|courtyard|studio)$/.test(actualScene)) scene = actualScene;
    var key = actualMap + ':' + scope + ':' + G.Render3D.quality().level;
    if (key !== contextKey || G.Game.world !== lastMeasuredWorld) {
      contextKey = key; lastMeasuredWorld = G.Game.world; history = {}; clearSamples(); return;
    }
    if (warmup) { warmup--; return; }
    renderTimes[cursor] = api.lastRenderMs; workTimes[cursor] = work; intervals[cursor] = interval;
    cursor = (cursor + 1) % sampleCapacity; count = Math.min(count + 1, sampleCapacity);
  };
  G.Game.update = function (dt) {
    if (frozen) return;
    var start = performance.now(); originalUpdate.call(this, dt); updateMs = performance.now() - start;
  };
  G.Game.render = function (dt) {
    var start = performance.now(); setMaterial(materials.stone);
    originalRender.call(this, frozen ? .000001 : dt);
    api.lastRenderMs = performance.now() - start;
  };

  function setupDemo(nextScene) {
    scene = /^(hall|cellar|courtyard|studio)$/.test(nextScene) ? nextScene : scene;
    var map = scene === 'studio' ? 'preview.render-study' : 'ch1.' + scene;
    if (scene === 'studio') G.Map.define(map, { name: '材质采样室', seed: 7301, light: .9, gate: false,
      spawn: [9,10], showExit: false, tiles: Array.from({length: 18}, function (_, y) {
        return y === 0 || y === 17 ? '####################' : '#AAAAAAAAAAAAAAAAAA#';
      }), props: [{kind:'lamp',at:[7,8],lit:true}, {kind:'lamp',at:[12,10],lit:true},
        {kind:'crate',at:[6,11]}, {kind:'pillar',at:[12,6]}, {kind:'desk',at:[14,11]}] }, true);
    var game = G.Game;
    game.mode = null; game.save = G.Save.defaults(); game._activeSession = false;
    game.startStory(map);
    if (game.currentMap !== map || !game.player) throw new Error(G.Map.errors().join('；') || '场景无法载入');
    // Suppress the automatic introduction, retaining normal E interactions.
    G.Story.suspendRuntime();
    game.mode = null; game.state = 'playing'; game.time = 3; game.elapsed = 0; game.doorTransition = null;
    if (scene === 'hall' || scene === 'studio') { game.player.x = 9.5 * G.TILE; game.player.y = 10.7 * G.TILE; }
    game.player.dirX = Math.SQRT1_2; game.player.dirY = Math.SQRT1_2; game.player.facing = Math.PI / 4;
    game.bullets = []; game.pickups = []; game.portalReady = game.enemies.length === 0;
    G.Input.clear(); G.Camera.shake = 0;
    G.Camera.snapTo(game.player.x, game.player.y, game.world); G.Render3D.snap(game.player.x, game.player.y);
    originalLights.reset(); candidateLights.reset(); probeWorld = null;
    G.PlayerRig.reset(); G.RenderStudyRig.reset(); if (G.Cape) G.Cape.reset();
    if (G.FootDust) G.FootDust.reset(); if (G.Fireflies) G.Fireflies.reset(game);
    if (G.BottledFlame) G.BottledFlame.reset(game); if (G.SceneTitle) G.SceneTitle.clear();
    G.PlayerRig.update(game, 1/60); if (G.Cape) G.Cape.update(game, 1/60);
    game.resize(); game.render(1/60); history = {}; clearSamples(); studyReady = true;
  }

  api = G.TestVisuals = {
    version: 2, material: material, materials: materials, color: color, lastRenderMs: 0,
    mode: function () { return mode; }, scope: function () { return scope; },
    setMode: setMode, setScope: setScope, setup: setupDemo, lightingEnabled: lightingEnabled,
    playerMaterial: function (id) { setMaterial(materials[playerMaterials[id] || 'cloth']); },
    setEye: function (x, y, z) { eye[0] = x; eye[1] = y; eye[2] = z; },
    beginLight: beginLight, addLight: addLight, shade: shade,
    freeze: function (value) { captureSamples(); frozen = !!value; clearSamples(); G.Input.clear(); return frozen; },
    turn: function () { var p = G.Game.player, angle = Math.atan2(p.dirY,p.dirX) + Math.PI/4;
      p.dirX = Math.cos(angle); p.dirY = Math.sin(angle); p.facing = angle;
      G.PlayerRig.reset(); G.PlayerRig.update(G.Game, 1/60); if(G.Cape) G.Cape.update(G.Game,1/60); },
    stats: function () {
      captureSamples();
      var quality = G.Render3D.quality(), model = (modelEnabled() ? G.RenderStudyRig : G.PlayerRig).stats();
      return { version: 2, mode: mode, scope: scope, scene: scene, frozen: frozen, state: G.Game.state,
        medianMs: percentile(renderTimes,count,.5), p95Ms: percentile(renderTimes,count,.95),
        workMedian: percentile(workTimes,count,.5), workP95: percentile(workTimes,count,.95),
        intervalMedian: percentile(intervals,count,.5), intervalP95: percentile(intervals,count,.95), samples: count,
        fps: count ? 1000 / (intervals.subarray(0,count).reduce(function(a,b){return a+b;},0)/count) : 0,
        width: quality.width, height: quality.height, quality: quality.level, qualityMode: quality.mode,
        vertices: model.vertices, triangles: model.triangles, detailTriangles: model.triangles - G.PlayerRig.stats().triangles,
        lights: G.Lights.activeCount(), shadowBytes: G.Lights.shadowStats().staticCacheBytes,
        shadowStep: G.Lights.shadowStats().step, probeBytes: probeBytes, probeMs: probeMs,
        visibilityCache: candidateLights.studyCacheStats(),
        probeProgress: ready ? Math.round(probeCount / ready.length * 100) : 0,
        updateMs: updateMs, history: history, ready: studyReady };
    }
  };
  G.Save.read = function () { return G.Save.defaults(); };
  G.Save.write = function () { return true; };
  G.Game.tickAutosave = function () {};
  G.Audio.unlock = G.Audio.play = function () {};
  window.addEventListener('visibilitychange', clearSamples);
  window.addEventListener('DOMContentLoaded', function () {
    try { G.Render3D.setQuality('fine'); setupDemo('hall'); }
    catch (error) { api.error = error.message; console.error(error); }
  }, {once:true});
})(window);
