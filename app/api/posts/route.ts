// app/api/posts/route.ts — 文章列表 / 创建
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { requireSession, requirePermission, hasPermission, slugify } from '@/lib/api-auth';
import { viewScope } from '@/lib/permission/scope';
import { db } from '@/lib/prisma';
import { syncContentUrls } from '@/lib/upload/url-index';
import { renderMarkdown } from '@/lib/markdown/processor';
import { buildPostSummary, isInvalidSummary } from '@/lib/post/summary';
import { fireExtensionPoint, firstWins } from '@/lib/plugin/engine';
import { pluginApiGate } from '@/lib/plugin/api-gate';
import { resolveUserAvatars } from '@/lib/avatar';
import type { Prisma } from '@prisma/client';

// 列表查询
export async function GET(req: NextRequest) {
  const blocked = await pluginApiGate(req);
  if (blocked) return blocked;
  const session = await requireSession();
  const sp = req.nextUrl.searchParams;
  const keyword = sp.get('keyword')?.trim() || '';
  const status = sp.get('status') || '';
  const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
  const size = Math.min(100, Math.max(1, parseInt(sp.get('size') || '10', 10) || 10));

  // 未登录与没有查看权限的账号只能看已发布；查看自己时只返回自己创作的文章
  const scope = viewScope(session, 'post');
  return listPosts({
    keyword,
    status: session && scope !== 'none' ? status : 'PUBLISHED',
    authorId: session && scope === 'own' ? session.user.id : undefined,
    page,
    size,
    permissions: session?.user?.permissions,
  });
}

async function listPosts(opts: {
  keyword: string;
  status: string;
  authorId?: string;
  page: number;
  size: number;
  permissions?: string[];
}) {
  const where: Prisma.PostWhereInput = {};
  if (opts.authorId) where.authorId = opts.authorId;
  if (opts.status && opts.status !== 'ALL') where.status = opts.status;
  if (opts.keyword) {
    where.OR = [
      { title: { contains: opts.keyword } },
      { content: { contains: opts.keyword } },
      { summary: { contains: opts.keyword } },
    ];
  }

  const [total, list] = await Promise.all([
    db.post.count({ where }),
    db.post.findMany({
      where,
      include: {
        category: true,
        tags: { include: { tag: true } },
        author: { select: { id: true, username: true, displayName: true, avatar: true } },
        _count: { select: { comments: true } },
      },
      orderBy: [{ isTop: 'desc' }, { createdAt: 'desc' }],
      skip: (opts.page - 1) * opts.size,
      take: opts.size,
    }),
  ]);

  // 插件扩展点：postListItemOperation（行操作按钮，降级为链接型 href 模板）
  let operations: unknown[] = [];
  let fields: { key: string; label: string; width?: number; sortable?: boolean }[] = [];
  // 没配置头像的作者回退使用已绑定第三方账号的头像
  const avatarMap = await resolveUserAvatars(
    list.filter((post) => post.author).map((post) => ({ id: post.author.id, avatar: post.author.avatar }))
  );
  // 关联表结构 [{ postId, tagId, tag }] 扁平化为标签对象数组，前端按 { name } 使用
  const flatten = (post: (typeof list)[number]) => ({
    ...post,
    author: post.author
      ? { ...post.author, avatar: avatarMap.get(post.author.id) ?? post.author.avatar }
      : post.author,
    tags: post.tags?.map((t) => t.tag) ?? [],
  });
  let rows: unknown[] = list.map(flatten);
  try {
    const { collectPostOperations, collectListFields, renderListFieldValues } = await import('@/lib/plugin/ui');
    operations = await collectPostOperations(opts.permissions);
    const defs = await collectListFields('postListItemField', opts.permissions);
    fields = defs.map(({ key, label, width, sortable }) => ({ key, label, width, sortable }));
    if (defs.length > 0) {
      rows = await Promise.all(
        list.map(async (post) => {
          const flat = flatten(post);
          return {
            ...flat,
            _fields: await renderListFieldValues(defs, flat),
          };
        })
      );
    }
  } catch { /* 插件系统未就绪 */ }

  return NextResponse.json({ list: rows, total, operations, fields });
}

// 创建文章（保存草稿时标题与正文可为空，发布时标题必填）
const postSchema = z.object({
  title: z.string().max(200).optional(),
  slug: z.string().min(1, 'Slug 不能为空').max(200),
  summary: z.string().max(1000).optional().nullable(),
  content: z.string().optional(),
  coverImage: z.string().optional().nullable(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'SCHEDULED']).optional(),
  // 定时发布的目标时间（仅 status=SCHEDULED 时使用）
  publishedAt: z.string().optional().nullable(),
  isTop: z.boolean().optional(),
  allowComment: z.boolean().optional(),
  categoryId: z.string().optional().nullable(),
  tags: z.array(z.string().min(1)).optional(),
});

// 按名字 upsert 标签，返回 tagId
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
      // slug 冲突 → 加随机后缀重试
      slug = `${slug}-${Math.random().toString(36).slice(2, 7)}`;
      const created = await db.tag.create({ data: { name: trimmed, slug } });
      ids.push(created.id);
    }
  }
  return ids;
}

export async function POST(req: NextRequest) {
  const blocked = await pluginApiGate(req);
  if (blocked) return blocked;
  const check = await requirePermission('post:create');
  if (check) return check;

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }
  const input = parsed.data;
  const title = (input.title ?? '').trim();
  const content = input.content ?? '';
  const status = input.status ?? 'DRAFT';
  // 发布 / 定时发布属于发布权限：普通作者只能保存草稿或走个人中心提交审核
  if ((status === 'PUBLISHED' || status === 'SCHEDULED') && !hasPermission(session, 'post:publish')) {
    return NextResponse.json({ error: '当前角色不能直接发布 请提交审核' }, { status: 403 });
  }
  if (status === 'PUBLISHED' && !title) {
    return NextResponse.json({ error: '发布前请填写文章标题' }, { status: 400 });
  }

  // 定时发布：必须有未来时间
  let scheduledAt: Date | null = null;
  if (status === 'SCHEDULED') {
    if (!title) return NextResponse.json({ error: '定时发布前请填写文章标题' }, { status: 400 });
    const target = input.publishedAt ? new Date(input.publishedAt) : null;
    if (!target || Number.isNaN(target.getTime()) || target.getTime() <= Date.now()) {
      return NextResponse.json({ error: '请选择未来的定时发布时间' }, { status: 400 });
    }
    scheduledAt = target;
  }

  // 构造 data，先跑插件扩展点（插件可写 meta.patch 覆盖字段）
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
    isTop: input.isTop ?? false,
    allowComment: input.allowComment ?? true,
    categoryId: input.categoryId ?? null,
    words: content.length,
    publishedAt: status === 'PUBLISHED' ? new Date() : scheduledAt,
  };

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
      const excerpt = await firstWins('excerptGenerator', content, 120);
      if (typeof excerpt === 'string' && excerpt.trim()) generated = excerpt.trim();
    } catch { /* 插件系统未就绪 */ }
    if (generated) data.summary = generated;
  }

  const tagIds = input.tags && input.tags.length > 0 ? await upsertTags(input.tags) : [];

  try {
    const post = await db.post.create({
      data: {
        ...(data as unknown as Prisma.PostUncheckedCreateInput),
        tags: { create: tagIds.map((tagId) => ({ tagId })) },
      },
      include: { tags: { include: { tag: true } }, category: true },
    });
    // 插件扩展点：保存成功后（发通知/推送等，失败不阻塞）
    try {
      await fireExtensionPoint('afterSavePost', post as unknown as Record<string, unknown>);
    } catch { /* ignore */ }
    // 写入附件引用索引
    await syncContentUrls('post', post.id, [post.content, post.coverImage]);
    revalidatePath('/', 'layout');
    return NextResponse.json(
      { ...post, tags: post.tags?.map((t) => t.tag) ?? [] },
      { status: 201 }
    );
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === 'P2002') {
      return NextResponse.json({ error: 'Slug 已存在，请更换' }, { status: 400 });
    }
    console.error('[api/posts] create failed:', err);
    return NextResponse.json({ error: '创建文章失败' }, { status: 500 });
  }
}
