// app/api/uc/notification-preferences/route.ts — 我的通知偏好（类型 × 渠道开关）
import { NextResponse, type NextRequest } from 'next/server';
import type { Session } from 'next-auth';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { hasPermission } from '@/lib/api-auth';
import { getSiteSetting } from '@/lib/site';
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_TYPE_DEFS,
  availableNotificationChannels,
  defaultNotificationPrefs,
  getNotificationPrefs,
  saveNotificationPrefs,
  type NotificationTypeDef,
} from '@/lib/notify/inbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type SessionLike = Session;

interface ViewerRoles {
  /** 超级管理员：评论直接通过审核，不需要审核结果通知 */
  isSuperAdmin: boolean;
  /** 站长标识（以数据库为准，不受 JWT 快照延迟影响） */
  isOwner: boolean;
  /** 有文章创作权限 */
  canAuthorPost: boolean;
  /** 有文章或页面创作权限（文章 / 页面评论都会通知作者） */
  canAuthorContent: boolean;
  /** 可直接发布文章，无需走投稿审核 */
  canPublish: boolean;
}

/** 解析当前用户与通知相关的角色能力 */
async function resolveViewerRoles(session: SessionLike): Promise<ViewerRoles> {
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { siteOwner: true },
  });
  const canAuthorPost =
    hasPermission(session, 'post:create') ||
    hasPermission(session, 'post:edit:all') ||
    hasPermission(session, 'post:edit:own');
  const canAuthorContent =
    canAuthorPost ||
    hasPermission(session, 'page:create') ||
    hasPermission(session, 'page:edit:all') ||
    hasPermission(session, 'page:edit:own');
  return {
    isSuperAdmin: hasPermission(session, '*'),
    isOwner: !!user?.siteOwner,
    canAuthorPost,
    canAuthorContent,
    canPublish: hasPermission(session, 'post:publish'),
  };
}

function matchesAudience(type: NotificationTypeDef, roles: ViewerRoles): boolean {
  return type.audience.some((audience) => {
    switch (audience) {
      case 'all':
        return true;
      case 'non-super-admin':
        // 超级管理员评论免审，不会收到评论审核结果通知
        return !roles.isSuperAdmin;
      case 'owner':
        return roles.isOwner;
      case 'author':
        // 站长的文章评论统一由「全站新评论提醒」覆盖，不再重复展示
        return !roles.isOwner && roles.canAuthorContent;
      case 'review':
        // 站长收待审核投稿提醒；不能直接发布的作者收审核结果，可直发的角色看不到审核项
        return roles.isOwner || (roles.canAuthorPost && !roles.canPublish);
      default:
        return false;
    }
  });
}

/** 按用户身份裁剪可见的通知类型：站长看站长项，投稿作者看审核项，访客只看通用项 */
async function visibleTypeDefs(session: SessionLike) {
  const roles = await resolveViewerRoles(session);
  return NOTIFICATION_TYPE_DEFS.filter((type) => matchesAudience(type, roles));
}

// 读取偏好：同时返回类型与渠道登记表，前端矩阵按登记表渲染
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  try {
    const [prefs, types, site] = await Promise.all([
      getNotificationPrefs(session.user.id),
      visibleTypeDefs(session),
      getSiteSetting(),
    ]);
    return NextResponse.json({
      types,
      // 只返回站点后台已开启的渠道（站内消息始终可用）
      channels: availableNotificationChannels(site),
      prefs,
    });
  } catch {
    const isSuperAdmin = hasPermission(session, '*');
    return NextResponse.json({
      types: NOTIFICATION_TYPE_DEFS.filter(
        (type) =>
          type.audience.includes('all') ||
          (type.audience.includes('non-super-admin') && !isSuperAdmin)
      ),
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
