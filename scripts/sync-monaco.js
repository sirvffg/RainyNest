// scripts/sync-monaco.js — 把 monaco-editor 的 min/vs 同步到 public/monaco/vs
// 供后台 HTML 代码编辑器本地加载，不依赖 CDN
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'node_modules', 'monaco-editor', 'min', 'vs');
const DEST = path.join(ROOT, 'public', 'monaco');

function readVersion() {
  try {
    return require(path.join(ROOT, 'node_modules', 'monaco-editor', 'package.json')).version;
  } catch {
    return null;
  }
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

const version = readVersion();
if (!version || !fs.existsSync(SRC)) {
  console.error('[sync-monaco] 未找到 monaco-editor，请先执行 npm install');
  process.exit(1);
}

const marker = path.join(DEST, '.version');
if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8').trim() === version) {
  console.log(`[sync-monaco] ✓ Monaco 资源已是最新 (${version})`);
  process.exit(0);
}

try {
  fs.rmSync(DEST, { recursive: true, force: true });
  copyDir(SRC, path.join(DEST, 'vs'));
  fs.writeFileSync(marker, version);
  console.log(`[sync-monaco] ✓ 已同步 Monaco ${version} 到 public/monaco/vs`);
} catch (err) {
  console.error('[sync-monaco] 同步失败:', err.message);
  process.exit(1);
}
