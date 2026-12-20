// lib/post/tags.ts — 按标签名补齐标签记录，返回 tagId 列表（个人中心投稿与后台共用）
import 'server-only';
import { db } from '@/lib/prisma';
import { slugify } from '@/lib/api-auth';

export async function upsertTagIds(names: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const name of names) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    const existing = await db.tag.findUnique({ where: { name: trimmed } });
    if (existing) {
      ids.push(existing.id);
      continue;
    }
    let slug = slugify(trimmed);
    try {
      const created = await db.tag.create({ data: { name: trimmed, slug } });
      ids.push(created.id);
    } catch {
      // slug 冲突 → 加随机后缀重试
      slug = `${slug}-${Math.random().toString(36).slice(2, 7)}`;
      const created = await db.tag.create({ data: { name: trimmed, slug } });
      ids.push(created.id);
    }
  }
  return ids;
}
