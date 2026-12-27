// app/api/console/login-logs/route.ts — 后台「访问统计 → 登录记录」
// 鉴权：登录即可（与 /api/console/stats 一致，只读、不返回会话 token）
// 数据来自访问库 LoginLog：登录成功 / 失败（密码、验证码、通行密钥、第三方、插件等所有方式）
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

  const raw = Number(new URL(req.url).searchParams.get('limit'));
  const limit = Number.isFinite(raw) ? Math.min(50, Math.max(1, Math.round(raw))) : 20;

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  try {
    const [rows, todaySuccess, todayFail] = await Promise.all([
      analytics.loginLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: {
          id: true,
          username: true,
          method: true,
          ip: true,
          userAgent: true,
          success: true,
          reason: true,
          createdAt: true,
        },
      }),
      analytics.loginLog.count({ where: { success: true, createdAt: { gte: todayStart } } }),
      analytics.loginLog.count({ where: { success: false, createdAt: { gte: todayStart } } }),
    ]);

    return NextResponse.json({
      list: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
      today: { success: todaySuccess, fail: todayFail },
    });
  } catch (err) {
    console.error('[api/console/login-logs] failed:', err);
    return NextResponse.json({ list: [], today: { success: 0, fail: 0 } });
  }
}
