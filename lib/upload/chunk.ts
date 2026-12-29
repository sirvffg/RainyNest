// lib/upload/chunk.ts — 分片上传的临时存储（Server-only）
// 大文件在前端按固定大小切片，逐片写入数据根 upload-chunks/<uploadId>/，
// 最后一片到达后按顺序拼接、走统一校验与落库；未完成的会话由定时任务清理。
import 'server-only';
import { createHash } from 'node:crypto';
import { readdir, readFile, rename, rm, stat, writeFile, mkdir, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { chunksDir } from '@/lib/paths';
import { taskDetail } from '@/lib/scheduler/log';

/** 分片临时目录（不对外暴露，位于数据根下） */
export function chunksRoot(): string {
  return chunksDir();
}

/** uploadId 只允许随机字母数字，杜绝路径穿越 */
export function isValidUploadId(id: string): boolean {
  return /^[A-Za-z0-9]{8,64}$/.test(id);
}

export interface ChunkSessionMeta {
  uploadId: string;
  filename: string;
  mimeType: string;
  /** 文件总大小（客户端声明，拼接后会再次按实际长度校验） */
  size: number;
  total: number;
  scene: 'attachment' | 'comment';
  visibility: 'public' | 'private';
  createdAt: number;
  received: number[];
}

function sessionDir(uploadId: string): string {
  return path.join(chunksRoot(), uploadId);
}

function metaPath(uploadId: string): string {
  return path.join(sessionDir(uploadId), 'meta.json');
}

/** 同一 uploadId 的跨进程文件锁（meta.lock），超过 30 秒无更新视为崩溃残留 */
const LOCK_WAIT_MS = 10000;
const LOCK_STALE_MS = 30000;

async function acquireSessionLock(uploadId: string): Promise<() => Promise<void>> {
  const lockPath = path.join(sessionDir(uploadId), 'meta.lock');
  const startedAt = Date.now();
  for (;;) {
    try {
      const handle = await open(lockPath, 'wx');
      return async () => {
        try {
          await handle.close();
        } catch {}
        await unlink(lockPath).catch(() => {});
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      try {
        const info = await stat(lockPath);
        if (Date.now() - info.mtimeMs > LOCK_STALE_MS) {
          await unlink(lockPath).catch(() => {});
          continue;
        }
      } catch {}
      if (Date.now() - startedAt > LOCK_WAIT_MS) throw new Error('分片会话被占用 请稍后重试');
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  }
}

/** 原子写 JSON：写临时文件后 rename，避免中断留下半个文件 */
async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  const tempPath = `${filePath}.${Date.now().toString(36)}.tmp`;
  await writeFile(tempPath, JSON.stringify(value), 'utf-8');
  await rename(tempPath, filePath);
}

/** 读取会话元信息；不存在或损坏返回 null */
export async function readChunkSession(uploadId: string): Promise<ChunkSessionMeta | null> {
  if (!isValidUploadId(uploadId)) return null;
  try {
    const raw = await readFile(metaPath(uploadId), 'utf-8');
    const meta = JSON.parse(raw) as ChunkSessionMeta;
    if (!Array.isArray(meta.received)) return null;
    return meta;
  } catch {
    return null;
  }
}

/** 写入单个分片；返回更新后的会话（第一片时创建会话） */
export async function saveChunk(input: {
  uploadId: string;
  index: number;
  total: number;
  buffer: Buffer;
  filename?: string;
  mimeType?: string;
  size?: number;
  scene?: 'attachment' | 'comment';
  visibility?: 'public' | 'private';
}): Promise<ChunkSessionMeta> {
  const { uploadId, index } = input;
  if (!isValidUploadId(uploadId)) throw new Error('uploadId 不合法');
  if (!Number.isInteger(index) || index < 0 || index >= input.total) throw new Error('分片序号不合法');

  const dir = sessionDir(uploadId);
  await mkdir(dir, { recursive: true });

  // 同一 uploadId 的分片串行处理：并发写 meta.json 会互相覆盖导致丢片
  // 用文件锁而不是进程内 Promise 锁：Turbopack 下同一模块可能被拆进多个 chunk，
  // 每个 chunk 各有一份模块级 Map，进程内锁在打包后并不一定互斥。
  const release = await acquireSessionLock(uploadId);
  try {
    let meta = await readChunkSession(uploadId);
    if (!meta) {
      meta = {
        uploadId,
        filename: input.filename || 'upload',
        mimeType: input.mimeType || 'application/octet-stream',
        size: input.size ?? 0,
        total: input.total,
        scene: input.scene === 'comment' ? 'comment' : 'attachment',
        visibility: input.visibility === 'private' ? 'private' : 'public',
        createdAt: Date.now(),
        received: [],
      };
    }
    // 分片内容先落盘再更新元信息：中途断开时最多重复上传该片，不会丢数据
    await writeFile(path.join(dir, `${index}.part`), input.buffer);
    if (!meta.received.includes(index)) meta.received.push(index);
    meta.total = input.total;
    // 原子写 meta：先写临时文件再 rename，避免进程中断留下半个 JSON
    await writeJsonAtomic(metaPath(uploadId), meta);
    return meta;
  } finally {
    await release();
  }
}

/** 所有分片是否到齐 */
export function isComplete(meta: ChunkSessionMeta): boolean {
  for (let i = 0; i < meta.total; i++) if (!meta.received.includes(i)) return false;
  return true;
}

/** 按顺序拼接全部分片；缺片时抛错 */
export async function assembleChunks(meta: ChunkSessionMeta): Promise<Buffer> {
  const dir = sessionDir(meta.uploadId);
  const parts: Buffer[] = [];
  for (let i = 0; i < meta.total; i++) {
    const part = await readFile(path.join(dir, `${i}.part`));
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** 删除会话目录（成功后或用户取消时调用） */
export async function discardChunkSession(uploadId: string): Promise<void> {
  if (!isValidUploadId(uploadId)) return;
  await rm(sessionDir(uploadId), { recursive: true, force: true }).catch(() => {});
}

/** 清理超时未完成的会话：返回删除数量 */
export async function cleanupStaleChunkSessions(maxAgeMs = 6 * 3600_000): Promise<number> {
  let removed = 0;
  let entries: string[] = [];
  try {
    entries = await readdir(chunksRoot());
  } catch {
    return 0;
  }
  for (const name of entries) {
    if (!isValidUploadId(name)) continue;
    const dir = sessionDir(name);
    try {
      const info = await stat(dir);
      if (Date.now() - info.mtimeMs < maxAgeMs) continue;
      await rm(dir, { recursive: true, force: true });
      removed += 1;
      taskDetail(`删除未完成分片会话 ${name}（最后写入 ${info.mtime.toLocaleString('zh-CN')}）`);
    } catch {
      /* 单个目录失败不影响其它清理 */
    }
  }
  if (removed > 0) console.log(`[upload] 已清理 ${removed} 个未完成的分片会话`);
  return removed;
}

/** 分片会话的稳定指纹（同一文件重复上传时可复用同一 uploadId 命名空间） */
export function sessionFingerprint(filename: string, size: number): string {
  return createHash('sha1').update(`${filename}:${size}`).digest('hex').slice(0, 16);
}
