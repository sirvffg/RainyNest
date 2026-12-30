// app/api/console/guestbook/route.ts — 留言管理列表（查看全部 / 查看自己）
import { NextResponse, NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { viewScope } from '@/lib/permission/scope';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/prisma';
import { resolveIpLocation } from '@/lib/comment/location';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  const scope = viewScope(session, 'guestbook');
  if (scope === 'none') {
    return NextResponse.json({ error: '没有查看留言管理的权限' }, { status: 403 });
  }

  const sp = req.nextUrl.searchParams;
  const status = sp.get('status') || '';
  const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
  const size = Math.min(100, Math.max(1, parseInt(sp.get('size') || '20', 10) || 20));
  const where: Prisma.GuestbookEntryWhereInput = {
    ...(status && status !== 'ALL' ? { status } : {}),
    // 查看自己：只列自己账号发出的留言
    ...(scope === 'own' ? { userId: session.user.id } : {}),
  };

  const [total, list, statusGroups] = await Promise.all([
    db.guestbookEntry.count({ where }),
    db.guestbookEntry.findMany({
      where,
      orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * size,
      take: size,
    }),
    db.guestbookEntry.groupBy({ by: ['status'], where, _count: { _all: true } }),
  ]);

  const counts = statusGroups.reduce<Record<string, number>>(
    (acc, row) => {
      acc[row.status] = row._count._all;
      acc.ALL = (acc.ALL ?? 0) + row._count._all;
      return acc;
    },
    { ALL: 0 }
  );

  // 老数据可能没存 IP 属地，展示时离线补算（不写库）
  const rows = await Promise.all(
    list.map(async (entry) => ({
      ...entry,
      ipLocation: entry.ipLocation ?? (await resolveIpLocation(entry.ip)),
    }))
  );

  return NextResponse.json({ list: rows, total, counts });
}
