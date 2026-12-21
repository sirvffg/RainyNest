// app/api/console/settings/test-virus-scan/route.ts — ClamAV 连通性测试（需更改设置权限）
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { pingVirusScanner } from '@/lib/upload/antivirus';

export const runtime = 'nodejs';

export async function POST() {
  const check = await requirePermission('settings:update');
  if (check) return check;

  const result = await pingVirusScanner();
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
