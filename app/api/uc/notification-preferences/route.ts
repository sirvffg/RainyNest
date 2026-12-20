// app/api/uc/notification-preferences/route.ts — 我的通知偏好（类型 × 渠道开关）
import { NextResponse, type NextRequest } from 'next/server';
import type { Session } from 'next-auth';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { hasPermission } from '@/lib/api-auth';
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_TYPE_DEFS,
  defaultNotificationPrefs,
  getNotificationPrefs,
  saveNotificationPrefs,
} from '@/lib/notify/inbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type SessionLike = Session;

/** 按用户身份裁剪可见的通知类型：站长看站长项，作者看投稿项，访客只看通用项 */
async function visibleTypeDefs(session: SessionLike) {
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { siteOwner: true },
  });
  const isOwner = !!user?.siteOwner;
  const isAuthor =
    hasPermission(session, 'post:create') || hasPermission(session, 'post:update');

  return NOTIFICATION_TYPE_DEFS.filter((type) => {
    if (type.audience.includes('all')) return true;
    if (type.audience.includes('owner') && isOwner) return true;
    if (type.audience.includes('author') && isAuthor) return true;
    return false;
  });
}

// 读取偏好：同时返回类型与渠道登记表，前端矩阵按登记表渲染
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  try {
    const prefs = await getNotificationPrefs(session.user.id);
    const types = await visibleTypeDefs(session);
    return NextResponse.json({
      types,
      channels: NOTIFICATION_CHANNELS,
      prefs,
    });
  } catch {
    return NextResponse.json({
      types: NOTIFICATION_TYPE_DEFS.filter((type) => type.audience.includes('all')),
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
  const types = await visibleTypeDefs(session);
  return NextResponse.json({ ok: true, types, prefs });
}
