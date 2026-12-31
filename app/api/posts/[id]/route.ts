// app/api/posts/[id]/route.ts — 文章详情 / 更新 / 删除
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { requireSession, hasPermission, slugify } from '@/lib/api-auth';
import { canEditResource } from '@/lib/permission/scope';
import { db } from '@/lib/prisma';
import { renderMarkdown } from '@/lib/markdown/processor';
import { buildPostSummary, isInvalidSummary } from '@/lib/post/summary';
import { fireExtensionPoint } from '@/lib/plugin/engine';
import { cleanupDeletedUploads, cleanupRemovedUploads } from '@/lib/upload/cleanup';
import { removeContentUrls, syncContentUrls } from '@/lib/upload/url-index';
import type { Prisma } from '@prisma/client';
import { resolveUserAvatar } from '@/lib/avatar';

type Ctx = { params: Promise<{ id: string }> };

// 详情（含 tags/category/author）；未登录时仅返回已发布文章
export async function GET(_req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const session = await requireSession();

  const post = await db.post.findUnique({
    where: { id },
    include: {
      tags: { include: { tag: true } },
      category: true,
      author: { select: { id: true, username: true, displayName: true, avatar: true } },
    },
  });
  if (!post) return NextResponse.json({ error: '文章不存在' }, { status: 404 });
  if (!session && post.status !== 'PUBLISHED') {
    return NextResponse.json({ error: '文章不存在' }, { status: 404 });
  }
  // 关联表结构 [{ postId, tagId, tag }] 扁平化为标签对象数组，调用方按 { name } 使用
  // 没配置头像的作者回退使用已绑定第三方账号的头像
  const authorAvatar = post.author
    ? await resolveUserAvatar(post.author.id, post.author.avatar)
    : null;
  return NextResponse.json({
    ...post,
    author: post.author ? { ...post.author, avatar: authorAvatar } : post.author,
    tags: post.tags?.map((t) => t.tag) ?? [],
  });
}

// 更新（保存草稿时标题与正文可为空，发布时标题必填）
const putSchema = z.object({
  title: z.string().max(200).optional(),
  slug: z.string().min(1).max(200).optional(),
  summary: z.string().max(1000).optional().nullable(),
  content: z.string().optional(),
  coverImage: z.string().optional().nullable(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'SCHEDULED']).optional(),
  // 定时发布的目标时间（仅 status=SCHEDULED 时使用）
  publishedAt: z.string().optional().nullable(),
  // true = 保存（已发布文章标记「已更新」）；false = 发布（清除标记）
  markPending: z.boolean().optional(),
  isTop: z.boolean().optional(),
  allowComment: z.boolean().optional(),
  categoryId: z.string().optional().nullable(),
  tags: z.array(z.string().min(1)).optional(),
});

async function upsertTags(names: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const name of names) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    const existing = await db.tag.findUnique({ where: { name: trimmed } });
    if (existing) {
      ids.push(existing.id);
      continue;
    }
    let slug = slugify(trimmed);
    try {
      const created = await db.tag.create({ data: { name: trimmed, slug } });
      ids.push(created.id);
    } catch {
      slug = `${slug}-${Math.random().toString(36).slice(2, 7)}`;
      const created = await db.tag.create({ data: { name: trimmed, slug } });
      ids.push(created.id);
    }
  }
  return ids;
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  const session = await requireSession();
  if (!session?.user) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const { id } = await params;
  const existing = await db.post.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '文章不存在' }, { status: 404 });
  if (!canEditResource(session, 'post', existing.authorId)) {
    return NextResponse.json({ error: '没有编辑该文章的权限' }, { status: 403 });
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
  const input = parsed.data;

  // 重算 html / words / publishedAt
  const content = input.content ?? existing.content;
  let html: string | null = existing.html;
  if (input.content !== undefined) {
    try {
      html = await renderMarkdown(content);
    } catch {
      html = null;
    }
  }

  const nextStatus = input.status ?? existing.status;
  // 发布 / 定时发布需要 post:publish，避免仅能编辑的角色绕过审核直接上线
  if ((nextStatus === 'PUBLISHED' || nextStatus === 'SCHEDULED')) {
    const session = await auth();
    if (!hasPermission(session, 'post:publish')) {
      return NextResponse.json({ error: '当前角色不能直接发布 请提交审核' }, { status: 403 });
    }
  }
  const nextTitle = (input.title ?? existing.title ?? '').trim();
  if (nextStatus === 'PUBLISHED' && !nextTitle) {
    return NextResponse.json({ error: '发布前请填写文章标题' }, { status: 400 });
  }
  // 发布时间：
  // - 手动发布 → 若原时间是未来（原定时时间）则重置为当前，避免显示未来发布时间
  // - 定时发布 → 使用提交的时间（缺省沿用原时间），必须是未来时间
  // - 草稿 → 清空
  let publishedAt: Date | null = existing.publishedAt;
  if (nextStatus === 'PUBLISHED') {
    if (!publishedAt || publishedAt.getTime() > Date.now()) publishedAt = new Date();
  } else if (nextStatus === 'SCHEDULED') {
    if (!nextTitle) return NextResponse.json({ error: '定时发布前请填写文章标题' }, { status: 400 });
    const target = input.publishedAt ? new Date(input.publishedAt) : publishedAt;
    if (!target || Number.isNaN(target.getTime()) || target.getTime() <= Date.now()) {
      return NextResponse.json({ error: '请选择未来的定时发布时间' }, { status: 400 });
    }
    publishedAt = target;
  } else {
    publishedAt = null;
  }

  // 已发布文章保存 → 标记已更新；发布或转草稿 → 清除标记
  let hasPendingChanges = existing.hasPendingChanges;
  if (nextStatus !== 'PUBLISHED') hasPendingChanges = false;
  else if (input.markPending === true) hasPendingChanges = true;
  else if (input.markPending === false) hasPendingChanges = false;

  const data: Record<string, unknown> = {
    title: input.title ?? existing.title,
    slug: input.slug ?? existing.slug,
    summary: input.summary !== undefined ? input.summary : existing.summary,
    content,
    html,
    coverImage: input.coverImage !== undefined ? input.coverImage : existing.coverImage,
    status: nextStatus,
    hasPendingChanges,
    isTop: input.isTop ?? existing.isTop,
    allowComment: input.allowComment ?? existing.allowComment,
    categoryId: input.categoryId !== undefined ? input.categoryId : existing.categoryId,
    words: content.length,
    publishedAt,
  };

  // 插件扩展点
  const meta = { patch: {} as Record<string, unknown> };
  try {
    await fireExtensionPoint('beforeSavePost', data, meta);
  } catch { /* 插件失败不阻塞保存 */ }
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
    } catch { /* ignore */ }
    if (generated) data.summary = generated;
  }

  try {
    // 标签 upsert 耗时较长（逐个查询/创建），先放在事务外，避免事务超时
    const tagIds = input.tags !== undefined ? await upsertTags(input.tags) : null;

    const post = await db.$transaction(async (tx) => {
      const updated = await tx.post.update({
        where: { id },
        data: data as unknown as Prisma.PostUncheckedUpdateInput,
      });
      // 标签整体替换
      if (tagIds !== null) {
        await tx.postTag.deleteMany({ where: { postId: id } });
        if (tagIds.length > 0) {
          await tx.postTag.createMany({ data: tagIds.map((tagId) => ({ postId: id, tagId })) });
        }
      }
      return updated;
    }, { timeout: 15000 });
    // 插件扩展点：保存成功后（发通知/推送等，失败不阻塞）
    try {
      await fireExtensionPoint('afterSavePost', post as unknown as Record<string, unknown>);
    } catch { /* ignore */ }
    // 先同步附件引用索引，再清理被移除的附件：否则索引里仍留着本文章对旧图片的引用，
    // 引用检查会误判「仍被使用」导致移除的图片永远不进回收站
    await syncContentUrls('post', id, [post.content, post.coverImage]);
    // 内容变化清理：旧正文 / 封面里被移除的附件移入回收站（失败不影响保存结果）
    try {
      await cleanupRemovedUploads(
        [existing.content, existing.coverImage],
        [post.content, post.coverImage]
      );
    } catch (err) {
      console.error('[api/posts/id] 清理附件失败:', err);
    }
    revalidatePath('/', 'layout');
    return NextResponse.json(post);
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === 'P2002') {
      return NextResponse.json({ error: 'Slug 已存在，请更换' }, { status: 400 });
    }
    console.error('[api/posts/id] update failed:', err);
    return NextResponse.json({ error: '更新文章失败' }, { status: 500 });
  }
}

// 删除（PostTag 由 onDelete: Cascade 级联删除）
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const session = await requireSession();
  if (!session?.user) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const { id } = await params;
  const existing = await db.post.findUnique({
    where: { id },
    select: { id: true, authorId: true, content: true, coverImage: true },
  });
  if (!existing) return NextResponse.json({ error: '文章不存在' }, { status: 404 });
  if (!canEditResource(session, 'post', existing.authorId)) {
    return NextResponse.json({ error: '没有删除该文章的权限' }, { status: 403 });
  }

  try {
    await fireExtensionPoint('beforeDeletePost', id);
  } catch { /* 插件失败不阻塞删除 */ }

  await db.post.delete({ where: { id } });
  // 删除后清理正文与封面引用的附件（仍被其它内容引用时保留）
  try {
    await cleanupDeletedUploads([existing.content, existing.coverImage]);
  } catch (err) {
    console.error('[api/posts/id] 清理附件失败:', err);
  }
  await removeContentUrls('post', id);
  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true });
}
