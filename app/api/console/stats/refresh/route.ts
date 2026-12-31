// app/api/console/stats/refresh/route.ts — 手动更新统计数据
// 立即执行增量聚合（文章浏览量 / 路径累计 / 小时统计）、重算今天与昨天的日聚合，
// 并强制刷新详细统计缓存。写操作，需要 stats:view 权限，不做匿名开放
import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { runMinuteAggregation, runDailyAggregation } from '@/lib/analytics/aggregator';
import { getDetailedStats } from '@/lib/analytics/detailed-stats';

export const runtime = 'nodejs';

/** 允许的统计周期，与前端下拉框保持一致 */
const ALLOWED_DAYS = [7, 30, 90, 365];

/** 进程内互斥：避免连点与定时任务并发推进聚合游标 */
const g = globalThis as unknown as { __rnStatsManualRefreshing?: boolean };

export async function POST(req: NextRequest) {
  const check = await requirePermission('stats:view');
  if (check) return check;

  const body = (await req.json().catch(() => ({}))) as { days?: number };
  const days = ALLOWED_DAYS.includes(Number(body.days)) ? Number(body.days) : 30;

  if (g.__rnStatsManualRefreshing) {
    return NextResponse.json({ ok: true, skipped: true, message: '正在更新中' });
  }

  g.__rnStatsManualRefreshing = true;
  try {
    await runMinuteAggregation();
    await runDailyAggregation(new Date());
    await runDailyAggregation(new Date(Date.now() - 24 * 60 * 60 * 1000));
    // 强制重算该周期的详细统计，写入缓存供页面直接读取
    const stats = await getDetailedStats(true, days);
    const pv = (stats.pvTrend ?? []).reduce((sum, day) => sum + (day.pv || 0), 0);
    const uv = (stats.pvTrend ?? []).reduce((sum, day) => sum + (day.uv || 0), 0);
    return NextResponse.json({ ok: true, pv, uv });
  } catch (err) {
    console.error('[Analytics] 手动更新统计数据失败:', err);
    return NextResponse.json({ error: '更新失败' }, { status: 500 });
  } finally {
    g.__rnStatsManualRefreshing = false;
  }
}
