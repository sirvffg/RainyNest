// lib/ban-login-guard.ts — 封禁页登录失败锁定
// 规则：密码错误累计 5 次锁定该 IP 15 分钟；累计 10 次写入 30 分钟到期的临时 IP 封禁。
// 阈值放宽是因为申诉常发生在 NAT / 校园网 / 移动网络出口，1 次手滑就锁整栋楼会误伤大量无关访客。
// 计数放内存（与申诉页限流同一策略），封禁本身落库，到期由 findActiveIpBan 自动清理。
import 'server-only';
import { banIpAddress, isLoopbackIp } from './ban';

/** 单轮锁定 / 临时封禁时长 */
const LOCK_MS = 15 * 60 * 1000;
/** 累计到该次数锁定该 IP */
const LOCK_FAILS = 5;
/** 累计到该次数直接写临时 IP 封禁 */
const BAN_FAILS = 10;
/** IP 封禁时长 */
const IP_BAN_MS = 30 * 60 * 1000;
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

/** 记录一次登录失败：累计 5 次锁定 15 分钟，第 10 次同时写入 30 分钟临时 IP 封禁 */
export async function recordLoginFailure(ip: string): Promise<LoginLock & { banned: boolean }> {
  const now = Date.now();
  const previous = states.get(ip);
  const base = previous && now - previous.at < RETENTION_MS ? previous.count : 0;
  const count = base + 1;
  // 未到锁定阈值只累计次数，不锁
  const locked = count >= LOCK_FAILS;
  const state: FailState = { count, lockUntil: locked ? now + LOCK_MS : 0, at: now };
  states.set(ip, state);

  let banned = false;
  if (count >= BAN_FAILS) {
    // 回环地址不能写 IP 封禁，只保留内存锁定
    if (ip && !isLoopbackIp(ip)) {
      try {
        await banIpAddress({
          ip,
          reason: '申诉页登录连续失败 自动临时封禁',
          operatorId: null,
          expiresAt: new Date(now + IP_BAN_MS),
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
