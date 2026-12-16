// app/api/comments/[id]/route.ts — 评论详情（固定链接） / 审核、置顶、私密、编辑 / 删除
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { mailScenes } from '@/lib/mailer';
import { getCommentConfig } from '@/lib/comment/config';
import { loadCommentDetail } from '@/lib/comment/query';
import { publishCommentEvent } from '@/lib/comment/events';
import { renderCommentHtml, renderCommentMarkdown } from '@/lib/markdown/comment';
import { commentPlainText, escapeHtml } from '@/lib/comment/text';

type Ctx = { params: Promise<{ id: string }> };

// 公开：按 id 读取单条评论（用于固定链接定位讨论），可见性由查询层校验
export async function GET(_req: NextRequest, { params }: Ctx) {
  const session = await auth();
  const viewer = {
    id: session?.user?.id,
    canManage: hasPermission(session, 'comment:approve') || hasPermission(session, 'comment:delete'),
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
    pinned: z.boolean().optional(),
    hidden: z.boolean().optional(),
    content: z.string().min(1).max(20000).optional(),
    format: z.enum(['markdown', 'html']).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: '没有需要更新的字段' });

export async function PUT(req: NextRequest, { params }: Ctx) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const { id } = await params;
  const existing = await db.comment.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '评论不存在' }, { status: 404 });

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
  const { status, pinned, hidden, content } = parsed.data;
  const format = parsed.data.format ?? (existing.contentFormat === 'html' ? 'html' : 'markdown');
  if (parsed.data.format && content === undefined) {
    return NextResponse.json({ error: '修改内容格式时必须同时提交内容' }, { status: 400 });
  }

  const canApprove = hasPermission(session, 'comment:approve');
  const canReject = hasPermission(session, 'comment:reject');
  const isAuthor = Boolean(existing.userId && existing.userId === session.user.id);

  // 逐字段鉴权：审核、置顶、私密属于管理操作，正文编辑允许作者本人
  if (status && !canApprove && !canReject) {
    return NextResponse.json({ error: '没有审核评论的权限' }, { status: 403 });
  }
  if ((pinned !== undefined || hidden !== undefined) && !canApprove) {
    return NextResponse.json({ error: '没有管理评论的权限' }, { status: 403 });
  }
  if (content !== undefined && !isAuthor && !canApprove) {
    return NextResponse.json({ error: '没有编辑该评论的权限' }, { status: 403 });
  }

  const data: {
    status?: string;
    pinned?: boolean;
    hidden?: boolean;
    content?: string;
    contentFormat?: string;
    editedAt?: Date;
  } = {};
  if (status) data.status = status;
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
    { postId: comment.postId, pageId: comment.pageId },
    { type: 'updated', commentId: comment.id }
  );

  // 首次审核通过时通知评论作者（匿名评论用 guestEmail）
  if (status === 'APPROVED' && existing.status !== 'APPROVED') {
    void (async () => {
      try {
        const detail = await db.comment.findUnique({
          where: { id },
          include: {
            user: { select: { email: true } },
            post: { select: { title: true } },
            page: { select: { title: true } },
          },
        });
        const to = detail?.user?.email || detail?.guestEmail || '';
        if (to) {
          const targetTitle = detail?.post?.title ?? detail?.page?.title ?? '页面评论';
          const plain = detail ? commentPlainText(detail.content, detail.contentFormat) : '';
          await mailScenes.commentApproved(to, targetTitle, escapeHtml(plain));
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
  await db.comment.deleteMany({ where: { parentId: id } });
  await db.comment.delete({ where: { id } });
  revalidatePath('/', 'layout');
  publishCommentEvent(
    { postId: existing.postId, pageId: existing.pageId },
    { type: 'deleted', commentId: id }
  );
  return NextResponse.json({ ok: true });
}
