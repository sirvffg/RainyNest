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

// Monaco 的源码映射注释指向包内 min-maps 目录（如 ../../min-maps/vs/loader.js.map），
// 这里不复制 map 文件，注释留着会让浏览器请求 /min-maps/... 404，所以复制后统一抹掉
function stripSourceMapRefs(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      stripSourceMapRefs(target);
      continue;
    }
    if (!/\.(js|css)$/.test(entry.name)) continue;
    const source = fs.readFileSync(target, 'utf8');
    const cleaned = source
      .replace(/^\/\/# sourceMappingURL=.*$/gm, '')
      .replace(/\/\*# sourceMappingURL=[\s\S]*?\*\//g, '');
    if (cleaned !== source) fs.writeFileSync(target, cleaned);
  }
}

const version = readVersion();
if (!version || !fs.existsSync(SRC)) {
  console.error('[sync-monaco] 未找到 monaco-editor，请先执行 npm install');
  process.exit(1);
}

// 标记里带上处理版本：只有脚本逻辑变化（如去掉 sourceMappingURL）时也会重新同步
const MARKER = `${version}|nomaps`;
const marker = path.join(DEST, '.version');
if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8').trim() === MARKER) {
  console.log(`[sync-monaco] ✓ Monaco 资源已是最新 (${version})`);
  process.exit(0);
}

try {
  fs.rmSync(DEST, { recursive: true, force: true });
  copyDir(SRC, path.join(DEST, 'vs'));
  stripSourceMapRefs(path.join(DEST, 'vs'));
  fs.writeFileSync(marker, MARKER);
  console.log(`[sync-monaco] ✓ 已同步 Monaco ${version} 到 public/monaco/vs`);
} catch (err) {
  console.error('[sync-monaco] 同步失败:', err.message);
  process.exit(1);
}
