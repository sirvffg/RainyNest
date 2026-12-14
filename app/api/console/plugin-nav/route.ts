// app/api/console/plugin-nav/route.ts — 后台侧栏插件菜单（客户端局部刷新用）
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { auth } from '@/lib/auth';
import { getPluginNavItems } from '@/lib/plugin/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const check = await requirePermission('console:access');
  if (check) return check;

  try {
    // 按当前用户权限过滤：插件页面声明的 plugin:<slug>:page 生效
    const session = await auth();
    const items = await getPluginNavItems(session?.user?.permissions ?? []);
    return NextResponse.json({ items });
  } catch {
    return NextResponse.json({ items: [] });
  }
}
