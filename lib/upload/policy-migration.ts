// lib/upload/policy-migration.ts — 删除存储库时的附件处置
// keep：仅删除配置，附件记录与文件全部保留（URL 仍可访问）
// migrate：把该库附件逐个迁移到目标存储库并更新记录，再删除原库（有失败则中止删除）
// purge：删除该库附件对应的物理文件/远端对象与记录，再删除原库（有失败则中止删除）
import 'server-only';
import path from 'node:path';
import { readFile, readdir, rmdir } from 'node:fs/promises';
import type { Attachment, StoragePolicy } from '@prisma/client';
import { db } from '@/lib/prisma';
import { uploadsDir } from '@/lib/paths';
import { getAttachmentStorageProviders } from '@/lib/plugin/engine';
import { createBuiltinProvider, isBuiltinProvider } from '@/lib/upload/providers';
import { normalizeLocalSubdir, resolveLocalUploadFile } from '@/lib/upload/providers/local';
import { LOCAL_PROVIDER } from '@/lib/upload/storage-policy';
import { normalizeReferenceUrl } from '@/lib/upload/url-index';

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

/** 按策略行构造提供者实例：内置后端现场创建，插件后端从注册表取并绑定该策略的配置上下文 */
async function providerOf(policy: StoragePolicy): Promise<ProviderInstance | null> {
  const config = parseConfig(policy.config);
  if (isBuiltinProvider(policy.provider)) {
    return createBuiltinProvider(policy.provider, config);
  }
  const providers = await getAttachmentStorageProviders().catch(() => []);
  const found = providers.find((item) => item.name === policy.provider);
  if (!found) return null;
  // 插件提供者的上传 / 删除依赖策略里的配置（endpoint / 密钥等），迁移与清理必须带上
  const context = { config, policyId: policy.id };
  return {
    name: found.name,
    upload: (input) => found.upload(input, context),
    delete: found.delete ? (urlOrId) => found.delete!(urlOrId, context) : undefined,
  };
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
  // 系统保留库（初始化生成的根目录本地库）是其它本地库删除时的兜底落点，不允许删除
  if (source.provider === LOCAL_PROVIDER && source.name === LOCAL_PROVIDER) {
    throw new Error('系统保留的本地存储库不能删除');
  }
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
        // 内容里的旧地址必须同步改写，否则迁移后文章 / 说说等引用的图片会全部失效
        try {
          await rewriteAttachmentUrlReferences(attachment.url, uploaded.url);
        } catch (err) {
          result.warnings.push(
            `${attachment.name} 内容中的地址改写失败：${err instanceof Error ? err.message : '未知错误'}`
          );
        }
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
    await cleanupLocalPolicyDir(source, result);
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
  await cleanupLocalPolicyDir(source, result);
  return result;
}

/**
 * 迁移附件后把内容里引用的旧地址改写成新地址。
 * 正文 / 封面 / 说说配图 / 评论 / 图库 / 头像 / 友链 / 菜单 / 站点设置 / 主题与插件配置都会同步；
 * 同时更新引用索引，避免迁移后原地址失效导致图片全部 404。
 */
async function rewriteAttachmentUrlReferences(oldUrl: string, newUrl: string): Promise<void> {
  if (!oldUrl || !newUrl || oldUrl === newUrl) return;
  // 正文里可能出现 JSON 转义后的地址（\/uploads\/...），两种写法都要替换
  const pairs: Array<[string, string]> = [
    [oldUrl, newUrl],
    [oldUrl.replace(/\//g, '\\/'), newUrl.replace(/\//g, '\\/')],
  ];
  const replace = (text: string | null | undefined): string | null => {
    if (!text) return null;
    let next = text;
    for (const [from, to] of pairs) {
      if (from !== to && next.includes(from)) next = next.split(from).join(to);
    }
    return next === text ? null : next;
  };

  const posts = await db.post.findMany({
    where: { OR: [{ content: { contains: oldUrl } }, { coverImage: oldUrl }] },
    select: { id: true, content: true, coverImage: true },
  });
  for (const row of posts) {
    const content = replace(row.content);
    const coverImage = row.coverImage === oldUrl ? newUrl : row.coverImage;
    if (content === null && coverImage === row.coverImage) continue;
    await db.post.update({
      where: { id: row.id },
      data: { content: content ?? row.content, coverImage },
    });
  }

  const pages = await db.page.findMany({
    where: { content: { contains: oldUrl } },
    select: { id: true, content: true },
  });
  for (const row of pages) {
    const content = replace(row.content);
    if (content !== null) await db.page.update({ where: { id: row.id }, data: { content } });
  }

  const moments = await db.moment.findMany({
    where: { OR: [{ images: { contains: oldUrl } }, { content: { contains: oldUrl } }] },
    select: { id: true, content: true, images: true },
  });
  for (const row of moments) {
    const content = replace(row.content);
    const images = replace(row.images);
    if (content === null && images === null) continue;
    await db.moment.update({
      where: { id: row.id },
      data: { content: content ?? row.content, images: images ?? row.images },
    });
  }

  const comments = await db.comment.findMany({
    where: { content: { contains: oldUrl } },
    select: { id: true, content: true },
  });
  for (const row of comments) {
    const content = replace(row.content);
    if (content !== null) await db.comment.update({ where: { id: row.id }, data: { content } });
  }

  // 小表是整字段引用，直接按值替换
  await db.photo.updateMany({ where: { url: oldUrl }, data: { url: newUrl } });
  await db.gallery.updateMany({ where: { coverImage: oldUrl }, data: { coverImage: newUrl } });
  await db.user.updateMany({ where: { avatar: oldUrl }, data: { avatar: newUrl } });
  await db.link.updateMany({ where: { logo: oldUrl }, data: { logo: newUrl } });
  await db.menu.updateMany({ where: { icon: oldUrl }, data: { icon: newUrl } });
  await db.siteSetting.updateMany({ where: { logo: oldUrl }, data: { logo: newUrl } });
  await db.siteSetting.updateMany({ where: { favicon: oldUrl }, data: { favicon: newUrl } });

  const themes = await db.theme.findMany({
    where: { config: { contains: oldUrl } },
    select: { id: true, config: true },
  });
  for (const row of themes) {
    const config = replace(row.config);
    if (config !== null) await db.theme.update({ where: { id: row.id }, data: { config } });
  }
  const plugins = await db.plugin.findMany({
    where: { config: { contains: oldUrl } },
    select: { id: true, config: true },
  });
  for (const row of plugins) {
    const config = replace(row.config);
    if (config !== null) await db.plugin.update({ where: { id: row.id }, data: { config } });
  }

  // 引用索引跟着改，否则附件库的「使用中」判断会错
  const oldNormalized = normalizeReferenceUrl(oldUrl);
  const newNormalized = normalizeReferenceUrl(newUrl);
  if (oldNormalized && newNormalized && oldNormalized !== newNormalized) {
    await db.contentUrl.updateMany({
      where: { url: oldNormalized },
      data: { url: newNormalized },
    });
  }
}

/** 递归删除空目录：子目录全部为空时逐层删掉，遇到文件保留整条上层目录 */
async function pruneEmptyDirs(dir: string): Promise<boolean> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  let empty = true;
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!(await pruneEmptyDirs(path.join(dir, entry.name)))) empty = false;
    } else {
      empty = false;
    }
  }
  if (empty) await rmdir(dir).catch(() => {});
  return empty;
}

/**
 * 删除本地存储库时顺带清掉它专属的存储目录。
 * 只处理配置了存储位置的本地库（根目录库会与其它库共用目录，不能删）；
 * 目录里还有未跟踪的文件时只保留并给出警告，不做强制删除。
 */
async function cleanupLocalPolicyDir(
  policy: StoragePolicy,
  result: StorageDeleteResult
): Promise<void> {
  if (policy.provider !== LOCAL_PROVIDER) return;
  const subdir = normalizeLocalSubdir(parseConfig(policy.config).subdir);
  if (!subdir) return;
  const dir = path.join(uploadsDir(), ...subdir.split('/'));
  if (!(await pruneEmptyDirs(dir))) {
    result.warnings.push(`目录 ${subdir} 内仍有文件 已保留`);
  }
}

/** 删除策略行：仍然要求至少保留一条，避免系统没有任何可用存储库 */
async function deletePolicyRow(id: string): Promise<void> {  const total = await db.storagePolicy.count();
  if (total <= 1) throw new Error('至少保留一条存储库');
  await db.storagePolicy.delete({ where: { id } });
}
