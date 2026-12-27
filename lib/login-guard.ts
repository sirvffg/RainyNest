// lib/login-guard.ts — 登录失败锁定与按标识限速
// 1) 已存在的本地账号：连续失败达到阈值后锁定一段时间（写 User.loginFailCount / lockedUntil）
// 2) 不存在的标识：按用户名/邮箱在内存中限速，避免无限撞库
import 'server-only';
import { db } from './prisma';
import { analytics } from './analytics';
import { lookupIp } from './geo/ip';

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_LOCK_MS = 15 * 60 * 1000;

/** 将后台设置的「登录失败锁定分钟数」归一化为毫秒（1~1440 分钟 默认 15 分钟） */
export function loginLockMs(minutes?: number | null): number {
  const n = Number(minutes);
  const safe = Number.isFinite(n) && n > 0 ? Math.min(1440, Math.max(1, Math.round(n))) : 15;
  return safe * 60_000;
}
const THROTTLE_WINDOW_MS = 10 * 60 * 1000;
const THROTTLE_MAX_FAILURES = 20;

interface ThrottleEntry {
  count: number;
  resetAt: number;
}

const globalStore = globalThis as unknown as {
  __rnLoginThrottle?: Map<string, ThrottleEntry>;
};
const throttleMap: Map<string, ThrottleEntry> = (globalStore.__rnLoginThrottle ??= new Map());

function throttleKey(identifier: string): string {
  return identifier.trim().toLowerCase();
}

/** 是否已被限速（尝试前调用） */
export function isLoginThrottled(identifier: string): boolean {
  const key = throttleKey(identifier);
  if (!key) return false;
  const now = Date.now();
  const entry = throttleMap.get(key);
  if (!entry) return false;
  if (entry.resetAt <= now) {
    throttleMap.delete(key);
    return false;
  }
  return entry.count >= THROTTLE_MAX_FAILURES;
}

/** 记录一次失败尝试（不存在的标识 / 通用失败计数） */
export function recordLoginThrottleFailure(identifier: string): void {
  const key = throttleKey(identifier);
  if (!key) return;
  const now = Date.now();
  const current = throttleMap.get(key);
  if (!current || current.resetAt <= now) {
    throttleMap.set(key, { count: 1, resetAt: now + THROTTLE_WINDOW_MS });
    return;
  }
  current.count += 1;
  // 防止 Map 无限增长
  if (throttleMap.size > 5000) {
    for (const [k, v] of throttleMap) {
      if (v.resetAt <= now) throttleMap.delete(k);
    }
  }
}

/** 登录成功后清理内存限速 */
export function clearLoginThrottle(identifier: string): void {
  throttleMap.delete(throttleKey(identifier));
}

/** 读取当前请求的 IP / UA（写登录日志用，失败不影响登录流程） */
async function readLoginRequestMeta(): Promise<{ ip?: string; userAgent?: string }> {
  try {
    const { headers } = await import('next/headers');
    const h = await headers();
    const ip =
      h.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      h.get('x-real-ip') ||
      h.get('cf-connecting-ip') ||
      undefined;
    return { ip, userAgent: h.get('user-agent') || undefined };
  } catch {
    return {};
  }
}

/** 记录本地用户一次登录失败；达到阈值后按 lockMs 锁定账号，并写入一条失败登录日志 */
export async function recordUserLoginFailure(
  userId: string,
  lockMs: number = LOGIN_LOCK_MS
): Promise<void> {
  try {
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { username: true, loginFailCount: true, lockedUntil: true },
    });
    if (!user) return;
    const now = Date.now();
    if (user.lockedUntil && user.lockedUntil.getTime() > now) return;
    const base = user.lockedUntil ? 0 : user.loginFailCount;
    const nextCount = base + 1;
    const locked = nextCount >= LOGIN_MAX_FAILURES;
    await db.user.update({
      where: { id: userId },
      data: {
        loginFailCount: nextCount,
        lockedUntil: locked ? new Date(now + (lockMs > 0 ? lockMs : LOGIN_LOCK_MS)) : null,
      },
    });
    const meta = await readLoginRequestMeta();
    const ipLocation = meta.ip
      ? await lookupIp(meta.ip)
          .then((geo) => (geo.internal ? '内网' : geo.location))
          .catch(() => null)
      : null;
    void analytics.loginLog
      .create({
        data: {
          userId,
          username: user.username,
          ip: meta.ip ?? null,
          ipLocation,
          userAgent: meta.userAgent ?? null,
          success: false,
          reason: locked ? 'LOCKED' : 'AUTH_FAILED',
        },
      })
      .catch(() => {});
  } catch {
    /* 失败计数写入失败不阻断登录流程 */
  }
}

/** 登录成功 / 重置密码后清空失败计数与锁定 */
export async function clearUserLoginFailures(userId: string): Promise<void> {
  try {
    await db.user.update({
      where: { id: userId },
      data: { loginFailCount: 0, lockedUntil: null },
    });
  } catch {
    /* 忽略 */
  }
}
