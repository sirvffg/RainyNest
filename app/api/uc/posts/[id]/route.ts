// app/api/uc/posts/[id]/route.ts — 个人中心：我的文章详情 / 编辑 / 删除
// 归属校验：只能操作 authorId 为自己的文章；发布相关状态需要 post:publish
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import type { Prisma } from '@prisma/client';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { canEditResource, viewScope } from '@/lib/permission/scope';
import { db } from '@/lib/prisma';
import { removeContentUrls } from '@/lib/upload/url-index';
import { renderMarkdown } from '@/lib/markdown/processor';
import { buildPostSummary, isInvalidSummary } from '@/lib/post/summary';
import { fireExtensionPoint } from '@/lib/plugin/engine';
import { upsertTagIds } from '@/lib/post/tags';
import { createInAppNotification, getSiteOwnerContact } from '@/lib/notify';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

const UC_STATUS = ['DRAFT', 'PENDING_REVIEW', 'PUBLISHED'] as const;

// 详情：查看全部可读任意文章（含草稿 / 待审核），查看自己只能读自己的
export async function GET(_req: NextRequest, { params }: Ctx) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  const { id } = await params;

  const post = await db.post.findFirst({
    where: {
      id,
      ...(viewScope(session, 'post') === 'all' ? {} : { authorId: session.user.id }),
    },
    include: {
      tags: { include: { tag: true } },
      category: true,
    },
  });
  if (!post) return NextResponse.json({ error: '文章不存在' }, { status: 404 });

  return NextResponse.json({ ...post, tags: post.tags.map((t) => t.tag) });
}

const putSchema = z.object({
  title: z.string().max(200).optional(),
  slug: z.string().min(1).max(200).optional(),
  summary: z.string().max(1000).optional().nullable(),
  content: z.string().optional(),
  coverImage: z.string().optional().nullable(),
  status: z.enum(UC_STATUS).optional(),
  allowComment: z.boolean().optional(),
  categoryId: z.string().optional().nullable(),
  tags: z.array(z.string().min(1)).optional(),
});

// 编辑：已发布文章需要发布权限；待审核文章再次保存会退回草稿
export async function PUT(req: NextRequest, { params }: Ctx) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const { id } = await params;
  const existing = await db.post.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '文章不存在' }, { status: 404 });
  if (!canEditResource(session, 'post', existing.authorId)) {
    return NextResponse.json({ error: '没有编辑该文章的权限' }, { status: 403 });
  }

  const canPublish = hasPermission(session, 'post:publish');
  if (existing.status === 'PUBLISHED' && !canPublish) {
    return NextResponse.json({ error: '已发布文章需要发布权限才能修改 请联系管理员' }, { status: 403 });
  }

  const parsed = putSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }
  const input = parsed.data;
  const nextStatus = input.status ?? existing.status;

  if (nextStatus === 'PUBLISHED' && !canPublish) {
    return NextResponse.json({ error: '当前角色不能直接发布 请提交审核' }, { status: 403 });
  }

  const content = input.content ?? existing.content;
  let html = existing.html;
  if (input.content !== undefined) {
    try {
      html = await renderMarkdown(content);
    } catch {
      html = null;
    }
  }

  const nextTitle = (input.title ?? existing.title ?? '').trim();
  if ((nextStatus === 'PUBLISHED' || nextStatus === 'PENDING_REVIEW') && !nextTitle) {
    return NextResponse.json({ error: '提交前请填写文章标题' }, { status: 400 });
  }

  // 发布时间：发布 → 保留原时间或取当前；其余状态清空
  let publishedAt: Date | null = existing.publishedAt;
  if (nextStatus === 'PUBLISHED') {
    if (!publishedAt || publishedAt.getTime() > Date.now()) publishedAt = new Date();
  } else {
    publishedAt = null;
  }

  const submitting = nextStatus === 'PENDING_REVIEW' && existing.status !== 'PENDING_REVIEW';
  const data: Record<string, unknown> = {
    title: input.title ?? existing.title,
    slug: input.slug ?? existing.slug,
    summary: input.summary !== undefined ? input.summary : existing.summary,
    content,
    html,
    coverImage: input.coverImage !== undefined ? input.coverImage : existing.coverImage,
    status: nextStatus,
    hasPendingChanges: false,
    allowComment: input.allowComment ?? existing.allowComment,
    categoryId: input.categoryId !== undefined ? input.categoryId : existing.categoryId,
    words: content.length,
    publishedAt,
    submittedAt: submitting ? new Date() : existing.submittedAt,
    reviewedAt: nextStatus === 'PUBLISHED' ? new Date() : null,
    reviewNote: null,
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

  // 摘要：未填或误把 frontmatter 存进摘要时生成（插件可用 excerptGenerator 覆盖，兜底截取纯文本前 120 字）
  if (isInvalidSummary(data.summary as string | null | undefined)) {
    let generated = buildPostSummary(content);
    try {
      const { firstWins } = await import('@/lib/plugin/engine');
      const excerpt = await firstWins('excerptGenerator', content, 120);
      if (typeof excerpt === 'string' && excerpt.trim()) generated = excerpt.trim();
    } catch { /* 插件系统未就绪 */ }
    if (generated) data.summary = generated;
  }

  try {
    const tagIds = input.tags !== undefined ? await upsertTagIds(input.tags) : null;

    const post = await db.$transaction(async (tx) => {
      const updated = await tx.post.update({
        where: { id },
        data: data as unknown as Prisma.PostUncheckedUpdateInput,
      });
      if (tagIds !== null) {
        await tx.postTag.deleteMany({ where: { postId: id } });
        if (tagIds.length > 0) {
          await tx.postTag.createMany({ data: tagIds.map((tagId) => ({ postId: id, tagId })) });
        }
      }
      return updated;
    }, { timeout: 15000 });

    try {
      await fireExtensionPoint('afterSavePost', post as unknown as Record<string, unknown>);
    } catch {
      /* ignore */
    }

    if (submitting) {
      const owner = await getSiteOwnerContact().catch(() => null);
      if (owner?.userId) {
        await createInAppNotification({
          userId: owner.userId,
          type: 'post-review',
          title: `待审核投稿：${post.title || '未命名文章'}`,
          content: '有新的文章投稿等待审核',
          url: `/console/posts/${post.id}/edit`,
        });
      }
    }

    revalidatePath('/', 'layout');
    return NextResponse.json(post);
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === 'P2002') {
      return NextResponse.json({ error: 'Slug 已存在，请更换' }, { status: 400 });
    }
    console.error('[api/uc/posts/id] update failed:', err);
    return NextResponse.json({ error: '更新文章失败' }, { status: 500 });
  }
}

// 删除：能编辑该文章即可删除（编辑自己只能删自己的）
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const { id } = await params;
  const existing = await db.post.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '文章不存在' }, { status: 404 });
  if (!canEditResource(session, 'post', existing.authorId)) {
    return NextResponse.json({ error: '没有删除该文章的权限' }, { status: 403 });
  }

  try {
    await fireExtensionPoint('beforeDeletePost', id);
  } catch {
    /* 插件失败不阻塞删除 */
  }

  await db.post.delete({ where: { id } });
  await removeContentUrls('post', id);
  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true });
}
