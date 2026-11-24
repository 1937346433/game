/* 密林边界：从不可通行草地的真实轮廓生成植被，地图/碰撞/存档数据不变。 */
(function (window) {
  'use strict';
  var G = window.G, P = null, cache = null, builds = 0;
  var meshes = Object.create(null), meshBytes = 0;
  var drawnTrees = 0, drawnShrubs = 0, triangles = 0;
  var MAX_SEGMENTS = 2048, MAX_TREES = 2048;
  function noise(a, b) { return G.hash2(a, b, 1879); }
  function dense(world, x, y) {
    return x >= 0 && y >= 0 && x < world.W && y < world.H && world.grid[y * world.W + x] === 2 && world.terrainGrid[y * world.W + x] === 1;
  }
  function open(world, x, y) {
    return x >= 0 && y >= 0 && x < world.W && y < world.H && world.grid[y * world.W + x] === 0;
  }

  function build(world) {
    var result = { world: world, grid: world && world.grid, terrain: world && world.terrainGrid, props: world && world.props,
      trees: [], shrubs: [], segments: [], bytes: 0 };
    cache = result; builds++;
    if (!world || !world.outdoors || !world.grid || !world.terrainGrid) return result;
    var T = G.TILE, seed = world.seed || 1, starts = Object.create(null), edges = result.segments;
    function edge(ax, ay, bx, by, nx, ny) {
      if (edges.length >= MAX_SEGMENTS) return;
      var e = { ax: ax * T, ay: ay * T, bx: bx * T, by: by * T, nx: nx, ny: ny, index: edges.length };
      edges.push(e); (starts[ax + ',' + ay] || (starts[ax + ',' + ay] = [])).push(e);
    }
    for (var y = 0; y < world.H; y++) for (var x = 0; x < world.W; x++) {
      if (!dense(world, x, y)) continue;
      if (open(world, x, y - 1)) edge(x, y, x + 1, y, 0, 1);
      if (open(world, x + 1, y)) edge(x + 1, y, x + 1, y + 1, -1, 0);
      if (open(world, x, y + 1)) edge(x + 1, y + 1, x, y + 1, 0, -1);
      if (open(world, x - 1, y)) edge(x, y + 1, x, y, 1, 0);
    }
    // 每段轮廓都有贴地灌丛。正面距真实阻挡边最多2像素，转角由相邻灌丛重叠包住。
    for (var i = 0; i < edges.length; i++) {
      var e = edges[i], n = noise(i, seed), tangentX = (e.bx - e.ax) / T, tangentY = (e.by - e.ay) / T;
      var along = .42 + n * .16, depth = 12 + noise(i, seed + 1) * 4;
      result.shrubs.push({ x: e.ax + (e.bx - e.ax) * along + e.nx * (depth + .6),
        y: e.ay + (e.by - e.ay) * along + e.ny * (depth + .6),
        rx: 23 + noise(i, seed + 2) * 5, ry: depth, h: 18 + noise(i, seed + 3) * 11,
        yaw: Math.atan2(tangentY, tangentX), tone: .83 + noise(i, seed + 4) * .17, variant: i % 4, segment: i });
    }
    var used = new Uint8Array(edges.length), ends = Object.create(null), order = [];
    edges.forEach(function (e) { ends[e.bx + ',' + e.by] = true; });
    // 从开放轮廓的端点开始，避免按瓦片行序把向北的边链拆成逐格片段。
    edges.forEach(function (e) { if (!ends[e.ax + ',' + e.ay]) order.push(e.index); });
    edges.forEach(function (e) { order.push(e.index); });
    function sample(chain, at) {
      var e = chain[Math.min(chain.length - 1, Math.floor(at / T))], t = Math.min(.999, (at % T) / T);
      return { x: e.ax + (e.bx - e.ax) * t, y: e.ay + (e.by - e.ay) * t, nx: e.nx, ny: e.ny, segment: e.index };
    }
    function trunkClear(x, y) {
      var props = world.props || [];
      for (var p = 0; p < props.length; p++) if (props[p].kind === 'tree' && Math.hypot(x - props[p].x, y - props[p].y) < 17) return false;
      for (var k = 0; k < result.trees.length; k++) if (Math.hypot(x - result.trees[k].x, y - result.trees[k].y) < 17) return false;
      return true;
    }
    function rootInside(x, y, radius) {
      for(var k=0;k<8;k++) {
        var a=k*Math.PI/4;
        if(!dense(world,Math.floor((x+Math.cos(a)*radius)/T),Math.floor((y+Math.sin(a)*radius)/T)))return false;
      }
      return dense(world,Math.floor(x/T),Math.floor(y/T));
    }
    for (var chainIndex = 0; chainIndex < order.length; chainIndex++) {
      var first = order[chainIndex];
      if (used[first]) continue;
      var chain = [], current = edges[first];
      while (current && !used[current.index]) {
        used[current.index] = 1; chain.push(current);
        var next = starts[current.bx / T + ',' + current.by / T] || [];
        current = null;
        for (var j = 0; j < next.length; j++) if (!used[next[j].index]) { current = next[j]; break; }
      }
      for (var at = 9 + noise(first, seed) * 11, ordinal = 0; at < chain.length * T && result.trees.length < MAX_TREES; ordinal++) {
        var spot = sample(chain, at), salt = first * 109 + ordinal, large = ordinal % 2 === 0;
        var radius = large ? 34 + noise(salt, seed + 7) * 9 : 24 + noise(salt, seed + 7) * 6;
        var height = large ? 86 + noise(salt, seed + 11) * 23 : 49 + noise(salt, seed + 11) * 14;
        var inset = radius * .68 + 8 + noise(salt, seed + 17) * 6;
        var px = spot.x + spot.nx * inset, py = spot.y + spot.ny * inset;
        // 台阶转折处不可把树根投到可走地；局部往密林内退让，冠层仍与邻树接续。
        for (var shift = 0; shift < 4; shift++) {
          if (rootInside(px, py, radius * .32 + 1) && trunkClear(px, py)) break;
          px += spot.nx * 8; py += spot.ny * 8;
        }
        if (rootInside(px, py, radius * .32 + 1) && trunkClear(px, py)) {
          result.trees.push({ index: result.trees.length, x: px, y: py, z0: height * (large ? .34 : .24), h: height,
            rx: radius, ry: radius * (.85 + noise(salt, seed + 19) * .14), yaw: noise(salt, seed + 23) * Math.PI * 2,
            tone: .83 + noise(salt, seed + 29) * .19, variant: Math.floor(noise(salt, seed + 31) * 4), large: large,
            segment: spot.segment });
        }
        at += 29 + noise(salt, seed + 37) * 13;
      }
    }
    result.bytes = edges.length * 7 * 8 + result.shrubs.length * 10 * 8 + result.trees.length * 13 * 8;
    return result;
  }
  function data(world) {
    return !cache || cache.world !== world || cache.grid !== (world && world.grid) || cache.terrain !== (world && world.terrainGrid) ||
      cache.props !== (world && world.props) ? build(world) : cache;
  }

  function Mesh() { this.a = []; }
  Mesh.prototype.tri = function (a, b, c, r, g, blue) {
    var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, length = Math.hypot(nx, ny, nz);
    if (length < 1e-9) return;
    this.a.push(nx / length, ny / length, nz / length, r, g, blue, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  function lobe(mesh, cx, cy, rx, ry, base, height, sides, seed, color) {
    var profile = [[0,.44],[.32,.98],[.77,.76],[1,0]], rings = [];
    for (var row = 0; row < profile.length; row++) {
      var ring = [];
      for (var i = 0; i < sides; i++) {
        var angle = i * Math.PI * 2 / sides + Math.sin(i * 2.1 + row * 1.3 + seed) * .10;
        var scale = profile[row][1] * (.90 + noise(i + row * sides, seed) * .18);
        ring.push([cx + Math.cos(angle) * rx * scale, cy + Math.sin(angle) * ry * scale,
          base + height * (profile[row][0] + (row && row < profile.length-1 ? (noise(i,seed+row)-.5)*.06 : 0))]);
      }
      rings.push(ring);
    }
    for (var band = 0; band < rings.length - 1; band++) for (var side = 0; side < sides; side++) {
      var j = (side + 1) % sides, tone = (.88 + noise(side + band * sides,seed+9)*.18) * (band===0?.77:band===1?.93:1.04);
      var a=rings[band][side],b=rings[band][j],c=rings[band+1][j],d=rings[band+1][side];
      mesh.tri(a,b,c,color[0]*tone,color[1]*tone,color[2]*tone);mesh.tri(a,c,d,color[0]*tone,color[1]*tone,color[2]*tone);
    }
    // 底部闭合；低机位和透视也不会看到悬空的单面叶壳。
    for(var cap=0;cap<sides;cap++)mesh.tri([cx,cy,base],rings[0][(cap+1)%sides],rings[0][cap],color[0]*.68,color[1]*.71,color[2]*.66);
  }
  function mesh(kind, variant, coarse) {
    var key=kind+variant+':'+coarse;
    if(meshes[key])return meshes[key];
    var m=new Mesh(),seed=variant*29+61,sides=coarse?4:6;
    if(kind==='crown'){
      lobe(m,-.27,-.05,.68,.74,0,.78,sides,seed,[85,110,73]);
      lobe(m,.28,.08,.68,.76,.06,.94,sides,seed+9,[89,114,77]);
      if(!coarse)lobe(m,-.03,-.20,.54,.53,.35,.65,5,seed+19,[91,116,79]);
    }else if(kind==='shrub'){
      lobe(m,-.29,0,.71,.96,0,.88,coarse?4:5,seed,[76,103,65]);
      lobe(m,.32,.04,.68,.93,.02,.98,coarse?4:5,seed+17,[81,108,68]);
    }else{
      var rings=[],profile=[[0,.16],[.16,.105],[.70,.025]];
      for(var row=0;row<profile.length;row++){
        var ring=[];
        for(var k=0;k<5;k++){var a=k*Math.PI*.4;ring.push([Math.cos(a)*profile[row][1]+row*.007,Math.sin(a)*profile[row][1],profile[row][0]]);}rings.push(ring);
      }
      for(var row=0;row<2;row++)for(var k=0;k<5;k++){
        var j=(k+1)%5,a=rings[row][k],b=rings[row][j],c=rings[row+1][j],d=rings[row+1][k];
        m.tri(a,b,c,98,82,60);m.tri(a,c,d,98,82,60);
      }
      for(var k=0;k<5;k++){
        var a=k*Math.PI*.4,c=Math.cos(a),s=Math.sin(a);
        m.tri([c*.07-s*.045,s*.07+c*.045,.12],[c*.07+s*.045,s*.07-c*.045,.12],[c*.30,s*.30,0],82,72,51);
      }
    }
    var value=new Float32Array(m.a);meshes[key]=value;meshBytes+=value.byteLength;return value;
  }
  function submit(vertices,node,z,height) {
    var c=Math.cos(node.yaw),s=Math.sin(node.yaw),rx=node.rx,ry=node.ry,tone=node.tone;
    for(var i=0;i<vertices.length;i+=15){
      var nx=vertices[i]/rx,ny=vertices[i+1]/ry,nz=vertices[i+2]/height,length=Math.hypot(nx,ny,nz);
      var ax=vertices[i+6]*rx,ay=vertices[i+7]*ry,bx=vertices[i+9]*rx,by=vertices[i+10]*ry,cx=vertices[i+12]*rx,cy=vertices[i+13]*ry;
      P.tri((nx*c-ny*s)/length,(nx*s+ny*c)/length,nz/length,vertices[i+3]*tone,vertices[i+4]*tone,vertices[i+5]*tone,
        node.x+ax*c-ay*s,node.y+ax*s+ay*c,z+vertices[i+8]*height,
        node.x+bx*c-by*s,node.y+bx*s+by*c,z+vertices[i+11]*height,
        node.x+cx*c-cy*s,node.y+cx*s+cy*c,z+vertices[i+14]*height);
      triangles++;
    }
  }
  function visible(node) {
    var r=Math.max(node.rx,node.ry)*1.08,cam=P.camera();
    if(Math.abs(node.x-cam.x)>510+r||node.y<cam.y-500-r||node.y>cam.y+300+r)return false;
    return !P.boundsVisible||P.boundsVisible(node.x-r,node.y-r,0,node.x+r,node.y+r,node.h);
  }
  function draw(world,faded) {
    if(!P)return;
    var d=data(world),level=P.qualityLevel?P.qualityLevel():2,cam=P.camera();
    if(!faded){drawnTrees=drawnShrubs=triangles=0;
      for(var b=0;b<d.shrubs.length;b++){
        var shrub=d.shrubs[b];if(!visible(shrub))continue;
        var far=Math.hypot(shrub.x-cam.x,shrub.y-cam.y)>160;
        submit(mesh('shrub',shrub.variant,far||level<2),shrub,0,shrub.h);drawnShrubs++;
      }
    }
    for(var i=0;i<d.trees.length;i++){
      var tree=d.trees[i];if(!visible(tree))continue;
      var alpha=P.boundaryFade?P.boundaryFade(tree.index):1;
      if(!faded){submit(mesh('trunk',0,true),tree,0,tree.h);drawnTrees++;}
      if(faded?(alpha>=.995):(alpha<.995))continue;
      if(faded)P.beginCover(alpha);
      submit(mesh('crown',tree.variant,level<2||Math.hypot(tree.x-cam.x,tree.y-cam.y)>160),tree,tree.z0,tree.h-tree.z0);
      if(faded)P.endCover();
    }
  }
  G.Views=G.Views||{};
  G.Views.forestBoundary={init:function(port){P=port;},items:function(world){return data(world).trees;},draw:draw,
    distribution:function(world){var d=data(world);return {trees:d.trees,shrubs:d.shrubs,segments:d.segments};},
    stats:function(){return {trees:cache?cache.trees.length:0,shrubs:cache?cache.shrubs.length:0,segments:cache?cache.segments.length:0,
      drawnTrees:drawnTrees,drawnShrubs:drawnShrubs,triangles:triangles,bytes:(cache?cache.bytes:0)+meshBytes,builds:builds,meshes:Object.keys(meshes).length};}};
})(window);
