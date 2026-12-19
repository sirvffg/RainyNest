// app/api/comments/batch/route.ts — 评论批量审核 / 批量删除
// 所有动作都在服务端校验对应权限：通过=comment:approve，拒绝=comment:reject，删除=comment:delete
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { notifyUser } from '@/lib/notify';
import { getCommentConfig } from '@/lib/comment/config';
import { publishCommentEvent } from '@/lib/comment/events';
import { commentTargetLabel } from '@/lib/comment/targets';
import { commentPlainText, escapeHtml } from '@/lib/comment/text';

const schema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
  action: z.enum(['approve', 'reject', 'delete']),
});

const ACTION_PERMISSION: Record<'approve' | 'reject' | 'delete', string> = {
  approve: 'comment:approve',
  reject: 'comment:reject',
  delete: 'comment:delete',
};

export async function POST(req: NextRequest) {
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
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }
  const { action } = parsed.data;
  const ids = [...new Set(parsed.data.ids)];

  if (!hasPermission(session, ACTION_PERMISSION[action])) {
    return NextResponse.json({ error: '没有执行该批量操作的权限' }, { status: 403 });
  }

  // 先取出实际存在的评论，顺便拿到来源与通知信息
  const comments = await db.comment.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      status: true,
      content: true,
      contentFormat: true,
      guestEmail: true,
      postId: true,
      pageId: true,
      targetKey: true,
      post: { select: { title: true } },
      page: { select: { title: true } },
      user: { select: { email: true, phone: true } },
    },
  });
  if (comments.length === 0) {
    return NextResponse.json({ error: '选中的评论已不存在' }, { status: 404 });
  }
  const validIds = comments.map((c) => c.id);

  if (action === 'delete') {
    // 删除回复的评论（两级），再删本身
    await db.comment.deleteMany({ where: { parentId: { in: validIds } } });
    const result = await db.comment.deleteMany({ where: { id: { in: validIds } } });
    revalidatePath('/', 'layout');
    for (const c of comments) {
      publishCommentEvent(
        { postId: c.postId, pageId: c.pageId, targetKey: c.targetKey },
        { type: 'deleted', commentId: c.id }
      );
    }
    return NextResponse.json({ deleted: result.count });
  }

  const status = action === 'approve' ? 'APPROVED' : 'REJECTED';
  const result = await db.comment.updateMany({ where: { id: { in: validIds } }, data: { status } });
  revalidatePath('/', 'layout');
  for (const c of comments) {
    publishCommentEvent(
      { postId: c.postId, pageId: c.pageId, targetKey: c.targetKey },
      { type: 'updated', commentId: c.id }
    );
  }

  // 批量通过时，对原本不是已通过的评论补发通知（失败不影响结果）
  if (action === 'approve') {
    const fresh = comments.filter((c) => c.status !== 'APPROVED').slice(0, 50);
    void (async () => {
      // 评论通知总开关或审核通过通知关闭时跳过补发
      const { notifyEnabled, notifyApproved } = await getCommentConfig();
      if (!notifyEnabled || !notifyApproved) return;
      for (const c of fresh) {
        try {
          const email = c.user?.email || c.guestEmail || '';
          const phone = c.user?.phone || '';
          if (!email && !phone) continue;
          const targetTitle =
            c.post?.title ??
            c.page?.title ??
            (c.targetKey ? commentTargetLabel(c.targetKey) : '页面评论');
          const plain = commentPlainText(c.content, c.contentFormat);
          await notifyUser(
            { scene: 'comment-approved', title: targetTitle, content: escapeHtml(plain) },
            { email, phone }
          );
        } catch { /* 通知失败不影响审核结果 */ }
      }
    })();
  }

  return NextResponse.json({ updated: result.count, status });
}
