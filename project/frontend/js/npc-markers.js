/* NPC 对话专属图标：羊皮纸对话徽章 + 独立状态字形，不使用物件菱形/E替换图案。 */
(function (window) {
  'use strict';
  var G=window.G;
  var states={
    available:{label:'可接取',color:'#efd08b',glyph:'<path d="M20 9v10"/><circle cx="20" cy="24" r="1.7" fill="currentColor" stroke="none"/>'},
    active:{label:'进行中',color:'#a7c4cc',glyph:'<path d="M14 9h12M14 27h12M15 10c0 8 10 8 10 16M25 10c0 8-10 8-10 16"/><path d="M17 24h6"/>'},
    ready:{label:'可交付',color:'#f5d68e',glyph:'<path d="M15 12a5 5 0 0 1 10 0c0 4-5 4-5 8"/><circle cx="20" cy="23" r="1.4" fill="currentColor" stroke="none"/><path d="M12 25v4h16v-4"/>'},
    completed:{label:'已完成',color:'#aab79d',glyph:'<circle cx="20" cy="18" r="9"/><path d="m15 18 3.5 4 7-8"/>'},
    locked:{label:'条件未满足',color:'#b4aca0',glyph:'<path d="M15 15v-3a5 5 0 0 1 10 0v3"/><rect x="12" y="15" width="16" height="12" rx="2"/><path d="M20 19v4"/>'},
    objective:{label:'任务交谈',color:'#bad5bf',glyph:'<path d="M11 10h13v10h-5l-4 4v-4h-4z"/><path d="M27 15h3v11h-4l-3 3M15 14h5"/>'},
    talk:{label:'交谈',color:'#e4dfcc',glyph:'<circle cx="12" cy="18" r="2" fill="currentColor" stroke="none"/><circle cx="20" cy="18" r="2" fill="currentColor" stroke="none"/><circle cx="28" cy="18" r="2" fill="currentColor" stroke="none"/>'}
  };
  function describe(state){return states[state]||states.talk;}
  function svg(state){var spec=describe(state);return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 42" fill="none" aria-hidden="true" focusable="false">'+
    '<path d="M8 3h25l4 4v23l-4 4H18L9 40v-6H7l-4-4V8z" fill="#101e19" stroke="#08110e" stroke-width="3" stroke-linejoin="round"/>'+
    '<path d="M8 3h25l4 4v23l-4 4H18L9 40v-6H7l-4-4V8z" fill="#26362b" stroke="'+spec.color+'" stroke-width="1.5" stroke-linejoin="round"/>'+
    '<path d="M8 8h22M8 8v18M30 4v5h6" stroke="#c9b88d" stroke-width="1" opacity=".5"/>'+
    '<g style="color:'+spec.color+'" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">'+spec.glyph+'</g></svg>';}
  function create(state){var box=window.document.createElement('span');box.innerHTML=svg(state);var node=box.firstChild;
    node.classList.add('npc-quest-icon');return node;}
  G.NPCMarkers={create:create,describe:describe,svg:svg,states:function(){return Object.keys(states);}};
})(window);
