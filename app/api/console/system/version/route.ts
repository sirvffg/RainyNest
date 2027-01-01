// app/api/console/system/version/route.ts — 版本管理器：读取版本快照
// 封印在安装完成、站内升级、重新构建后自动对齐，无需人工操作
import { NextResponse } from 'next/server';
import { requirePermission, hasPermission } from '@/lib/api-auth';
import { auth } from '@/lib/auth';
import { getVersionSnapshot } from '@/lib/version';

export const runtime = 'nodejs';

export async function GET() {
  const check = await requirePermission('settings:view');
  if (check) return check;

  const session = await auth();
  const canManage = hasPermission(session, 'settings:update');
  const snapshot = await getVersionSnapshot();

  return NextResponse.json({
    version: snapshot.version,
    buildId: snapshot.buildId,
    seal: snapshot.seal,
    canManage,
  });
}
