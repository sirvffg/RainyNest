// app/api/posts/batch/route.ts — 文章批量操作（发布 / 转草稿 / 删除）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { hasPermission, requireSession } from '@/lib/api-auth';
import { canEditResource, editScope } from '@/lib/permission/scope';
import { db } from '@/lib/prisma';
import { fireExtensionPoint } from '@/lib/plugin/engine';

const schema = z.object({
  action: z.enum(['delete', 'publish', 'draft']),
  ids: z.array(z.string().min(1)).min(1, '请先选择文章').max(100, '单次最多操作 100 篇文章'),
});

export async function POST(req: NextRequest) {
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
  const { action, ids } = parsed.data;

  // 批量操作与单条操作同一套判定：编辑全部可操作任意文章，编辑自己只能操作自己的
  const session = await requireSession();
  if (!session?.user) return NextResponse.json({ error: '未登录' }, { status: 401 });
  if (editScope(session, 'post') === 'none') {
    return NextResponse.json({ error: '没有执行此操作的权限' }, { status: 403 });
  }

  const posts = await db.post.findMany({
    where: { id: { in: ids } },
    select: { id: true, title: true, status: true, publishedAt: true, authorId: true },
  });
  const allowed = posts.filter((post) => canEditResource(session, 'post', post.authorId));
  if (allowed.length === 0) {
    return NextResponse.json({ error: '文章不存在或没有操作权限' }, { status: 404 });
  }

  if (action === 'delete') {
    // 插件删除前扩展点：逐条触发，插件异常不阻塞删除
    for (const post of allowed) {
      try {
        await fireExtensionPoint('beforeDeletePost', post.id);
      } catch {
        /* 插件失败不阻塞删除 */
      }
    }
    const result = await db.post.deleteMany({ where: { id: { in: allowed.map((p) => p.id) } } });
    revalidatePath('/', 'layout');
    return NextResponse.json({ ok: true, affected: result.count });
  }

  // 发布需要发布权限；转草稿只需编辑权限
  if (action === 'publish' && !hasPermission(session, 'post:publish')) {
    return NextResponse.json({ error: '当前角色不能直接发布 请提交审核' }, { status: 403 });
  }

  const allowedIds = allowed.map((p) => p.id);

  if (action === 'draft') {
    // 只改状态确实需要变的文章，避免「本来就是草稿」也被算进变更数
    const total = await db.post.count({ where: { id: { in: allowedIds } } });
    const result = await db.post.updateMany({
      where: { id: { in: allowedIds }, status: { not: 'DRAFT' } },
      data: { status: 'DRAFT', publishedAt: null, hasPendingChanges: false },
    });
    revalidatePath('/', 'layout');
    return NextResponse.json({ ok: true, affected: result.count, skipped: total - result.count });
  }

  // 发布：按单篇发布规则逐条处理（无标题 / 已发布 的跳过）
  let affected = 0;
  let skipped = 0;
  for (const post of allowed) {
    if (post.status === 'PUBLISHED' || !post.title.trim()) {
      skipped += 1;
      continue;
    }
    // 原发布时间在未来（原定时）或为空 → 用当前时间
    const publishedAt =
      post.publishedAt && post.publishedAt.getTime() <= Date.now() ? post.publishedAt : new Date();
    await db.post.update({
      where: { id: post.id },
      data: { status: 'PUBLISHED', publishedAt, hasPendingChanges: false },
    });
    affected += 1;
  }
  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true, affected, skipped });
}
