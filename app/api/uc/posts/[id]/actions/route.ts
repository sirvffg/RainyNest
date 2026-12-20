// app/api/uc/posts/[id]/actions/route.ts — 个人中心文章动作：提交审核 / 发布 / 撤回为草稿
// 每种动作都在服务端单独校验：提交审核=post:update，发布/撤回=post:publish，且只能操作自己的文章
import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { createInAppNotification, getSiteOwnerContact } from '@/lib/notify';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

const ACTIONS = ['submit', 'publish', 'unpublish'] as const;

export async function POST(req: NextRequest, { params }: Ctx) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const { id } = await params;
  const body = (await req.json().catch(() => null)) as { action?: string } | null;
  const action = body?.action as (typeof ACTIONS)[number] | undefined;
  if (!action || !ACTIONS.includes(action)) {
    return NextResponse.json({ error: '未知操作' }, { status: 400 });
  }

  const post = await db.post.findFirst({ where: { id, authorId: session.user.id } });
  if (!post) return NextResponse.json({ error: '文章不存在' }, { status: 404 });

  if (action === 'submit') {
    if (!hasPermission(session, 'post:update')) {
      return NextResponse.json({ error: '没有提交审核的权限' }, { status: 403 });
    }
    if (post.status === 'PUBLISHED') {
      return NextResponse.json({ error: '已发布文章无需提交审核' }, { status: 400 });
    }
    if (!post.title.trim()) {
      return NextResponse.json({ error: '提交审核前请填写文章标题' }, { status: 400 });
    }

    const updated = await db.post.update({
      where: { id },
      data: {
        status: 'PENDING_REVIEW',
        submittedAt: new Date(),
        reviewedAt: null,
        reviewNote: null,
        hasPendingChanges: false,
      },
    });

    if (post.status !== 'PENDING_REVIEW') {
      const owner = await getSiteOwnerContact().catch(() => null);
      if (owner?.userId) {
        await createInAppNotification({
          userId: owner.userId,
          type: 'post-review',
          title: `待审核投稿：${updated.title || '未命名文章'}`,
          content: '有新的文章投稿等待审核',
          url: `/console/posts/${updated.id}/edit`,
        });
      }
    }

    revalidatePath('/', 'layout');
    return NextResponse.json(updated);
  }

  if (!hasPermission(session, 'post:publish')) {
    return NextResponse.json({ error: '当前角色不能直接发布 请提交审核' }, { status: 403 });
  }

  if (action === 'publish') {
    if (!post.title.trim()) {
      return NextResponse.json({ error: '发布前请填写文章标题' }, { status: 400 });
    }
    const updated = await db.post.update({
      where: { id },
      data: {
        status: 'PUBLISHED',
        publishedAt: new Date(),
        reviewedAt: new Date(),
        reviewNote: null,
        hasPendingChanges: false,
      },
    });
    revalidatePath('/', 'layout');
    return NextResponse.json(updated);
  }

  // unpublish：撤回为草稿
  const updated = await db.post.update({
    where: { id },
    data: {
      status: 'DRAFT',
      publishedAt: null,
      reviewedAt: null,
      reviewNote: null,
      hasPendingChanges: false,
    },
  });
  revalidatePath('/', 'layout');
  return NextResponse.json(updated);
}
