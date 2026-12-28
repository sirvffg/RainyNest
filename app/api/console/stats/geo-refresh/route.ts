// app/api/console/stats/geo-refresh/route.ts — 手动更新 IP 归属地
// 写操作（回写访问明细的 location / ipLocation），需要 tool:maintenance 权限；
// 放在工具菜单下与「清理缓存」等维护操作同级，不做匿名开放
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { refreshVisitLocations } from '@/lib/analytics/location-refresh';

export const runtime = 'nodejs';

export async function POST() {
  const check = await requirePermission('tool:maintenance');
  if (check) return check;

  try {
    const result = await refreshVisitLocations();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error('[Analytics] 手动更新归属地失败:', err);
    return NextResponse.json({ error: '更新失败' }, { status: 500 });
  }
}
