// app/api/pages/batch/route.ts — 独立页面批量操作（发布 / 转草稿 / 删除）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requireSession } from '@/lib/api-auth';
import { canEditResource, editScope } from '@/lib/permission/scope';
import { db } from '@/lib/prisma';
import { findPageMenuRefs } from '@/lib/menu-refs';

const schema = z.object({
  action: z.enum(['delete', 'publish', 'draft']),
  ids: z.array(z.string().min(1)).min(1, '请先选择页面').max(100, '单次最多操作 100 个页面'),
});

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }
  const { action, ids } = parsed.data;

  // 批量操作与单条操作同一套判定：编辑全部可操作任意页面，编辑自己只能操作自己创建的
  const session = await requireSession();
  if (!session?.user) return NextResponse.json({ error: '未登录' }, { status: 401 });
  if (editScope(session, 'page') === 'none') {
    return NextResponse.json({ error: '没有执行此操作的权限' }, { status: 403 });
  }

  const pages = await db.page.findMany({
    where: { id: { in: ids } },
    select: { id: true, slug: true, authorId: true },
  });
  const allowed = pages.filter((page) => canEditResource(session, 'page', page.authorId));
  if (allowed.length === 0) {
    return NextResponse.json({ error: '页面不存在或没有操作权限' }, { status: 404 });
  }

  if (action === 'delete') {
    // 菜单里指向这些页面的项一并删除，避免留下死链
    const menuIds = new Set<string>();
    for (const page of allowed) {
      const refs = await findPageMenuRefs(page.slug);
      refs.forEach((m) => menuIds.add(m.id));
    }
    const menuIdList = [...menuIds];

    await db.$transaction([
      ...(menuIdList.length > 0 ? [db.menu.deleteMany({ where: { id: { in: menuIdList } } })] : []),
      db.page.deleteMany({ where: { id: { in: allowed.map((p) => p.id) } } }),
    ]);
    revalidatePath('/', 'layout');
    return NextResponse.json({ ok: true, affected: allowed.length, removedMenus: menuIdList.length });
  }

  const target = action === 'publish' ? 'PUBLISHED' : 'DRAFT';
  const allowedIds = allowed.map((p) => p.id);
  const total = await db.page.count({ where: { id: { in: allowedIds } } });
  const result = await db.page.updateMany({
    where: { id: { in: allowedIds }, status: { not: target } },
    data: { status: target },
  });
  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true, affected: result.count, skipped: total - result.count });
}
