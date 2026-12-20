// app/api/uc/notification-preferences/route.ts — 我的通知偏好（类型 × 渠道开关）
import { NextResponse, type NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_TYPE_DEFS,
  defaultNotificationPrefs,
  getNotificationPrefs,
  saveNotificationPrefs,
} from '@/lib/notify/inbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 读取偏好：同时返回类型与渠道登记表，前端矩阵按登记表渲染
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  try {
    const prefs = await getNotificationPrefs(session.user.id);
    return NextResponse.json({
      types: NOTIFICATION_TYPE_DEFS,
      channels: NOTIFICATION_CHANNELS,
      prefs,
    });
  } catch {
    return NextResponse.json({
      types: NOTIFICATION_TYPE_DEFS,
      channels: NOTIFICATION_CHANNELS,
      prefs: defaultNotificationPrefs(),
    });
  }
}

// 保存偏好：只接受登记表中的类型与渠道，非法值忽略
export async function PUT(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const prefs = await saveNotificationPrefs(session.user.id, body?.prefs ?? body);
  return NextResponse.json({ ok: true, prefs });
}
