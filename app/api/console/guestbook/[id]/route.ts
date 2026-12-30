// app/api/console/guestbook/[id]/route.ts — 留言审核 / 置顶 / 回复 / 删除
// 每个动作都在服务端校验「编辑留言」范围：编辑全部可操作任意留言，编辑自己只能操作自己的。
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { canEditResource } from '@/lib/permission/scope';
import { db } from '@/lib/prisma';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

const actionSchema = z
  .object({
    action: z.enum(['approve', 'reject', 'pin', 'unpin', 'reply']),
    reply: z.string().max(2000).optional(),
  })
  .refine((v) => v.action !== 'reply' || typeof v.reply === 'string', {
    message: '请填写回复内容',
  });

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }
  const { action } = parsed.data;

  const { id } = await params;
  const existing = await db.guestbookEntry.findUnique({ where: { id }, select: { id: true, userId: true } });
  if (!existing) return NextResponse.json({ error: '留言不存在' }, { status: 404 });
  if (!canEditResource(session, 'guestbook', existing.userId)) {
    return NextResponse.json({ error: '没有执行该操作的权限' }, { status: 403 });
  }

  const data =
    action === 'approve'
      ? { status: 'APPROVED' }
      : action === 'reject'
        ? { status: 'REJECTED' }
        : action === 'pin'
          ? { pinned: true }
          : action === 'unpin'
            ? { pinned: false }
            : {
                reply: (parsed.data.reply || '').trim() || null,
                repliedAt: (parsed.data.reply || '').trim() ? new Date() : null,
                repliedBy: (parsed.data.reply || '').trim() ? session.user.id : null,
              };

  const entry = await db.guestbookEntry.update({ where: { id }, data });
  revalidatePath('/guestbook');
  return NextResponse.json({ entry });
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const { id } = await params;
  const existing = await db.guestbookEntry.findUnique({ where: { id }, select: { id: true, userId: true } });
  if (!existing) return NextResponse.json({ error: '留言不存在' }, { status: 404 });
  if (!canEditResource(session, 'guestbook', existing.userId)) {
    return NextResponse.json({ error: '没有删除留言的权限' }, { status: 403 });
  }

  await db.guestbookEntry.delete({ where: { id } });
  revalidatePath('/guestbook');
  return NextResponse.json({ deleted: true });
}
