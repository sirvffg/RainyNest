// app/api/console/stats/user-visits/route.ts — 后台「谁访问了什么」
// 按登录用户聚合近 30 天访问（排除机器人），匿名访客单独一组
// scope=frontend（默认，前台页面）/ console（后台、个人中心等）
// 不带 userId / anonymous 时：返回访客列表（PV / 页面数 / 最近访问 / 最常访问路径）
// 带 userId 或 anonymous=1 时：返回该访客的路径明细
import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { analytics } from '@/lib/analytics';

export const runtime = 'nodejs';

const DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** 最多返回的访客数：后台页面一次展示够用，避免超大头像列表 */
const MAX_VISITORS = 100;

interface VisitorRow {
  userId: string | null;
  pv: number;
  pathCount: number;
  lastSeen: string | null;
  topPath: string;
  topPathPv: number;
}

export async function GET(req: Request) {
  const session = await requireSession();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const url = new URL(req.url);
  const userId = url.searchParams.get('userId');
  const anonymous = url.searchParams.get('anonymous') === '1';
  // 访问范围：frontend = 前台页面，console = 后台 / 个人中心等
  const scope = url.searchParams.get('scope') === 'console' ? 'console' : 'frontend';
  // 访客清单检索：按用户名 / 昵称反查 userId（用户多时用来定位某个人）
  const q = (url.searchParams.get('q') || '').trim().slice(0, 50);
  const since = new Date(Date.now() - DAYS * DAY_MS);

  let userFilter: { userId: { in: string[] } } | Record<string, never> = {};
  if (q && !userId && !anonymous) {
    const matched = await db.user
      .findMany({
        where: { OR: [{ username: { contains: q } }, { displayName: { contains: q } }] },
        select: { id: true },
        take: 500,
      })
      .catch(() => [] as { id: string }[]);
    if (matched.length === 0) {
      return NextResponse.json({
        days: DAYS,
        scope,
        visitors: [],
        totals: { pv: 0, visitors: 0, anonymousPv: 0 },
        visitorTotal: 0,
      });
    }
    userFilter = { userId: { in: matched.map((u) => u.id) } };
  }

  // 一次按「用户 + 路径」分组，既能算每人的总量，也能直接给出某人的路径明细
  // 前台读 PageView，后台读 ConsoleView（两张表分开存，互不掺杂）
  const filter = {
    createdAt: { gte: since },
    ...(userId ? { userId } : anonymous ? { userId: null } : userFilter),
  };
  const grouped =
    scope === 'console'
      ? await analytics.consoleView.groupBy({
          by: ['userId', 'path'],
          where: filter,
          _count: { _all: true },
          _max: { createdAt: true },
        })
      : await analytics.pageView.groupBy({
          by: ['userId', 'path'],
          where: { ...filter, isBot: false },
          _count: { _all: true },
          _max: { createdAt: true },
        });
  const rows = grouped.map((r) => ({
    userId: r.userId,
    path: r.path,
    count: r._count._all,
    lastSeen: r._max.createdAt,
  }));

  // 单个访客的路径明细
  if (userId || anonymous) {
    const paths = rows
      .map((r) => ({
        path: r.path,
        count: r.count,
        lastSeen: r.lastSeen ? r.lastSeen.toISOString() : null,
      }))
      .sort((a, b) => b.count - a.count);
    return NextResponse.json({ days: DAYS, scope, paths });
  }

  // 访客清单
  const map = new Map<string, VisitorRow>();
  for (const r of rows) {
    const key = r.userId ?? '__anonymous__';
    const item = map.get(key) ?? {
      userId: r.userId,
      pv: 0,
      pathCount: 0,
      lastSeen: null,
      topPath: '',
      topPathPv: 0,
    };
    const count = r.count;
    item.pv += count;
    item.pathCount += 1;
    if (count > item.topPathPv) {
      item.topPath = r.path;
      item.topPathPv = count;
    }
    const seen = r.lastSeen;
    if (seen && (!item.lastSeen || seen.toISOString() > item.lastSeen)) {
      item.lastSeen = seen.toISOString();
    }
    map.set(key, item);
  }

  const ids = [...map.keys()].filter((k) => k !== '__anonymous__');
  const users = ids.length
    ? await db.user
        .findMany({
          where: { id: { in: ids } },
          select: { id: true, username: true, displayName: true, avatar: true },
        })
        .catch(() => [])
    : [];
  const userMap = new Map(users.map((u) => [u.id, u]));

  const visitors = [...map.values()]
    .sort((a, b) => b.pv - a.pv)
    .slice(0, MAX_VISITORS)
    .map((item) => {
      const user = item.userId ? userMap.get(item.userId) : null;
      return {
        ...item,
        username: user?.username ?? null,
        displayName: user?.displayName ?? null,
        avatar: user?.avatar ?? null,
      };
    });

  const anonymousRow = map.get('__anonymous__');
  return NextResponse.json({
    days: DAYS,
    scope,
    totals: {
      pv: [...map.values()].reduce((sum, item) => sum + item.pv, 0),
      visitors: ids.length,
      anonymousPv: anonymousRow?.pv ?? 0,
    },
    // visitorTotal 是命中的真实人数，visitors 只返回访问量最高的前 MAX_VISITORS 个
    visitorTotal: map.size,
    visitors,
  });
}
