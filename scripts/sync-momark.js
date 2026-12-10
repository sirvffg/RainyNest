// scripts/sync-momark.js — 把 @momark/editor 的完整 dist 同步到 public/momark
// 编辑器脚本、样式、echarts/drawio/graphviz/abcjs/preview 等离线资源一并部署
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'node_modules', '@momark', 'editor', 'dist');
const DEST = path.join(ROOT, 'public', 'momark');

if (!fs.existsSync(SRC)) {
  console.error('[sync-momark] 未找到 @momark/editor dist，请先执行 npm install');
  process.exit(1);
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else if (entry.isFile()) fs.copyFileSync(from, to);
  }
}

try {
  fs.rmSync(DEST, { recursive: true, force: true });
  copyDir(SRC, DEST);
  console.log('[sync-momark] ✓ 已同步 Momark 资源到 public/momark');
} catch (err) {
  console.error('[sync-momark] 同步失败:', err.message);
  process.exit(1);
}
