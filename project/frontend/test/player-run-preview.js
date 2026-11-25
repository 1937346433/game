(function () {
  'use strict';
  var frame = document.getElementById('engine'), G, game, atlas = { walk: [], run: [] };
  var controls = { mode: 'walk', yaw: Math.PI / 4, jump: false, attack: false };
  var paused = new URLSearchParams(location.search).has('manual'), elapsed = 0, last = 0;
  function crop(target, wide) {
    var p = game.player, center = G.Render3D.project(p.x, p.y, 18 + (p.z || 0) * .5);
    var scale = game.canvas.width / G.Render3D.SW, width = (wide ? 180 : 80) * scale;
    var height = width * target.height / target.width, ctx = target.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(game.canvas, center.x * scale - width / 2, center.y * scale - height / 2, width, height, 0, 0, target.width, target.height);
  }
  function render() { G.Render3D.snap(game.player.x, game.player.y); game.render(1 / 60); }
  function comparison(time) {
    for (var mode of ['walk', 'run']) {
      var speed = mode === 'walk' ? 140 : 200;
      var frequency = speed * G.Movement.phasePerDistance(game.player, speed);
      var index = Math.floor(time * frequency / (Math.PI * 2) * 48) % 48;
      var canvas = document.getElementById(mode), ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = false; ctx.drawImage(atlas[mode][index], 0, 0);
    }
  }
  function reset() {
    game.player = G.createPlayer(16 * 32, 16 * 32);
    G.PlayerRig.reset(); G.Cape.reset(); G.FootDust.reset();
    game.state = 'playing'; game.time = 0;
  }
  function state() {
    var p = game.player, pose = G.PlayerRig.sample(p);
    return { speed: Math.hypot(p.vx, p.vy), run: pose.run, move: pose.move, phase: p.walkPhase,
      yaw: pose.rootYaw, grounded: p.grounded, stamina: p.stamina,
      finite: pose.positions.every(Number.isFinite) && G.Cape.mesh(p).every(Number.isFinite) };
  }
  function step(dt, draw) {
    var p = game.player;
    if (p.x < 100 || p.x > 924 || p.y < 100 || p.y > 924) { reset(); p = game.player; }
    game.time += dt; elapsed += dt;
    G.Ent.updatePlayer(game, dt); G.PlayerRig.update(game, dt); G.Cape.update(game, dt); G.FootDust.update(game, dt);
    controls.jump = controls.attack = false;
    if (draw !== false) {
      render(); crop(document.getElementById('live'), true); comparison(elapsed);
      var s = state();
      document.getElementById('status').textContent = '移动速度 ' + s.speed.toFixed(0) + ' · 体力 ' + s.stamina.toFixed(0) + (s.grounded ? '' : ' · 空中');
    }
    return state();
  }
  function tick(now) {
    var dt = Math.min(.05, (now - (last || now)) / 1000); last = now;
    if (!paused && dt > 0) step(dt);
    requestAnimationFrame(tick);
  }
  function boot() {
    G = frame.contentWindow.G; game = G.Game;
    var definition = { name: '动作预览', seed: 7301, outdoors: true, light: 1, showExit: false, spawn: [16, 16],
      tiles: Array.from({ length: 32 }, function (_, y) { return y === 0 || y === 31 ? '#'.repeat(32) : '#' + 'A'.repeat(30) + '#'; }) };
    G.Map.define('preview.run', frame.contentWindow.JSON.parse(JSON.stringify(definition)), true);
    if (!game.loadMap('preview.run', { fullHp: true })) throw new Error(G.Map.errors().join(';'));
    G.Story.clear(); game.mode = null; game.enemies = []; game.bullets = []; game.pickups = [];
    G.Camera.shake = 0; G.Render3D.setQuality('fine'); game.resize();
    for (var mode of ['walk', 'run']) {
      reset(); var p = game.player, speed = mode === 'walk' ? 140 : 200;
      p.dirX = Math.cos(Math.PI / 4); p.dirY = Math.sin(Math.PI / 4); p.vx = speed * p.dirX; p.vy = speed * p.dirY;
      for (var warm = 0; warm < 45; warm++) { game.time += 1 / 60; G.PlayerRig.update(game, 1 / 60); G.Cape.update(game, 1 / 60); }
      var dt = Math.PI * 2 / (speed * G.Movement.phasePerDistance(p, speed) * 48);
      for (var i = 0; i < 48; i++) {
        p.walkPhase = i * Math.PI * 2 / 48; game.time += dt;
        G.PlayerRig.update(game, dt); G.Cape.update(game, dt); render();
        var canvas = document.createElement('canvas'); canvas.width = 384; canvas.height = 320; crop(canvas); atlas[mode].push(canvas);
        if (i % 6 === 0) {
          var sample = document.createElement('canvas'); sample.width = 96; sample.height = 80;
          sample.getContext('2d').drawImage(canvas, 0, 0, 96, 80); document.getElementById(mode + '-strip').appendChild(sample);
        }
      }
    }
    reset();
    game.input = { axis: function () { return controls.mode === 'idle' ? { x: 0, y: 0 } : { x: Math.cos(controls.yaw), y: Math.sin(controls.yaw) }; },
      down: function (key) { return key === 'run' && controls.mode === 'run'; }, pressed: function (key) { return !!controls[key]; } };
    window.playerRun = { G: G, game: game, controls: controls, step: step, reset: reset, state: state, atlas: atlas,
      comparison: comparison, setPaused: function (value) { paused = value; } };
    document.querySelectorAll('[data-mode]').forEach(function (button) {
      button.addEventListener('click', function () {
        controls.mode = button.dataset.mode;
        document.querySelectorAll('[data-mode]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === button)); });
      });
    });
    document.getElementById('direction').addEventListener('change', function (event) { controls.yaw = Number(event.target.value); });
    ['jump', 'attack'].forEach(function (key) { document.getElementById(key).addEventListener('click', function () { controls[key] = true; }); });
    document.getElementById('pause').addEventListener('click', function () {
      paused = !paused; this.textContent = paused ? '继续' : '暂停'; this.setAttribute('aria-pressed', String(paused));
    });
    document.getElementById('pause').textContent = paused ? '继续' : '暂停';
    document.getElementById('pause').setAttribute('aria-pressed', String(paused));
    step(1 / 60); document.body.dataset.ready = 'true'; requestAnimationFrame(tick);
  }
  function fail(error) { document.body.dataset.error = error.message; document.getElementById('status').textContent = error.message; console.error(error); }
  fetch('../index.html').then(function (response) { if (!response.ok) throw new Error('无法加载游戏'); return response.text(); }).then(function (source) {
    source = source.replace('<head>', '<head><base href="../"><script>window.requestAnimationFrame=function(){return 0;};<' + '/script>');
    frame.addEventListener('load', function () {
      var tries = 0;
      function ready() {
        if (!frame.contentWindow.G || !frame.contentWindow.G.Game || !frame.contentWindow.G.Game.canvas) {
          if (tries++ < 100) return setTimeout(ready, 50); return fail(new Error('游戏初始化超时'));
        }
        try { boot(); } catch (error) { fail(error); }
      }
      ready();
    }, { once: true }); frame.srcdoc = source;
  }).catch(fail);
})();
