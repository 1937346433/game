'use strict';
// Bundle the design gallery into offline HTML documents. This only assembles
// files; it does not run the game, the browser, or a test suite.
const fs = require('node:fs');
const path = require('node:path');
const sourceRoot = __dirname;
const output = path.resolve(__dirname, '../../../output/chest-style-preview');
const source = fs.readFileSync(path.join(sourceRoot, 'chest-preview.html'), 'utf8');
const styles = [
  ['oak', 'A · 旧橡木补给箱'], ['velvet', 'B · 绯绒贵族宝匣'],
  ['verdigris', 'C · 苔铜炼金匣'], ['moonstone', 'D · 月纹石质遗匣'], ['cinder', 'E · 灰烬封印铁箱']
];
let page = source.replace('<link rel="stylesheet" href="chest-preview.css">', () => {
  // The layout uses system fonts. Remove the unused game font declaration to
  // keep each exported file completely independent of local asset folders.
  const css = fs.readFileSync(path.join(sourceRoot, 'chest-preview.css'), 'utf8').replace(/@font-face\s*\{[^}]*\}/g, '');
  return '<style>\n' + css + '\n</style>';
});
page = page.replace(/<script src="([^"]+)"><\/script>/g, (_, src) => {
  const file = path.resolve(sourceRoot, src);
  const code = fs.readFileSync(file, 'utf8').replace(/<\/script/gi, '<\\/script');
  return '<script>\n' + code + '\n</script>';
});
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, 'chest-preview.html'), page.replace('</head>', '<script>window.CHEST_STUDY_PORTABLE=true;</script>\n</head>'));
for (const [id, name] of styles) {
  const solo = page.replace('<title>道具箱设计室 · 深渊回响</title>', '<title>' + name + ' · 深渊回响</title>')
    .replace('</head>', '<script>window.CHEST_STUDY_PORTABLE=true;window.CHEST_PREVIEW_STYLE="' + id + '";</script>\n</head>');
  fs.writeFileSync(path.join(output, 'chest-' + id + '.html'), solo);
}
const readme = [
  '深渊回响 · 道具箱设计预览', '',
  '双击 chest-preview.html 并排比较五款方案。每个 HTML 都内嵌所需代码，可单独复制、离线打开。',
  '独立入口：', ...styles.map(([id, name]) => '  chest-' + id + '.html — ' + name), '',
  '操作：拖动箱体或按方向键旋转；切换待开启、已打开、已取空；切换材质观察、旧宅暗光、灯火熄灭。',
  '卡片下方的游戏机位可放大；选择此款会记录本页偏好，可复制方案名称回到聊天。',
  '预览沿用项目的像素 3D 渲染器、地面、灯具与角色模型。箱体近景直接裁自游戏机位。',
  '材质观察使用三盏立灯，旧宅暗光使用单盏立灯；最终效果还会随接入位置和实际光源变化。',
  'A–E 五款均已接入正式游戏，当前道具箱统一使用 A 款；预览与游戏共用 js/chests.js。',
  '预览采用游戏内萤火虫匣的 1.4 格尺寸，其余现有领取箱为 1 格；开合和光照沿用游戏渲染。',
  '按要求未运行测试，由你手动检验。', ''
].join('\r\n');
fs.writeFileSync(path.join(output, '打开预览.txt'), '\ufeff' + readme);
console.log('已生成离线对比页与五个独立 HTML：' + output);
