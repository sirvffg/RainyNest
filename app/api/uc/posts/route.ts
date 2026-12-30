// app/api/uc/posts/route.ts — 个人中心：我的文章列表 / 新建投稿
// 所有写操作都在服务端校验权限与归属：发布需要 post:publish，普通作者只能存草稿或提交审核
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import type { Prisma } from '@prisma/client';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { viewScope } from '@/lib/permission/scope';
import { db } from '@/lib/prisma';
import { syncContentUrls } from '@/lib/upload/url-index';
import { renderMarkdown } from '@/lib/markdown/processor';
import { fireExtensionPoint, firstWins } from '@/lib/plugin/engine';
import { upsertTagIds } from '@/lib/post/tags';
import { createInAppNotification, getSiteOwnerContact } from '@/lib/notify';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UC_STATUS = ['DRAFT', 'PENDING_REVIEW', 'PUBLISHED'] as const;

// 我的文章：按「查看全部 / 查看自己」决定范围，附带各状态数量供标签页使用
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  // 文章管理列表要求创作或查看权限，访客角色即使登录也不返回数据
  const scope = viewScope(session, 'post');
  if (scope === 'none' && !hasPermission(session, 'post:create')) {
    return NextResponse.json({ error: '没有内容创作权限' }, { status: 403 });
  }

  const sp = req.nextUrl.searchParams;
  const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
  const size = Math.min(50, Math.max(1, parseInt(sp.get('size') || '20', 10) || 20));
  const keyword = (sp.get('keyword') || '').trim();
  const status = sp.get('status') || '';

  const baseWhere: Prisma.PostWhereInput = scope === 'all' ? {} : { authorId: session.user.id };
  const where: Prisma.PostWhereInput = {
    ...baseWhere,
    ...(UC_STATUS.includes(status as (typeof UC_STATUS)[number]) ? { status } : {}),
    ...(keyword
      ? {
          OR: [
            { title: { contains: keyword } },
            { slug: { contains: keyword } },
          ],
        }
      : {}),
  };

  const [total, list, grouped] = await Promise.all([
    db.post.count({ where }),
    db.post.findMany({
      where,
      include: {
        category: true,
        tags: { include: { tag: true } },
        _count: { select: { comments: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * size,
      take: size,
    }),
    db.post.groupBy({
      by: ['status'],
      where: baseWhere,
      _count: { _all: true },
    }),
  ]);

  const counts: Record<string, number> = { ALL: 0 };
  for (const row of grouped) {
    counts[row.status] = row._count._all;
    counts.ALL += row._count._all;
  }

  return NextResponse.json({
    list: list.map((post) => ({ ...post, tags: post.tags.map((t) => t.tag) })),
    total,
    page,
    size,
    counts,
  });
}

const createSchema = z.object({
  title: z.string().max(200).optional(),
  slug: z.string().min(1, 'Slug 不能为空').max(200),
  summary: z.string().max(1000).optional().nullable(),
  content: z.string().optional(),
  coverImage: z.string().optional().nullable(),
  status: z.enum(UC_STATUS).optional(),
  allowComment: z.boolean().optional(),
  categoryId: z.string().optional().nullable(),
  tags: z.array(z.string().min(1)).optional(),
});

// 新建：草稿 / 待审核 / 直接发布（需 post:publish）
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  if (!hasPermission(session, 'post:create')) {
    return NextResponse.json({ error: '没有创建文章的权限' }, { status: 403 });
  }

  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }
  const input = parsed.data;
  const status = input.status ?? 'DRAFT';

  if (status === 'PUBLISHED' && !hasPermission(session, 'post:publish')) {
    return NextResponse.json({ error: '当前角色不能直接发布 请提交审核' }, { status: 403 });
  }

  const title = (input.title ?? '').trim();
  if ((status === 'PUBLISHED' || status === 'PENDING_REVIEW') && !title) {
    return NextResponse.json({ error: '提交前请填写文章标题' }, { status: 400 });
  }

  const content = input.content ?? '';
  let html: string | null = null;
  try {
    html = await renderMarkdown(content);
  } catch {
    html = null;
  }

  const data: Record<string, unknown> = {
    authorId: session.user.id,
    title,
    slug: input.slug,
    summary: input.summary ?? null,
    content,
    html,
    coverImage: input.coverImage ?? null,
    status,
    // 个人中心不开放置顶 / 定时发布，避免普通作者绕过编辑规范
    isTop: false,
    allowComment: input.allowComment ?? true,
    categoryId: input.categoryId ?? null,
    words: content.length,
    publishedAt: status === 'PUBLISHED' ? new Date() : null,
    submittedAt: status === 'PENDING_REVIEW' ? new Date() : null,
  };

  const meta = { patch: {} as Record<string, unknown> };
  try {
    await fireExtensionPoint('beforeSavePost', data, meta);
  } catch {
    /* 插件失败不阻塞保存 */
  }
  for (const [k, v] of Object.entries(meta.patch || {})) {
    if (v !== undefined) data[k] = v;
  }

  if (!data.summary) {
    try {
      const excerpt = await firstWins('excerptGenerator', content, 160);
      if (typeof excerpt === 'string' && excerpt.trim()) data.summary = excerpt.trim();
    } catch {
      /* 插件系统未就绪 */
    }
  }

  const tagIds = input.tags?.length ? await upsertTagIds(input.tags) : [];

  try {
    const post = await db.post.create({
      data: {
        ...(data as unknown as Prisma.PostUncheckedCreateInput),
        tags: { create: tagIds.map((tagId) => ({ tagId })) },
      },
      include: { tags: { include: { tag: true } }, category: true },
    });
    try {
      await fireExtensionPoint('afterSavePost', post as unknown as Record<string, unknown>);
    } catch {
      /* ignore */
    }
    if (status === 'PENDING_REVIEW') {
      await notifyOwnerForReview(post.title || '未命名文章', post.id);
    }
    await syncContentUrls('post', post.id, [post.content, post.coverImage]);
    revalidatePath('/', 'layout');
    return NextResponse.json(
      { ...post, tags: post.tags.map((t) => t.tag) },
      { status: 201 }
    );
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === 'P2002') {
      return NextResponse.json({ error: 'Slug 已存在，请更换' }, { status: 400 });
    }
    console.error('[api/uc/posts] create failed:', err);
    return NextResponse.json({ error: '创建文章失败' }, { status: 500 });
  }
}

/** 投稿提交后通知站长（站内消息） */
async function notifyOwnerForReview(title: string, postId: string) {
  try {
    const owner = await getSiteOwnerContact();
    if (!owner.userId) return;
    await createInAppNotification({
      userId: owner.userId,
      type: 'post-review',
      title: `待审核投稿：${title}`,
      content: '有新的文章投稿等待审核',
      url: `/console/posts/${postId}/edit`,
    });
  } catch {
    /* 站内消息失败不影响投稿 */
  }
}
