// lib/session-store.ts — 登录会话（设备）记录
// 仅在登录成功时写入 Session 表；JWT 回调只写一次，避免每次请求都落库
import { randomUUID } from 'node:crypto';
import { db } from './prisma';
import { isAccountBanned } from './ban-state';

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 记住登录默认 30 天
export const NON_REMEMBER_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 未勾选记住账户：服务端 24 小时后失效

/** 将后台设置的「记住登录天数」归一化为毫秒（1~365 天 默认 30 天） */
export function rememberMeTtlMs(days?: number | null): number {
  const n = Number(days);
  const safe = Number.isFinite(n) && n > 0 ? Math.min(365, Math.max(1, Math.round(n))) : 30;
  return safe * 24 * 60 * 60 * 1000;
}

/** 根据 UA 粗略识别设备类型（仅用于展示） */
function detectDevice(userAgent?: string | null): string {
  if (!userAgent) return '未知设备';
  const ua = userAgent.toLowerCase();
  const os = ua.includes('iphone') || ua.includes('ipad')
    ? 'iOS'
    : ua.includes('android')
      ? 'Android'
      : ua.includes('windows')
        ? 'Windows'
        : ua.includes('mac os')
          ? 'macOS'
          : ua.includes('linux')
            ? 'Linux'
            : '未知系统';
  const browser = ua.includes('edg/')
    ? 'Edge'
    : ua.includes('chrome/')
      ? 'Chrome'
      : ua.includes('firefox/')
        ? 'Firefox'
        : ua.includes('safari/')
          ? 'Safari'
          : '未知浏览器';
  return `${browser} · ${os}`;
}

/** 创建登录会话，返回 token（写入 JWT，用于标记当前设备） */
export async function createSession(options: {
  userId: string;
  userAgent?: string | null;
  ip?: string | null;
  device?: string | null;
  loginMethod?: string | null;
  /** 会话有效期（毫秒）；不传使用默认 30 天 */
  ttlMs?: number;
}): Promise<{ id: string; token: string }> {
  // 顺手清理该用户已过期的会话
  await db.session
    .deleteMany({ where: { userId: options.userId, expiresAt: { lt: new Date() } } })
    .catch(() => {});

  const token = randomUUID();
  const session = await db.session.create({
    data: {
      userId: options.userId,
      token,
      userAgent: options.userAgent?.slice(0, 500) ?? null,
      ip: options.ip?.slice(0, 100) ?? null,
      device: options.device ?? detectDevice(options.userAgent),
      loginMethod: options.loginMethod?.slice(0, 40) ?? null,
      expiresAt: new Date(
        Date.now() + (options.ttlMs && options.ttlMs > 0 ? options.ttlMs : SESSION_TTL_MS)
      ),
    },
    select: { id: true, token: true },
  });
  return session;
}

/** 刷新会话最后活跃时间（节流：同一会话 60 秒内最多写一次，避免每个请求都落库） */
const TOUCH_INTERVAL_MS = 60 * 1000;
const TOUCH_CACHE_LIMIT = 2000;
const lastTouch = new Map<string, number>();

export async function touchSession(token: string): Promise<void> {
  if (!token) return;
  const now = Date.now();
  const last = lastTouch.get(token);
  if (last && now - last < TOUCH_INTERVAL_MS) return;
  if (lastTouch.size >= TOUCH_CACHE_LIMIT) lastTouch.clear();
  lastTouch.set(token, now);
  await db.session
    .updateMany({ where: { token, expiresAt: { gt: new Date() } }, data: { lastActiveAt: new Date() } })
    .catch(() => {});
}

/** 列出某用户仍然有效的登录设备（可通过 currentToken 标记当前设备，token 本身不返回） */
export async function listSessions(userId: string, currentToken?: string) {
  // 已经过期的会话直接从登录设备里删掉，避免过期记录残留
  await db.session
    .deleteMany({ where: { userId, expiresAt: { lte: new Date() } } })
    .catch(() => {});

  const rows = await db.session.findMany({
    where: { userId, expiresAt: { gt: new Date() } },
    orderBy: { lastActiveAt: 'desc' },
    select: {
      id: true,
      token: true,
      userAgent: true,
      ip: true,
      device: true,
      loginMethod: true,
      lastActiveAt: true,
      expiresAt: true,
      createdAt: true,
    },
  });
  const now = Date.now();
  return rows.map(({ token, ...rest }) => ({
    ...rest,
    // 剩余有效天数：四舍五入到天，至少显示 1 天
    remainingDays: Math.max(1, Math.round((rest.expiresAt.getTime() - now) / 86_400_000)),
    current: !!currentToken && token === currentToken,
  }));
}

/** 下线单个会话（限定归属用户，避免越权） */
export async function revokeSession(userId: string, sessionId: string): Promise<number> {
  const result = await db.session.deleteMany({ where: { id: sessionId, userId } });
  return result.count;
}

/** 下线全部会话；可保留指定 token（例如当前设备） */
export async function revokeAllSessions(userId: string, exceptToken?: string): Promise<number> {
  const result = await db.session.deleteMany({
    where: {
      userId,
      ...(exceptToken ? { token: { not: exceptToken } } : {}),
    },
  });
  return result.count;
}

/** 按 session token 下线当前会话（退出登录时调用） */
export async function revokeSessionByToken(token: string): Promise<number> {
  if (!token) return 0;
  const result = await db.session.deleteMany({ where: { token } });
  return result.count;
}

/**
 * 验证 JWT 中携带的会话是否仍然有效：
 * Session 记录存在且未过期、归属一致、用户仍为 ENABLED 且未被锁定。
 */
export async function validateActiveSession(
  sessionToken: string | null | undefined,
  userId: string | null | undefined
): Promise<boolean> {
  if (!sessionToken || !userId) return false;
  try {
    const session = await db.session.findUnique({
      where: { token: sessionToken },
      select: { userId: true, expiresAt: true },
    });
    if (!session || session.userId !== userId) return false;
    if (session.expiresAt.getTime() <= Date.now()) return false;
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { status: true, lockedUntil: true, bannedAt: true, banExpiresAt: true },
    });
    if (!user || user.status !== 'ENABLED') return false;
    // 封禁账号的旧会话立即失效（封禁时也会吊销全部会话，这里兜住未及时吊销的情况）
    // 临时封禁到期后自动放行，并顺手清掉封禁字段
    if (user.bannedAt) {
      if (isAccountBanned(user)) return false;
      await db.user
        .update({
          where: { id: userId },
          data: { bannedAt: null, banReason: null, bannedBy: null, banExpiresAt: null },
        })
        .catch(() => {});
    }
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) return false;
    // 校验通过即视为一次活跃：顺带刷新最近活跃时间（内部有 60 秒节流）
    await touchSession(sessionToken);
    return true;
  } catch {
    return false;
  }
}
