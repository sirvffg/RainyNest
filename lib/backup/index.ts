// lib/backup/index.ts — 站点备份管理（创建 / 列表 / 删除 / 打包下载 / 恢复）
// 备份目录结构：<数据根>/backups/<YYYYMMDD-HHmmss>/（BACKUP_DIR 可覆盖到其他磁盘）
//   blog.db / analytics.db / plugins-db/*.db / plugins-json/* / meta.json
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import os from 'node:os';
import { db } from '../prisma';
import { analytics } from '../analytics';
import { getSiteSetting } from '../site';
import {
  backupsDir,
  dataRoot,
  dbDir,
  emojiDir,
  pluginsDbDir,
  pluginsJsonDir,
  uploadsDir,
} from '../paths';
import { setReferenceIndexReady } from '../upload/url-index';
import { collectZipEntries, createZipStream } from './zip';
import { extractZipEntry, readZipDirectory, type ZipDirEntry } from './unzip';

export const DB_DIR = dbDir();
export const BACKUP_DIR = backupsDir();
/** 站点上传目录：打包备份时一并塞进 zip，恢复时逐条写回 */
export const UPLOADS_DIR = uploadsDir();

// SQLite 文件头（含末尾的 \0）
const SQLITE_HEADER = 'SQLite format 3\u0000';

export type BackupType = 'manual' | 'auto';

export interface BackupMeta {
  name: string;
  createdAt: string;
  type: BackupType;
  size: number;
  files: string[];
  version: number;
  /** 上传文件不进备份目录（体积大），但下载打包时会一起塞进 zip */
  includesUploads?: boolean;
  /** zip 里是否包含表情库素材（数据根 emoji-library） */
  includesEmoji?: boolean;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

// 目录名使用本地时间戳，字典序即时间序
function timestamp(d = new Date()): string {
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

async function dirSize(dir: string): Promise<number> {
  let total = 0;
  let entries: Dirent[];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const p = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) total += await dirSize(p);
      else total += (await fsp.stat(p)).size;
    } catch {
      /* 单个文件读取失败不影响整体统计 */
    }
  }
  return total;
}

// 用 better-sqlite3 在线备份，自动包含 WAL 中尚未合并的数据
async function backupSqlite(src: string, dest: string): Promise<void> {
  const conn = new Database(src, { readonly: true, fileMustExist: true });
  try {
    await conn.backup(dest);
  } finally {
    conn.close();
  }
  // 备份完成后清掉目标库可能残留的日志文件，保证备份包干净
  for (const suffix of ['-journal', '-wal', '-shm']) {
    await fsp.rm(dest + suffix, { force: true }).catch(() => {});
  }
}

// 校验是否为合法 SQLite 文件
export function isSqliteFile(buffer: Buffer): boolean {
  return buffer.length >= 16 && buffer.subarray(0, 16).toString('latin1') === SQLITE_HEADER;
}

// 备份名称白名单，防止路径穿越
export function safeBackupDir(name: string): string {
  // 以 . 开头的名字保留给临时目录，外部接口不可访问
  if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(name)) throw new Error('备份名称不合法');
  const dir = path.join(BACKUP_DIR, name);
  if (path.dirname(dir) !== BACKUP_DIR) throw new Error('备份名称不合法');
  return dir;
}

const SAME_DISK_WARN = Symbol.for('rainynest.backup.sameDiskWarn');

/** 备份目录位于数据根内时提醒一次：磁盘写满会同时影响业务与备份 */
function warnIfSameDisk(): void {
  const g = globalThis as unknown as { [SAME_DISK_WARN]?: boolean };
  if (g[SAME_DISK_WARN]) return;
  g[SAME_DISK_WARN] = true;
  const root = dataRoot();
  if (BACKUP_DIR === root || BACKUP_DIR.startsWith(root + path.sep)) {
    console.warn('[Backup] 备份目录与数据目录同盘，建议用 BACKUP_DIR 指向另一块磁盘');
  }
}

/** 清理中断残留的临时备份目录（超过 24 小时） */
async function cleanupStaleTempBackups(): Promise<void> {
  let entries: Dirent[] = [];
  try {
    entries = await fsp.readdir(BACKUP_DIR, { withFileTypes: true });
  } catch {
    return;
  }
  const cutoff = Date.now() - 24 * 3600_000;
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('.tmp-')) continue;
    const dir = path.join(BACKUP_DIR, entry.name);
    try {
      const info = await fsp.stat(dir);
      if (info.mtimeMs < cutoff) await fsp.rm(dir, { recursive: true, force: true });
    } catch {
      /* 单个临时目录处理失败不影响主流程 */
    }
  }
}

/** 备份前检查剩余空间：按数据库体积预留两倍并留 50MB 余量 */
async function assertBackupSpace(): Promise<void> {
  try {
    const info = await fsp.statfs(BACKUP_DIR);
    const free = Number(info.bavail) * Number(info.bsize);
    let needed = 50 * 1024 * 1024;
    for (const dbName of ['blog.db', 'analytics.db']) {
      try {
        needed += (await fsp.stat(path.join(DB_DIR, dbName))).size * 2;
      } catch {
        /* 库不存在时不计入 */
      }
    }
    try {
      for (const file of await fsp.readdir(pluginsDbDir())) {
        if (!file.endsWith('.db')) continue;
        needed += (await fsp.stat(path.join(pluginsDbDir(), file))).size * 2;
      }
    } catch {
      /* 插件目录不存在时跳过 */
    }
    if (free < needed) {
      throw new Error(
        `备份空间不足：需要约 ${(needed / 1024 / 1024).toFixed(0)}MB，剩余 ${(free / 1024 / 1024).toFixed(0)}MB`
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('备份空间不足')) throw err;
    console.warn('[Backup] 备份空间检查不可用，跳过:', err);
  }
}

// 创建一份完整备份
export async function createBackup(
  opts: { type?: BackupType; keep?: number } = {}
): Promise<BackupMeta> {
  const type = opts.type ?? 'manual';
  await fsp.mkdir(BACKUP_DIR, { recursive: true });
  warnIfSameDisk();
  await cleanupStaleTempBackups();
  await assertBackupSpace();

  const base = timestamp();
  let name = base;
  for (let i = 1; fs.existsSync(path.join(BACKUP_DIR, name)); i++) {
    name = `${base}-${i}`;
  }
  const dir = path.join(BACKUP_DIR, name);
  // 先写临时目录，完成后再整体 rename：中途失败不会留下半个备份
  const tmpDir = path.join(BACKUP_DIR, `.tmp-${name}`);
  await fsp.mkdir(tmpDir, { recursive: true });

  const files: string[] = [];
  try {
    // ① 主库 + 统计库
    for (const dbName of ['blog.db', 'analytics.db']) {
      const src = path.join(DB_DIR, dbName);
      if (!fs.existsSync(src)) continue;
      await backupSqlite(src, path.join(tmpDir, dbName));
      files.push(dbName);
    }

    // ② 插件数据库（数据根 plugins-db/*.db）
    const pluginDbDir = pluginsDbDir();
    if (fs.existsSync(pluginDbDir)) {
      const dbFiles = (await fsp.readdir(pluginDbDir)).filter((file) => file.endsWith('.db'));
      if (dbFiles.length > 0) {
        const outDir = path.join(tmpDir, 'plugins-db');
        await fsp.mkdir(outDir, { recursive: true });
        for (const file of dbFiles) {
          await backupSqlite(path.join(pluginDbDir, file), path.join(outDir, file));
          files.push(`plugins-db/${file}`);
        }
      }
    }

    // ③ 插件 JSON 数据（数据根 plugins-json）
    const pluginJsonDir = pluginsJsonDir();
    if (fs.existsSync(pluginJsonDir)) {
      await fsp.cp(pluginJsonDir, path.join(tmpDir, 'plugins-json'), { recursive: true });
      files.push('plugins-json');
    }

    const meta: BackupMeta = {
      name,
      createdAt: new Date().toISOString(),
      type,
      size: await dirSize(tmpDir),
      files,
      version: 1,
      includesUploads: fs.existsSync(UPLOADS_DIR),
      includesEmoji: fs.existsSync(emojiDir()),
    };
    await fsp.writeFile(path.join(tmpDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf-8');
    await fsp.rename(tmpDir, dir);
  } catch (err) {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }

  // 自动备份按保留份数清理（手动备份不受影响）
  if (type === 'auto') {
    let keep = opts.keep;
    if (keep === undefined) {
      try {
        keep = (await getSiteSetting()).autoBackupKeep;
      } catch {
        keep = 7;
      }
    }
    await pruneAutoBackups(keep);
  }

  const created = (await listBackups()).find((item) => item.name === name);
  return created ?? {
    name,
    createdAt: new Date().toISOString(),
    type,
    size: 0,
    files,
    version: 1,
    includesUploads: fs.existsSync(UPLOADS_DIR),
    includesEmoji: fs.existsSync(emojiDir()),
  };
}

// 只清理自动备份，保留最近 keep 份
export async function pruneAutoBackups(keep: number): Promise<void> {
  if (!Number.isFinite(keep) || keep < 1) return;
  const list = (await listBackups()).filter((b) => b.type === 'auto');
  for (const old of list.slice(keep)) {
    try {
      await fsp.rm(path.join(BACKUP_DIR, old.name), { recursive: true, force: true });
      console.log(`[Backup] 已清理过期自动备份：${old.name}`);
    } catch (err) {
      console.error(`[Backup] 清理自动备份失败 ${old.name}:`, err);
    }
  }
}

// 列出所有备份（按时间倒序）
export async function listBackups(): Promise<BackupMeta[]> {
  try {
    await fsp.mkdir(BACKUP_DIR, { recursive: true });
  } catch {
    return [];
  }

  let entries: Dirent[];
  try {
    entries = await fsp.readdir(BACKUP_DIR, { withFileTypes: true });
  } catch {
    return [];
  }

  const list: BackupMeta[] = [];
  for (const entry of entries) {
    // 跳过写入中的临时目录
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dir = path.join(BACKUP_DIR, entry.name);
    let meta: BackupMeta | null = null;
    try {
      const raw = await fsp.readFile(path.join(dir, 'meta.json'), 'utf-8');
      meta = JSON.parse(raw) as BackupMeta;
    } catch {
      /* meta.json 缺失或损坏时按目录信息兜底 */
    }
    if (!meta) {
      let createdAt = new Date().toISOString();
      try {
        createdAt = (await fsp.stat(dir)).mtime.toISOString();
      } catch {
        /* ignore */
      }
      meta = {
        name: entry.name,
        createdAt,
        type: 'manual',
        size: await dirSize(dir),
        files: [],
        version: 1,
      };
    }
    list.push({ ...meta, name: entry.name });
  }

  list.sort((a, b) => b.name.localeCompare(a.name));
  return list;
}

// 删除单个备份
export async function deleteBackup(name: string): Promise<void> {
  const dir = safeBackupDir(name);
  await fsp.rm(dir, { recursive: true, force: true });
}

// 把备份目录打包成 zip（用于下载）
// 数据根 uploads 一并加入 zip 的 uploads/ 目录：直接读原目录写入，不复制副本。
// 采用流式打包：内存占用与备份体积无关，大站点也不会把进程打爆。
export async function zipBackupStream(name: string): Promise<{
  stream: ReadableStream<Uint8Array>;
  size: number;
}> {
  const dir = safeBackupDir(name);
  const stat = await fsp.stat(dir).catch(() => null);
  if (!stat?.isDirectory()) throw new Error('备份不存在');

  const entries = await collectZipEntries(dir);
  if (fs.existsSync(UPLOADS_DIR)) {
    entries.push(...(await collectZipEntries(UPLOADS_DIR, 'uploads')));
  }
  // 表情库素材与附件同属运行时数据，一并进包，避免恢复后只剩数据库记录
  if (fs.existsSync(emojiDir())) {
    entries.push(...(await collectZipEntries(emojiDir(), 'emoji-library')));
  }
  if (entries.length === 0) throw new Error('备份目录为空');
  return createZipStream(entries);
}

// 断开 Prisma 连接，避免恢复时文件被占用
async function disconnectPrisma(): Promise<void> {
  try {
    await db.$disconnect();
  } catch { /* ignore */ }
  try {
    await analytics.$disconnect();
  } catch { /* ignore */ }
}

async function connectPrisma(): Promise<void> {
  try {
    await db.$connect();
  } catch (err) {
    console.error('[Backup] 主库重连失败（重启服务后生效）:', err);
  }
  try {
    await analytics.$connect();
  } catch (err) {
    console.error('[Backup] 统计库重连失败（重启服务后生效）:', err);
  }
}

// 清空 generated/prisma 的 require 缓存（尽力而为，避免旧模块状态残留）
function clearGeneratedRequireCache(): void {
  try {
    const nodeRequire = process.getBuiltinModule('node:module').createRequire(
      path.join(process.cwd(), 'package.json')
    );
    const marker = path.join('generated', 'prisma');
    for (const key of Object.keys(nodeRequire.cache)) {
      if (key.includes(marker)) delete nodeRequire.cache[key];
    }
  } catch (err) {
    console.error('[Backup] 清理模块缓存失败:', err);
  }
}

export interface RestoreResult {
  preBackup: string;
  restored: string[];
}

/**
 * 解析 zip 里 uploads/ 下的相对路径。
 * 路径穿越防护：含 .. 段、空路径、解析后跑出 uploads 根目录的一律返回 null（该条目直接丢弃）。
 */
function resolveUploadEntry(rel: string): string | null {
  const segments = rel.split('/').filter((seg) => seg && seg !== '.');
  if (segments.length === 0) return null;
  // 含 .. / 冒号（Windows 盘符）/ 空字节的段一律拒绝
  if (segments.some((seg) => seg === '..' || seg.includes(':') || seg.includes('\0'))) return null;
  const dest = path.resolve(UPLOADS_DIR, ...segments);
  if (!dest.startsWith(UPLOADS_DIR + path.sep)) return null;
  return dest;
}

/**
 * 解析 zip 里 emoji-library/ 下的相对路径。
 * 路径穿越防护与 uploads 一致：含 .. 段、盘符、空字节或跑出根目录的条目直接丢弃。
 */
function resolveEmojiEntry(rel: string): string | null {
  const root = emojiDir();
  const segments = rel.split('/').filter((seg) => seg && seg !== '.');
  if (segments.length === 0) return null;
  if (segments.some((seg) => seg === '..' || seg.includes(':') || seg.includes('\0'))) return null;
  const dest = path.resolve(root, ...segments);
  if (!dest.startsWith(root + path.sep)) return null;
  return dest;
}

// 从上传的 .db / 备份 zip 恢复（Buffer 入口）：先落临时文件，再走统一的流式恢复流程
export async function restoreFromUpload(buffer: Buffer, filename: string): Promise<RestoreResult> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rn-restore-'));
  const tempFile = path.join(dir, filename.toLowerCase().endsWith('.zip') ? 'upload.zip' : 'upload.db');
  try {
    await fsp.writeFile(tempFile, buffer);
    return await restoreFromFile(tempFile, filename);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * 从磁盘上的文件恢复：大备份先流式落临时文件再解析，
 * 不再受固定 200MB 限制；zip 走流式解包，内存占用与包体无关。
 */
export async function restoreFromFile(filePath: string, filename: string): Promise<RestoreResult> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.zip')) return restoreFromZip(filePath);
  return restoreFromDbFile(filePath, lower);
}

/** zip 包恢复：条目先分流到「数据库」与「uploads」，再逐个流式落盘 */
async function restoreFromZip(filePath: string): Promise<RestoreResult> {
  const entries = await readZipDirectory(filePath);
  const targets: ZipTarget[] = [];
  // 上传文件单独收集：只写磁盘，不进数据库恢复流程
  const uploadTargets: ZipTarget[] = [];
  // 表情库素材同理：文件写数据根 emoji-library，不参与数据库恢复
  const emojiTargets: ZipTarget[] = [];

  for (const entry of entries) {
    const entryName = entry.name.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!entryName || entryName.endsWith('/')) continue;
    const base = path.posix.basename(entryName);

    // uploads/ 分支必须先处理：否则 uploads/blog.db 之类会被当成数据库覆盖主库
    const uploadEntry = entryName.match(/^uploads\/(.+)$/);
    if (uploadEntry) {
      const dest = resolveUploadEntry(uploadEntry[1]);
      if (dest) uploadTargets.push({ dest, entry });
      else console.warn('[Backup] 跳过越界的上传文件条目:', entryName);
      continue;
    }

    const emojiEntry = entryName.match(/^emoji-library\/(.+)$/);
    if (emojiEntry) {
      const dest = resolveEmojiEntry(emojiEntry[1]);
      if (dest) emojiTargets.push({ dest, entry });
      else console.warn('[Backup] 跳过越界的表情库条目:', entryName);
      continue;
    }

    if (base === 'blog.db' || base === 'analytics.db') {
      targets.push({ dest: path.join(DB_DIR, base), entry });
      continue;
    }
    const pluginDb = entryName.match(/(?:^|\/)plugins-db\/([^/]+\.db)$/);
    if (pluginDb) {
      targets.push({ dest: path.join(pluginsDbDir(), pluginDb[1]), entry });
      continue;
    }
    const pluginJson = entryName.match(/(?:^|\/)plugins-json\/([^/]+)$/);
    if (pluginJson) {
      targets.push({ dest: path.join(pluginsJsonDir(), pluginJson[1]), entry });
    }
  }

  if (targets.length === 0) throw new Error('压缩包中没有找到可恢复的数据库文件');
  return applyRestore(filePath, targets, uploadTargets, emojiTargets);
}

/** 单库文件恢复：依据文件名判断目标库，默认恢复主库（流式复制，避免整库入内存） */
async function restoreFromDbFile(filePath: string, lower: string): Promise<RestoreResult> {
  const header = Buffer.alloc(16);
  const handle = await fsp.open(filePath, 'r');
  try {
    const { bytesRead } = await handle.read(header, 0, 16, 0);
    if (!isSqliteFile(header.subarray(0, bytesRead))) throw new Error('文件不是合法的 SQLite 数据库');
  } finally {
    await handle.close();
  }
  const base = lower.includes('analytics') ? 'analytics.db' : 'blog.db';
  return applyRestore(null, [{ dest: path.join(DB_DIR, base), sourcePath: filePath }], [], []);
}

/** 恢复条目：来自 zip 的条目按需解包，单独上传的 .db 直接复制 */
interface ZipTarget {
  dest: string;
  entry?: ZipDirEntry;
  sourcePath?: string;
}

/** 实际写入：先自动备份当前库，再断开连接、覆盖数据库与上传文件 */
async function applyRestore(
  zipPath: string | null,
  targets: ZipTarget[],
  uploadTargets: ZipTarget[],
  emojiTargets: ZipTarget[] = []
): Promise<RestoreResult> {
  // 恢复前先自动备份当前库
  const pre = await createBackup({ type: 'manual' });

  await disconnectPrisma();

  // 关闭插件数据库连接，避免 Windows 下文件被占用无法覆盖
  try {
    const { closeAllPluginDbs } = await import('../plugin-db');
    closeAllPluginDbs();
  } catch (err) {
    console.error('[Backup] 关闭插件数据库连接失败:', err);
  }

  for (const target of targets) {
    await fsp.mkdir(path.dirname(target.dest), { recursive: true });
    // 清掉旧的 WAL / 日志，防止与新库内容混杂
    for (const suffix of ['-wal', '-shm', '-journal']) {
      await fsp.rm(target.dest + suffix, { force: true }).catch(() => {});
    }
    if (target.sourcePath) {
      await fsp.copyFile(target.sourcePath, target.dest);
    } else if (zipPath && target.entry) {
      await extractZipEntry(zipPath, target.entry, target.dest);
    }
    if (target.dest.endsWith('.db')) {
      // 只读前 16 字节校验 SQLite 头，避免把整库读进内存
      const header = Buffer.alloc(16);
      const handle = await fsp.open(target.dest, 'r');
      try {
        const { bytesRead } = await handle.read(header, 0, 16, 0);
        if (!isSqliteFile(header.subarray(0, bytesRead))) {
          throw new Error(`${path.basename(target.dest)} 不是合法的 SQLite 文件`);
        }
      } finally {
        await handle.close();
      }
    }
  }

  clearGeneratedRequireCache();
  await connectPrisma();

  // 上传文件写回数据根 uploads：目录按需创建，单个文件失败只记日志，不中断数据库恢复
  let restoredUploads = 0;
  for (const target of uploadTargets) {
    try {
      await fsp.mkdir(path.dirname(target.dest), { recursive: true });
      if (target.sourcePath) await fsp.copyFile(target.sourcePath, target.dest);
      else if (zipPath && target.entry) await extractZipEntry(zipPath, target.entry, target.dest);
      restoredUploads += 1;
    } catch (err) {
      console.error('[Backup] 恢复上传文件失败:', path.relative(UPLOADS_DIR, target.dest), err);
    }
  }
  if (restoredUploads > 0) {
    console.log(`[Backup] 已恢复上传文件 ${restoredUploads} / ${uploadTargets.length} 个`);
  }

  // 表情库素材写回数据根 emoji-library（与 uploads 同样的容错策略）
  let restoredEmoji = 0;
  for (const target of emojiTargets) {
    try {
      await fsp.mkdir(path.dirname(target.dest), { recursive: true });
      if (target.sourcePath) await fsp.copyFile(target.sourcePath, target.dest);
      else if (zipPath && target.entry) await extractZipEntry(zipPath, target.entry, target.dest);
      restoredEmoji += 1;
    } catch (err) {
      console.error('[Backup] 恢复表情库素材失败:', path.relative(emojiDir(), target.dest), err);
    }
  }
  if (restoredEmoji > 0) {
    console.log(`[Backup] 已恢复表情库素材 ${restoredEmoji} / ${emojiTargets.length} 个`);
  }

  // 恢复后正文与索引可能不一致：标记索引待重建，删除/清理会自动退回 LIKE 扫描
  await setReferenceIndexReady(false).catch(() => {});

  const restored = targets.map((t) => path.relative(DB_DIR, t.dest).replace(/\\/g, '/'));
  // 上传文件数量可能很多，只回一条汇总，避免返回体过大
  if (restoredUploads > 0) restored.push(`uploads（${restoredUploads} 个文件）`);
  if (restoredEmoji > 0) restored.push(`emoji-library（${restoredEmoji} 个文件）`);

  return {
    preBackup: pre.name,
    restored,
  };
}
