// lib/post/related.ts — 相关文章推荐（系统内置唯一实现）
// 召回：共享标签 或 同分类的已发布文章；排序：共享标签数 > 同分类 > 发布时间。
// 插件不再自行实现推荐，前台页面、主题模板与 API 都走这里。
import 'server-only';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/prisma';

export interface RelatedPostItem {
  slug: string;
  title: string;
  summary: string | null;
  publishedAt: Date;
}

const MAX_LIMIT = 20;
/** 候选集上限：先按发布时间取最近一批，再在内存里打分排序，避免全表扫描 */
const CANDIDATE_LIMIT = 200;
/** 每个共享标签的分值，同分类额外加 1 分 */
const TAG_WEIGHT = 3;

export async function getRelatedPosts(slug: string, limit = 5): Promise<RelatedPostItem[]> {
  const safeLimit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit) || 5));

  const post = await db.post.findUnique({
    where: { slug },
    select: { id: true, status: true, categoryId: true, tags: { select: { tagId: true } } },
  });
  if (!post || post.status !== 'PUBLISHED') return [];

  const tagIds = post.tags.map((t) => t.tagId);
  const match: Prisma.PostWhereInput[] = [];
  if (tagIds.length > 0) match.push({ tags: { some: { tagId: { in: tagIds } } } });
  if (post.categoryId) match.push({ categoryId: post.categoryId });
  if (match.length === 0) return [];

  const rows = await db.post.findMany({
    where: { status: 'PUBLISHED', id: { not: post.id }, OR: match },
    select: {
      slug: true,
      title: true,
      summary: true,
      categoryId: true,
      publishedAt: true,
      createdAt: true,
      tags: { select: { tagId: true } },
    },
    orderBy: { publishedAt: 'desc' },
    take: CANDIDATE_LIMIT,
  });

  const tagSet = new Set(tagIds);
  return rows
    .map((row) => {
      const shared = row.tags.filter((t) => tagSet.has(t.tagId)).length;
      const score = shared * TAG_WEIGHT + (post.categoryId && row.categoryId === post.categoryId ? 1 : 0);
      return { row, score, time: (row.publishedAt ?? row.createdAt).getTime() };
    })
    .sort((a, b) => b.score - a.score || b.time - a.time)
    .slice(0, safeLimit)
    .map(({ row }) => ({
      slug: row.slug,
      title: row.title,
      summary: row.summary,
      publishedAt: row.publishedAt ?? row.createdAt,
    }));
}
