// lib/upload/url-index.ts — 内容 URL 引用索引（Server-only）
// 内容保存时把正文里出现的附件地址拆成行写入 ContentUrl，
// 删除附件 / 设私密 / 孤儿清理时按 url 查索引，不再对内容表做全表 LIKE。
// 索引只覆盖高频大表（文章 / 页面 / 说说 / 评论），其余小表仍直接查；
// 索引未完成全量重建（SystemFlag 未置位）时，调用方自动退回 LIKE 扫描。
import 'server-only';
import { db } from '@/lib/prisma';
import { extractUploadUrls } from '@/lib/upload/cleanup';

/** 被索引的内容类型 */
export type IndexedSourceType = 'post' | 'page' | 'moment' | 'comment';

export const INDEXED_SOURCE_TYPES: IndexedSourceType[] = ['post', 'page', 'moment', 'comment'];

const READY_KEY = 'content-url-index:ready';

/**
 * 归一化地址：统一写入与查询的口径。
 * - 站内附件只保留 /uploads/ 之后的路径，去掉 ?exp&sig 之类的查询串
 * - 还原 JSON 转义（\\/）、HTML 实体（&amp;）与百分号编码
 */
export function normalizeReferenceUrl(raw: string): string | null {
  let url = (raw || '').trim();
  if (!url) return null;
  url = url.replace(/&amp;/g, '&').replace(/\\\//g, '/');
  if (url.startsWith('/uploads/')) {
    const pathOnly = url.split(/[?#]/)[0];
    try {
      return decodeURI(pathOnly);
    } catch {
      return pathOnly;
    }
  }
  return null;
}

/** 从一组文本里提取站内附件地址（已归一化、去重） */
export function extractReferenceUrls(texts: Array<string | null | undefined>): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const raw of extractUploadUrls(text)) {
      const normalized = normalizeReferenceUrl(raw);
      if (normalized) found.add(normalized);
    }
  }
  return [...found];
}

/** 重写某条内容的索引：先删后写，保证与正文一致 */
export async function syncContentUrls(
  sourceType: IndexedSourceType,
  sourceId: string,
  texts: Array<string | null | undefined>
): Promise<void> {
  const urls = extractReferenceUrls(texts);
  try {
    const ops = [db.contentUrl.deleteMany({ where: { sourceType, sourceId } })];
    if (urls.length > 0) {
      // SQLite 的 createMany 不支持 skipDuplicates，URL 已在 extractReferenceUrls 去重
      ops.push(
        db.contentUrl.createMany({
          data: urls.map((url) => ({ url, sourceType, sourceId })),
        })
      );
    }
    await db.$transaction(ops);
  } catch (err) {
    // 索引写失败不能影响内容保存：把索引标记为未就绪，后续自动退回 LIKE 扫描
    console.error('[url-index] 写入引用索引失败，已标记索引待重建:', err);
    await setReferenceIndexReady(false).catch(() => {});
  }
}

/** 内容删除时清掉它的索引行 */
export async function removeContentUrls(sourceType: IndexedSourceType, sourceId: string): Promise<void> {
  try {
    await db.contentUrl.deleteMany({ where: { sourceType, sourceId } });
  } catch (err) {
    console.error('[url-index] 删除引用索引失败:', err);
  }
}

/** 索引是否已完成全量重建（未完成时调用方退回 LIKE） */
export async function isReferenceIndexReady(): Promise<boolean> {
  try {
    const flag = await db.systemFlag.findUnique({ where: { key: READY_KEY } });
    return flag?.value === '1';
  } catch {
    return false;
  }
}

export async function setReferenceIndexReady(ready: boolean): Promise<void> {
  await db.systemFlag.upsert({
    where: { key: READY_KEY },
    update: { value: ready ? '1' : '0' },
    create: { key: READY_KEY, value: ready ? '1' : '0' },
  });
}

/** 按归一化地址查索引 */
export async function findIndexedReferences(
  normalizedUrls: string[]
): Promise<Array<{ sourceType: string; sourceId: string }>> {
  if (normalizedUrls.length === 0) return [];
  return db.contentUrl.findMany({
    where: { url: { in: normalizedUrls } },
    select: { sourceType: true, sourceId: true },
    take: 200,
  });
}

/**
 * 全量重建索引：清空后扫描四类内容重新写入，完成后置 ready=1。
 * 内容写入路径已同步更新索引，重建用于初始化、备份恢复后纠偏。
 */
export async function rebuildReferenceIndex(): Promise<{
  posts: number;
  pages: number;
  moments: number;
  comments: number;
}> {
  await db.contentUrl.deleteMany({ where: { sourceType: { in: INDEXED_SOURCE_TYPES } } });
  const counts = { posts: 0, pages: 0, moments: 0, comments: 0 };

  const posts = await db.post.findMany({ select: { id: true, content: true, coverImage: true } });
  for (const row of posts) {
    await syncContentUrls('post', row.id, [row.content, row.coverImage]);
    counts.posts += 1;
  }

  const pages = await db.page.findMany({ select: { id: true, content: true } });
  for (const row of pages) {
    await syncContentUrls('page', row.id, [row.content]);
    counts.pages += 1;
  }

  const moments = await db.moment.findMany({ select: { id: true, content: true, images: true } });
  for (const row of moments) {
    await syncContentUrls('moment', row.id, [row.content, row.images]);
    counts.moments += 1;
  }

  const comments = await db.comment.findMany({ select: { id: true, content: true } });
  for (const row of comments) {
    await syncContentUrls('comment', row.id, [row.content]);
    counts.comments += 1;
  }

  await setReferenceIndexReady(true);
  return counts;
}
