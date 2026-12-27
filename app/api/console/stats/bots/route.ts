// app/api/console/stats/bots/route.ts — 机器人访问统计
// 只读前台 PageView 里 isBot = true 的明细：总量、占比、爬虫种类、抓取最多的页面
import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/api-auth';
import { analytics } from '@/lib/analytics';
import { botName } from '@/lib/analytics/ua';

export const runtime = 'nodejs';

const DAY_MS = 24 * 60 * 60 * 1000;

export async function GET(req: Request) {
  const session = await requireSession();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const url = new URL(req.url);
  const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days')) || 30));
  const since = new Date(Date.now() - days * DAY_MS);

  const botWhere = { isBot: true, createdAt: { gte: since } };

  const [botPv, humanPv, uaGroups, pathGroups, latest] = await Promise.all([
    analytics.pageView.count({ where: botWhere }),
    analytics.pageView.count({ where: { isBot: false, createdAt: { gte: since } } }),
    analytics.pageView.groupBy({
      by: ['userAgent'],
      where: botWhere,
      _count: { _all: true },
    }),
    analytics.pageView.groupBy({
      by: ['path'],
      where: botWhere,
      _count: { _all: true },
      orderBy: { _count: { path: 'desc' } },
      take: 10,
    }),
    analytics.pageView.findFirst({ where: botWhere, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ]);

  // 按爬虫名称归并（同一爬虫不同版本 UA 会分成多行）
  const speciesMap = new Map<string, { pv: number; uaCount: number }>();
  for (const row of uaGroups) {
    const name = botName(row.userAgent);
    const item = speciesMap.get(name) ?? { pv: 0, uaCount: 0 };
    item.pv += row._count._all;
    item.uaCount += 1;
    speciesMap.set(name, item);
  }
  const species = [...speciesMap.entries()]
    .map(([name, item]) => ({ name, ...item }))
    .sort((a, b) => b.pv - a.pv);

  return NextResponse.json({
    days,
    botPv,
    humanPv,
    // 机器人占全部前台 PV 的比例
    botRate: botPv + humanPv > 0 ? botPv / (botPv + humanPv) : 0,
    lastSeen: latest?.createdAt ? latest.createdAt.toISOString() : null,
    species,
    paths: pathGroups.map((row) => ({ path: row.path, pv: row._count._all })),
  });
}
