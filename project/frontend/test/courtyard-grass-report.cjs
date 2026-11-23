'use strict';
// Export a reviewable report from real game captures and the generated distribution.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = path.resolve(__dirname, '../../../.tmp-verify/courtyard-grass');
const output = path.resolve(__dirname, '../../../output/courtyard-grass');
const d = JSON.parse(fs.readFileSync(path.join(source, 'distribution.json'), 'utf8'));
const after = JSON.parse(fs.readFileSync(path.join(source, 'after.json'), 'utf8'));
const before = JSON.parse(fs.readFileSync(path.join(source, 'before.json'), 'utf8'));
const paired = fs.existsSync(path.join(source, 'paired.json')) ? JSON.parse(fs.readFileSync(path.join(source, 'paired.json'), 'utf8')) : null;
const live = fs.existsSync(path.join(source, 'live-smoke.json')) ? JSON.parse(fs.readFileSync(path.join(source, 'live-smoke.json'), 'utf8')) : null;
const c = vm.createContext({ console }); c.window = c;
for (const file of ['core', 'world', 'map']) vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../js', file + '.js'), 'utf8'), c);
c.G.Story = { define() {}, test: () => false };
vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../js/map-data.js'), 'utf8'), c);
const world = c.G.Map.build('ch1.courtyard');
fs.mkdirSync(output, { recursive: true });
for (const file of fs.readdirSync(source)) if (/^(before|after)-.*\.png$/.test(file)) fs.copyFileSync(path.join(source, file), path.join(output, file));
for (const file of ['before.json', 'after.json', 'paired.json', 'live-smoke.json', 'distribution.json']) {
  if (fs.existsSync(path.join(source, file))) fs.copyFileSync(path.join(source, file), path.join(output, file));
}
const colors = ['#223032', '#354a36', '#466446', '#5a7a51'];
const svg = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 640" role="img" aria-label="庭院草地分布：明暗绿色表示稀疏、普通、密集区；黄绿圆点表示实际草簇，高草圆点较大。">'];
for (let y = 0; y < world.H; y++) for (let x = 0; x < world.W; x++) {
  const i = y * world.W + x, surface = world.terrainGrid[i];
  const color = world.isWall(x, y) ? '#101b20' : surface === 1 ? colors[d.zones[i]] : surface === 2 ? '#615543' : surface === 3 ? '#45646e' : '#788586';
  svg.push(`<rect x="${x * 32}" y="${y * 32}" width="32" height="32" fill="${color}" stroke="#142022" stroke-width=".5"/>`);
}
for (const box of world.blocks) svg.push(`<rect x="${box.x0}" y="${box.y0}" width="${box.x1 - box.x0}" height="${box.y1 - box.y0}" fill="#182529" stroke="#b4b7a5"/>`);
for (const m of Object.values(world.markers)) svg.push(`<circle cx="${m.x}" cy="${m.y}" r="18" fill="none" stroke="#dec78b" stroke-width="1" stroke-dasharray="3 3"/>`);
for (let i = 0; i < d.tufts.length; i += d.stride) {
  const [x, y, h] = d.tufts.slice(i, i + 3), color = h < 4 ? '#b3c994' : h < 7 ? '#dddb96' : '#f1bb6b';
  svg.push(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${h < 4 ? 1.1 : h < 7 ? 1.7 : 2.6}" fill="${color}"/>`);
}
svg.push('</svg>'); fs.writeFileSync(path.join(output, 'distribution.svg'), svg.join('\n'));
const labels = { entry: '门廊与主路', path: '草地与路径', roots: '树根与裸土', bush: '灌木周边', wet: '泥土与积水',
  'warm-lamp': '门廊暖光', fireflies: '萤火虫光照', bottledflame: '随身火球', 'low-angle': '低角度检查', 'top-angle': '较高俯角检查' };
const rows = after.views.map((v, i) => `<tr><td>${v.quality.level}</td><td>${labels[v.view]}</td><td>${before.views[i].medianMs} / ${before.views[i].p95Ms}</td><td>${v.medianMs} / ${v.p95Ms}</td><td>${v.grass.triangles}</td></tr>`).join('');
const data = JSON.stringify(labels);
fs.writeFileSync(path.join(output, 'index.html'), `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>雨后庭院 · 草地优化</title>
<style>body{margin:0;background:#121e20;color:#e0e5d7;font:16px/1.65 system-ui,sans-serif}main{max-width:1400px;margin:auto;padding:36px 24px}h1{font-size:30px;margin:0 0 10px}p{color:#b5c2b4}select{font:inherit;background:#263a35;color:#e5eadc;border:1px solid #627568;padding:7px 12px;border-radius:6px}.comparison{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:20px 0}figure{margin:0}figcaption{margin-bottom:6px;color:#c6d4c0}img{width:100%;background:#0c1619;image-rendering:pixelated}.map{max-width:1024px;margin:20px auto}table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:9px;border-bottom:1px solid #34473f}aside{padding:16px;background:#22352e;border-left:3px solid #b0bb81}a{color:#d2dda7}@media(max-width:760px){.comparison{grid-template-columns:1fr}main{padding:22px 12px}}</style>
<main><h1>雨后庭院 · 草地优化</h1><p>固定分布、三种高度与疏密层次、路径边缘裸土过渡。以下画面由同一运行时、相同机位与时间的实际游戏画布导出。</p>
<label for="view">观察位置与光照 </label><select id="view">${Object.entries(labels).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
<div class="comparison"><figure><figcaption>优化前</figcaption><img id="before" src="before-entry.png" alt="优化前庭院"></figure><figure><figcaption>优化后</figcaption><img id="after" src="after-entry.png" alt="优化后庭院"></figure></div>
<h2>草地分布与高度</h2><p>绿色由暗到亮：稀疏 / 普通 / 密集区。黄绿小点、中点与橙色大点：低草 / 中草 / 高草。灰色为道路，棕色为泥土，蓝色为积水；深色矩形与虚线圈标示实体碰撞和交互标记附近的留白。图中展示全部生成草簇，实机按距离与画质抽稀。</p>
<figure class="map"><img src="distribution.svg" alt="庭院草地分布图"></figure>
<aside>全庭院生成 ${after.cache.tufts} 簇，6 种草簇变体，近景 12 面 / 简化 6 面（含背面）。已采样专用类型化数据缓存 ${(after.cache.bytes / 1024).toFixed(1)} KiB；每帧提交上限：精细 1200 / 均衡 720 / 性能 360 面。</aside>
<h2>本机采样</h2><p>1280×720 输出，预热 90 帧、采样 120 帧。下表为渲染函数耗时（中位数 / P95，毫秒），不等同于包含页面合成的显示帧率。环境：${after.machine.cpu}，${after.machine.ramGiB} GiB RAM，Windows Edge 无头模式。</p>
<table><thead><tr><th>画质</th><th>位置</th><th>优化前 ms</th><th>优化后 ms</th><th>草簇三角形</th></tr></thead><tbody>${rows}</tbody></table>
${paired ? `<p>同一浏览器交替绘制前后版本，15 组机位与画质的中位数增量最大为 ${Math.max(...paired.paired.map(v => v.after.medianMs - v.before.medianMs))} ms，P95 增量最大为 ${Math.max(...paired.paired.map(v => v.after.p95Ms - v.before.p95Ms))} ms。<a href="paired.json">查看交替采样记录</a>。</p>` : ''}
${live ? `<p>当前工作区集成检查：模拟与渲染合计中位数 ${live.simulationAndRender.medianMs} ms、P95 ${live.simulationAndRender.p95Ms} ms。<a href="live-smoke.json">查看集成记录</a>。</p>` : ''}
<p>自动画质采样：${after.auto.quality.level}，中位数 ${after.auto.medianMs} ms，P95 ${after.auto.p95Ms} ms。低功耗实体笔记本与第二台主流设备仍需补充验收。说明与验收命令见仓库 doc/courtyard-grass.md。</p>
</main><script>const names=${data};document.getElementById('view').addEventListener('change',event=>{for(const version of ['before','after']){const img=document.getElementById(version);img.src=version+'-'+event.target.value+'.png';img.alt=(version==='before'?'优化前':'优化后')+names[event.target.value];}});</script></html>`);
console.log(output);
