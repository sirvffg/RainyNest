// app/api/comments/batch/route.ts — 评论批量审核 / 批量删除
// 所有动作都在服务端校验对应权限：通过=comment:approve，拒绝=comment:reject，删除=comment:delete
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { notifyUser, createInAppNotification } from '@/lib/notify';
import { getCommentConfig } from '@/lib/comment/config';
import { publishCommentEvent } from '@/lib/comment/events';
import { commentTargetLabel, commentTargetPath } from '@/lib/comment/targets';
import { getSiteSetting } from '@/lib/site';
import { commentPlainText, escapeHtml } from '@/lib/comment/text';
import { removeCommentUploads } from '@/lib/comment/upload-cleanup';
import { fireExtensionPoint } from '@/lib/plugin/engine';

const schema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
  action: z.enum(['approve', 'reject', 'delete']),
  // 批量拒绝时的统一原因（可选，仅 reject 生效）
  rejectReason: z.string().max(200).optional(),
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
  const { action, rejectReason } = parsed.data;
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
      post: { select: { title: true, slug: true } },
      page: { select: { title: true, slug: true } },
      user: { select: { id: true, email: true, phone: true } },
    },
  });
  if (comments.length === 0) {
    return NextResponse.json({ error: '选中的评论已不存在' }, { status: 404 });
  }
  const validIds = comments.map((c) => c.id);

  if (action === 'delete') {
    // 删除回复的评论（两级），再删本身
    const replies = await db.comment.findMany({
      where: { parentId: { in: validIds } },
      select: { content: true },
    });
    await db.comment.deleteMany({ where: { parentId: { in: validIds } } });
    const result = await db.comment.deleteMany({ where: { id: { in: validIds } } });
    // 正文里的本地上传图片一并删除（仍被其它评论引用时保留）
    await removeCommentUploads([
      ...comments.map((c) => c.content),
      ...replies.map((r) => r.content),
    ]);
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
  // 只处理状态真正变化的评论，避免把已通过的再记一次审核人与时间
  const changed = comments.filter((c) => c.status !== status);
  if (changed.length === 0) {
    return NextResponse.json({ updated: 0, status });
  }
  const reason = status === 'REJECTED' ? rejectReason?.trim() || null : null;
  const result = await db.comment.updateMany({
    where: { id: { in: changed.map((c) => c.id) } },
    data: {
      status,
      reviewedAt: new Date(),
      reviewedBy: session.user.id,
      rejectReason: reason,
    },
  });
  revalidatePath('/', 'layout');
  for (const c of changed) {
    publishCommentEvent(
      { postId: c.postId, pageId: c.pageId, targetKey: c.targetKey },
      { type: 'updated', commentId: c.id, status }
    );
    // 审核动作广播给插件，失败不影响批量结果
    void fireExtensionPoint('afterCommentReviewed', {
      commentId: c.id,
      from: c.status as 'PENDING' | 'APPROVED' | 'REJECTED',
      to: status,
      reviewerId: session.user.id ?? '',
      reason,
    }).catch(() => {});
  }

  // 批量通过时，对原本不是已通过的评论补发通知（失败不影响结果）
  if (action === 'approve') {
    const fresh = changed.slice(0, 50);
    void (async () => {
      // 评论通知总开关或审核通过通知关闭时跳过补发
      const { notifyEnabled, notifyApproved } = await getCommentConfig();
      if (!notifyEnabled || !notifyApproved) return;
      const site = await getSiteSetting();
      for (const c of fresh) {
        try {
          const email = c.user?.email || c.guestEmail || '';
          const phone = c.user?.phone || '';
          const targetTitle =
            c.post?.title ??
            c.page?.title ??
            (c.targetKey ? commentTargetLabel(c.targetKey) : '页面评论');
          const plain = commentPlainText(c.content, c.contentFormat);
          const commentPath = commentTargetPath(c, c.id);
          // 站内消息：评论作者收件箱
          if (c.user?.id) {
            await createInAppNotification({
              userId: c.user.id,
              type: 'comment-approved',
              title: `你的评论已通过审核：${targetTitle}`,
              content: plain.slice(0, 200),
              url: commentPath,
            });
          }
          if (!email && !phone) continue;
          await notifyUser(
            {
              scene: 'comment-approved',
              title: targetTitle,
              content: escapeHtml(plain),
              url: `${site.url}${commentPath}`,
            },
            { email, phone, userId: c.user?.id }
          );
        } catch { /* 通知失败不影响审核结果 */ }
      }
    })();
  }

  return NextResponse.json({ updated: result.count, status });
}
