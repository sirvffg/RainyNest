// lib/social-oauth-store.ts — 内置社交登录的临时状态存储（单进程内存 带过期清理）
import crypto from 'node:crypto';

/** OAuth state 防登录 CSRF：发起时写入 HttpOnly Cookie 回调时与 query.state 比对 */
export const OAUTH_STATE_COOKIE = 'rn_oauth_state';
export const OAUTH_STATE_COOKIE_MAX_AGE = 600;

export function oauthStateCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: OAUTH_STATE_COOKIE_MAX_AGE,
    secure: process.env.NODE_ENV === 'production',
  };
}

export interface SocialProfile {
  id: string;
  name?: string;
  email?: string;
  image?: string;
  /** 开放平台 unionid（跨应用统一标识） */
  unionId?: string;
  phone?: string;
  gender?: string | number;
  province?: string;
  city?: string;
  country?: string;
  /** 平台返回的完整用户资料快照（原始响应字段） */
  raw?: Record<string, unknown>;
}

interface StateEntry {
  provider: string;
  returnTo: string;
  /** 绑定模式：已登录用户把第三方身份绑定到该用户 */
  bindUserId?: string;
  /** 登录页「记住账户」开关（OAuth 登录完成后决定会话有效期） */
  rememberMe: boolean;
  expiresAt: number;
}

export interface BridgeTicketEntry {
  provider: string;
  profile: SocialProfile;
  returnTo: string;
  /** 插件提供的 OAuth2 登录方式：存在时由宿主按插件登录方式解析本地账号 */
  plugin?: { slug: string; key: string };
  /** 内置 OAuth 直连登录已完成第三方校验 待完成二次验证的本地用户 ID */
  pendingUserId?: string;
  expiresAt: number;
}

interface SuiteTicketEntry {
  ticket: string;
  expiresAt: number;
}

interface SuiteTokenEntry {
  token: string;
  expiresAt: number;
}

interface Store {
  states: Map<string, StateEntry>;
  tickets: Map<string, BridgeTicketEntry>;
  suiteTickets: Map<string, SuiteTicketEntry>;
  suiteTokens: Map<string, SuiteTokenEntry>;
}

const globalStore = globalThis as unknown as { __rnSocialOAuthStore?: Store };
const store: Store = (globalStore.__rnSocialOAuthStore ??= {
  states: new Map(),
  tickets: new Map(),
  suiteTickets: new Map(),
  suiteTokens: new Map(),
});

function prune<K, V extends { expiresAt: number }>(map: Map<K, V>) {
  const now = Date.now();
  for (const [key, value] of map) {
    if (value.expiresAt <= now) map.delete(key);
  }
}

export function sanitizeReturnTo(raw?: string | null): string {
  if (raw && raw.startsWith('/') && !raw.startsWith('//')) return raw;
  return '/';
}

export function createSocialState(
  provider: string,
  returnTo: string,
  bindUserId?: string,
  rememberMe = true
): string {
  prune(store.states);
  const state = crypto.randomUUID().replace(/-/g, '');
  store.states.set(state, {
    provider,
    returnTo: sanitizeReturnTo(returnTo),
    bindUserId,
    rememberMe: rememberMe !== false,
    expiresAt: Date.now() + 10 * 60_000,
  });
  return state;
}

export function consumeSocialState(state: string): StateEntry | null {
  prune(store.states);
  const entry = store.states.get(state);
  if (!entry) return null;
  store.states.delete(state);
  return entry;
}

/** 回调成功后签发一次性桥接票据 由 social-bridge 凭据提供方换取 NextAuth 会话 */
export function createBridgeTicket(
  provider: string,
  profile: SocialProfile,
  returnTo: string,
  plugin?: { slug: string; key: string }
): string {
  prune(store.tickets);
  const ticket = crypto.randomUUID().replace(/-/g, '');
  store.tickets.set(ticket, {
    provider,
    profile,
    returnTo: sanitizeReturnTo(returnTo),
    plugin,
    // 预留二次验证输入时间（票据成功换取会话后立即销毁）
    expiresAt: Date.now() + 10 * 60_000,
  });
  return ticket;
}

/** 内置 OAuth 直连登录需要二次验证时签发一次性票据 绑定已完成第三方校验的本地账号 */
export function createUserBridgeTicket(provider: string, userId: string, returnTo: string): string {
  prune(store.tickets);
  const ticket = crypto.randomUUID().replace(/-/g, '');
  store.tickets.set(ticket, {
    provider,
    profile: { id: userId },
    returnTo: sanitizeReturnTo(returnTo),
    pendingUserId: userId,
    expiresAt: Date.now() + 10 * 60_000,
  });
  return ticket;
}

export function consumeBridgeTicket(ticket: string): BridgeTicketEntry | null {
  prune(store.tickets);
  const entry = store.tickets.get(ticket);
  if (!entry) return null;
  store.tickets.delete(ticket);
  return entry;
}

/** 查看桥接票据但不消费（用于二次验证需要多次提交同一票据） */
export function peekBridgeTicket(ticket: string): BridgeTicketEntry | null {
  prune(store.tickets);
  return store.tickets.get(ticket) ?? null;
}

/** 登录成功后销毁桥接票据 */
export function deleteBridgeTicket(ticket: string): void {
  store.tickets.delete(ticket);
}

/** 企业微信第三方应用回调推送的 suite_ticket */
export function setWecomSuiteTicket(suiteId: string, ticket: string) {
  store.suiteTickets.set(suiteId, { ticket, expiresAt: Date.now() + 12 * 3600_000 });
}

export function getWecomSuiteTicket(suiteId: string): string | null {
  prune(store.suiteTickets);
  return store.suiteTickets.get(suiteId)?.ticket ?? null;
}

export function setWecomSuiteToken(suiteId: string, token: string, expiresIn: number) {
  store.suiteTokens.set(suiteId, {
    token,
    expiresAt: Date.now() + Math.max(60, expiresIn - 300) * 1000,
  });
}

export function getWecomSuiteToken(suiteId: string): string | null {
  prune(store.suiteTokens);
  return store.suiteTokens.get(suiteId)?.token ?? null;
}
