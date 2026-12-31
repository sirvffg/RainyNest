// app/api/console/stats/visits/route.ts — 后台「所有访问记录」
// scope=frontend（PageView）/ console（ConsoleView），分页 + 全字段模糊搜索
// 搜索覆盖：路径、IP、归属地、User-Agent、来源，以及用户名 / 昵称命中的用户
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { analytics } from '@/lib/analytics';

export const runtime = 'nodejs';

interface RawVisit {
  id: string;
  path: string;
  userId: string | null;
  ip: string | null;
  location: string | null;
  userAgent: string | null;
  referer: string | null;
  /** 本次访问文档的 HTTP 状态码（浏览器上报，未知为 null） */
  status: number | null;
  isBot: boolean;
  createdAt: Date;
}

export async function GET(req: Request) {
  const check = await requirePermission('stats:view');
  if (check) return check;

  const url = new URL(req.url);
  const scope = url.searchParams.get('scope') === 'console' ? 'console' : 'frontend';
  const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize')) || 20));

  // 关键字命中的用户：按用户名 / 昵称反查，做成 userId in (...) 条件
  // 列表里用户名显示为 @admin，用户常直接复制带 @ 的形式，这里去掉前缀再匹配
  let matchedUserIds: string[] = [];
  if (q) {
    const userKeyword = (q.startsWith('@') ? q.slice(1) : q).trim();
    if (userKeyword) {
      matchedUserIds = (
        await db.user
          .findMany({
            where: {
              OR: [{ username: { contains: userKeyword } }, { displayName: { contains: userKeyword } }],
            },
            select: { id: true },
            take: 200,
          })
          .catch(() => []) as { id: string }[]
      ).map((u) => u.id);
    }
  }

  // 全字段模糊搜索（SQLite LIKE，读路径不需要索引优化）
  const where = q
    ? {
        OR: [
          { path: { contains: q } },
          { ip: { contains: q } },
          { location: { contains: q } },
          { userAgent: { contains: q } },
          { referer: { contains: q } },
          ...(matchedUserIds.length > 0 ? [{ userId: { in: matchedUserIds } }] : []),
        ],
      }
    : {};

  const select = {
    id: true,
    path: true,
    userId: true,
    ip: true,
    location: true,
    userAgent: true,
    referer: true,
    status: true,
    createdAt: true,
  } as const;

  let total = 0;
  let raw: RawVisit[] = [];
  if (scope === 'console') {
    const [count, rows] = await Promise.all([
      analytics.consoleView.count({ where }),
      analytics.consoleView.findMany({
        where,
        select,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    total = count;
    raw = rows.map((r) => ({ ...r, isBot: false }));
  } else {
    const [count, rows] = await Promise.all([
      analytics.pageView.count({ where }),
      analytics.pageView.findMany({
        where,
        select: { ...select, isBot: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    total = count;
    raw = rows;
  }

  // 补充用户展示信息
  const ids = [...new Set(raw.map((r) => r.userId).filter((id): id is string => !!id))];
  const users = ids.length
    ? await db.user
        .findMany({
          where: { id: { in: ids } },
          select: { id: true, username: true, displayName: true, avatar: true },
        })
        .catch(() => [])
    : [];
  const userMap = new Map(users.map((u) => [u.id, u]));

  const list = raw.map((r) => {
    const user = r.userId ? userMap.get(r.userId) : null;
    return {
      ...r,
      createdAt: r.createdAt.toISOString(),
      username: user?.username ?? null,
      displayName: user?.displayName ?? null,
      avatar: user?.avatar ?? null,
    };
  });

  return NextResponse.json({ scope, q, page, pageSize, total, list });
}
