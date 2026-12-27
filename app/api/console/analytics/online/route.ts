// app/api/console/analytics/online/route.ts — 实时在线访客明细（手动刷新 / 外部调用）
// 鉴权：登录即可（与 /api/console/stats 一致）；只读统计库中的路径 / IP / UA，
// 不关联任何账号身份，也不返回会话 token。仪表盘的实时刷新走 SSE，本接口作为快照与兜底。
import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/api-auth';
import { getOnlineOverview } from '@/lib/analytics/online-overview';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await requireSession();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  try {
    return NextResponse.json(await getOnlineOverview());
  } catch (err) {
    console.error('[api/console/analytics/online] failed:', err);
    return NextResponse.json({ list: [], online: 0, todayPv: 0, windowMinutes: 5 });
  }
}
