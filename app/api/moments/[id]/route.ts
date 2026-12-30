// app/api/moments/[id]/route.ts — 说说更新 / 删除
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { db } from '@/lib/prisma';
import { requireSession } from '@/lib/api-auth';
import { canEditResource } from '@/lib/permission/scope';
import { cleanupDeletedUploads, cleanupRemovedUploads } from '@/lib/upload/cleanup';
import { removeContentUrls, syncContentUrls } from '@/lib/upload/url-index';
import { resolveUserAvatar } from '@/lib/avatar';
import { renderMarkdown } from '@/lib/markdown/processor';

type Ctx = { params: Promise<{ id: string }> };

const putSchema = z.object({
  content: z.string().min(1).max(5000).optional(),
  images: z.array(z.string()).max(9).optional(),
  status: z.enum(['PUBLISHED', 'DRAFT']).optional(),
});

export async function PUT(req: NextRequest, { params }: Ctx) {
  const session = await requireSession();
  if (!session?.user) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const { id } = await params;
  const existing = await db.moment.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '说说不存在' }, { status: 404 });
  if (!canEditResource(session, 'moment', existing.userId)) {
    return NextResponse.json({ error: '没有编辑该说说的权限' }, { status: 403 });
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

  const data: Record<string, unknown> = {
    content: parsed.data.content ?? existing.content,
    status: parsed.data.status ?? existing.status,
  };
  if (parsed.data.images !== undefined) {
    data.images = parsed.data.images.length > 0 ? JSON.stringify(parsed.data.images) : null;
  }

  const moment = await db.moment.update({
    where: { id },
    data,
    include: { user: { select: { id: true, username: true, displayName: true, avatar: true } } },
  });
  // 先同步引用索引再清理被移除的附件，避免索引里旧的自身引用阻止回收站清理
  await syncContentUrls('moment', id, [moment.content, moment.images]);
  // 内容变化清理：被移除的正文图片与 images 图片永久删除（失败不影响保存结果）
  try {
    await cleanupRemovedUploads(
      [existing.content, existing.images],
      [moment.content, moment.images]
    );
  } catch (err) {
    console.error('[api/moments/id] 清理附件失败:', err);
  }
  revalidatePath('/', 'layout');
  const avatar = await resolveUserAvatar(moment.user.id, moment.user.avatar);
  // 顺带返回渲染结果，后台保存后无需重新拉列表
  const html = await renderMarkdown(moment.content);
  return NextResponse.json({ ...moment, user: { ...moment.user, avatar }, html });
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const session = await requireSession();
  if (!session?.user) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const { id } = await params;
  const existing = await db.moment.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '说说不存在' }, { status: 404 });
  if (!canEditResource(session, 'moment', existing.userId)) {
    return NextResponse.json({ error: '没有删除该说说的权限' }, { status: 403 });
  }

  await db.moment.delete({ where: { id } });
  // 删除后清理正文与 images 引用的附件（仍被其它内容引用时保留）
  try {
    await cleanupDeletedUploads([existing.content, existing.images]);
  } catch (err) {
    console.error('[api/moments/id] 清理附件失败:', err);
  }
  await removeContentUrls('moment', id);
  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true });
}
