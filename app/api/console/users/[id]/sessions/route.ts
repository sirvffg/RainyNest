// app/api/console/users/[id]/sessions/route.ts — 用户登录设备查看 / 下线
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { listSessions, revokeAllSessions, revokeSession } from '@/lib/session-store';
import { lookupIp } from '@/lib/geo/ip';
import { auditRequestIp, logUserAudit } from '@/lib/user-audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

// 查看指定用户的登录设备
export async function GET(_req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('user:list');
  if (check) return check;

  const { id } = await params;
  const user = await db.user.findUnique({ where: { id }, select: { id: true } });
  if (!user) return NextResponse.json({ error: '用户不存在' }, { status: 404 });

  // 查看自己时标记当前登录设备
  const session = await auth();
  const currentToken = session?.user?.id === id ? session.user.sessionToken : undefined;

  const list = await listSessions(id, currentToken);
  // 补充登录 IP 归属地（本地 ip2region 库，进程内有缓存）
  const withLocation = await Promise.all(
    list.map(async (item) => ({
      ...item,
      location: item.ip ? (await lookupIp(item.ip)).location : null,
    }))
  );
  return NextResponse.json({ list: withLocation });
}

// 下线指定会话（不传 sessionId 则下线该用户全部设备）
// 当前登录中的设备始终保留：不能把自己从后台退出去
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('user:update');
  if (check) return check;

  const session = await auth();
  const currentToken = session?.user?.sessionToken ?? '';
  const { id } = await params;
  const isSelf = Boolean(session?.user?.id) && session?.user?.id === id;
  const body = await req.json().catch(() => null);
  const sessionId =
    (body && typeof body.sessionId === 'string' ? body.sessionId : '') ||
    req.nextUrl.searchParams.get('sessionId') ||
    '';

  if (sessionId && currentToken) {
    const self = await db.session.findFirst({
      where: { id: sessionId, token: currentToken },
      select: { id: true },
    });
    if (self) {
      return NextResponse.json({ error: '不能下线自己当前登录的设备' }, { status: 400 });
    }
  }

  const revoked = sessionId
    ? await revokeSession(id, sessionId)
    : await revokeAllSessions(id, isSelf ? currentToken : undefined);
  if (revoked > 0) {
    const target = await db.user.findUnique({ where: { id }, select: { username: true } });
    await logUserAudit({
      actorId: session?.user?.id ?? null,
      actorName: session?.user?.username ?? session?.user?.name ?? null,
      targetId: id,
      targetName: target?.username ?? null,
      action: 'revoke-session',
      detail: sessionId ? '下线单台登录设备' : `下线全部登录设备（${revoked} 台）`,
      ip: auditRequestIp(req),
    });
  }
  return NextResponse.json({ ok: true, revoked });
}
