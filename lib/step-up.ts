// lib/step-up.ts — 敏感操作二次验证（最近一次登录/重新验证密码在有效窗口内才允许）
import 'server-only';
import { NextResponse } from 'next/server';
import type { Session } from 'next-auth';
import { db } from './prisma';

/** 登录或重新验证后的有效窗口（15 分钟） */
export const STEP_UP_WINDOW_MS = 15 * 60 * 1000;

/** 当前会话是否处于“刚验证过身份”的窗口内 */
export async function hasRecentVerification(sessionToken?: string | null): Promise<boolean> {
  if (!sessionToken) return false;
  const row = await db.session.findUnique({
    where: { token: sessionToken },
    select: { createdAt: true, reauthAt: true, expiresAt: true },
  });
  if (!row || row.expiresAt.getTime() <= Date.now()) return false;
  const verifiedAt = Math.max(row.createdAt.getTime(), row.reauthAt?.getTime() ?? 0);
  return Date.now() - verifiedAt < STEP_UP_WINDOW_MS;
}

/** 更新会话的最近验证时间 */
export async function markSessionReauth(sessionToken: string): Promise<boolean> {
  if (!sessionToken) return false;
  const result = await db.session.updateMany({
    where: { token: sessionToken, expiresAt: { gt: new Date() } },
    data: { reauthAt: new Date() },
  });
  return result.count > 0;
}

/** 敏感操作统一返回：需要重新验证 */
export function reauthRequiredResponse(): Response {
  return NextResponse.json(
    { error: '为了账号安全 请重新登录或验证当前密码后再操作', code: 'REAUTH_REQUIRED' },
    { status: 403 }
  );
}

/** 供 API 路由使用：会话较旧时返回 403 响应，否则返回 null */
export async function requireStepUp(session: Session | null): Promise<Response | null> {
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  const ok = await hasRecentVerification(session.user.sessionToken);
  return ok ? null : reauthRequiredResponse();
}
