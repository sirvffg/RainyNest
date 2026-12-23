// lib/upload/policy-migration.ts — 删除存储库时的附件处置
// keep：仅删除配置，附件记录与文件全部保留（URL 仍可访问）
// migrate：把该库附件逐个迁移到目标存储库并更新记录，再删除原库（有失败则中止删除）
// purge：删除该库附件对应的物理文件/远端对象与记录，再删除原库（有失败则中止删除）
import 'server-only';
import { readFile } from 'node:fs/promises';
import type { Attachment, StoragePolicy } from '@prisma/client';
import { db } from '@/lib/prisma';
import { getAttachmentStorageProviders } from '@/lib/plugin/engine';
import { createBuiltinProvider, isBuiltinProvider } from '@/lib/upload/providers';
import { resolveLocalUploadFile } from '@/lib/upload/providers/local';
import { LOCAL_PROVIDER } from '@/lib/upload/storage-policy';

export type StorageDeleteMode = 'keep' | 'migrate' | 'purge';

export interface StorageDeleteResult {
  mode: StorageDeleteMode;
  /** 成功迁移 / 清理的附件数 */
  handled: number;
  /** 处理失败的附件数（有失败时不会删除存储库） */
  failed: number;
  /** 迁移目标存储库名称 */
  targetName?: string;
  /** 非致命问题，例如源文件已不在、远端删除失败 */
  warnings: string[];
}

type ProviderInstance = {
  name: string;
  upload: (input: {
    filename: string;
    mimeType: string;
    size: number;
    buffer: Buffer;
  }) => Promise<{ url: string }>;
  delete?: (urlOrId: string) => Promise<boolean>;
};

function parseConfig(raw: string): Record<string, string> {
  try {
    const value = JSON.parse(raw || '{}');
    return value && typeof value === 'object' ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** 按策略行构造提供者实例：内置后端现场创建，插件后端从注册表取 */
async function providerOf(policy: StoragePolicy): Promise<ProviderInstance | null> {
  if (isBuiltinProvider(policy.provider)) {
    return createBuiltinProvider(policy.provider, parseConfig(policy.config));
  }
  const providers = await getAttachmentStorageProviders().catch(() => []);
  const found = providers.find((item) => item.name === policy.provider);
  if (!found) return null;
  return { name: found.name, upload: found.upload, delete: found.delete };
}

/** 读取附件原始内容：本地读盘，远端走 URL 下载（30 秒超时） */
async function readAttachmentSource(attachment: Attachment): Promise<Buffer> {
  if (attachment.storage === LOCAL_PROVIDER) {
    const file = resolveLocalUploadFile(attachment.url);
    if (!file) throw new Error('附件地址不是本地路径');
    return readFile(file);
  }
  const res = await fetch(attachment.url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function logAction(
  attachment: Attachment,
  action: 'upload' | 'purge',
  detail: string
): Promise<void> {
  await db.attachmentLog
    .create({ data: { attachmentId: attachment.id, url: attachment.url, action, detail } })
    .catch(() => undefined);
}

/**
 * 删除存储库，并按模式处置其名下附件。
 * 迁移或清理出现失败时不删除存储库，避免配置丢失后无法重试。
 */
export async function deleteStoragePolicyWithAttachments(
  id: string,
  options: { mode: StorageDeleteMode; targetPolicyId?: string | null }
): Promise<StorageDeleteResult> {
  const source = await db.storagePolicy.findUnique({ where: { id } });
  if (!source) throw new Error('存储库不存在');
  const result: StorageDeleteResult = { mode: options.mode, handled: 0, failed: 0, warnings: [] };

  if (options.mode === 'keep') {
    await deletePolicyRow(id);
    return result;
  }

  const attachments = await db.attachment.findMany({ where: { policyId: id } });
  const sourceProvider = await providerOf(source);
  if (attachments.length > 0 && !sourceProvider && options.mode === 'purge') {
    throw new Error('存储后端未注册 无法删除文件 请改用「仅删除存储库」');
  }

  if (options.mode === 'migrate') {
    if (!options.targetPolicyId) throw new Error('请选择迁移的目标存储库');
    if (options.targetPolicyId === id) throw new Error('不能迁移到自身');
    const target = await db.storagePolicy.findUnique({ where: { id: options.targetPolicyId } });
    if (!target) throw new Error('目标存储库不存在');
    const targetProvider = await providerOf(target);
    if (!targetProvider) throw new Error('目标存储后端未注册');
    result.targetName = target.displayName;

    for (const attachment of attachments) {
      // 目标库的单文件上限兜底
      if (target.maxSize > 0 && attachment.size > target.maxSize) {
        result.failed += 1;
        result.warnings.push(`${attachment.name} 超过目标库单文件上限`);
        continue;
      }
      try {
        const buffer = await readAttachmentSource(attachment);
        const uploaded = await targetProvider.upload({
          filename: attachment.name,
          mimeType: attachment.mimeType || 'application/octet-stream',
          size: buffer.length,
          buffer,
        });
        if (!uploaded?.url) throw new Error('目标存储未返回地址');
        await db.attachment.update({
          where: { id: attachment.id },
          data: {
            url: uploaded.url,
            storage: target.provider,
            policyId: target.id,
            path:
              target.provider === LOCAL_PROVIDER
                ? uploaded.url.replace(/^\/uploads\//, '')
                : null,
          },
        });
        result.handled += 1;
        // 复制成功后尽力清掉源文件，失败只记警告
        if (sourceProvider?.delete) {
          const removed = await sourceProvider.delete(attachment.url).catch(() => false);
          if (!removed) result.warnings.push(`${attachment.name} 源文件删除失败 可能残留`);
        }
        await logAction(attachment, 'upload', `迁移到 ${target.displayName}`);
      } catch (err) {
        result.failed += 1;
        result.warnings.push(
          `${attachment.name} 迁移失败：${err instanceof Error ? err.message : '未知错误'}`
        );
      }
    }
    if (result.failed > 0) {
      throw new Error(
        `有 ${result.failed} 个附件迁移失败 存储库未删除 可重试或改用「仅删除存储库」`
      );
    }
    await deletePolicyRow(id);
    return result;
  }

  // purge：删除物理文件 / 远端对象与记录
  for (const attachment of attachments) {
    try {
      if (!sourceProvider?.delete) throw new Error('存储后端未实现删除');
      const removed = await sourceProvider.delete(attachment.url).catch(() => false);
      if (!removed) {
        result.failed += 1;
        result.warnings.push(`${attachment.name} 文件删除失败`);
        continue;
      }
      await logAction(attachment, 'purge', `删除存储库 ${source.displayName} 时清理`);
      await db.attachment.delete({ where: { id: attachment.id } });
      result.handled += 1;
    } catch (err) {
      result.failed += 1;
      result.warnings.push(
        `${attachment.name} 清理失败：${err instanceof Error ? err.message : '未知错误'}`
      );
    }
  }
  if (result.failed > 0) {
    throw new Error(`有 ${result.failed} 个附件清理失败 存储库未删除 可修复后重试`);
  }
  await deletePolicyRow(id);
  return result;
}

/** 删除策略行：仍然要求至少保留一条，避免系统没有任何可用存储库 */
async function deletePolicyRow(id: string): Promise<void> {
  const total = await db.storagePolicy.count();
  if (total <= 1) throw new Error('至少保留一条存储库');
  await db.storagePolicy.delete({ where: { id } });
}
