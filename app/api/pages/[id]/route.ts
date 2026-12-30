// app/api/pages/[id]/route.ts — 页面详情 / 更新 / 删除
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { db } from '@/lib/prisma';
import { requireSession } from '@/lib/api-auth';
import { canEditResource, viewScope } from '@/lib/permission/scope';
import { findPageMenuRefs } from '@/lib/menu-refs';
import { cleanupDeletedUploads, cleanupRemovedUploads } from '@/lib/upload/cleanup';
import { removeContentUrls, syncContentUrls } from '@/lib/upload/url-index';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const page = await db.page.findUnique({ where: { id } });
  if (!page) return NextResponse.json({ error: '页面不存在' }, { status: 404 });

  // 草稿只有「查看全部」或「查看自己且是自己创建的」账号能读
  if (page.status !== 'PUBLISHED') {
    const session = await requireSession();
    const scope = viewScope(session, 'page');
    const allowed = scope === 'all' || (scope === 'own' && page.authorId === session?.user?.id);
    if (!allowed) return NextResponse.json({ error: '页面不存在' }, { status: 404 });
  }
  return NextResponse.json(page);
}

const putSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  slug: z.string().min(1).max(200).optional(),
  content: z.string().min(1).optional(),
  summary: z.string().max(1000).optional().nullable(),
  status: z.enum(['DRAFT', 'PUBLISHED']).optional(),
  contentFormat: z.enum(['markdown', 'html']).optional(),
  allowComment: z.boolean().optional(),
});

export async function PUT(req: NextRequest, { params }: Ctx) {
  const session = await requireSession();
  if (!session?.user) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const { id } = await params;
  const existing = await db.page.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '页面不存在' }, { status: 404 });
  if (!canEditResource(session, 'page', existing.authorId)) {
    return NextResponse.json({ error: '没有编辑该页面的权限' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = putSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  try {
    const page = await db.page.update({ where: { id }, data: parsed.data });
    // 先同步引用索引再清理被移除的附件，避免索引里旧的自身引用阻止回收站清理
    await syncContentUrls('page', id, [page.content]);
    // 内容变化清理：旧正文里被移除的附件永久删除（失败不影响保存结果）
    try {
      await cleanupRemovedUploads([existing.content], [page.content]);
    } catch (err) {
      console.error('[api/pages/id] 清理附件失败:', err);
    }
    revalidatePath('/', 'layout');
    return NextResponse.json(page);
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === 'P2002') {
      return NextResponse.json({ error: 'Slug 已存在，请更换' }, { status: 400 });
    }
    console.error('[api/pages/id] update failed:', err);
    return NextResponse.json({ error: '更新页面失败' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const session = await requireSession();
  if (!session?.user) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const { id } = await params;
  const existing = await db.page.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '页面不存在' }, { status: 404 });
  if (!canEditResource(session, 'page', existing.authorId)) {
    return NextResponse.json({ error: '没有删除该页面的权限' }, { status: 403 });
  }

  // ?menus=delete 时一并清理菜单里指向该页面的项，否则菜单会留下死链
  const refs = req.nextUrl.searchParams.get('menus') === 'delete'
    ? await findPageMenuRefs(existing.slug)
    : [];

  await db.$transaction([
    ...(refs.length > 0
      ? [db.menu.deleteMany({ where: { id: { in: refs.map((m) => m.id) } } })]
      : []),
    db.page.delete({ where: { id } }),
  ]);
  // 删除后清理正文引用的附件（仍被其它内容引用时保留）
  try {
    await cleanupDeletedUploads([existing.content]);
  } catch (err) {
    console.error('[api/pages/id] 清理附件失败:', err);
  }
  await removeContentUrls('page', id);
  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true, removedMenus: refs.length });
}
