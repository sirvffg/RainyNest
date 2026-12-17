// app/api/console/mail-logs/route.ts — 邮件发送记录与统计（仅管理员）
import { NextResponse, NextRequest } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const check = await requirePermission('settings:read');
  if (check) return check;

  const url = req.nextUrl.searchParams;
  const page = Math.max(1, Number(url.get('page') || 1));
  const pageSize = Math.min(100, Math.max(10, Number(url.get('pageSize') || 20)));
  const status = url.get('status') || undefined;
  const scene = url.get('scene') || undefined;

  const where = {
    ...(status === 'SENT' || status === 'FAILED' ? { status } : {}),
    ...(scene ? { scene } : {}),
  };

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const [items, total, totalAll, sent, failed, today] = await Promise.all([
    db.mailLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.mailLog.count({ where }),
    db.mailLog.count(),
    db.mailLog.count({ where: { status: 'SENT' } }),
    db.mailLog.count({ where: { status: 'FAILED' } }),
    db.mailLog.count({ where: { createdAt: { gte: todayStart } } }),
  ]);

  return NextResponse.json({
    items,
    total,
    page,
    pageSize,
    stats: { total: totalAll, sent, failed, today },
  });
}
