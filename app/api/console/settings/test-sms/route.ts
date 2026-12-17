// app/api/console/settings/test-sms/route.ts — 短信通道连通性测试（仅管理员）
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { testSmsChannel } from '@/lib/sms';

export const runtime = 'nodejs';

export async function POST() {
  const check = await requirePermission('settings:update');
  if (check) return check;

  const result = await testSmsChannel();
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
