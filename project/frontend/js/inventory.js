/* 随身物品：物品定义在这里，拥有状态复用剧情 flag。
   第一章的钥匙来自 hall.desk 的 ch1_钥匙；不要复制一份 ownership，
   否则剧情、碰撞、背包三者会在读档后互相矛盾。 */
(function (window) {
  'use strict';
  var G = window.G;

  /* 每件物品固定占一格；图标的长宽比例只影响格内绘制，不参与布局。 */
  var ITEMS = [
    { id: 'rust-key', flag: 'ch1_钥匙', name: '生锈的钥匙', type: '任务物品',
      tier: 'quest', icon: 'key',
      description: '一把沉甸甸的铁钥匙。齿槽里积着细灰，握柄却像被人反复攥过。',
      note: '在书房的书桌上找到。可以打开通往地窖的门。' },
    { id: 'lockpick', flag: 'ch1_开锁器', name: '细齿开锁器', type: '开锁工具', icon: 'pick',
      description: '用细齿挑动锈锁里的锁舌。机关松开的同时，纤细的齿尖也会折断。',
      note: '在储藏间的工具箱里找到。可以开门，使用后消耗一件。' },
    { id: 'prybar', flag: 'ch1_撬棍', name: '铜撬棍', type: '工具', icon: 'pry',
      description: '一端扁平的旧铜撬棍。足够结实，能撬开锈蚀的锁扣。',
      note: '在储藏间的工具箱里找到。使用后仍可保留。' },
    { id: 'match', flag: 'ch1_火柴', name: '火柴', type: '消耗品', icon: 'match',
      description: '干燥的火柴。划亮一根，便能点燃灯芯。', note: '在储藏间的引火用品箱里找到。每次点灯消耗一根。' },
    { id: 'flint', flag: 'ch1_打火石', name: '打火石', type: '工具', icon: 'flint',
      description: '边角磨得光滑的打火石，敲击时会迸出细小的火星。', note: '在储藏间的引火用品箱里找到。使用后仍可保留。' },
    { id: 'fire-charm', flag: 'ch1_引火符', name: '引火符', type: '消耗品', icon: 'talisman',
      description: '一张写着朱红纹路的符纸。贴近灯芯后，会化作一簇微火。', note: '在储藏间的引火用品箱里找到。使用后消耗一张。' }
  ];

  var COLS = 10, ROWS = 4;   // 格子数：横排的腰带式背包
  var CAPACITY = 8;          // 携带上限按件计算，每件占一格

  /* 原创 12x28 点阵；左上受光，铁灰与锈色分开。格内和详情共用一个位图。 */
  var SPRITES = {
    key: {
      pal: { d: '#4b4535', o: '#877553', l: '#c0b18b', h: '#ded3ae', r: '#97613d' },
      art: [
        '....lllo....',
        '..llhhlood..',
        '.lhl....ood.',
        '.hl......od.',
        'lh........od',
        'll........rd',
        'lo........rd',
        '.lo......rd.',
        '.olo....rdd.',
        '..oollrddd..',
        '....lood....',
        '....hlood...',
        '....llodd...',
        '.....lod....',
        '.....lod....',
        '.....lrd....',
        '.....lod....',
        '.....lod....',
        '.....lod....',
        '.....lrd....',
        '.....lod....',
        '.....loollod',
        '.....loodddd',
        '.....lod..dd',
        '.....lod....',
        '.....loollod',
        '.....loodddd',
        '.....odd..dd'
      ]
    }
  };

  var bitmapCache = {};

  // 与已确认的实机预览共用点阵造型，背包、获得提示和交互窗口使用同一缓存。
  function toolBitmap(name) {
    if (['pick', 'pry', 'match', 'flint', 'talisman'].indexOf(name) < 0) return null;
    var off = document.createElement('canvas'); off.width = 18; off.height = 28;
    var c = off.getContext('2d'); if (!c) return null;
    function rect(x, y, w, h, color) { c.fillStyle = color; c.fillRect(x, y, w, h); }
    if (name === 'pick') {
      rect(6, 3, 3, 19, '#a1aa9a'); rect(7, 1, 9, 3, '#d5d6ba'); rect(3, 19, 7, 7, '#796344'); rect(4, 19, 2, 7, '#b2945d');
    } else if (name === 'pry') {
      rect(6, 3, 4, 23, '#937b4d'); rect(4, 1, 6, 4, '#c0a76d'); rect(2, 3, 4, 5, '#a69364'); rect(7, 5, 1, 19, '#d4b676'); rect(9, 23, 6, 3, '#bca16d');
    } else if (name === 'match') {
      rect(7, 5, 3, 21, '#c8ac74'); rect(6, 2, 5, 6, '#ac4b36'); rect(7, 2, 2, 3, '#dd7951');
    } else if (name === 'flint') {
      rect(5, 5, 8, 17, '#737e76'); rect(3, 9, 12, 10, '#94a191'); rect(6, 5, 5, 3, '#b9c1ab'); rect(5, 11, 3, 7, '#c4c8aa'); rect(11, 12, 3, 8, '#4d5e56');
    } else {
      rect(3, 2, 12, 24, '#c7b47e'); rect(4, 3, 9, 21, '#e2ce96'); rect(8, 5, 2, 16, '#a95b3b'); rect(6, 7, 6, 2, '#a95b3b'); rect(5, 13, 7, 2, '#a95b3b'); rect(6, 19, 5, 2, '#a95b3b');
    }
    return { canvas: off, w: 18, h: 28 };
  }

  /* 点阵只画一次，之后每次用都是从这张离屏图拷一份 */
  function bitmap(name) {
    if (bitmapCache[name]) return bitmapCache[name];
    if (!SPRITES[name]) {
      var tool = toolBitmap(name);
      if (tool) bitmapCache[name] = tool;
      return tool;
    }
    var spec = SPRITES[name], art = spec.art;
    var h = art.length, w = art[0].length;
    var off = document.createElement('canvas');
    var c2 = off.getContext && off.getContext('2d');
    if (!c2) return null;
    off.width = w;
    off.height = h;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var col = spec.pal[art[y].charAt(x)];
        if (!col) continue;                  // '.'（和没定义的字符一样）留空
        c2.fillStyle = col;
        c2.fillRect(x, y, 1, 1);
      }
    }
    bitmapCache[name] = { canvas: off, w: w, h: h };
    return bitmapCache[name];
  }

  /* 一个能直接塞进 DOM 的图标。点阵像素占几个 --u 由 CSS 的 --su 决定
     （格子里的 1，词条卡里的 2），所以窗口一大它跟着一起长。 */
  function icon(name) {
    var bm = bitmap(name);
    if (!bm) return null;
    var el = document.createElement('canvas');
    el.width = bm.w;
    el.height = bm.h;
    el.className = 'inventory-sprite';
    el.setAttribute('aria-hidden', 'true');
    el.style.setProperty('--sw', String(bm.w));
    el.style.setProperty('--sh', String(bm.h));
    el.getContext('2d').drawImage(bm.canvas, 0, 0);
    return el;
  }

  var root, grid, place, art, type, name, description, note, page, closeButton;
  var detail, space, use;
  var laid = [];      // [{ it, x, y }]，本帧的排布结果
  var tiles = [];     // 与 laid 同序的 DOM 按钮
  var cells = [];     // 每个占用格独立显示原始格子或选中素材。
  var selected = -1, hovered = -1, selectedId = null, previousFocus = null;
  var hoveredCell = -1;
  var detailId = null;
  var itemSource = null;

  function owned() {
    if (itemSource) return itemSource().slice(0, CAPACITY);
    var found = [];
    for (var i = 0; i < ITEMS.length; i++) {
      var quantity = G.Story && Math.max(0, Math.floor(Number(G.Story.flag(ITEMS[i].flag)) || 0));
      if (quantity) found.push(Object.assign({}, ITEMS[i], { quantity: quantity }));
    }
    return found.length > CAPACITY ? found.slice(0, CAPACITY) : found;
  }

  /* 剧情 flag → 物品定义。剧情只认 flag，弹窗要的是名字、说明和点阵图标；
     这张表是它们之间唯一的桥，别在剧情脚本里再抄一份名字。 */
  function byFlag(flag) {
    for (var i = 0; i < ITEMS.length; i++) {
      if (ITEMS[i].flag === flag) return ITEMS[i];
    }
    return null;
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function sign(n) { return n > 0 ? 1 : (n < 0 ? -1 : 0); }

  /* 从左上角按行顺序摆放，兼容旧物品数据但不再读取其 w/h 占格尺寸。 */
  function pack(list) {
    return list.slice(0, COLS * ROWS).map(function (item, i) {
      return { it: item, x: i % COLS, y: i / COLS | 0 };
    });
  }

  function paint() {
    var index = hovered >= 0 ? hovered : selected;
    var item = index >= 0 && laid[index] ? laid[index].it : null;
    var nextDetail = item ? item.id : null;
    if (detailId !== nextDetail) {
      var textPanel = root.querySelector('.inventory-tip-text');
      if (textPanel) textPanel.scrollTop = 0;
      detailId = nextDetail;
    }
    art.className = 'inventory-tip-art' + (item ? ' has-item' : '');
    art.textContent = '';
    var big = item ? icon(item.icon) : null;
    if (big) art.appendChild(big);
    if (detail) detail.className = 'inventory-tip' + (item ? ' tier-' + (item.tier || 'normal') : '');
    type.textContent = item ? item.type : '行囊';
    name.textContent = item ? item.name : '还没有物品';
    name.title = name.textContent;
    name.className = 'inventory-tip-name';
    description.textContent = item ? item.description : '调查房间里的东西，线索会留在这里。';
    note.textContent = item ? item.note : '';
    if (use) use.textContent = item ? '携带 ' + (item.quantity || 1) + ' 件。靠近对应物件，按 E 选择道具并确认使用。' : '';
    page.textContent = item ? '物品 ' + pad(index + 1) + ' / ' + pad(laid.length) : '尚未收纳物品';
    for (var i = 0; i < tiles.length; i++) tiles[i].classList.toggle('previewed', i === hovered);
    for (var c = 0; c < cells.length; c++) {
      var x = c % COLS, y = c / COLS | 0;
      var chosen = selected >= 0 ? laid[selected] : null;
      var chosenCell = chosen && x === chosen.x && y === chosen.y;
      cells[c].classList.toggle('selected', !!chosenCell);
      cells[c].classList.toggle('previewed', c === hoveredCell);
    }
  }

  function render(game) {
    var list = owned();
    laid = pack(list);
    selected = -1;
    hovered = -1;
    hoveredCell = -1;
    for (var k = 0; k < laid.length; k++) {
      if (laid[k].it.id === selectedId) selected = k;
    }
    if (selected < 0 && laid.length) selected = 0;
    selectedId = selected >= 0 ? laid[selected].it.id : null;

    place.textContent = game.world ? (game.world.mapName || '无尽回廊') : '无尽回廊';
    if (space) space.textContent = '已占 ' + laid.length + ' / ' + (COLS * ROWS) + ' 格';

    grid.textContent = '';
    tiles = [];
    cells = [];

    /* 空格要显式定位。自动排布会绕开下面那些"写死了行列"的物品块，
       40 个格子于是挤到剩下的位置上去，凭空多出几行。 */
    var i, cell;
    for (i = 0; i < COLS * ROWS; i++) {
      cell = document.createElement('div');
      cell.className = 'inventory-cell';
      cell.setAttribute('aria-hidden', 'true');
      cell.setAttribute('data-cell', i);
      cell.style.gridColumn = String(i % COLS + 1);
      cell.style.gridRow = String((i / COLS | 0) + 1);
      grid.appendChild(cell);
      cells.push(cell);
    }

    for (i = 0; i < laid.length; i++) {
      var spot = laid[i], it = spot.it;
      var tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'inventory-item tier-' + (it.tier || 'normal') + (i === selected ? ' selected' : '');
      tile.style.gridColumn = (spot.x + 1) + ' / span 1';
      tile.style.gridRow = (spot.y + 1) + ' / span 1';
      tile.setAttribute('data-slot', i);
      tile.setAttribute('aria-pressed', i === selected ? 'true' : 'false');
      tile.setAttribute('aria-label', it.name + '，' + it.type);
      var sprite = icon(it.icon);
      if (sprite) tile.appendChild(sprite);
      grid.appendChild(tile);
      tiles.push(tile);
    }

    paint();
  }

  function select(game, i, focus) {
    if (!laid.length) return;
    if (i < 0) i = laid.length - 1;
    if (i >= laid.length) i = 0;
    hovered = -1;
    hoveredCell = -1;
    if (i === selected) { paint(); if (focus && tiles[i]) tiles[i].focus(); return; }
    selected = i;
    selectedId = laid[i].it.id;
    for (var k = 0; k < tiles.length; k++) {
      var on = k === i;
      tiles[k].classList.toggle('selected', on);
      tiles[k].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    paint();
    if (focus && tiles[i]) tiles[i].focus();
  }

  /* 方向键按"摆在哪"走，不按数组顺序走：物品是按占格摆的，
     视觉上的左右上下才是玩家脑子里的顺序。 */
  function move(game, dx, dy) {
    if (laid.length < 2) return;
    var cur = laid[selected], best = -1, bestScore = 1e9;
    for (var i = 0; i < laid.length; i++) {
      if (i === selected) continue;
      var ox = laid[i].x - cur.x, oy = laid[i].y - cur.y;
      if (dx && sign(ox) !== dx) continue;
      if (dy && sign(oy) !== dy) continue;
      var score = Math.abs(ox) + Math.abs(oy) * 2;   // 竖向更贵：优先同排
      if (score < bestScore) { bestScore = score; best = i; }
    }
    if (best >= 0) select(game, best, true);
  }

  function init(game) {
    root = document.getElementById('inventory');
    grid = document.getElementById('inventory-grid');
    place = document.getElementById('inventory-place');
    art = document.getElementById('inventory-art');
    type = document.getElementById('inventory-type');
    name = document.getElementById('inventory-name');
    description = document.getElementById('inventory-description');
    note = document.getElementById('inventory-note');
    page = document.getElementById('inventory-page');
    closeButton = document.getElementById('inventory-close');
    detail = document.getElementById('inventory-detail');
    space = document.getElementById('inventory-space');
    use = document.getElementById('inventory-use');
    if (!root || !grid || !closeButton) return;

    closeButton.addEventListener('click', function () { close(game); });

    grid.addEventListener('click', function (e) {
      var button = e.target.closest ? e.target.closest('[data-slot]') : null;
      if (!button) return;
      select(game, Number(button.getAttribute('data-slot')), true);
    });

    grid.addEventListener('pointerover', function (e) {
      if (e.pointerType === 'touch') return;
      var button = e.target.closest ? e.target.closest('[data-slot]') : null;
      var cell = e.target.closest ? e.target.closest('[data-cell]') : null;
      var next = button ? Number(button.getAttribute('data-slot')) : -1;
      var spot = next >= 0 ? laid[next] : null;
      var nextCell = spot ? spot.y * COLS + spot.x : cell ? Number(cell.getAttribute('data-cell')) : -1;
      if (next === hovered && nextCell === hoveredCell) return;
      hovered = next;
      hoveredCell = nextCell;
      paint();
    });
    grid.addEventListener('pointerleave', function () {
      if (hovered < 0 && hoveredCell < 0) return;
      hovered = -1;
      hoveredCell = -1;
      paint();
    });
    grid.addEventListener('focusin', function (e) {
      var button = e.target.closest ? e.target.closest('[data-slot]') : null;
      if (button) select(game, Number(button.getAttribute('data-slot')), false);
    });

    root.addEventListener('keydown', function (e) {
      if (game.state !== 'inventory') return;
      if (hovered >= 0 || hoveredCell >= 0) { hovered = -1; hoveredCell = -1; paint(); }
      if (e.key === 'PageDown' || e.key === 'PageUp' || e.key === 'Home' || e.key === 'End') {
        var body = root.querySelector('.inventory-body');
        var text = root.querySelector('.inventory-tip-text');
        if (body.scrollHeight <= body.clientHeight && text) body = text;
        e.preventDefault();
        if (e.key === 'Home') body.scrollTop = 0;
        else if (e.key === 'End') body.scrollTop = body.scrollHeight;
        else body.scrollTop += (e.key === 'PageDown' ? 1 : -1) * body.clientHeight * 0.85;
        return;
      }
      if (e.key === 'Tab') {
        var ring = tiles.concat([closeButton]);
        var at = ring.indexOf(document.activeElement);
        var next = at < 0 ? (e.shiftKey ? ring.length - 1 : 0) :
          (at + (e.shiftKey ? -1 : 1) + ring.length) % ring.length;
        e.preventDefault();
        ring[next].focus();
        return;
      }
      var dx = e.key === 'ArrowRight' ? 1 : (e.key === 'ArrowLeft' ? -1 : 0);
      var dy = e.key === 'ArrowDown' ? 1 : (e.key === 'ArrowUp' ? -1 : 0);
      if (dx || dy) { e.preventDefault(); move(game, dx, dy); }
    });
  }

  function open(game) {
    if (!root || game.state !== 'playing') return false;
    previousFocus = document.activeElement;
    render(game);
    game.state = 'inventory';
    root.classList.remove('hidden');
    root.setAttribute('aria-hidden', 'false');
    var body = root.querySelector('.inventory-body');
    if (body) body.scrollTop = 0;
    var text = root.querySelector('.inventory-tip-text');
    if (text) text.scrollTop = 0;
    G.Input.clear();
    // 空背包时格子里没有可聚焦的东西，焦点要给关闭键，不能留在画布上
    if (tiles[selected]) tiles[selected].focus();
    else if (closeButton) closeButton.focus();
    return true;
  }

  function close(game) {
    if (!root || game.state !== 'inventory') return false;
    root.classList.add('hidden');
    root.setAttribute('aria-hidden', 'true');
    game.state = 'playing';
    G.Input.clear();
    game.lastTs = performance.now();
    if (previousFocus && previousFocus.focus) previousFocus.focus();
    previousFocus = null;
    return true;
  }

  G.Inventory = { init: init, open: open, close: close, owned: owned,
    setSource: function (source) { itemSource = typeof source === 'function' ? source : null; selectedId = null; },
    byFlag: byFlag, icon: icon,
    isOpen: function () { return !!root && !root.classList.contains('hidden'); } };
})(window);
