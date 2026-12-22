// scripts/lib/data-root.cjs — 纯 JS 脚本共用的数据根解析
// 规则与 lib/paths.ts 完全一致：RN_DATA_DIR 优先（绝对/相对均可），默认 <项目根>/data。
// TS 侧请使用 lib/paths.ts，不要在脚本里重复实现这段逻辑。
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..', '..');

function dataRoot() {
  const custom = (process.env.RN_DATA_DIR || '').trim();
  return custom ? path.resolve(custom) : path.join(projectRoot, 'data');
}

function dbDir() {
  return path.join(dataRoot(), 'db');
}

module.exports = { projectRoot, dataRoot, dbDir };
