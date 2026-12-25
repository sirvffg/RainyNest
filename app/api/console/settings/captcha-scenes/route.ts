// app/api/console/settings/captcha-scenes/route.ts — 已登记的人机验证场景（仅管理员）
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { listCaptchaScenes } from '@/lib/captcha';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const check = await requirePermission('settings:view');
  if (check) return check;
  return NextResponse.json({ scenes: await listCaptchaScenes() });
}
