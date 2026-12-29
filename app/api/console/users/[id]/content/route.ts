// app/api/console/users/[id]/content/route.ts — 用户详情「内容」分页：文章 / 页面 / 评论 / 说说 / 友链 / 附件 + 插件分块
import { NextRequest, NextResponse } from 'next/server';
import { requirePermission, requireSession } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { collectUserContentSections } from '@/lib/plugin/ui';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

const PAGE_SIZE = 10;
const TYPES = ['posts', 'pages', 'comments', 'moments', 'links', 'attachments'] as const;
type ContentType = (typeof TYPES)[number];

interface ContentItem {
  id: string;
  title: string;
  excerpt: string | null;
  status: string;
  createdAt: string;
  meta: string | null;
  url: string | null;
}

/** 后台展示用：去掉简单的 HTML 标签，避免列表里出现标记 */
function plain(text: string, max = 80): string {
  const stripped = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return stripped.length > max ? `${stripped.slice(0, max)}…` : stripped;
}

function formatSize(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 插件返回的时间可能缺失或非法，统一转 ISO 字符串，前端据此隐藏时间 */
function toIso(value?: string | Date | null): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('user:list');
  if (check) return check;

  const { id } = await params;
  const user = await db.user.findUnique({ where: { id }, select: { id: true } });
  if (!user) return NextResponse.json({ error: '用户不存在' }, { status: 404 });

  const sp = req.nextUrl.searchParams;
  const rawType = sp.get('type') || 'posts';

  // 插件内容分块：插件通过 userContentSection 声明，宿主统一渲染数量与分页
  if (rawType === 'sections' || rawType === 'plugin') {
    const session = await requireSession();
    // 分块按当前管理员权限过滤，无权查看的不出现在清单里
    const sections = await collectUserContentSections(session?.user?.permissions);

    if (rawType === 'sections') {
      const list = await Promise.all(
        sections.map(async (section) => ({
          key: section.key,
          label: section.label,
          total: await section.count(id),
        }))
      );
      // 数量为 0 的分块不展示，避免每个用户都挂一排空分块
      return NextResponse.json({ sections: list.filter((section) => section.total > 0) });
    }

    const section = sections.find((item) => item.key === sp.get('key'));
    if (!section) return NextResponse.json({ error: '不支持的内容类型' }, { status: 400 });
    const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
    try {
      const result = await section.list({ userId: id, page, pageSize: PAGE_SIZE });
      const items: ContentItem[] = result.items.map((item, index) => ({
        id: String(item.id ?? index),
        title: String(item.title ?? ''),
        excerpt: item.excerpt ? plain(String(item.excerpt)) : null,
        status: item.status ? String(item.status) : '',
        createdAt: toIso(item.createdAt),
        meta: item.meta ? String(item.meta) : null,
        url: item.url ? String(item.url) : null,
      }));
      return NextResponse.json({
        type: 'plugin',
        label: section.label,
        total: result.total,
        page,
        size: PAGE_SIZE,
        items,
      });
    } catch (err) {
      console.error(`[Plugin] ${section.pluginSlug} userContentSection ${section.key} list failed:`, err);
      return NextResponse.json({ error: '插件内容加载失败' }, { status: 500 });
    }
  }

  const type = rawType as ContentType;
  if (!TYPES.includes(type)) return NextResponse.json({ error: '不支持的内容类型' }, { status: 400 });
  const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
  const skip = (page - 1) * PAGE_SIZE;

  let total = 0;
  let items: ContentItem[] = [];

  if (type === 'posts') {
    const [count, rows] = await Promise.all([
      db.post.count({ where: { authorId: id } }),
      db.post.findMany({
        where: { authorId: id },
        select: { id: true, title: true, summary: true, status: true, createdAt: true, views: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: PAGE_SIZE,
      }),
    ]);
    total = count;
    items = rows.map((row) => ({
      id: row.id,
      title: row.title,
      excerpt: row.summary ? plain(row.summary) : null,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      meta: `${row.views} 次浏览`,
      url: null,
    }));
  } else if (type === 'pages') {
    const [count, rows] = await Promise.all([
      db.page.count({ where: { authorId: id } }),
      db.page.findMany({
        where: { authorId: id },
        select: { id: true, title: true, content: true, status: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: PAGE_SIZE,
      }),
    ]);
    total = count;
    items = rows.map((row) => ({
      id: row.id,
      title: row.title,
      excerpt: plain(row.content),
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      meta: null,
      url: null,
    }));
  } else if (type === 'comments') {
    const [count, rows] = await Promise.all([
      db.comment.count({ where: { userId: id } }),
      db.comment.findMany({
        where: { userId: id },
        select: {
          id: true,
          content: true,
          status: true,
          createdAt: true,
          post: { select: { title: true } },
          page: { select: { title: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: PAGE_SIZE,
      }),
    ]);
    total = count;
    items = rows.map((row) => ({
      id: row.id,
      title: plain(row.content, 60),
      excerpt: null,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      meta: row.post?.title ? `文章：${row.post.title}` : row.page?.title ? `页面：${row.page.title}` : null,
      url: null,
    }));
  } else if (type === 'moments') {
    const [count, rows] = await Promise.all([
      db.moment.count({ where: { userId: id } }),
      db.moment.findMany({
        where: { userId: id },
        select: { id: true, content: true, status: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: PAGE_SIZE,
      }),
    ]);
    total = count;
    items = rows.map((row) => ({
      id: row.id,
      title: plain(row.content, 60),
      excerpt: null,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      meta: null,
      url: null,
    }));
  } else if (type === 'links') {
    const [count, rows] = await Promise.all([
      db.link.count({ where: { ownerUserId: id } }),
      db.link.findMany({
        where: { ownerUserId: id },
        select: { id: true, name: true, url: true, status: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: PAGE_SIZE,
      }),
    ]);
    total = count;
    items = rows.map((row) => ({
      id: row.id,
      title: row.name,
      excerpt: row.url,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      meta: null,
      url: row.url,
    }));
  } else {
    const [count, rows] = await Promise.all([
      db.attachment.count({ where: { uploaderId: id } }),
      db.attachment.findMany({
        where: { uploaderId: id },
        select: { id: true, name: true, url: true, size: true, status: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: PAGE_SIZE,
      }),
    ]);
    total = count;
    items = rows.map((row) => ({
      id: row.id,
      title: row.name,
      excerpt: null,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      meta: formatSize(row.size),
      url: row.url,
    }));
  }

  return NextResponse.json({ type, total, page, size: PAGE_SIZE, items });
}
