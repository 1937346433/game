/* Checked in-memory source adapters. Production files are never rewritten. */
(function (root) {
  'use strict';
  function replace(source, needle, replacement, count) {
    var found = source.split(needle).length - 1;
    if (found !== (count || 1)) throw new Error('对照页与游戏代码不匹配：' + needle.slice(0, 85) + ' (' + found + ')');
    return source.split(needle).join(replacement);
  }
  function rig(source) {
    source = replace(source, 'G.PlayerRig = {', 'G.RenderStudyRig = {');
    source = replace(source, '  plate(3, 6.6, chestOutline, .8, 0, .65);',
      '  G.RenderStudyModel.chest(localVertex, triangle, quad, chestOutline);');
    source = replace(source, 'plateDetail(3, 6.6, chestOutline, .65,', 'plateDetail(3, 6.6, chestOutline, .95,', 4);
    source = replace(source,
      '[[5.7, 5.1, 5.1], [4.4, 5.7, 5.6], [-.3, 5.6, 5.3], [-2.1, 3.8, 4.0]]',
      '[[5.7, 5.1, 5.1], [4.4, 5.7, 5.6], [2.0, 5.65, 5.55], [-.3, 5.6, 5.3], [-1.25, 4.9, 4.6], [-2.1, 3.8, 4.0]]');
    source = replace(source,
      '[[2.3, 3.3, 2.2], [.8, 4.5, 3.1], [-1.8, 4.1, 3.1]]',
      '[[2.3, 3.3, 2.2], [1.55, 4.2, 2.9], [.8, 4.5, 3.1], [-.85, 4.4, 3.25], [-1.8, 4.1, 3.1]]');
    source = replace(source, '  weaponTriangleStart = materials.length;',
      '  G.RenderStudyModel.enrich({ hull: hull, plate: plate, plateDetail: plateDetail, frontDetail: frontDetail, chestOutline: chestOutline });\n  weaponTriangleStart = materials.length;');
    // Deform the candidate using the ORIGINAL animation matrices. Switching a
    // mesh never resets or double-advances an animation or the cape simulation.
    source = replace(source, '  G.RenderStudyRig = {', `  G.RenderStudyRig = {
    deformFrom: function (source) {
      if (!source) return null;
      var m = source.matrices, s = preview;
      s.matrices.set(m);
      for (var i = 0; i < VERTICES; i++) {
        var k = i * 3, a = aBone[i] * 12, b = bBone[i] * 12, w = weights[i];
        for (var axis = 0; axis < 3; axis++) {
          var row = axis * 4;
          var va = m[a + row] * aLocal[k] + m[a + row + 1] * aLocal[k + 1] + m[a + row + 2] * aLocal[k + 2] + m[a + row + 3];
          var vb = w === 1 ? va : m[b + row] * bLocal[k] + m[b + row + 1] * bLocal[k + 1] + m[b + row + 2] * bLocal[k + 2] + m[b + row + 3];
          s.positions[k + axis] = va * w + vb * (1 - w);
        }
      }
      s.weaponVisible = source.weaponVisible;
      s.capePose.set(source.capePose);
      return s;
    },`);
    return source;
  }
  function baselineRig(current, baseline) {
    // 正式模型按立绘重建后换了材质注释，这里分别认两份文件各自的起始行。
    var begin = '  // 0 暖灰甲', end = '  // 两份局部坐标';
    var a = current.indexOf('  // 材质编号：'), b = current.indexOf(end), c = baseline.indexOf(begin), d = baseline.indexOf(end);
    if (Math.min(a,b,c,d) < 0) throw new Error('无法装配应用前模型');
    return current.slice(0,a) + baseline.slice(c,d) + current.slice(b);
  }
  function entities(source) {
    return replace(source, '      var material = rig.materials[i / 3] * 3;',
      '      if (G.TestVisuals) G.TestVisuals.playerMaterial(rig.materials[i / 3]);\n      var material = rig.materials[i / 3] * 3;');
  }
  function renderer(source) {
    source = replace(source, '  G.Render3D = {', '  G.RenderStudyPort = viewPort;\n  G.Render3D = {');
    // Reject off-screen geometry before lighting. The original mode retains
    // its original ordering. Projected vertices are reused for rasterization.
    for (var count = 3; count <= 4; count++) {
      var begin = source.indexOf(count === 3 ? '  function tri(' : '  function face(');
      var end = source.indexOf('\n  }', begin) + 4;
      var block = source.slice(begin, end), vertices = '';
      for (var i = 0; i < count; i++) vertices += '    cpX[' + i + '] = x' + i + '; cpY[' + i + '] = y' + i + '; cpZ[' + i + '] = z' + i + ';\n';
      block = replace(block, '    var md = mode || 0;', '    var md = mode || 0;\n    var projected = 0;\n    if (G.TestVisuals && G.TestVisuals.lightingEnabled()) {\n' + vertices +
        '      projected = projectPolygon(' + count + ');\n      if (!projected) return;\n    }');
      block = replace(block, vertices + '    polygon(' + count + ');',
        '    if (projected) {\n      for (var i = 1; i < projected - 1; i++) rasterTri(spX[0], spY[0], spZ[0], spX[i], spY[i], spZ[i], spX[i + 1], spY[i + 1], spZ[i + 1]);\n    } else {\n' + vertices + '    polygon(' + count + ');\n    }');
      source = source.slice(0, begin) + block + source.slice(end);
    }
    source = replace(source, '    // 地图色调：乘性偏移', `    if (!emis && Ls && Ls.enabled && G.TestVisuals && G.TestVisuals.lightingEnabled()) {
      G.TestVisuals.shade(nx, ny, nz, cr, cg, cb, wx, wy, wz, r, g, b);
      r = G.TestVisuals.color[0]; g = G.TestVisuals.color[1]; b = G.TestVisuals.color[2];
    }
    // 地图色调：乘性偏移`);
    source = replace(source, '    floorRowsValid = false;\n    bloodRowsValid = false;\n  }',
      '    if (G.TestVisuals) G.TestVisuals.setEye(eyeX, eyeY, eyeZ);\n    floorRowsValid = false;\n    bloodRowsValid = false;\n  }');
    return source;
  }
  function lights(source) {
    source = replace(source, 'api = G.Lights = {', 'api = G.RenderStudyLights = {');
    source = replace(source, '  var SHADOW_STEP = T / 2;', '  var studyBaking = false;\n  var studyProbeColor = new Float64Array(3);\n  var studyCache = new Float64Array(16384 * 7), studyId = 0, studyHits = 0, studyMisses = 0;\n  var SHADOW_STEP = T / 4;');
    source = replace(source, '    var step = SHADOW_STEP;', '    var step = SHADOW_STEP, sub = T / step;');
    source = replace(source, 'world.W * 2,', 'world.W * sub,');
    source = replace(source, 'world.H * 2,', 'world.H * sub,');
    source = replace(source, 'Math.floor(L.sy / 2)', 'Math.floor(L.sy / sub)');
    source = replace(source, 'Math.ceil((L.sy + L.sh) / 2)', 'Math.ceil((L.sy + L.sh) / sub)');
    source = replace(source, 'Math.floor(L.sx / 2)', 'Math.floor(L.sx / sub)');
    source = replace(source, 'Math.ceil((L.sx + L.sw) / 2)', 'Math.ceil((L.sx + L.sw) / sub)');
    source = replace(source, 'ty * 2 - 1; yy <= ty * 2 + 2', 'ty * sub - 1; yy <= ty * sub + sub');
    source = replace(source, 'tx * 2 - 1; xx <= tx * 2 + 2', 'tx * sub - 1; xx <= tx * sub + sub');
    source = replace(source, 'Math.floor(px / 2), gy = Math.floor(py / 2)', 'Math.floor(px * SHADOW_STEP / T), gy = Math.floor(py * SHADOW_STEP / T)');
    source = replace(source, 'size: e.size === undefined ? 4 : e.size,', 'size: (e.size === undefined ? 4 : e.size) * 1.15,');
    // A conservative world-space reject avoids rotating a ray into every
    // furniture box. The exact existing slab/penumbra test still handles hits.
    source = replace(source, '    var result = 1;\n    for (var i = 0; i < shapes.length; i++) {',
      '    var result = 1;\n    var minX = Math.min(L.x,wx)-8, maxX = Math.max(L.x,wx)+8, minY = Math.min(L.y,wy)-8, maxY = Math.max(L.y,wy)+8;\n    var minZ = Math.min(L.z,wz)-5, maxZ = Math.max(L.z,wz)+5;\n    for (var i = 0; i < shapes.length; i++) {');
    source = replace(source, '      var b = shapes[i];',
      '      var b = shapes[i];\n      if (b.studyEX === undefined) { b.studyEX = Math.abs(b.c)*b.hw + Math.abs(b.s)*b.hh; b.studyEY = Math.abs(b.s)*b.hw + Math.abs(b.c)*b.hh; }\n      if (b.x+b.studyEX < minX || b.x-b.studyEX > maxX || b.y+b.studyEY < minY || b.y-b.studyEY > maxY || b.top < minZ || b.bottom > maxZ) continue;');
    source = replace(source, '  function sampleLight(wx, wy, wz, nx, ny, nz, point) {', `  // Exact-position direct-mapped cache: static geometry reuses visibility;
  // moving actors and chest lids are still evaluated every frame. Collisions
  // in the hash only replace entries, never reuse an approximate position.
  function studyStaticVisibility(L, x, y, z, nx, ny, floor) {
    if (floor) return wallVisibility(L, x+nx*2, y+ny*2, true);
    var cacheable = !L.dyn && api && api.studyCacheEnabled !== false;
    var slot = 0, id = 0;
    if (cacheable) {
      id = L.studyId || (L.studyId = ++studyId);
      slot = (Math.imul(Math.floor(x*16),73856093) ^ Math.imul(Math.floor(y*16),19349663) ^
        Math.imul(Math.floor(z*16),83492791) ^ Math.imul(id,2654435761) ^ Math.floor(nx*31+ny*67)) & 16383;
      slot *= 7;
      if (studyCache[slot+5] === id && studyCache[slot] === x && studyCache[slot+1] === y &&
          studyCache[slot+2] === z && studyCache[slot+3] === nx && studyCache[slot+4] === ny) {
        studyHits++; return studyCache[slot+6];
      }
      studyMisses++;
    }
    var value = wallVisibility(L,x+nx*2,y+ny*2,false);
    if (value > .001) value *= shapeVisibility(L,x,y,z,propBlockers);
    if (cacheable) {
      studyCache[slot]=x;studyCache[slot+1]=y;studyCache[slot+2]=z;studyCache[slot+3]=nx;
      studyCache[slot+4]=ny;studyCache[slot+5]=id;studyCache[slot+6]=value;
    }
    return value;
  }
  function sampleLight(wx, wy, wz, nx, ny, nz, point) {`);
    source = replace(source, '    outR = 0; outG = 0; outB = 0;',
      '    outR = 0; outG = 0; outB = 0;\n    var study = !point && !studyBaking && G.TestVisuals && G.TestVisuals.lightingEnabled() ? G.TestVisuals : null;\n    if (study) study.beginLight(wx, wy, wz, nx, ny, nz);');
    source = replace(source, '      var L = active[cellLight[e]];',
      '      var L = studyBaking ? statics[e] : active[cellLight[e]];');
    source = replace(source, '    if (!activeN || !curWorld) return;',
      '    if ((!activeN && !studyBaking) || !curWorld) return;');
    source = replace(source, '    for (var e = cellHead[c]; e >= 0; e = cellNext[e]) {',
      '    for (var e = studyBaking ? statics.length - 1 : cellHead[c]; e >= 0; e = studyBaking ? e - 1 : cellNext[e]) {');
    source = replace(source, '      var direct = L.kf * att;',
      '      var direct = (studyBaking ? L.k * TORCH_SCALE : L.kf) * att;');
    source = replace(source, '        if (ndl <= 0) continue;',
      '        if (study && study.material.wrap) ndl = (ndl + study.material.wrap * Math.sqrt(Math.max(1, d2))) / (1 + study.material.wrap);\n        if (ndl <= 0) continue;');
    source = replace(source, '      visible *= blockerVisibility(L, wx, wy, wz);',
      '      if (!studyBaking) visible *= blockerVisibility(L, wx, wy, wz);');
    source = replace(source, '      var visible = wallVisibility(L, wx + nx * 2, wy + ny * 2, cachedFloor);',
      '      var visible = studyStaticVisibility(L, wx, wy, wz, nx, ny, cachedFloor);');
    source = replace(source, '      visible *= cachedFloor ? shapeVisibility(L, wx, wy, wz, chestBlockers) : propVisibility(L, wx, wy, wz);',
      '      if (!studyBaking) visible *= shapeVisibility(L, wx, wy, wz, chestBlockers);');
    source = replace(source, '      outR += L.r * k; outG += L.g * k; outB += L.b * k;',
      '      outR += L.r * k; outG += L.g * k; outB += L.b * k;\n      if (study) study.addLight(L, dx, dy, dz, d2, att * visible);');
    source = replace(source, '    frame: frame,', `    studyCacheEnabled: true,
    studyCacheStats: function () { return { hits:studyHits, misses:studyMisses, bytes:studyCache.byteLength }; },
    // Same wall/furniture visibility as direct light; dynamic lights and moving
    // actors are excluded so a stationary indirect-light cache cannot retain ghosts.
    studyProbe: function (x, y, z, nx, ny, nz) {
      studyBaking = true;
      try {
        sampleLight(x, y, z, nx, ny, nz, false);
        studyProbeColor[0] = outR; studyProbeColor[1] = outG; studyProbeColor[2] = outB;
        return studyProbeColor;
      } finally { studyBaking = false; }
    },
    frame: frame,`);
    return source;
  }
  var api = { rig: rig, baselineRig: baselineRig, lights: lights, entities: entities, renderer: renderer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RenderStudyPatches = api;
})(typeof window === 'undefined' ? globalThis : window);
