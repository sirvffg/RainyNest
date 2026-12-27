// app/api/console/login-logs/route.ts — 后台「访问统计 → 登录记录」
// 鉴权：登录即可（与 /api/console/stats 一致，只读、不返回会话 token）
// 数据来源：访问库 LoginLog —— 所有用户、成功与失败的全量历史，永久保留
// 支持按用户名 / IP 前缀检索与分页；今日成功 / 失败计数不受检索条件影响
// 前缀匹配（不是 %x%）是为了让查询走 LoginLog 的 username / ip 索引
import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/api-auth';
import { analytics } from '@/lib/analytics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const session = await requireSession();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const sp = new URL(req.url).searchParams;
  const username = (sp.get('username') || '').trim().slice(0, 64);
  const ip = (sp.get('ip') || '').trim().slice(0, 64);
  const pageRaw = Number(sp.get('page'));
  const sizeRaw = Number(sp.get('pageSize'));
  const pageSize = Number.isFinite(sizeRaw) ? Math.min(100, Math.max(5, Math.round(sizeRaw))) : 20;
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? Math.round(pageRaw) : 1;

  const where = {
    ...(username ? { username: { startsWith: username } } : {}),
    ...(ip ? { ip: { startsWith: ip } } : {}),
  };

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  try {
    const [rows, total, todaySuccess, todayFail] = await Promise.all([
      analytics.loginLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          username: true,
          method: true,
          ip: true,
          ipLocation: true,
          userAgent: true,
          success: true,
          reason: true,
          createdAt: true,
        },
      }),
      analytics.loginLog.count({ where }),
      analytics.loginLog.count({ where: { success: true, createdAt: { gte: todayStart } } }),
      analytics.loginLog.count({ where: { success: false, createdAt: { gte: todayStart } } }),
    ]);

    return NextResponse.json({
      list: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
      total,
      page,
      pageSize,
      today: { success: todaySuccess, fail: todayFail },
    });
  } catch (err) {
    console.error('[api/console/login-logs] failed:', err);
    return NextResponse.json({ list: [], total: 0, page: 1, pageSize, today: { success: 0, fail: 0 } });
  }
}
