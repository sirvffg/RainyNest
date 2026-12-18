// app/api/console/notify-logs/route.ts — 通知（邮件 / 短信）发送记录与统计
import { NextResponse, NextRequest } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import {
  ensureNotifyTemplatesReady,
  listNotifySceneLabels,
} from '@/lib/notify/templates';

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
  const channelParam = (url.get('channel') || '').toUpperCase();
  const channel = channelParam === 'MAIL' || channelParam === 'SMS' ? channelParam : undefined;

  const base = {
    ...(channel ? { channel } : {}),
    ...(scene ? { scene } : {}),
  };
  const where = {
    ...base,
    ...(status === 'SENT' || status === 'FAILED' ? { status } : {}),
  };

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  // 先确保插件已加载，插件登记的场景才会出现在标签里
  await ensureNotifyTemplatesReady();
  const sceneLabels = listNotifySceneLabels();

  const [items, total, totalAll, sent, failed, today] = await Promise.all([
    db.notifyLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.notifyLog.count({ where }),
    db.notifyLog.count({ where: base }),
    db.notifyLog.count({ where: { ...base, status: 'SENT' } }),
    db.notifyLog.count({ where: { ...base, status: 'FAILED' } }),
    db.notifyLog.count({ where: { ...base, createdAt: { gte: todayStart } } }),
  ]);

  return NextResponse.json({
    items,
    total,
    page,
    pageSize,
    stats: { total: totalAll, sent, failed, today },
    // 场景中文名（含插件登记的场景），用于记录表格展示
    sceneLabels,
  });
}
