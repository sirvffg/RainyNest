// lib/ban-state.ts — 账号封禁状态判定（无副作用，供 auth / session / ban 复用）
// 封禁到期后自动视为未封禁：bannedAt 非空但 banExpiresAt 已过，不再拦截

export interface AccountBanFields {
  bannedAt?: Date | null;
  banExpiresAt?: Date | null;
}

/** 账号当前是否处于封禁中（已到期的临时封禁视为未封禁） */
export function isAccountBanned(user: AccountBanFields | null | undefined): boolean {
  if (!user?.bannedAt) return false;
  if (!user.banExpiresAt) return true;
  return user.banExpiresAt.getTime() > Date.now();
}

/** 临时封禁是否已经到期（用于惰性清理封禁字段） */
export function isBanExpired(user: AccountBanFields | null | undefined): boolean {
  if (!user?.bannedAt || !user.banExpiresAt) return false;
  return user.banExpiresAt.getTime() <= Date.now();
}
