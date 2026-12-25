// lib/upload/audit.ts — 存储对账与本地→插件后端迁移（Server-only）
// 对账：磁盘实际文件 vs 附件记录，找出「记录在但文件没了」和「文件在但没记录」。
// 迁移：只迁移**未被任何内容引用**的本地附件，避免正文里的图片地址失效。
import 'server-only';
import { readdir, readFile, stat, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { db } from '@/lib/prisma';
import { getAttachmentStorageProviders } from '@/lib/plugin/engine';
import { findAttachmentReferences, resolveLocalUploadPath, uploadsRoot } from '@/lib/upload/service';
import { LOCAL_PROVIDER } from '@/lib/upload/storage-policy';

export interface StorageAuditResult {
  disk: { files: number; bytes: number };
  records: { total: number; local: number; remote: number; pending: number };
  missingFiles: Array<{ id: string; url: string; size: number }>;
  untrackedFiles: Array<{ url: string; size: number }>;
  /** 记录与磁盘文件都存在但大小不一致：配额按记录 size 统计，会与真实占用产生偏差 */
  sizeMismatches: Array<{
    id: string;
    url: string;
    recordSize: number;
    diskSize: number;
    /** 磁盘 - 记录（正数表示记录少算） */
    diff: number;
  }>;
  summary: {
    missingCount: number;
    untrackedCount: number;
    untrackedBytes: number;
    sizeMismatchCount: number;
    /** 大小不一致的净差额（正数表示记录总量少于磁盘实际占用） */
    sizeMismatchBytes: number;
    /** 磁盘与记录的大小差（正数表示磁盘更多） */
    bytesDiff: number;
  };
}

/** 递归收集数据根 uploads 下的文件（返回相对 url 与大小） */
async function walkUploads(dir: string, prefix = ''): Promise<Array<{ url: string; size: number }>> {
  const result: Array<{ url: string; size: number }> = [];
  let entries: Array<import('node:fs').Dirent> = [];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return result;
  }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      result.push(...(await walkUploads(abs, rel)));
      continue;
    }
    if (!entry.isFile()) continue;
    try {
      const info = await stat(abs);
      result.push({ url: `/uploads/${rel}`, size: info.size });
    } catch {
      /* 单个文件读不到就跳过 */
    }
  }
  return result;
}

/** 对账：磁盘文件 vs 附件记录 */
export async function auditStorage(limit = 50): Promise<StorageAuditResult> {
  const diskFiles = await walkUploads(uploadsRoot());
  const diskMap = new Map(diskFiles.map((item) => [item.url, item.size]));

  const records = await db.attachment.findMany({
    select: { id: true, url: true, size: true, storage: true, status: true },
  });
  const recordUrls = new Set(records.map((item) => item.url).filter(Boolean));

  const missingFiles: StorageAuditResult['missingFiles'] = [];
  const sizeMismatches: StorageAuditResult['sizeMismatches'] = [];
  let localRecords = 0;
  let remoteRecords = 0;
  let pendingRecords = 0;
  let localRecordBytes = 0;
  // 计数与列表分开：列表按 limit 截断，计数必须是全量，否则大站点会少报
  let totalMissing = 0;
  let mismatchCount = 0;
  let mismatchBytes = 0;
  for (const record of records) {
    // pending 是上传中途的中间态，由清理任务处理，不参与丢失判定
    if (record.status === 'pending') {
      pendingRecords += 1;
      continue;
    }
    if (record.storage === LOCAL_PROVIDER && record.url.startsWith('/uploads/')) {
      localRecords += 1;
      localRecordBytes += record.size;
      const diskSize = diskMap.get(record.url);
      // 本地记录但磁盘没有文件：恢复/引用时会变成死链
      if (diskSize === undefined) {
        totalMissing += 1;
        if (missingFiles.length < limit) {
          missingFiles.push({ id: record.id, url: record.url, size: record.size });
        }
        continue;
      }
      // 文件存在但大小不一致：配额按记录 size 统计，真实占用以磁盘为准
      if (diskSize !== record.size) {
        mismatchCount += 1;
        mismatchBytes += diskSize - record.size;
        if (sizeMismatches.length < limit) {
          sizeMismatches.push({
            id: record.id,
            url: record.url,
            recordSize: record.size,
            diskSize,
            diff: diskSize - record.size,
          });
        }
      }
    } else {
      remoteRecords += 1;
    }
  }

  const untracked = diskFiles.filter((item) => !recordUrls.has(item.url));
  const untrackedBytes = untracked.reduce((sum, item) => sum + item.size, 0);
  const diskBytes = diskFiles.reduce((sum, item) => sum + item.size, 0);

  return {
    disk: { files: diskFiles.length, bytes: diskBytes },
    records: { total: records.length, local: localRecords, remote: remoteRecords, pending: pendingRecords },
    missingFiles,
    untrackedFiles: untracked.slice(0, limit),
    sizeMismatches,
    summary: {
      missingCount: totalMissing,
      untrackedCount: untracked.length,
      untrackedBytes,
      sizeMismatchCount: mismatchCount,
      sizeMismatchBytes: mismatchBytes,
      bytesDiff: diskBytes - localRecordBytes,
    },
  };
}

export interface MigrateLocalInput {
  provider: string;
  /** 默认 true：只统计不执行 */
  dryRun?: boolean;
  limit?: number;
}

export interface MigrateLocalResult {
  provider: string;
  dryRun: boolean;
  scanned: number;
  migrated: number;
  skippedReferenced: number;
  skippedMissing: number;
  failed: Array<{ url: string; error: string }>;
  items: Array<{ from: string; to: string }>;
}

/**
 * 把本地附件迁移到指定插件提供者：
 * 1. 先做引用检查，仍被内容引用的直接跳过（迁走会让正文图片失效）；
 * 2. 上传到目标提供者，成功后更新记录（url / storage），最后删本地文件；
 * 3. dryRun 只列候选，不做任何写操作。
 */
export async function migrateLocalAttachments(input: MigrateLocalInput): Promise<MigrateLocalResult> {
  const providerName = (input.provider || '').trim();
  const dryRun = input.dryRun !== false;
  const limit = Math.min(100, Math.max(1, input.limit ?? 20));

  let providers: Awaited<ReturnType<typeof getAttachmentStorageProviders>> = [];
  try {
    providers = await getAttachmentStorageProviders();
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : '读取存储提供者失败');
  }
  const provider = providers.find((item) => item.name === providerName);
  if (!provider) throw new Error('存储提供者未注册');

  // 插件提供者需要策略里的配置（endpoint / 密钥等）；取该提供者优先级最高的启用存储库
  const targetPolicy = await db.storagePolicy.findFirst({
    where: { provider: providerName, enabled: true },
    orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
  });
  let providerConfig: Record<string, string> = {};
  try {
    const parsed = JSON.parse(targetPolicy?.config || '{}');
    if (parsed && typeof parsed === 'object') {
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === 'string') providerConfig[key] = value;
      }
    }
  } catch {
    providerConfig = {};
  }
  const providerContext = { config: providerConfig, policyId: targetPolicy?.id ?? null };

  const candidates = await db.attachment.findMany({
    where: { status: 'active', storage: LOCAL_PROVIDER, url: { startsWith: '/uploads/' } },
    orderBy: { createdAt: 'asc' },
    take: limit,
    select: { id: true, url: true, name: true, mimeType: true, size: true },
  });

  const result: MigrateLocalResult = {
    provider: providerName,
    dryRun,
    scanned: candidates.length,
    migrated: 0,
    skippedReferenced: 0,
    skippedMissing: 0,
    failed: [],
    items: [],
  };

  for (const item of candidates) {
    const references = await findAttachmentReferences(item.url);
    if (references.length > 0) {
      result.skippedReferenced += 1;
      continue;
    }
    const file = resolveLocalUploadPath(item.url);
    if (!file || !existsSync(file)) {
      result.skippedMissing += 1;
      continue;
    }
    if (dryRun) {
      result.items.push({ from: item.url, to: '（dryRun 未执行）' });
      continue;
    }

    try {
      const statInfo = await stat(file);
      const buffer = await readFile(file);
      const uploaded = await provider.upload(
        {
          filename: item.name,
          mimeType: item.mimeType || 'application/octet-stream',
          size: statInfo.size,
          buffer,
        },
        providerContext
      );
      if (!uploaded?.url) throw new Error('提供者未返回地址');
      await db.attachment.update({
        where: { id: item.id },
        data: { url: uploaded.url, storage: provider.name, path: null, policyId: providerContext.policyId },
      });
      // 记录已指向远端，本地文件可以删掉；删失败只记日志（磁盘残留可被对账发现）
      await unlink(file).catch((err) => console.error('[storage] 删除本地文件失败:', item.url, err));
      result.migrated += 1;
      result.items.push({ from: item.url, to: uploaded.url });
    } catch (err) {
      result.failed.push({ url: item.url, error: err instanceof Error ? err.message : '迁移失败' });
    }
  }

  return result;
}
