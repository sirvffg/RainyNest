// app/api/comments/[id]/route.ts — 评论详情（固定链接） / 审核、置顶、私密、编辑 / 删除
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { notifyUser, createInAppNotification } from '@/lib/notify';
import { getCommentConfig } from '@/lib/comment/config';
import { loadCommentDetail } from '@/lib/comment/query';
import { publishCommentEvent } from '@/lib/comment/events';
import { commentTargetLabel, commentTargetPath } from '@/lib/comment/targets';
import { getSiteSetting } from '@/lib/site';
import { renderCommentHtml, renderCommentMarkdown } from '@/lib/markdown/comment';
import { commentPlainText, escapeHtml } from '@/lib/comment/text';
import { GUEST_COOKIE, readGuestHash } from '@/lib/comment/guest';
import { removeCommentUploads } from '@/lib/comment/upload-cleanup';
import { cleanupRemovedUploads } from '@/lib/upload/cleanup';
import { removeContentUrls, syncContentUrls } from '@/lib/upload/url-index';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { fireExtensionPoint } from '@/lib/plugin/engine';

type Ctx = { params: Promise<{ id: string }> };

// 公开：按 id 读取单条评论（用于固定链接定位讨论），可见性由查询层校验
export async function GET(req: NextRequest, { params }: Ctx) {
  const session = await auth();
  const viewer = {
    id: session?.user?.id,
    canManage: hasPermission(session, 'comment:approve') || hasPermission(session, 'comment:delete'),
    // 匿名访客本人可以编辑自己的评论，这里也要带上 guestId 才能返回 canEdit
    guestId: readGuestHash(req.cookies.get(GUEST_COOKIE)?.value),
  };
  const { id } = await params;
  const config = await getCommentConfig();
  const comment = await loadCommentDetail(id, config, viewer);
  if (!comment) return NextResponse.json({ error: '评论不存在或无权查看' }, { status: 404 });
  // 编辑器回填用 HTML：不转换动态表情短代码，历史 Markdown 评论也转成 HTML
  const editorHtml =
    comment.contentFormat === 'html'
      ? await renderCommentHtml(comment.content, { lottie: false })
      : await renderCommentMarkdown(comment.content, { lottie: false });
  return NextResponse.json({ comment: { ...comment, editorHtml } });
}

const putSchema = z
  .object({
    status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
    // 拒绝原因：只在 status=REJECTED 时写入，通过或改回待审时清空
    rejectReason: z.string().max(200).optional(),
    pinned: z.boolean().optional(),
    hidden: z.boolean().optional(),
    content: z.string().min(1).max(20000).optional(),
    format: z.enum(['markdown', 'html']).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: '没有需要更新的字段' });

export async function PUT(req: NextRequest, { params }: Ctx) {
  const session = await auth();
  const { id } = await params;
  const existing = await db.comment.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '评论不存在' }, { status: 404 });

  // 匿名访客：cookie 里的 guestId 与评论上的哈希一致即视为作者本人（只能改正文）
  const guestHash = readGuestHash(req.cookies.get(GUEST_COOKIE)?.value);
  const isGuestAuthor = Boolean(
    !existing.userId && existing.guestId && guestHash && existing.guestId === guestHash
  );
  if (!session?.user && !isGuestAuthor) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  if (isGuestAuthor) {
    // 访客没有账号约束，按访客身份限流，避免接口被当成免费写入口
    if (isRateLimited(`comment-edit:${guestHash}`, 10, 10 * 60_000)) {
      return NextResponse.json({ error: '编辑太频繁 请稍后再试' }, { status: 429 });
    }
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
  const { status, rejectReason, pinned, hidden, content } = parsed.data;
  const format = parsed.data.format ?? (existing.contentFormat === 'html' ? 'html' : 'markdown');
  if (parsed.data.format && content === undefined) {
    return NextResponse.json({ error: '修改内容格式时必须同时提交内容' }, { status: 400 });
  }

  const canApprove = hasPermission(session, 'comment:approve');
  const canReject = hasPermission(session, 'comment:reject');
  const isAuthor = Boolean(existing.userId && session?.user?.id && existing.userId === session.user.id);

  // 逐字段鉴权：审核、置顶、私密属于管理操作，正文编辑允许作者本人（含匿名访客本人）
  if (status && !canApprove && !canReject) {
    return NextResponse.json({ error: '没有审核评论的权限' }, { status: 403 });
  }
  if ((pinned !== undefined || hidden !== undefined) && !canApprove) {
    return NextResponse.json({ error: '没有管理评论的权限' }, { status: 403 });
  }
  if (content !== undefined && !isAuthor && !isGuestAuthor && !canApprove) {
    return NextResponse.json({ error: '没有编辑该评论的权限' }, { status: 403 });
  }

  const data: {
    status?: string;
    pinned?: boolean;
    hidden?: boolean;
    content?: string;
    contentFormat?: string;
    editedAt?: Date;
    reviewedAt?: Date;
    reviewedBy?: string | null;
    rejectReason?: string | null;
  } = {};
  if (status) {
    data.status = status;
    // 状态真正发生变化时记录审核人与时间；通过时清空上一次的拒绝原因
    if (status !== existing.status) {
      data.reviewedAt = new Date();
      data.reviewedBy = session?.user?.id ?? null;
      data.rejectReason = status === 'REJECTED' ? rejectReason?.trim() || null : null;
    }
  }
  if (pinned !== undefined) data.pinned = pinned;
  if (hidden !== undefined) data.hidden = hidden;
  if (content !== undefined) {
    const plain = commentPlainText(content, format);
    if (!plain && !(format === 'html' && /<img\b/i.test(content))) {
      return NextResponse.json({ error: '评论内容不能为空' }, { status: 400 });
    }
    if (plain.length > 5000) {
      return NextResponse.json({ error: '评论内容不能超过 5000 字' }, { status: 400 });
    }
    data.content = content;
    data.contentFormat = format;
    data.editedAt = new Date();
  }

  const comment = await db.comment.update({ where: { id }, data });
  revalidatePath('/', 'layout');
  publishCommentEvent(
    { postId: comment.postId, pageId: comment.pageId, targetKey: comment.targetKey },
    { type: 'updated', commentId: comment.id, status: comment.status }
  );

  // 审核动作广播给插件（用于同步外部系统 / 补发通知），失败不影响审核结果
  if (status && status !== existing.status) {
    void fireExtensionPoint('afterCommentReviewed', {
      commentId: comment.id,
      from: existing.status as 'PENDING' | 'APPROVED' | 'REJECTED',
      to: status,
      reviewerId: session?.user?.id ?? '',
      reason: comment.rejectReason ?? null,
    }).catch(() => {});
  }

  // 编辑正文后清理被移除的图片（仍被其它内容引用时保留，失败不影响编辑结果）
  if (content !== undefined) {
    try {
      // 先同步引用索引，避免索引里旧的自身引用阻止清理
      await syncContentUrls('comment', id, [comment.content]);
      await cleanupRemovedUploads([existing.content], [comment.content]);
    } catch (err) {
      console.error('[api/comments/id] 清理附件失败:', err);
    }
  }

  // 首次审核通过时通知评论作者（匿名评论用 guestEmail）
  if (status === 'APPROVED' && existing.status !== 'APPROVED') {
    void (async () => {
      try {
        // 评论通知总开关或审核通过通知关闭时跳过
        const { notifyEnabled, notifyApproved } = await getCommentConfig();
        if (!notifyEnabled || !notifyApproved) return;
        const detail = await db.comment.findUnique({
          where: { id },
          include: {
            user: { select: { id: true, email: true, phone: true } },
            post: { select: { title: true, slug: true } },
            page: { select: { title: true, slug: true } },
          },
        });
        const email = detail?.user?.email || detail?.guestEmail || '';
        const phone = detail?.user?.phone || '';
        const site = await getSiteSetting();
        const commentPath = detail ? commentTargetPath(detail, detail.id) : '/';
        const commentUrl = `${site.url}${commentPath}`;
        if (detail?.userId) {
          const plain = commentPlainText(detail.content, detail.contentFormat);
          const targetTitle =
            detail.post?.title ??
            detail.page?.title ??
            (detail.targetKey ? commentTargetLabel(detail.targetKey) : '页面评论');
          await createInAppNotification({
            userId: detail.userId,
            type: 'comment-approved',
            title: `你的评论已通过审核：${targetTitle}`,
            content: plain.slice(0, 200),
            url: commentPath,
          });
        }
        if (email || phone) {
          const targetTitle =
            detail?.post?.title ??
            detail?.page?.title ??
            (detail?.targetKey ? commentTargetLabel(detail.targetKey) : '页面评论');
          const plain = detail ? commentPlainText(detail.content, detail.contentFormat) : '';
          await notifyUser(
            { scene: 'comment-approved', title: targetTitle, content: escapeHtml(plain), url: commentUrl },
            { email, phone, userId: detail?.userId }
          );
        }
      } catch { /* 邮件失败不影响审核结果 */ }
    })();
  }

  return NextResponse.json(comment);
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const { id } = await params;
  const existing = await db.comment.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '评论不存在' }, { status: 404 });

  const canDelete = hasPermission(session, 'comment:delete');
  const isAuthor = Boolean(existing.userId && existing.userId === session.user.id);
  if (!canDelete && !isAuthor) {
    return NextResponse.json({ error: '没有删除该评论的权限' }, { status: 403 });
  }

  // 删除回复的评论（两级）
  const replies = await db.comment.findMany({
    where: { parentId: id },
    select: { content: true },
  });
  await db.comment.deleteMany({ where: { parentId: id } });
  await db.comment.delete({ where: { id } });
  await removeContentUrls('comment', id);
  // 正文里的本地上传图片一并删除（仍被其它评论引用时保留）
  await removeCommentUploads([existing.content, ...replies.map((r) => r.content)]);
  revalidatePath('/', 'layout');
  publishCommentEvent(
    { postId: existing.postId, pageId: existing.pageId, targetKey: existing.targetKey },
    { type: 'deleted', commentId: id }
  );
  return NextResponse.json({ ok: true });
}
