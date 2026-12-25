// app/api/uc/notifications/route.ts — 我的站内消息：列表 / 批量已读 / 批量删除
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { normalizeNotificationUrl } from '@/lib/notify/inbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function parsePage(value: string | null, fallback: number) {
  const n = parseInt(value || '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

// 列表：tab=unread|read，附带两类数量供标签角标使用
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const sp = req.nextUrl.searchParams;
  const tab = sp.get('tab') === 'read' ? 'read' : 'unread';
  const page = parsePage(sp.get('page'), 1);
  const size = Math.min(50, Math.max(1, parsePage(sp.get('size'), 20)));
  const where = {
    userId: session.user.id,
    ...(tab === 'unread' ? { readAt: null } : { readAt: { not: null } }),
  };

  const [total, unread, read, list] = await Promise.all([
    db.notification.count({ where }),
    db.notification.count({ where: { userId: session.user.id, readAt: null } }),
    db.notification.count({ where: { userId: session.user.id, readAt: { not: null } } }),
    db.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * size,
      take: size,
    }),
  ]);

  const normalized = list.map((item) => ({
    ...item,
    url: normalizeNotificationUrl(item.url),
  }));

  return NextResponse.json({ list: normalized, total, page, size, unread, read, tab });
}

const patchSchema = z.object({
  ids: z.array(z.string().min(1)).max(200).optional(),
  all: z.boolean().optional(),
  read: z.boolean().optional(),
});

// 批量已读 / 取消已读：ids 精确操作，all 按当前读状态整体操作
export async function PATCH(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: '参数校验失败' }, { status: 400 });
  }
  const { ids, all, read } = parsed.data;
  const nextRead = read !== false;

  if (!all && (!ids || ids.length === 0)) {
    return NextResponse.json({ error: '请选择要操作的消息' }, { status: 400 });
  }

  const result = await db.notification.updateMany({
    where: {
      userId: session.user.id,
      ...(all ? {} : { id: { in: ids } }),
      ...(nextRead ? { readAt: null } : { readAt: { not: null } }),
    },
    data: { readAt: nextRead ? new Date() : null },
  });

  return NextResponse.json({ ok: true, updated: result.count });
}

const deleteSchema = z.object({
  ids: z.array(z.string().min(1)).max(200).optional(),
  scope: z.enum(['read', 'all']).optional(),
});

// 删除消息：ids 精确删除；scope=read 清空已读；scope=all 清空全部
export async function DELETE(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const parsed = deleteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: '参数校验失败' }, { status: 400 });
  }
  const { ids, scope } = parsed.data;

  if (!ids?.length && !scope) {
    return NextResponse.json({ error: '请选择要删除的消息' }, { status: 400 });
  }

  const result = await db.notification.deleteMany({
    where: {
      userId: session.user.id,
      ...(ids?.length ? { id: { in: ids } } : {}),
      ...(scope === 'read' ? { readAt: { not: null } } : {}),
    },
  });

  return NextResponse.json({ ok: true, deleted: result.count });
}
