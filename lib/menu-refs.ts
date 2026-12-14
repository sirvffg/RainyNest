// lib/menu-refs.ts — 查找菜单中指向某个独立页面的菜单项
// 菜单 url 是手填字符串，可能带查询串、锚点、末尾斜杠或完整域名，
// 所以先用 /pages/<slug> 粗筛，再用边界（/ ? # 或结尾）精确匹配，避免 about 命中 about-us
import { db } from '@/lib/prisma';

export interface MenuRef {
  id: string;
  name: string;
  url: string;
}

export async function findPageMenuRefs(slug: string): Promise<MenuRef[]> {
  const list = await db.menu.findMany({
    where: { url: { contains: `/pages/${slug}` } },
    select: { id: true, name: true, url: true },
  });
  const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`/pages/${escaped}(?:[/?#]|$)`);
  return list.filter((m) => re.test(m.url));
}
