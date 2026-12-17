// app/api/console/settings/test-smtp/route.ts — 发件通道连通性测试（仅管理员）
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { testMailChannel } from '@/lib/mailer';

export const runtime = 'nodejs';

export async function POST() {
  const check = await requirePermission('settings:update');
  if (check) return check;

  const result = await testMailChannel();
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
