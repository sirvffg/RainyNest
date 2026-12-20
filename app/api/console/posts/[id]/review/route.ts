// app/api/console/posts/[id]/review/route.ts — 后台审核投稿：通过（直接发布）/ 驳回（退回草稿并附意见）
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { createInAppNotification } from '@/lib/notify';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  action: z.enum(['approve', 'reject']),
  note: z.string().max(300).optional().nullable(),
});

export async function POST(req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('post:review');
  if (check) return check;

  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  const post = await db.post.findUnique({ where: { id } });
  if (!post) return NextResponse.json({ error: '文章不存在' }, { status: 404 });
  if (post.status !== 'PENDING_REVIEW') {
    return NextResponse.json({ error: '该文章不在待审核状态' }, { status: 400 });
  }

  const { action, note } = parsed.data;
  const approved = action === 'approve';

  const updated = await db.post.update({
    where: { id },
    data: approved
      ? {
          status: 'PUBLISHED',
          publishedAt: new Date(),
          reviewedAt: new Date(),
          reviewNote: null,
          hasPendingChanges: false,
        }
      : {
          status: 'DRAFT',
          reviewedAt: new Date(),
          reviewNote: (note || '').trim() || '未通过审核 请修改后重新提交',
        },
  });

  // 站内消息：通知作者审核结果
  await createInAppNotification({
    userId: post.authorId,
    type: 'post-review',
    title: approved ? `投稿已通过：${post.title || '未命名文章'}` : `投稿未通过：${post.title || '未命名文章'}`,
    content: approved ? '文章已发布' : updated.reviewNote,
    url: '/uc/posts',
  });

  revalidatePath('/', 'layout');
  return NextResponse.json(updated);
}
