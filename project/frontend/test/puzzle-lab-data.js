(function () {
  'use strict';

  var startRoom = 'puzzle.lab';
  var storeRoom = 'puzzle.store';
  var definition = {
    clues: { note: { name: '桌上的便签', text: '机关编号：481。先在器材间接通电源，再用铜钥匙和编号开门。' } },
    items: { key: { name: '铜钥匙', text: '可以插进测试门的锁孔。' } },
    switches: { power: { name: '供电开关', initial: false } },
    locks: { door: { name: '机关门', item: 'key', code: '481', requires: ['power'] } }
  };
  var rooms = {};
  rooms[startRoom] = {
    name: '测试房', spawn: [4, 7], exit: [4, 2], showExit: false, light: .65,
    tiles: [
      '#########',
      '#BBBBBBB#',
      '#BBBBBBB#',
      '#BBBBBBB#',
      '####.####',
      '#AAAAAAA#',
      '#AAAAAAA#',
      '#AAAAAAA#',
      '#########'
    ],
    markers: { note: [2, 6], door: [4, 4], passage: [7, 6], fromStore: [6, 6] },
    props: [
      { kind: 'desk', at: 'note', tw: 1.2, th: .6 },
      { kind: 'door', at: 'door', label: '机关门', th: .4 },
      { kind: 'door', at: 'passage', th: .4, solid: false },
      { kind: 'lamp', at: [6, 2], label: '供电灯', tw: .5, th: .5, solid: false }
    ],
    bindings: [{ prop: '机关门', lock: 'door' }, { prop: '供电灯', light: 'power' }],
    targets: [
      { type: 'clue', id: 'note', at: 'note', label: '查看便签', dy: 12, radius: 35 },
      { type: 'lock', id: 'door', at: 'door', label: '检查机关门', dy: 8, radius: 38 },
      { at: 'passage', label: '进入器材间', radius: 26, to: storeRoom }
    ]
  };
  rooms[storeRoom] = {
    name: '器材间', spawn: [3, 5], showExit: false, light: .56, tint: [.82, .94, 1],
    tiles: [
      '#######',
      '#SSSSS#',
      '#SSSSS#',
      '#SSSSS#',
      '#SSSSS#',
      '#SSSSS#',
      '###S###',
      '#######'
    ],
    markers: { key: [3, 3], power: [1, 3], passage: [3, 6] },
    props: [
      { kind: 'chest', chestStyle: 'oak', at: 'key', label: '钥匙箱', tw: .75, th: .75 },
      { kind: 'door', at: 'passage', th: .4, solid: false },
      { kind: 'crate', at: 'power', label: '供电开关', tw: .5, th: .45, h: 18 },
      { kind: 'lamp', at: [5, 2], label: '供电灯', tw: .5, th: .5, solid: false }
    ],
    bindings: [{ prop: '钥匙箱', item: 'key' }, { prop: '供电开关', indicator: 'power' }, { prop: '供电灯', light: 'power' }],
    targets: [
      { type: 'item', id: 'key', at: 'key', label: '检查木箱', dy: 14, radius: 35 },
      { type: 'switch', id: 'power', at: 'power', label: '操作供电开关', dy: 14, radius: 35 },
      { at: 'passage', label: '返回测试房', radius: 26, to: startRoom, arrival: 'fromStore' }
    ]
  };

  window.G.PuzzleLabData = { definition: definition, rooms: rooms, startRoom: startRoom };
})();
