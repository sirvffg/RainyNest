// scripts/migrate-data.mjs — 把旧布局（db/、public/uploads/、public/emoji-library/）
// 迁移到统一数据根（默认 <项目根>/data，可用 RN_DATA_DIR 指定）。
// 用法：
//   node scripts/migrate-data.mjs --dry-run   只打印计划，不改动文件
//   node scripts/migrate-data.mjs             执行迁移
// 迁移前请先停止服务（Windows 下 SQLite 文件被占用时会移动失败）。
import { promises as fsp } from 'node:fs';
import fssync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dryRun = process.argv.includes('--dry-run');
const dataRoot = process.env.RN_DATA_DIR
  ? path.resolve(process.env.RN_DATA_DIR)
  : path.join(root, 'data');
const backupDir = process.env.BACKUP_DIR ? path.resolve(process.env.BACKUP_DIR) : null;

/** 旧目录 → 新目录（目录整体迁移，已存在的同名文件不覆盖） */
const DIR_MOVES = [
  ['db/plugins-db', 'plugins-db'],
  ['db/plugins-json', 'plugins-json'],
  ['db/cache', 'cache'],
  ['db/upload-chunks', 'upload-chunks'],
  ['public/uploads', 'uploads'],
  ['public/emoji-library', 'emoji-library'],
  // 备份目录未被 BACKUP_DIR 接管时一起搬（备份属于数据，不应留在代码目录）
  ...(backupDir ? [] : [['db/backups', 'backups']]),
];

const log = (msg) => console.log(msg);

async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

/** 移动单个文件/目录，跨盘（EXDEV）时退化为复制 + 删除 */
async function moveEntry(src, dest) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fsp.rename(src, dest);
  } catch (err) {
    if (err?.code !== 'EXDEV') throw err;
    await fsp.cp(src, dest, { recursive: true, errorOnExist: false, force: false });
    await fsp.rm(src, { recursive: true, force: true });
  }
}

/** 递归合并目录：目标已存在的同名条目一律跳过，绝不覆盖已有数据 */
async function mergeDir(src, dest, stats) {
  await fsp.mkdir(dest, { recursive: true });
  const entries = await fsp.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (await exists(to)) {
      if (entry.isDirectory()) {
        await mergeDir(from, to, stats);
      } else {
        stats.skipped += 1;
        log(`  跳过（目标已存在）：${path.relative(root, to)}`);
      }
      continue;
    }
    if (dryRun) {
      log(`  计划移动：${path.relative(root, from)} → ${path.relative(root, to)}`);
      stats.planned += 1;
      continue;
    }
    await moveEntry(from, to);
    stats.moved += 1;
    log(`  已移动：${path.relative(root, from)} → ${path.relative(root, to)}`);
  }
}

const stats = { moved: 0, skipped: 0, planned: 0 };

log(`项目根目录：${root}`);
log(`数据根目录：${dataRoot}${dryRun ? '（只预览，不修改文件）' : ''}`);
if (backupDir) log(`备份目录：${backupDir}（BACKUP_DIR 已接管，db/backups 保持不动）`);

// ① 数据库文件（blog.db / analytics.db 及其 WAL 日志）
const legacyDbDir = path.join(root, 'db');
const newDbDir = path.join(dataRoot, 'db');
if (await exists(legacyDbDir)) {
  const dbFiles = (await fsp.readdir(legacyDbDir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.db(-wal|-shm|-journal)?$/.test(entry.name))
    .map((entry) => entry.name);
  for (const name of dbFiles) {
    const from = path.join(legacyDbDir, name);
    const to = path.join(newDbDir, name);
    if (await exists(to)) {
      stats.skipped += 1;
      log(`  跳过（目标已存在）：${path.relative(root, to)}`);
      continue;
    }
    if (dryRun) {
      stats.planned += 1;
      log(`  计划移动：${path.relative(root, from)} → ${path.relative(root, to)}`);
      continue;
    }
    await moveEntry(from, to);
    stats.moved += 1;
    log(`  已移动：${path.relative(root, from)} → ${path.relative(root, to)}`);
  }
}

// ② 目录迁移
for (const [legacyRel, targetRel] of DIR_MOVES) {
  const from = path.join(root, legacyRel);
  if (!(await exists(from))) continue;
  const to = path.join(dataRoot, targetRel);
  log(`\n迁移目录：${legacyRel} → ${path.relative(root, to) || to}`);
  await mergeDir(from, to, stats);
  if (!dryRun) {
    // 源目录已空则删除，非空说明有目标已存在的文件，保留并提示
    const rest = await fsp.readdir(from).catch(() => []);
    if (rest.length === 0) await fsp.rmdir(from).catch(() => {});
    else log(`  源目录仍有未迁移内容（目标已存在），已保留：${legacyRel}`);
  }
}

// ③ 确保数据根下的标准子目录存在
for (const rel of ['db', 'uploads', 'emoji-library', 'plugins-db', 'plugins-json', 'upload-chunks', 'cache']) {
  if (!dryRun) await fsp.mkdir(path.join(dataRoot, rel), { recursive: true });
}

const summary = dryRun
  ? `预览完成：计划移动 ${stats.planned} 项，跳过 ${stats.skipped} 项（未修改任何文件）`
  : `迁移完成：移动 ${stats.moved} 项，跳过 ${stats.skipped} 项`;
log(`\n${summary}`);
if (!dryRun) {
  log('请确认 .env 中 DATABASE_URL / ANALYTICS_DATABASE_URL 指向新位置后重启服务。');
  const legacyDbDirCheck = path.join(root, 'db');
  if (fssync.existsSync(legacyDbDirCheck)) {
    const rest = fssync.readdirSync(legacyDbDirCheck);
    if (rest.length > 0) log(`提示：db/ 下仍有内容：${rest.join(', ')}`);
  }
}
