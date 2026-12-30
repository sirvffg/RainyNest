// app/api/console/stats/detailed/route.ts — 详细统计（PV 趋势 / 热门文章 / 来源 / 路径排行）
// 计算逻辑在 lib/analytics/detailed-stats.ts：趋势读日聚合表，整体结果带 5 分钟缓存
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { getDetailedStats } from '@/lib/analytics/detailed-stats';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const check = await requirePermission('stats:view');
  if (check) return check;
  const days = Number(new URL(req.url).searchParams.get('days') || 30);
  return NextResponse.json(await getDetailedStats(false, days));
}
