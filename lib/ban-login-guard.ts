// lib/ban-login-guard.ts — 封禁页登录失败锁定
// 规则：密码错误 1 次即锁定该 IP 30 分钟；累计失败 3 次直接写入 30 分钟到期的临时 IP 封禁。
// 计数放内存（与申诉页限流同一策略），封禁本身落库，到期由 findActiveIpBan 自动清理。
import 'server-only';
import { banIpAddress, isLoopbackIp } from './ban';

/** 单次失败锁定 / 封禁时长 */
const LOCK_MS = 30 * 60 * 1000;
/** 累计到该次数直接封禁 IP */
const MAX_FAILS = 3;
/** 失败计数保留时长：超过后重新计数 */
const RETENTION_MS = 24 * 60 * 60 * 1000;

interface FailState {
  count: number;
  lockUntil: number;
  at: number;
}

const g = globalThis as unknown as { __rnBanLoginGuard?: Map<string, FailState> };
const states: Map<string, FailState> = (g.__rnBanLoginGuard ??= new Map());

export interface LoginLock {
  locked: boolean;
  /** 剩余锁定分钟数（向上取整，至少 1） */
  minutes: number;
  /** 累计失败次数 */
  count: number;
}

function snapshot(state: FailState | undefined): LoginLock {
  if (!state) return { locked: false, minutes: 0, count: 0 };
  const left = state.lockUntil - Date.now();
  return { locked: left > 0, minutes: left > 0 ? Math.ceil(left / 60_000) : 0, count: state.count };
}

/** 查询当前 IP 是否处于登录锁定中 */
export function getLoginLock(ip: string): LoginLock {
  return snapshot(states.get(ip));
}

/** 记录一次登录失败：立即锁定 30 分钟，第 3 次失败同时写入 30 分钟临时 IP 封禁 */
export async function recordLoginFailure(ip: string): Promise<LoginLock & { banned: boolean }> {
  const now = Date.now();
  const previous = states.get(ip);
  const base = previous && now - previous.at < RETENTION_MS ? previous.count : 0;
  const state: FailState = { count: base + 1, lockUntil: now + LOCK_MS, at: now };
  states.set(ip, state);

  let banned = false;
  if (state.count >= MAX_FAILS) {
    // 回环地址不能写 IP 封禁，只保留内存锁定
    if (ip && !isLoopbackIp(ip)) {
      try {
        await banIpAddress({
          ip,
          reason: '申诉页登录连续失败 3 次 自动临时封禁',
          operatorId: null,
          expiresAt: new Date(now + LOCK_MS),
        });
        banned = true;
      } catch {
        /* 封禁写库失败时内存锁定依然生效 */
      }
    }
    state.count = 0;
  }
  return { ...snapshot(state), banned };
}

/** 登录成功：清空该 IP 的失败计数与锁定 */
export function clearLoginFailures(ip: string): void {
  states.delete(ip);
}
