// app/api/pages/route.ts — 页面列表 / 创建
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import type { Prisma } from '@prisma/client';
import { requireSession, requirePermission } from '@/lib/api-auth';
import { viewScope } from '@/lib/permission/scope';
import { pluginApiGate } from '@/lib/plugin/api-gate';
import { db } from '@/lib/prisma';
import { syncContentUrls } from '@/lib/upload/url-index';
import { resolveUserAvatars } from '@/lib/avatar';

export async function GET() {
  const session = await requireSession();
  // 未登录只能看已发布；登录后按「查看全部 / 查看自己」决定能看到哪些页面
  const scope = viewScope(session, 'page');
  const where: Prisma.PageWhereInput = !session
    ? { status: 'PUBLISHED' }
    : scope === 'all'
      ? {}
      : scope === 'own'
        ? { authorId: session.user.id }
        : { status: 'PUBLISHED' };
  // 按创建时间倒序自动排列，不再使用手动排序权重
  const list = await db.page.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: { author: { select: { id: true, username: true, displayName: true, avatar: true } } },
  });
  // 没配置头像的作者回退使用已绑定第三方账号的头像
  const avatarMap = await resolveUserAvatars(
    list.flatMap((page) =>
      page.author ? [{ id: page.author.id, avatar: page.author.avatar }] : []
    )
  );
  const withAvatar = list.map((page) => ({
    ...page,
    author: page.author
      ? { ...page.author, avatar: avatarMap.get(page.author.id) ?? page.author.avatar }
      : page.author,
  }));
  // 插件扩展点：pageListItemField / pageListItemOperation（仅登录后台需要）
  let fields: { key: string; label: string; width?: number }[] = [];
  let operations: unknown[] = [];
  let rows: unknown[] = withAvatar;
  if (session) {
    try {
      const { collectListFields, renderListFieldValues, collectListOperations } = await import('@/lib/plugin/ui');
      const defs = await collectListFields('pageListItemField', session.user.permissions);
      fields = defs.map(({ key, label, width }) => ({ key, label, width }));
      if (defs.length > 0) {
        rows = await Promise.all(
          withAvatar.map(async (page) => ({ ...page, _fields: await renderListFieldValues(defs, page) }))
        );
      }
      operations = await collectListOperations('pageListItemOperation', session.user.permissions);
    } catch { /* 插件系统未就绪 */ }
  }
  return NextResponse.json({ list: rows, fields, operations });
}

const createSchema = z.object({
  title: z.string().min(1, '标题不能为空').max(200),
  slug: z.string().min(1, 'Slug 不能为空').max(200),
  content: z.string().min(1, '内容不能为空'),
  summary: z.string().max(1000).optional().nullable(),
  status: z.enum(['DRAFT', 'PUBLISHED']).optional(),
  contentFormat: z.enum(['markdown', 'html']).optional(),
  allowComment: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  const blocked = await pluginApiGate(req);
  if (blocked) return blocked;
  const check = await requirePermission('page:create');
  if (check) return check;
  const session = await requireSession();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  try {
    const page = await db.page.create({
      data: { ...parsed.data, authorId: session?.user?.id ?? null },
    });
    await syncContentUrls('page', page.id, [page.content]);
    revalidatePath('/', 'layout');
    return NextResponse.json(page, { status: 201 });
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === 'P2002') {
      return NextResponse.json({ error: 'Slug 已存在，请更换' }, { status: 400 });
    }
    console.error('[api/pages] create failed:', err);
    return NextResponse.json({ error: '创建页面失败' }, { status: 500 });
  }
}
