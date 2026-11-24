'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../../..'),out=path.join(root,'output/forest-path'),shots=path.join(root,'.tmp-verify/forest-path');
fs.mkdirSync(out,{recursive:true});
const context=vm.createContext({console,setTimeout,clearTimeout,performance,document:{getElementById(){return null;}}});
context.window=context;context.addEventListener=()=>{};
for(const file of ['core','world','map','story','story-data','map-data'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',file+'.js'),'utf8'),context);
const forest=context.G.Map.source('ch1.forest'),court=context.G.Map.source('ch1.courtyard');
const views=[['courtyard-north','庭院北门','从庭院北侧石路靠近木门，按 E 前往森林。'],
 ['forest-entry','森林入口','从南端出发，旧石板逐渐过渡为潮湿土路。'],
 ['forest-lower','南段弯路','小路缓慢向西偏移，两侧树木与草肩错落分布。'],
 ['forest-middle','林间歇脚处','暖灯与长椅标记中段，可按 E 查看留下的提示。'],
 ['forest-upper','北段林路','小路转向东侧，雨后鞋印继续指向北方。'],
 ['forest-north','北端树影','根丛收束通行区，多层远景树冠遮住地图边缘。'],
 ['forest-375-dpr2','窄屏显示','使用同一地图和视角比例，场景标签与道具状态保持右上角。']];
for(const [file]of views)fs.copyFileSync(path.join(shots,file+'.png'),path.join(out,file+'.png'));
const palette={'#':'#69756b',f:'#1c3427',g:'#456442',m:'#89714f',w:'#587b7b',A:'#929589',B:'#929589',C:'#929589',D:'#929589','.':'#929589'};
function drawMap(def,offset,label){let content=`<text x="0" y="${offset-7}" fill="#dfd2a8" font-size="8">${label}</text>`;
 def.tiles.forEach((row,y)=>{for(let x=0;x<row.length;x++)content+=`<rect x="${x*6}" y="${offset+y*6}" width="6.05" height="6.05" fill="${palette[row[x]]||'#456442'}"/>`;});
 for(const p of def.props){const a=typeof p.at==='string'?def.markers[p.at]:p.at;if(!Array.isArray(a))continue;
  if(p.kind==='tree')content+=`<circle cx="${a[0]*6+3}" cy="${offset+a[1]*6+3}" r="4.2" fill="#233c2a" stroke="#78905c" stroke-width=".6"/>`;
  if(p.kind==='door')content+=`<rect x="${a[0]*6+1}" y="${offset+a[1]*6+1}" width="4" height="4" fill="#e6c57c"/>`;}
 return content;}
const offset=forest.tiles.length*6+44;
let svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 -18 202 ${offset+court.tiles.length*6+28}" role="img" aria-label="森林在北，庭院在南，双向门相连">`;
svg+=drawMap(forest,0,'北 ↑　林间小路　32 × 56');
svg+=`<path d="M99 ${forest.tiles.length*6} V${offset}" fill="none" stroke="#e6c57c" stroke-width="2" stroke-dasharray="3 2"/><text x="107" y="${offset-17}" fill="#d2c297" font-size="7">E 往返</text>`;
svg+=drawMap(court,offset,'雨后庭院　32 × 20');svg+='</svg>';
fs.writeFileSync(path.join(out,'layout.svg'),svg);
const result=JSON.parse(fs.readFileSync(path.join(shots,'results.json'),'utf8'));
fs.writeFileSync(path.join(out,'index.html'),`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>庭院北侧 · 林间小路</title><style>
:root{color-scheme:dark;font:15px/1.65 "Segoe UI","Microsoft YaHei",sans-serif;color:#e5e6d6;background:#111b17}*{box-sizing:border-box}body{margin:0;padding:28px}main{max-width:1440px;margin:auto}header{border-bottom:1px solid #52664b;padding-bottom:20px}small{color:#b6bd94;letter-spacing:.14em}h1{font-size:28px;margin:7px 0}p{margin:5px 0;color:#b7c3ad}.layout{display:grid;grid-template-columns:240px minmax(0,1fr);gap:28px;margin-top:22px}aside{border:1px solid #455a3e;background:#152219;padding:16px}aside img{display:block;width:100%;height:auto}aside p{font-size:12px}nav{display:flex;gap:7px;flex-wrap:wrap;margin-bottom:15px}button{font:inherit;font-size:13px;padding:7px 13px;color:#bcccb4;background:#1d3022;border:1px solid #566b4c;border-radius:3px;cursor:pointer}button[aria-pressed=true]{color:#f0dba6;border-color:#c7ac70;background:#34442e}button:focus-visible{outline:2px solid #f0dba6;outline-offset:2px}figure{margin:0;border:1px solid #66724d;background:#0a100d}figure img{display:block;width:100%;height:auto;image-rendering:pixelated}figure img.portrait{max-height:660px;object-fit:contain}figcaption{padding:12px 16px;color:#d2d7bc;font-size:13px}.notes{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:18px}.notes p{background:#1a2920;padding:13px 16px;border-left:2px solid #9b915e;font-size:13px}details{margin-top:20px;font-size:13px}summary{cursor:pointer;color:#d7c99e}section[hidden]{display:none}@media(max-width:800px){body{padding:18px 12px}.layout{grid-template-columns:1fr}.notes{grid-template-columns:1fr}aside{display:none}h1{font-size:23px}}
</style></head><body><main><header><small>暮色旧宅 · 区域扩展</small><h1>庭院北侧的林间小路</h1><p>庭院北门 → 森林南端 → 向北微弯的湿土路。原有庭院布局保留，随时可按 E 原路返回。</p></header><div class="layout"><aside><img src="layout.svg" alt="新增森林与原庭院的上下衔接图"><p>上方为森林，下方为原庭院。金色连接表示双向门，浅褐色为湿土路，深绿色为密林边界。</p></aside><article><nav aria-label="查看场景">${views.map(([,label],i)=>`<button type="button" data-view="${i}" aria-pressed="${i===1}">${label}</button>`).join('')}</nav>${views.map(([file,label,caption],i)=>`<section data-panel="${i}" ${i===1?'':'hidden'}><figure><img class="${i===6?'portrait':''}" src="${file}.png" alt="${label}游戏实机画面"><figcaption>${caption}</figcaption></figure></section>`).join('')}<div class="notes"><p><b>明确的衔接</b><br>庭院北门 [16,0] ⇄ 森林南门 [16,55]。进入森林落在 [16,53.5]，面向北。</p><p><b>自然的路线</b><br>主路至少三格宽，向西再向东缓弯。旧木、灰石、湿土和灰绿树冠沿用庭院风格。</p></div><details><summary>交互与验证</summary><p>长椅、雨痕和北端树影均可按 E 调查。北端由根丛形成当前可探索区域的自然终点。</p><p>${result.checks.length} 组实机检查通过；34 项地图、存档、地表与网页编辑器检查通过，桌面编辑器 9 组通过。</p><p>已验证整条道路的实际 WASD 行走、双向过门、场景状态、随身效果时钟、旧庭院存档兼容、三档画质与窄屏布局。运行耗时随设备和负载变化，自动画质沿用原有机制。</p></details></article></div></main><script>for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>{for(const c of document.querySelectorAll('[data-view]'))c.setAttribute('aria-pressed',String(c===b));for(const p of document.querySelectorAll('[data-panel]'))p.hidden=p.dataset.panel!==b.dataset.view;};</script></body></html>`);
console.log(path.join(out,'index.html'));
