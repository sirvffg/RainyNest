// app/api/console/stats/geo-refresh/route.ts — 手动更新 IP 归属地
// 写操作（回写访问明细的 location / ipLocation），统计页内操作，需要 stats:view 权限，
// 不做匿名开放
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { refreshVisitLocations } from '@/lib/analytics/location-refresh';

export const runtime = 'nodejs';

export async function POST() {
  const check = await requirePermission('stats:view');
  if (check) return check;

  try {
    const result = await refreshVisitLocations();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error('[Analytics] 手动更新归属地失败:', err);
    return NextResponse.json({ error: '更新失败' }, { status: 500 });
  }
}
