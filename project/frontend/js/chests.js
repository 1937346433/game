/* Shared loot-chest geometry, material palettes and lid state for the game
   and design gallery. Rewards remain owned by Story / the active game mode. */
(function (window) {
  'use strict';
  var G = window.G, P, TAU = Math.PI * 2;
  var styles = [
    { id: 'oak', code: 'A', name: '旧橡木补给箱', english: 'THE WAYFARER',
      material: '旧橡木 / 锻铁 / 麻布', accent: '#c6a271', palette: ['#9a7049', '#4b554c', '#c4b28a'],
      tags: ['朴素木作', '低拱箱盖', '磨损铁箍'],
      description: '温暖的橡木拼板与深色锻铁相扣。木纹、钉头和麻布标签留下使用痕迹，像旧宅里一直存在的储物箱。',
      use: '普通补给、开锁工具、门厅与储藏间', detail: '横向木纹 · 包覆铁箍 · 铜锁扣 · 侧面提环',
      width: 44, depth: 30, body: 22, rise: 9, lining: [87, 73, 49] },
    { id: 'velvet', code: 'B', name: '绯绒贵族宝匣', english: 'THE HEIRLOOM',
      material: '暗红绒面 / 胡桃木 / 旧金', accent: '#cc887e', palette: ['#863c45', '#c4a262', '#442d2b'],
      tags: ['古典华丽', '高拱轮廓', '鎏金花饰'],
      description: '褪色绯红包覆高拱箱盖，旧金压边与宝石徽饰带出家族遗物的气质。绒面以细密的深浅分区表现，华丽而克制。',
      use: '珍贵道具、家族遗物、书房与卧室', detail: '分瓣拱盖 · 金属花结 · 铆接包角 · 绛红内衬',
      width: 42, depth: 30, body: 23, rise: 12, lining: [83, 31, 41] },
    { id: 'verdigris', code: 'C', name: '苔铜炼金匣', english: 'THE APOTHECARY',
      material: '氧化铜 / 苔绿漆 / 青色玻璃', accent: '#8bbba6', palette: ['#437f70', '#b98554', '#a9d5bb'],
      tags: ['炼金器物', '紧凑方匣', '铜锈层次'],
      description: '斑驳铜绿覆盖厚实外壳，暖铜露边与冷青观察窗形成对照。顶部刻度盘、侧面散热缝和铆钉赋予它旧式器械感。',
      use: '瓶装萤火虫、药剂、炼金素材', detail: '八角压盖 · 刻度盘 · 铜质骨架 · 玻璃观察窗',
      width: 36, depth: 32, body: 24, rise: 6, lining: [32, 65, 56] },
    { id: 'moonstone', code: 'D', name: '月纹石质遗匣', english: 'THE RELIQUARY',
      material: '灰白石材 / 青灰嵌纹 / 银饰', accent: '#a9bed0', palette: ['#b8bcb2', '#596d7b', '#b9d5da'],
      tags: ['静谧仪式', '切角石匣', '月纹微光'],
      description: '浅灰石材切出厚重斜面，细小缺口与裂纹消解整齐感。盖面月轮和低亮度冷色嵌纹，像封存已久的仪式遗物。',
      use: '剧情钥匙、符文、地窖与祭坛区域', detail: '切角石盖 · 叠层基座 · 月轮浅刻 · 石材裂纹',
      width: 46, depth: 28, body: 20, rise: 8, lining: [55, 70, 79] },
    { id: 'cinder', code: 'E', name: '灰烬封印铁箱', english: 'THE SEALED EMBER',
      material: '焦黑铁 / 锈蚀钢带 / 朱红封蜡', accent: '#cf9871', palette: ['#3b4144', '#9a6247', '#ae4f3c'],
      tags: ['危险封存', '重型装甲', '链条封蜡'],
      description: '焦黑外壳、宽阔钢带与锈蚀链条构成沉重轮廓。纸封和朱红蜡印压住盖缝，少量余烬色细节暗示内部封存的火种。',
      use: '瓶装火焰、危险材料、战斗奖励', detail: '装甲斜盖 · 锈蚀链节 · 纸质封条 · 红蜡锁印',
      width: 42, depth: 30, body: 22, rise: 7, lining: [48, 40, 34] }
  ];
  function tone(color, k) { return color.map(function (v) { return Math.max(0, Math.min(255, v * k)); }); }
  function Mesh() { this.faces = []; this.part = 'body'; this.glow = false; }
  Mesh.prototype.face = function (points, color, center) {
    var a = points[0], b = points[1], c = points[2];
    var u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    var n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    var length = Math.hypot.apply(Math, n); if (length < .00001) return;
    if (center) {
      var mean = [0, 0, 0];
      points.forEach(function (p) { p.forEach(function (value, i) { mean[i] += value / points.length; }); });
      if (n.reduce(function (sum, axis, i) { return sum + axis * (mean[i] - center[i]); }, 0) < 0) {
        n = n.map(function (value) { return -value; }); points = points.slice().reverse();
      }
    }
    this.faces.push({ points: points, normal: n.map(function (value) { return value / length; }),
      color: color, part: this.part, glow: this.glow });
  };
  Mesh.prototype.box = function (x, y, z, w, d, h, color) {
    var a = x - w / 2, b = x + w / 2, c = y - d / 2, e = y + d / 2, t = z + h, center = [x, y, z + h / 2];
    this.face([[a,c,z],[b,c,z],[b,c,t],[a,c,t]], tone(color,.91), center);
    this.face([[b,e,z],[a,e,z],[a,e,t],[b,e,t]], color, center);
    this.face([[b,c,z],[b,e,z],[b,e,t],[b,c,t]], tone(color,.94), center);
    this.face([[a,e,z],[a,c,z],[a,c,t],[a,e,t]], color, center);
    this.face([[a,c,t],[b,c,t],[b,e,t],[a,e,t]], tone(color,1.08), center);
    this.face([[a,e,z],[b,e,z],[b,c,z],[a,c,z]], tone(color,.65), center);
  };
  function clippedRing(w, d, cut, z) {
    var x = w / 2, y = d / 2, b = cut;
    return [[-x+b,-y,z],[x-b,-y,z],[x,-y+b,z],[x,y-b,z],[x-b,y,z],[-x+b,y,z],[-x,y-b,z],[-x,-y+b,z]];
  }
  Mesh.prototype.bevel = function (w, d, z, h, cut, edge, color) {
    var rings = [clippedRing(w-edge*2,d-edge*2,cut,z), clippedRing(w,d,cut,z+edge),
      clippedRing(w,d,cut,z+h-edge), clippedRing(w-edge*2,d-edge*2,cut,z+h)], center = [0,0,z+h/2];
    for (var j=0;j<3;j++) for (var i=0;i<8;i++) {
      var next=(i+1)%8;
      this.face([rings[j][i],rings[j][next],rings[j+1][next],rings[j+1][i]],tone(color,j===2?1.12:j===0?.75:1),center);
    }
    this.face(rings[0],tone(color,.65),center); this.face(rings[3],tone(color,1.04),center);
  };
  Mesh.prototype.ring = function (x,y,z,radius,thickness,color,axis,count) {
    count=count||12; var inner=radius-thickness;
    function point(a,r) {
      if(axis==='front') return [x+Math.cos(a)*r,y,z+Math.sin(a)*r];
      if(axis==='side') return [x,y+Math.cos(a)*r,z+Math.sin(a)*r];
      return [x+Math.cos(a)*r,y+Math.sin(a)*r,z];
    }
    for(var i=0;i<count;i++) {
      var a=TAU*i/count,b=TAU*(i+1)/count,points=[point(a,radius),point(b,radius),point(b,inner),point(a,inner)];
      this.face(points,tone(color,.88+(i%3)*.11)); this.face(points.slice().reverse(),tone(color,.8));
    }
  };
  Mesh.prototype.gem = function (x,y,z,rx,ry,rz,color) {
    var center=[x,y,z],top=[x,y,z+rz],bottom=[x,y,z-rz],ring=[[x+rx,y,z],[x,y+ry,z],[x-rx,y,z],[x,y-ry,z]];
    for(var i=0;i<4;i++) {
      this.face([ring[i],ring[(i+1)%4],top],tone(color,1+i*.035),center);
      this.face([ring[(i+1)%4],ring[i],bottom],tone(color,.72),center);
    }
  };
  Mesh.prototype.beam = function (a,b,width,color) {
    var u=b.map(function(n,i){return n-a[i];}),len=Math.hypot.apply(Math,u); if(!len)return;
    u=u.map(function(n){return n/len;}); var t=Math.abs(u[2])<.9?[0,0,1]:[0,1,0];
    var v=[u[1]*t[2]-u[2]*t[1],u[2]*t[0]-u[0]*t[2],u[0]*t[1]-u[1]*t[0]],vl=Math.hypot.apply(Math,v);
    v=v.map(function(n){return n/vl;}); var w=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    function ring(p){return [[-1,-1],[1,-1],[1,1],[-1,1]].map(function(s){return p.map(function(n,i){return n+(v[i]*s[0]+w[i]*s[1])*width/2;});});}
    var ra=ring(a),rb=ring(b),center=a.map(function(n,i){return(n+b[i])/2;});
    this.face(ra,color,center);this.face(rb,color,center);
    for(var i=0;i<4;i++)this.face([ra[i],ra[(i+1)%4],rb[(i+1)%4],rb[i]],color,center);
  };
  Mesh.prototype.arch = function (width,depth,z,rise,color,bands) {
    var steps=8,profile=[[-depth/2,z],[depth/2,z]],center=[0,0,z+rise*.3],left=[],right=[];
    for(var i=0;i<=steps;i++){var a=Math.PI*i/steps;profile.push([Math.cos(a)*depth/2,z+1.8+Math.sin(a)*rise]);}
    for(i=0;i<profile.length;i++) {
      var p=profile[i],next=profile[(i+1)%profile.length];left.push([-width/2,p[0],p[1]]);right.push([width/2,p[0],p[1]]);
      this.face([[-width/2,p[0],p[1]],[width/2,p[0],p[1]],[width/2,next[0],next[1]],[-width/2,next[0],next[1]]],tone(color,i%2?.93:1.05),center);
    }
    this.face(left,color,center);this.face(right,color,center);
    (bands||[]).forEach(function(band){for(var step=0;step<steps;step++){
      var a=Math.PI*step/steps,b=Math.PI*(step+1)/steps,ya=Math.cos(a)*(depth/2+.22),yb=Math.cos(b)*(depth/2+.22);
      var za=z+2.15+Math.sin(a)*(rise+.2),zb=z+2.15+Math.sin(b)*(rise+.2);
      this.face([[band.x-band.w/2,ya,za],[band.x+band.w/2,ya,za],[band.x+band.w/2,yb,zb],[band.x-band.w/2,yb,zb]],band.color,center);
    }},this);
  };
  function shell(m,s,color,wall) {
    var w=s.width,d=s.depth,h=s.body,t=wall||2;
    m.box(0,0,2,w,d,2.2,color);m.box(0,0,4.25,w-t*2,d-t*2,.5,s.lining);
    m.box(0,-d/2+t/2,4,w,t,h-4,tone(color,.9));m.box(0,d/2-t/2,4,w,t,h-4,color);
    m.box(-w/2+t/2,0,4,t,d-t*2,h-4,color);m.box(w/2-t/2,0,4,t,d-t*2,h-4,tone(color,.93));
    m.box(0,d/2+.1,h-.8,w+.6,.85,.8,tone(color,1.22));
  }
  function feet(m,s,color,width) {[-1,1].forEach(function(x){[-1,1].forEach(function(y){m.box(x*(s.width/2-3),y*(s.depth/2-3),.5,width||5,5,4,color);});});}
  function studs(m,xs,ys,zs,color) {xs.forEach(function(x){ys.forEach(function(y){zs.forEach(function(z){m.gem(x,y,z,.65,.6,.65,color);});});});}
  function latch(m,s,color) {
    m.box(0,s.depth/2+.7,s.body-8,4.2,1.5,7,tone(color,.8));m.box(0,s.depth/2+1.5,s.body-6.2,3.3,.8,4.5,color);
    m.box(0,s.depth/2+2,s.body-4.9,.8,.2,1.8,[30,34,30]);
  }
  function handles(m,s,color) {[-1,1].forEach(function(side){m.box(side*(s.width/2+.45),0,12,1.2,7,2,color);m.ring(side*(s.width/2+1.1),0,10.5,3.5,.85,color,'side',8);});}
  function contents(m,s) {
    m.part='contents';m.box(-6,-2,5,8,13,4.4,[176,159,109]);m.box(-6,-2,9.45,8.1,1.2,.65,[94,78,52]);m.box(-7,-2,9.5,.7,12,.65,[116,92,57]);
    [4,10].forEach(function(x,i){m.box(x,-3+i*5,5,4.5,4.5,7,i?[113,138,86]:[96,153,133]);m.box(x,-3+i*5,12,2.6,2.6,2,[164,134,81]);m.box(x,-.62+i*5,7,3,.2,2.8,[197,188,147]);});
    for(var i=0;i<4;i++)m.box(-3+i*2.3,7,5+(i%2)*.5,3.4,3.2,1.1+(i%3)*.5,[192,157,82]);m.part='body';
  }
  function build(s) {
    var m=new Mesh(),w=s.width,d=s.depth,h=s.body,brass=[177,142,80],iron=[75,86,81];
    if(s.id==='oak') {
      shell(m,s,[131,91,51]);feet(m,s,[66,57,42]);
      for(var row=0;row<3;row++) {
        var z=5+row*5.3;m.box(0,d/2+.2,z,w-1.4,.65,4.9,row%2?[146,106,62]:[159,119,72]);
        [-1,1].forEach(function(side){m.box(side*(w/2+.1),0,z,.5,d-2,4.9,[133,96,55]);});
        for(var grain=0;grain<3;grain++)m.box((grain-1)*11+row,d/2+.57,z+1.3+grain*.6,6+row,.12,.32,[103,76,46]);
      }
      [-12,12].forEach(function(x){m.box(x,d/2+.9,3,3,1.2,h-3,iron);m.box(x,-d/2-.4,3,3,1,h-3,iron);});
      studs(m,[-12,12],[d/2+1.6],[6,17.5],[171,151,109]);handles(m,s,iron);latch(m,s,brass);
      m.box(6.5,d/2+.8,10,5.4,.3,6.5,[189,174,136]);m.box(6.5,d/2+1,13,2.9,.15,.5,[101,92,66]);
      m.part='lid';m.arch(w+.8,d+.8,h+.25,7,[153,113,66],[{x:-12,w:3,color:iron},{x:12,w:3,color:iron}]);
      m.box(0,d/2+.65,h+.6,4.2,1.3,2,brass);
    } else if(s.id==='velvet') {
      shell(m,s,[70,43,36]);feet(m,s,brass,6);m.box(0,d/2+.2,7,w-7,.7,13,[126,47,58]);
      [-1,1].forEach(function(side){m.box(side*(w/2+.1),0,7,.6,d-7,13,[106,39,51]);});
      [5,h-2].forEach(function(z){m.box(0,d/2+.85,z,w,1,1.4,brass);m.box(0,-d/2-.2,z,w,1,1.4,brass);});
      [-1,1].forEach(function(side){m.box(side*(w/2-2.1),d/2+.8,5,3,1,h-6,brass);m.ring(side*11,d/2+1,13,4.1,.7,brass,'front',12);m.gem(side*11,d/2+1.2,13,2,.5,3,[189,156,93]);});
      studs(m,[-w/2+2,w/2-2],[d/2+1.5],[7.5,18],[220,185,113]);handles(m,s,brass);latch(m,s,[202,168,95]);
      m.part='lid';m.arch(w+1.2,d+1,h+.2,10,[119,42,54],[{x:-w/2+1.8,w:2,color:brass},{x:w/2-1.8,w:2,color:brass},{x:0,w:1.5,color:brass}]);
      m.ring(0,0,h+12.55,5.5,1,[207,171,99],'top',12);
      [-1,1].forEach(function(x){[-1,1].forEach(function(y){m.gem(x*4.5,y*2.7,h+12.2,3,1.6,.75,brass);});});
      m.gem(0,0,h+13,2.6,2.6,2,[167,62,64]);m.box(0,d/2+.8,h+.4,4.6,1.2,2.8,brass);
    } else if(s.id==='verdigris') {
      var copper=[173,113,66],green=[65,122,103];shell(m,s,green,2.6);feet(m,s,[88,72,50]);m.bevel(w+1.5,d+1.5,2,3.8,3,.7,copper);
      [-1,1].forEach(function(side){
        m.box(side*(w/2-1.6),d/2+.4,5,2.7,1.7,h-5,copper);m.box(side*(w/2+.35),0,6,.8,d-6,2,copper);m.box(side*(w/2+.35),0,18,.8,d-6,2,copper);
        for(var vent=0;vent<5;vent++)m.box(side*(w/2+.8),(vent-2)*3.8,9,.5,1.8,7,[31,60,54]);
      });
      m.box(0,d/2+.5,8,w-7,1,12,[43,85,74]);m.ring(0,d/2+1.2,14,5.5,1.2,copper,'front',12);
      m.glow=true;m.gem(0,d/2+1.1,14,3.3,.8,3.4,[67,125,95]);m.glow=false;
      for(var patina=0;patina<9;patina++)m.box(-12+(patina%3)*11,d/2+1.06,6.5+Math.floor(patina/3)*7,2.1,.12,.7,patina%2?[101,151,116]:[122,92,57]);
      studs(m,[-w/2+1.7,w/2-1.7],[d/2+1.4],[7,20],[208,153,89]);
      m.part='lid';m.bevel(w+2,d+2,h+.3,4,4,1,copper);m.bevel(w-3,d-3,h+4.1,1.4,3,.4,green);
      m.ring(0,0,h+5.65,9.2,1.4,[189,139,80],'top',16);m.ring(0,0,h+5.7,6.6,.6,[148,171,125],'top',16);
      for(var tick=0;tick<8;tick++){var a=tick*Math.PI/4;m.beam([Math.cos(a)*7.7,Math.sin(a)*7.7,h+5.8],[Math.cos(a)*8.5,Math.sin(a)*8.5,h+5.8],.55,brass);}
      m.beam([-3,-3,h+5.85],[3.7,4.1,h+5.85],.7,[203,168,104]);m.gem(0,0,h+5.9,1.7,1.7,1.1,[118,184,144]);
    } else if(s.id==='moonstone') {
      var stone=[165,172,166],silver=[140,161,170],slate=[69,91,104];shell(m,s,stone,3.2);
      m.bevel(w+2,d+2,.6,4.5,4,.8,[123,137,140]);m.bevel(w-1,d-1,5.1,1.5,3,.4,stone);
      [-1,1].forEach(function(side){m.box(side*(w/2-2.6),d/2+.3,6,3.5,1.7,h-6,[191,192,178]);m.box(side*(w/2-2.6),d/2+1.3,8,.65,.35,9,slate);m.box(side*(w/2+.3),0,8.5,.8,d-8,1,slate);});
      m.box(0,d/2+.35,8,w-12,.65,8.5,[128,145,150]);m.ring(0,d/2+.8,12.5,4,.7,silver,'front',12);
      m.glow=true;m.gem(0,d/2+1,12.5,1.1,.35,2.7,[112,152,164]);m.glow=false;
      m.beam([-13,d/2+.8,7],[-11,d/2+.8,10.5],.38,[95,107,110]);m.beam([-11,d/2+.8,10.5],[-14,d/2+.8,12.6],.38,[95,107,110]);
      m.part='lid';m.bevel(w+2.8,d+2.8,h+.4,6,4.5,1.5,[180,185,177]);m.bevel(w-5,d-5,h+6.4,1.2,3,.35,[145,158,160]);
      m.ring(0,0,h+7.7,8.4,1,[94,119,130],'top',16);m.ring(0,0,h+7.75,6.1,.65,[200,209,194],'top',16);
      for(var moon=0;moon<7;moon++){var ma=Math.PI*(.42+moon*.19);m.gem(Math.cos(ma)*3.6,Math.sin(ma)*3.6,h+7.9,.9,.85,.3,[207,215,201]);}
      [-1,1].forEach(function(side){m.beam([side*11,0,h+7.7],[side*17,0,h+7.7],.7,slate);m.gem(side*15,0,h+7.8,1.4,2.3,.25,silver);});
      m.beam([11,-9,h+7.7],[14,-6,h+7.7],.38,slate);
    } else {
      var steel=[77,85,86],rust=[139,87,56];shell(m,s,[50,57,59],2.7);feet(m,s,steel,6);m.bevel(w+1.5,d+1.5,2,3.4,2.4,.6,steel);
      [-1,1].forEach(function(side){m.box(side*(w/2-2.6),d/2+.9,5,4.1,1.8,h-5,steel);m.box(side*(w/2+.25),0,7,1,d-3,2.6,steel);m.box(side*(w/2+.25),0,17,1,d-3,2.6,steel);});
      m.box(0,d/2+.7,9,w-12,.7,1,rust);
      for(var scar=0;scar<5;scar++)m.beam([-14+scar*7,d/2+1.1,6],[-11+scar*6,d/2+1.1,11+scar%2*3],.55,[105,84,63]);
      studs(m,[-w/2+2.6,w/2-2.6],[d/2+2],[7,17.5],[159,122,85]);handles(m,s,rust);
      m.box(0,d/2+1,8,7,1,13,[174,155,113]);m.box(0,d/2+1.6,10,1,.15,8,[115,62,43]);m.gem(0,d/2+2,15,3.4,1,3.6,[160,57,40]);
      m.part='lid';m.bevel(w+2.2,d+2.2,h+.3,5.4,3.2,1.3,[62,69,70]);
      [-1,1].forEach(function(side){m.box(side*13,0,h+5.8,3.4,d-3,.8,steel);m.box(side*13,-6,h+6.6,3.4,1.1,.25,rust);m.box(side*13,7,h+6.6,3.4,1.2,.25,rust);});
      for(var link=0;link<7;link++)m.ring(0,-10+link*3.3,h+6.45+(link%2?.8:0),2.2,.75,link%2?steel:rust,link%2?'front':'top',8);
      m.box(0,d/2+.65,h+.35,7,.65,2.5,[171,152,113]);m.glow=true;
      m.box(-6,d/2+.7,h+.6,2.5,.15,.4,[111,56,28]);m.box(6,d/2+.7,h+.6,1.7,.15,.4,[111,56,28]);m.glow=false;
    }
    contents(m,s);return m.faces;
  }
  var meshes = Object.create(null);
  function style(value) {
    for (var i = 0; i < styles.length; i++) {
      if (styles[i].id === value || styles[i].code === String(value).toUpperCase()) return styles[i];
    }
    return styles[0];
  }
  function extent(faces) {
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, top: 0 };
    faces.forEach(function (face) {
      face.points.forEach(function (v) {
        b.x0 = Math.min(b.x0, v[0]); b.x1 = Math.max(b.x1, v[0]);
        b.y0 = Math.min(b.y0, v[1]); b.y1 = Math.max(b.y1, v[1]); b.top = Math.max(b.top, v[2]);
      });
    });
    return b;
  }
  function mesh(s) {
    if (!meshes[s.id]) {
      var faces = build(s);
      faces.forEach(function (face) { face.dimColor = tone(face.color, .48); });
      meshes[s.id] = { faces: faces, bounds: extent(faces) };
    }
    return meshes[s.id];
  }
  function openness(p) {
    return p.chestOpen === undefined ? (p.open || p.chestEmpty ? 1 : 0) : Math.max(0, Math.min(1, p.chestOpen));
  }
  // The complete closed model (including handles) fits inside the old crate
  // footprint. Horizontal proportions stay intact; h optionally overrides height.
  // Cache the posed mesh so a stationary chest does no mesh work each frame.
  function pose(p) {
    var s = style(p.chestStyle), tw = p.tw || 1, th = p.th || 1, open = openness(p), old = p._chestPose;
    if (old && old.id === s.id && old.tw === tw && old.th === th && old.height === p.h && old.open === open) return old;
    var base = mesh(s), b = base.bounds;
    var scale = Math.min(tw * G.TILE * .8 / (b.x1 - b.x0), th * G.TILE * .8 / (b.y1 - b.y0));
    var zScale = typeof p.h === 'number' && p.h > 0 ? p.h / b.top : scale;
    var angle = open * 1.82, ca = Math.cos(angle), sa = Math.sin(angle), hingeY = -s.depth / 2, hingeZ = s.body + .2;
    var faces = base.faces.map(function (face) {
      var lid = face.part === 'lid', n = face.normal, nx = n[0], ny = n[1], nz = n[2];
      if (lid) { ny = n[1] * ca - n[2] * sa; nz = n[1] * sa + n[2] * ca; }
      nx /= scale; ny /= scale; nz /= zScale;
      var length = Math.hypot(nx, ny, nz);
      return { part: face.part, glow: face.glow, color: face.color, dimColor: face.dimColor,
        normal: [nx / length, ny / length, nz / length], points: face.points.map(function (v) {
          var y = v[1], z = v[2];
          if (lid) { var dy = y - hingeY, dz = z - hingeZ; y = hingeY + dy * ca - dz * sa; z = hingeZ + dy * sa + dz * ca; }
          return [v[0] * scale, y * scale, z * zScale];
        }) };
    });
    return (p._chestPose = { id: s.id, tw: tw, th: th, height: p.h, open: open, faces: faces, bounds: extent(faces) });
  }
  function bounds(p) {
    var b = pose(p).bounds, yaw = p.rot || 0, c = Math.cos(yaw), s = Math.sin(yaw);
    var mx = (b.x0 + b.x1) / 2, my = (b.y0 + b.y1) / 2;
    return { x: p.x + mx * c - my * s, y: p.y + mx * s + my * c,
      hw: (b.x1 - b.x0) / 2, hh: (b.y1 - b.y0) / 2, c: c, s: s, bottom: 0, top: b.top, owner: p };
  }
  function sync(p, immediate) {
    if (!p || p.kind !== 'chest') return;
    if (p.emptyIf && G.Story) {
      p.chestEmpty = !!G.Story.test(p.emptyIf);
      p.open = p.chestEmpty;
    }
    if (immediate || p.chestOpen === undefined) p.chestOpen = p.open || p.chestEmpty ? 1 : 0;
  }
  function setEmpty(p, empty, immediate) {
    if (!p || p.kind !== 'chest') return;
    p.chestEmpty = !!empty; p.open = !!empty;
    if (immediate || p.chestOpen === undefined) p.chestOpen = empty ? 1 : 0;
  }
  function update(game, dt) {
    if (!game.world || !game.world.props) return;
    var step = 1 - Math.exp(-12 * Math.max(0, Math.min(dt, .05)));
    game.world.props.forEach(function (p) {
      if (p.kind !== 'chest' || p.broken) return;
      if (p.chestOpen === undefined) sync(p, true);
      var target = p.open || p.chestEmpty ? 1 : 0;
      p.chestOpen += (target - p.chestOpen) * step;
      if (Math.abs(target - p.chestOpen) < .001) p.chestOpen = target;
    });
  }
  function draw(p) {
    if (!P || p.broken) return;
    var model = pose(p), b = bounds(p), cam = P.camera(), margin = Math.max(b.hw, b.hh, b.top);
    if (Math.abs(p.x - cam.x) > 520 + margin || p.y < cam.y - 520 - margin || p.y > cam.y + 340 + margin) return;
    if (!P.coverDrawing || !P.coverDrawing()) {
      var radius = Math.max(b.hw, b.hh);
      P.shadowDisc(b.x, b.y, radius, .33); P.castShadow(b.x, b.y, radius, b.top, .23, p);
    }
    var cy = b.c, sy = b.s;
    model.faces.forEach(function (face) {
      if (face.part === 'contents' && (p.chestEmpty || model.open < .02)) return;
      var n = face.normal, nx = n[0] * cy - n[1] * sy, ny = n[0] * sy + n[1] * cy;
      var color = face.glow && p.chestEmpty ? face.dimColor : face.color;
      P.emissive(face.glow && !p.chestEmpty);
      var a = face.points[0], ax = p.x + a[0] * cy - a[1] * sy, ay = p.y + a[0] * sy + a[1] * cy;
      for (var i = 1; i < face.points.length - 1; i++) {
        var v = face.points[i], w = face.points[i + 1];
        P.tri(nx, ny, n[2], color[0], color[1], color[2], ax, ay, a[2],
          p.x + v[0] * cy - v[1] * sy, p.y + v[0] * sy + v[1] * cy, v[2],
          p.x + w[0] * cy - w[1] * sy, p.y + w[0] * sy + w[1] * cy, w[2]);
      }
    });
    P.emissive(false);
  }
  G.Chests = { styles: styles, style: style, bounds: bounds, sync: sync, setEmpty: setEmpty,
    update: update, draw: draw, init: function (port) { P = port; } };
})(window);
