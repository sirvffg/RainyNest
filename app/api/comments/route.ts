// app/api/comments/route.ts — 评论列表 / 发表评论
import { NextResponse, NextRequest } from 'next/server';
import type { Session } from 'next-auth';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { hasPermission, requireSession } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { syncContentUrls } from '@/lib/upload/url-index';
import { getSiteSetting } from '@/lib/site';
import { fireExtensionPoint } from '@/lib/plugin/engine';
import { notifyAdmins, notifyUser, getSiteOwnerContact, createInAppNotification } from '@/lib/notify';
import { pluginApiGate } from '@/lib/plugin/api-gate';
import { recognizeLinkApplicationFromComment } from '@/lib/link/comment-apply';
import {
  getCommentConfig,
  buildPublicCommentConfig,
  isCaptchaRequired,
  isCommentsEnabled,
} from '@/lib/comment/config';
import { CAPTCHA_COOKIE, verifyCaptchaToken, verifyTurnstile } from '@/lib/comment/captcha';
import { resolveClientIp } from '@/lib/comment/ip';
import { resolveIpLocation } from '@/lib/comment/location';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { loadCommentPage, type CommentViewer } from '@/lib/comment/query';
import { publishCommentEvent } from '@/lib/comment/events';
import { isCommentTargetKey, commentTargetLabel, commentTargetPath } from '@/lib/comment/targets';
import { commentPlainText, escapeHtml } from '@/lib/comment/text';
import { renderCommentContent } from '@/lib/markdown/comment';
import {
  GUEST_COOKIE,
  hashGuestId,
  isValidGuestId,
  newGuestId,
  readGuestHash,
} from '@/lib/comment/guest';

function viewerOf(session: Session | null, guestHash: string | null = null): CommentViewer {
  return {
    id: session?.user?.id,
    canManage: hasPermission(session, 'comment:approve') || hasPermission(session, 'comment:delete'),
    guestId: guestHash,
  };
}

// 评论列表：带 postId / pageId / targetKey 时公开（含登录者可见的私密/待审评论）；否则为后台管理列表
export async function GET(req: NextRequest) {
  const blocked = await pluginApiGate(req);
  if (blocked) return blocked;
  const sp = req.nextUrl.searchParams;
  const postId = sp.get('postId') || '';
  const pageId = sp.get('pageId') || '';
  const rawTargetKey = sp.get('targetKey') || '';

  if (postId || pageId || isCommentTargetKey(rawTargetKey)) {
    const target = postId
      ? { postId }
      : pageId
        ? { pageId }
        : { targetKey: rawTargetKey };
    const session = await auth();
    const viewer = viewerOf(session, readGuestHash(req.cookies.get(GUEST_COOKIE)?.value));
    const config = await getCommentConfig();
    const commentsEnabled = await isCommentsEnabled();
    const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
    const result = await loadCommentPage(target, config, viewer, page);
    return NextResponse.json({
      ...result,
      config: buildPublicCommentConfig(config, session?.user, commentsEnabled),
      viewer: {
        loggedIn: Boolean(viewer.id),
        name: session?.user?.name ?? null,
        canManage: viewer.canManage,
      },
    });
  }

  const session = await requireSession();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  if (
    !hasPermission(session, 'comment:approve') &&
    !hasPermission(session, 'comment:reject') &&
    !hasPermission(session, 'comment:delete')
  ) {
    return NextResponse.json({ error: '没有查看评论管理的权限' }, { status: 403 });
  }

  const status = sp.get('status') || '';
  const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
  const size = Math.min(100, Math.max(1, parseInt(sp.get('size') || '20', 10) || 20));

  const where = status && status !== 'ALL' ? { status } : {};

  const [total, list, statusGroups] = await Promise.all([
    db.comment.count({ where }),
    db.comment.findMany({
      where,
      include: {
        post: { select: { id: true, title: true, slug: true } },
        page: { select: { id: true, title: true, slug: true } },
        user: { select: { id: true, username: true, displayName: true, avatar: true, email: true } },
        parent: { include: { user: { select: { id: true, displayName: true } } } },
      },
      orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * size,
      take: size,
    }),
    // 标签页数量：按状态统计，供「全部 / 待审核 / 已通过 / 已拒绝」显示
    db.comment.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);
  const counts = statusGroups.reduce<Record<string, number>>(
    (acc, row) => {
      acc[row.status] = row._count._all;
      acc.ALL = (acc.ALL ?? 0) + row._count._all;
      return acc;
    },
    { ALL: 0 }
  );
  // 审核人显示名（reviewedBy 存的是用户 id，评论可能由已删除的账号审核）
  const reviewerIds = [...new Set(list.map((c) => c.reviewedBy).filter((v): v is string => Boolean(v)))];
  const reviewers = reviewerIds.length
    ? await db.user.findMany({
        where: { id: { in: reviewerIds } },
        select: { id: true, displayName: true, username: true },
      })
    : [];
  const reviewerNames = new Map(reviewers.map((u) => [u.id, u.displayName || u.username || '管理员']));

  // 后台需要直接展示正文：统一渲染成白名单 HTML，富文本与历史 Markdown 都能显示
  // 老评论可能没存 IP 属地，这里用离线库补算（只用于展示，不写库）
  const base = await Promise.all(
    list.map(async (c) => ({
      ...c,
      reviewerName: c.reviewedBy ? reviewerNames.get(c.reviewedBy) ?? null : null,
      ipLocation: c.ipLocation ?? (await resolveIpLocation(c.ip)),
      contentHtml: await renderCommentContent(
        c.content,
        c.contentFormat === 'html' ? 'html' : 'markdown'
      ),
    }))
  );
  // 插件扩展点：评论/回复行操作
  let operations: unknown[] = [];
  let replyOperations: unknown[] = [];
  let rows: unknown[] = base;
  try {
    const { collectListOperations, collectCommentSubjectRefs } = await import('@/lib/plugin/ui');
    [operations, replyOperations] = await Promise.all([
      collectListOperations('commentListItemOperation', session.user.permissions),
      collectListOperations('replyListItemOperation', session.user.permissions),
    ]);
    // commentSubjectRef：评论来源展示（第一个提供者生效）
    const refs = await collectCommentSubjectRefs(session.user.permissions);
    const ref = refs[0];
    if (ref) {
      rows = base.map((c) => {
        try {
          return { ...c, _subject: { key: ref.key, label: ref.label, href: ref.href(c) } };
        } catch {
          return c;
        }
      });
    }
  } catch { /* 插件系统未就绪 */ }

  return NextResponse.json({ list: rows, total, counts, operations, replyOperations });
}

// 发表评论（公开：登录用户，或站点开启匿名评论后的访客）
const createSchema = z
  .object({
    postId: z.string().min(1).optional(),
    pageId: z.string().min(1).optional(),
    // 非文章/页面的评论挂载点（友链墙等），需已在 lib/comment/targets.ts 登记
    targetKey: z.string().min(1).optional(),
    content: z.string().min(1, '评论内容不能为空').max(20000),
    // markdown（历史/兼容）| html（富文本编辑器）
    format: z.enum(['markdown', 'html']).optional(),
    parentId: z.string().optional().nullable(),
    hidden: z.boolean().optional(),
    allowNotification: z.boolean().optional(),
    guestName: z.string().max(40).optional(),
    guestEmail: z.string().max(160).optional(),
    guestWebsite: z.string().max(300).optional(),
    captchaCode: z.string().max(20).optional(),
    captchaToken: z.string().max(4000).optional(),
    // 插件 injectCommentField 注入的结构化字段
    extra: z.record(z.string()).optional(),
  })
  .refine((v) => [v.postId, v.pageId, v.targetKey].filter(Boolean).length === 1, {
    message: '评论目标不合法',
  });

function normalizeWebsite(value: string | undefined): string | null {
  const raw = (value || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** 提取 HTML 评论的纯文本，用于空内容与长度校验 */


export async function POST(req: NextRequest) {
  const blocked = await pluginApiGate(req);
  if (blocked) return blocked;

  const session = await auth();
  // 具备审核权限的账号自己发的评论直接通过，不必再走一遍人审
  const canApprove = hasPermission(session, 'comment:approve');
  const config = await getCommentConfig();
  const site = await getSiteSetting();
  // 全站评论总开关：关闭后一律拒绝，不能只靠前台隐藏表单
  if (site.commentsEnabled === false) {
    return NextResponse.json({ error: '评论功能已关闭' }, { status: 403 });
  }
  const ip = resolveClientIp(req.headers, site) || '127.0.0.1';

  // 频率限制：匿名更严格
  const limitKey = `comment:${session?.user?.id || ip}`;
  if (isRateLimited(limitKey, session?.user?.id ? 15 : 6, 10 * 60_000)) {
    return NextResponse.json({ error: '评论太频繁 请稍后再试' }, { status: 429 });
  }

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
  const { postId, pageId, targetKey, content, parentId, extra, hidden, allowNotification } = parsed.data;
  const format = parsed.data.format ?? 'markdown';
  const plainContent = commentPlainText(content, format);
  const hasImage = format === 'html' && /<img\b/i.test(content);
  if (!plainContent && !hasImage) {
    return NextResponse.json({ error: '评论内容不能为空' }, { status: 400 });
  }
  if (plainContent.length > 5000) {
    return NextResponse.json({ error: '评论内容不能超过 5000 字' }, { status: 400 });
  }

  // 匿名身份校验
  let guestName: string | null = null;
  let guestEmail: string | null = null;
  let guestWebsite: string | null = null;
  if (!session?.user?.id) {
    if (!config.allowAnonymous) {
      return NextResponse.json({ error: '请先登录后再评论' }, { status: 401 });
    }
    guestName = (parsed.data.guestName || '').trim();
    guestEmail = (parsed.data.guestEmail || '').trim().toLowerCase();
    guestWebsite = normalizeWebsite(parsed.data.guestWebsite);
    if (!guestName) return NextResponse.json({ error: '请填写昵称' }, { status: 400 });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(guestEmail)) {
      return NextResponse.json({ error: '请填写有效的邮箱' }, { status: 400 });
    }
  }

  // 匿名评论者身份：没有 cookie 时生成一个随机 id 并写回，后续用于编辑自己的评论
  let guestIdHash: string | null = null;
  let guestCookie: string | null = null;
  if (!session?.user?.id) {
    const existingGuest = req.cookies.get(GUEST_COOKIE)?.value || '';
    const raw = isValidGuestId(existingGuest) ? existingGuest : newGuestId();
    if (raw !== existingGuest) guestCookie = raw;
    guestIdHash = hashGuestId(raw);
  }

  // 人机验证
  if (isCaptchaRequired(config, session?.user)) {
    if (config.captcha.type === 'TURNSTILE') {
      const ok = await verifyTurnstile(config.captcha.turnstileSecret, parsed.data.captchaToken || '', ip);
      if (!ok) return NextResponse.json({ error: '人机验证失败 请重试' }, { status: 400 });
    } else {
      const err = verifyCaptchaToken(
        req.cookies.get(CAPTCHA_COOKIE)?.value,
        config.captcha.type,
        parsed.data.captchaCode || '',
        config.captcha.ignoreCase,
        'comment'
      );
      if (err) return NextResponse.json({ error: err }, { status: 400 });
    }
  }

  // 评论目标：文章、独立页面或已登记的挂载点（三选一）
  let targetTitle = '';
  if (targetKey) {
    if (!isCommentTargetKey(targetKey)) {
      return NextResponse.json({ error: '评论目标不合法' }, { status: 400 });
    }
    // 挂载点各自的开关在这里校验，不能只靠前台隐藏
    if (targetKey === 'links' && !site.linkCommentsEnabled) {
      return NextResponse.json({ error: '友链留言已关闭' }, { status: 403 });
    }
    targetTitle = commentTargetLabel(targetKey);
  } else if (postId) {
    const post = await db.post.findUnique({
      where: { id: postId },
      select: { id: true, allowComment: true, status: true, title: true },
    });
    if (!post) return NextResponse.json({ error: '文章不存在' }, { status: 404 });
    if (!post.allowComment) return NextResponse.json({ error: '该文章已关闭评论' }, { status: 403 });
    targetTitle = post.title;
  } else {
    const page = await db.page.findUnique({
      where: { id: pageId },
      select: { id: true, allowComment: true, status: true, title: true },
    });
    if (!page || page.status !== 'PUBLISHED') return NextResponse.json({ error: '页面不存在' }, { status: 404 });
    if (!page.allowComment) return NextResponse.json({ error: '该页面已关闭评论' }, { status: 403 });
    targetTitle = page.title;
  }

  let parent: {
    id: string;
    postId: string | null;
    pageId: string | null;
    targetKey: string | null;
    parentId: string | null;
    userId: string | null;
    guestEmail: string | null;
    guestName: string | null;
    allowNotification: boolean;
    status: string;
  } | null = null;
  if (parentId) {
    parent = await db.comment.findUnique({
      where: { id: parentId },
      select: {
        id: true,
        postId: true,
        pageId: true,
        targetKey: true,
        parentId: true,
        userId: true,
        guestEmail: true,
        guestName: true,
        allowNotification: true,
        status: true,
      },
    });
    const sameTarget = targetKey
      ? parent?.targetKey === targetKey
      : postId
        ? parent?.postId === postId
        : parent?.pageId === pageId;
    if (!parent || !sameTarget) {
      return NextResponse.json({ error: '回复的评论不存在' }, { status: 400 });
    }
    // 父评论还在审核中时只有审核者能回复：这条回复会把父评论一并带出，普通用户等通过后再来
    if (parent.status !== 'APPROVED' && !canApprove) {
      return NextResponse.json({ error: '该评论还在审核中 暂时无法回复' }, { status: 403 });
    }
  }

  // 初始状态由站点「评论审核」开关决定；超管与具备审核权限的账号直接通过
  const isSuperAdmin = Array.isArray(session?.user?.permissions) && session!.user.permissions.includes('*');
  let status: 'PENDING' | 'APPROVED' | 'REJECTED' =
    site.commentModeration && !isSuperAdmin && !canApprove ? 'PENDING' : 'APPROVED';
  let pluginReason: string | null = null;

  // 插件扩展点：可覆盖审核状态，返回字符串或 { status, reason }
  const userAgent = req.headers.get('user-agent') || '';
  try {
    const results = await fireExtensionPoint('beforeCommentApprove', {
      postId: postId ?? '',
      targetKey: targetKey ?? null,
      userId: session?.user?.id ?? '',
      content,
      parentId: parentId ?? null,
      ip,
      userAgent,
      defaultStatus: status,
    });
    const first = results[0];
    if (typeof first === 'string') {
      if (first === 'APPROVED' || first === 'REJECTED' || first === 'PENDING') status = first;
    } else if (first && typeof first === 'object') {
      const verdict = first as { status?: unknown; reason?: unknown };
      if (verdict.status === 'APPROVED' || verdict.status === 'REJECTED' || verdict.status === 'PENDING') {
        status = verdict.status;
      }
      if (typeof verdict.reason === 'string' && verdict.reason.trim()) {
        pluginReason = verdict.reason.trim().slice(0, 200);
      }
    }
  } catch { /* 插件失败不影响创建 */ }

  const ipLocation = await resolveIpLocation(ip);
  const isPrivate = Boolean(hidden && config.enablePrivate);

  const comment = await db.comment.create({
    data: {
      postId: postId ?? null,
      pageId: pageId ?? null,
      targetKey: targetKey ?? null,
      userId: session?.user?.id ?? null,
      guestName,
      guestEmail,
      guestWebsite,
      guestId: guestIdHash,
      content,
      contentFormat: format,
      parentId: parent?.parentId ?? parentId ?? null,
      status,
      rejectReason: status === 'REJECTED' ? pluginReason : null,
      hidden: isPrivate,
      allowNotification: config.allowNotificationToggle ? allowNotification !== false : true,
      ip,
      userAgent,
      ipLocation,
      extra: extra ? JSON.stringify(extra) : null,
    },
    include: {
      post: { select: { id: true, title: true, slug: true, authorId: true } },
      page: { select: { id: true, title: true, slug: true, authorId: true } },
      user: { select: { id: true, username: true, displayName: true, email: true } },
    },
  });
  await syncContentUrls('comment', comment.id, [comment.content]);
  revalidatePath('/', 'layout');

  // 审核者回复了一条待审评论：连带把父评论置为通过，避免出现「回复可见但父评论不可见」的孤儿
  if (parent && parent.status !== 'APPROVED' && canApprove) {
    await db.comment.update({
      where: { id: parent.id },
      data: {
        status: 'APPROVED',
        reviewedAt: new Date(),
        reviewedBy: session?.user?.id ?? null,
        rejectReason: null,
      },
    });
    publishCommentEvent(
      { postId: parent.postId, pageId: parent.pageId, targetKey: parent.targetKey },
      { type: 'updated', commentId: parent.id, status: 'APPROVED' }
    );
  }

  // 友链申请识别：只认「友链墙」评论区，其余文章/页面评论不生成申请
  void recognizeLinkApplicationFromComment({
    content: plainContent,
    nickname: comment.user?.displayName || comment.user?.username || guestName,
    email: guestEmail,
    ip,
    userAgent,
    targetKey: comment.targetKey,
  });

  publishCommentEvent(
    { postId: comment.postId, pageId: comment.pageId, targetKey: comment.targetKey },
    { type: 'created', commentId: comment.id, status }
  );

  const commenterName =
    comment.user?.displayName || comment.user?.username || guestName || '匿名访客';

  // 评论所在页面：站内消息用站内路径，邮件 / 短信补全站点域名
  const commentPath = commentTargetPath(comment, comment.id);
  const postUrl = `${site.url}${commentPath}`;
  if (config.notifyEnabled && config.notifyAdminNew) {
    void notifyAdmins({
      scene: 'new-comment',
      prefType: 'site-new-comment',
      title: targetTitle,
      author: commenterName,
      content: escapeHtml(plainContent),
      pending: status === 'PENDING',
      url: postUrl,
    }).catch(() => {});
    // 站内消息：站长收件箱中的全站新评论提醒
    void (async () => {
      try {
        const owner = await getSiteOwnerContact();
        if (!owner.userId) return;
        await createInAppNotification({
          userId: owner.userId,
          type: 'site-new-comment',
          title: `新评论：${targetTitle}`,
          content: `${commenterName}：${plainContent.slice(0, 200)}`,
          url: commentPath,
        });
      } catch {
        /* 站内消息失败不影响评论创建 */
      }
    })();
  }

  // 新评论通知文章 / 页面作者（与站长、评论者本人重复时跳过，失败不影响评论创建）
  if (config.notifyEnabled && config.notifyPostAuthor) {
    void (async () => {
      try {
        const authorId = comment.post?.authorId || comment.page?.authorId;
        if (!authorId) return;
        // 作者自己发的评论不再通知自己
        if (comment.userId && comment.userId === authorId) return;
        const author = await db.user.findUnique({
          where: { id: authorId },
          select: { email: true, phone: true },
        });
        if (!author) return;
        const authorEmail = (author.email || '').trim();
        // 作者就是站长时站长通知已覆盖 避免重复发两封（站长优先取带标识的用户 未设置时回退站点邮箱）
        const owner = await getSiteOwnerContact();
        const adminEmail = (owner.email || site.email || '').trim();
        if (authorEmail && adminEmail && authorEmail === adminEmail) return;

        // 站内消息：文章作者收件箱（无邮箱/手机号也能收到）
        await createInAppNotification({
          userId: authorId,
          type: 'post-comment',
          title: `新评论：${targetTitle}`,
          content: `${commenterName}：${plainContent.slice(0, 200)}`,
          url: commentPath,
        });

        if (!authorEmail && !author.phone) return;
        await notifyUser(
          {
            scene: 'new-comment',
            prefType: 'post-comment',
            title: targetTitle,
            author: commenterName,
            content: escapeHtml(plainContent),
            pending: status === 'PENDING',
            url: postUrl,
          },
          { email: authorEmail, phone: author.phone, userId: authorId }
        );
      } catch {
        /* 通知失败不影响评论创建 */
      }
    })();
  }

  // 回复通知：通知被回复者（可在表单关闭）
  if (
    config.notifyEnabled &&
    config.notifyReply &&
    parent &&
    parent.allowNotification &&
    status === 'APPROVED'
  ) {
    const parentUserId = parent.userId;
    const samePerson = parentUserId && parentUserId === session?.user?.id;
    if (!samePerson) {
      void (async () => {
        try {
          let email = parent.guestEmail || '';
          let phone = '';
          if (parentUserId) {
            const user = await db.user.findUnique({
              where: { id: parentUserId },
              select: { email: true, phone: true },
            });
            email = user?.email || email;
            phone = user?.phone || '';
            // 站内消息：被回复者收件箱
            await createInAppNotification({
              userId: parentUserId,
              type: 'comment-reply',
              title: `有人回复了你的评论：${targetTitle}`,
              content: `${commenterName}：${plainContent.slice(0, 200)}`,
              url: commentPath,
            });
          }
          if (!email && !phone) return;
          await notifyUser(
            {
              scene: 'comment-reply',
              title: targetTitle,
              replier: commenterName,
              content: escapeHtml(plainContent),
              url: postUrl,
            },
            { email, phone, userId: parentUserId }
          );
        } catch { /* 通知失败不影响评论 */ }
      })();
    }
  }

  const res = NextResponse.json(
    { id: comment.id, status, pending: status === 'PENDING' },
    { status: 201 }
  );
  res.cookies.delete(CAPTCHA_COOKIE);
  // 访客身份凭证：httpOnly，仅用于服务端识别本人，前端脚本读不到
  if (guestCookie) {
    res.cookies.set(GUEST_COOKIE, guestCookie, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
      secure: process.env.NODE_ENV === 'production',
    });
  }
  return res;
}
