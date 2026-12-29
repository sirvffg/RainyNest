// lib/auth.ts — NextAuth 5 完整配置（Node Runtime）
// providers 使用 async 配置函数动态读取 SiteSetting：OAuth 配置留空则不启用
// 即使数据库在构建阶段不可用，getSiteSetting 也会回退默认值，不会让 build 崩溃

import NextAuth, { CredentialsSignin, customFetch } from 'next-auth';
import type { NextAuthConfig, User, Account, Profile } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import GitHub from 'next-auth/providers/github';
import Google from 'next-auth/providers/google';
import WeChat from 'next-auth/providers/wechat';
import bcrypt from 'bcryptjs';
import { db } from './prisma';
import { analytics } from './analytics';
import { lookupIp } from './geo/ip';
import { authConfig } from './auth.config';
import { isAccountBanned } from './ban-state';
import { getSiteSetting } from './site';
import { sendVerificationCode, verifyCode } from './verification';
import { normalizePhone } from './sms';
import { isMailChannelEnabled, isSmsChannelEnabled } from './notify/inbox';
import { verifyCaptcha, CAPTCHA_COOKIE } from './captcha';
import { authenticateLdap, getLdapIdentityKey, type LdapProfile } from './ldap';
import { parseReservedNames, USERNAME_RE } from './username';
import { verifyTotpCodeStep } from './totp';
import { verifyAuthenticationResponse } from '@simplewebauthn/server';
import type { AuthenticationResponseJSON } from '@simplewebauthn/types';
import {
  PASSKEY_CHALLENGE_COOKIE,
  consumePasskeyChallenge,
  decodePasskeyChallenge,
  parseTransports,
  resolveWebAuthnContext as resolveWebAuthnHeaders,
  type PasskeyChallengePayload,
} from './passkey';
import {
  NON_REMEMBER_SESSION_TTL_MS,
  createSession,
  rememberMeTtlMs,
  revokeSessionByToken,
  validateActiveSession,
} from './session-store';
import {
  isEmailTaken,
  isUsernameHistoryTaken,
  isUsernameTaken,
  normalizeEmail,
  resolveUserIdByEmail,
  resolveUserIdByIdentifier,
} from './user-lookup';
import {
  clearLoginThrottle,
  clearUserLoginFailures,
  isLoginThrottled,
  loginLockMs,
  recordLoginThrottleFailure,
  recordUserLoginFailure,
} from './login-guard';
import {
  buildOAuthIdentityProvider,
  listActiveOAuthProviders,
} from './oauth-providers';
import { buildSocialIdentityProvider } from './social-providers';
import {
  createUserBridgeTicket,
  deleteBridgeTicket,
  peekBridgeTicket,
  type SocialProfile,
} from './social-oauth-store';
import { serializeProfileSnapshot } from './identity-profile';
import { bootPlugins } from './plugin/engine';
import {
  buildPluginAuthIdentityProvider,
  findRegisteredPluginAuthProvider,
  getEffectivePluginAuthProvider,
  normalizePluginAuthProfile,
  parsePluginAuthId,
  type RegisteredPluginAuthProvider,
} from './plugin/auth-providers';
import { invalidateUserAvatarCache } from './avatar';
import type { PluginAuthProviderProfile } from '@rainynest/plugin-types';
import type { OAuthProvider, SiteSetting } from '@prisma/client';

// 登录失败时可返回给客户端的错误码（SignInForm 据此显示中文提示）
class LoginError extends CredentialsSignin {
  constructor(code: string) {
    super();
    this.code = code;
  }
}

// 登录成功时需要缓存在 JWT 里的用户字段
// 不在这里关联 Authenticator 验证器 仅在登录校验时按需查询 避免拖慢普通用户与会话读取
const userInclude = {
  roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
} as const;

type UserWithRoles = NonNullable<Awaited<ReturnType<typeof findUserWithRoles>>>;

/** 统一的用户查询（含角色与权限） */
async function findUserWithRoles(where: { id: string } | { username: string } | { email: string }) {
  return db.user.findUnique({ where, include: userInclude });
}

/** 按邮箱查用户（忽略大小写） */
async function findUserByEmail(email: string): Promise<UserWithRoles | null> {
  const id = await resolveUserIdByEmail(email);
  if (!id) return null;
  return db.user.findUnique({ where: { id }, include: userInclude });
}

/** 按登录标识（用户名或邮箱）查用户（忽略大小写） */
async function findUserByIdentifier(raw: string): Promise<UserWithRoles | null> {
  const id = await resolveUserIdByIdentifier(raw);
  if (!id) return null;
  return db.user.findUnique({ where: { id }, include: userInclude });
}

/** 把数据库用户转换为 NextAuth 用户对象 */
function toAuthUser(user: UserWithRoles) {
  const roleNames = user.roles.map((ur) => ur.role.name);
  const isAdmin = roleNames.includes('administrator');
  // 超级管理员直接放行后台，不受其它角色（如 viewer / link-owner）的 forbidConsole 影响
  const forbidConsole = isAdmin ? false : user.roles.some((ur) => ur.role.forbidConsole);
  const permissions = isAdmin
    ? ['*']
    : user.roles.flatMap((ur) => ur.role.permissions.map((rp) => rp.permission.name));

  return {
    id: user.id,
    username: user.username,
    name: user.displayName,
    email: user.email,
    roles: roleNames,
    permissions,
    forbidConsole,
  };
}

/** 账号可用性检查（禁用 / 锁定 / 封禁） */
function assertAccountUsable(user: UserWithRoles) {
  // 封禁优先于禁用提示：被封禁的账号走申诉页而不是「账号已被禁用」
  // 临时封禁到期后视为未封禁，不再拦截登录
  if (isAccountBanned(user)) throw new LoginError('ACCOUNT_BANNED');
  if (user.status !== 'ENABLED') throw new LoginError('ACCOUNT_DISABLED');
  if (user.lockedUntil && user.lockedUntil > new Date()) throw new LoginError('ACCOUNT_LOCKED');
}

/** 按需读取已绑定的 Authenticator 验证器（走 userId + verifiedAt 联合索引） */
function loadActiveAuthenticators(userId: string) {
  return db.authenticatorCredential.findMany({
    where: { userId, verifiedAt: { not: null }, secret: { not: null } },
    select: { id: true, secret: true, lastUsedStep: true },
  });
}

/**
 * 校验动态码是否匹配任一已绑定的 Authenticator 验证器，并原子消费时间步防止重放。
 * 同一时间步的动态码只能成功使用一次；并发请求只有一个能通过。
 */
async function matchAuthenticatorCode(
  credentials: Array<{ id: string; secret: string | null; lastUsedStep: number | null }>,
  code: string
): Promise<{ id: string } | null> {
  if (!code) return null;
  for (const credential of credentials) {
    if (!credential.secret) continue;
    const step = verifyTotpCodeStep(credential.secret, code);
    if (step === null) continue;
    if (credential.lastUsedStep !== null && step <= credential.lastUsedStep) continue;
    const updated = await db.authenticatorCredential.updateMany({
      where: {
        id: credential.id,
        OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }],
      },
      data: { lastUsedStep: step, lastUsedAt: new Date() },
    });
    return updated.count === 1 ? { id: credential.id } : null;
  }
  return null;
}

/** 给认证用户附加登录方式与记住账户标记 供登录设备记录与会话有效期使用 */
function withLoginMethod(user: UserWithRoles, loginMethod: string, rememberMe = true) {
  return { ...toAuthUser(user), loginMethod, rememberMe };
}

/** 解析登录表单提交的「记住账户」开关（未提交时默认记住） */
function parseRememberFlag(value: unknown): boolean {
  return !(value === false || value === 0 || value === '0' || value === 'false');
}

/** 第三方 OAuth 直连回调通过短时 Cookie 传递「不记住账户」标记 */
async function readNoRememberCookie(): Promise<boolean> {
  try {
    const { cookies } = await import('next/headers');
    const store = await cookies();
    return store.get('rn_no_remember')?.value === '1';
  } catch {
    return false;
  }
}

/** 读取发起 OAuth 登录前写入的回跳地址与记住账户设置 */
async function readOAuthReturnCookie(): Promise<{ redirect: string; remember: boolean }> {
  try {
    const { cookies } = await import('next/headers');
    const store = await cookies();
    const raw = store.get('rn_oauth_return')?.value || '';
    if (raw) {
      const parsed = JSON.parse(decodeURIComponent(raw)) as {
        redirect?: unknown;
        remember?: unknown;
      };
      const target = typeof parsed.redirect === 'string' ? parsed.redirect.trim() : '';
      const redirect =
        target.startsWith('/') && !target.startsWith('//') && !target.startsWith('/\\')
          ? target
          : '/';
      return { redirect, remember: parsed.remember !== false };
    }
  } catch {
    /* Cookie 解析失败按默认处理 */
  }
  return { redirect: '/', remember: !(await readNoRememberCookie()) };
}

/** 内置第三方 OAuth2 登录方式是否要求二次验证（默认开启 未登记的方式沿用全站开关） */
function builtInOAuthRequiresTwoFactor(site: SiteSetting, provider: string): boolean {
  switch (provider) {
    case 'github':
      return site.oauthGithubRequireTwoFactor !== false;
    case 'google':
      return site.oauthGoogleRequireTwoFactor !== false;
    case 'wechat':
      return site.oauthWechatRequireTwoFactor !== false;
    case 'wechat-mp':
      return site.oauthWechatMpRequireTwoFactor !== false;
    case 'wecom':
      return site.oauthWecomRequireTwoFactor !== false;
    case 'wecom-third':
      return site.oauthWecomThirdRequireTwoFactor !== false;
    case 'qq':
      return site.oauthQqRequireTwoFactor !== false;
    case 'dingtalk':
      return site.oauthDingtalkRequireTwoFactor !== false;
    case 'feishu':
      return site.oauthFeishuRequireTwoFactor !== false;
    case 'baidu':
      return site.oauthBaiduRequireTwoFactor !== false;
    case 'weibo':
      return site.oauthWeiboRequireTwoFactor !== false;
    case 'aliyun':
      return site.oauthAliyunRequireTwoFactor !== false;
    default:
      // 自定义 OAuth2 等未单独配置开关的方式 只要总开关开启就需要二次验证
      return true;
  }
}

type TwoFactorMethod = 'authenticator' | 'email' | 'sms';

/** 解析二次验证方式（未指定或非法值返回 null 由服务端自动选择） */
function parseTwoFactorMethod(value: unknown): TwoFactorMethod | null {
  const method = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return method === 'authenticator' || method === 'email' || method === 'sms' ? method : null;
}

/** 登录双重验证：密码校验通过后可使用 Authenticator 验证器或邮箱/短信验证码 */
async function assertLoginTwoFactor(
  site: SiteSetting,
  user: UserWithRoles,
  rawCode: unknown,
  rawMethod?: unknown
): Promise<'authenticator' | 'email' | 'sms' | null> {
  if (!site.loginTwoFactorEnabled) return null;
  const code = typeof rawCode === 'string' ? rawCode.trim() : '';
  const requested = parseTwoFactorMethod(rawMethod);

  const credentials = site.enableAuthenticator !== false ? await loadActiveAuthenticators(user.id) : [];
  const hasAuthenticator = credentials.length > 0;
  const hasEmail = Boolean(user.email) && isMailChannelEnabled(site);
  const hasSms = Boolean(user.phone) && isSmsChannelEnabled(site);

  // 优先使用用户选择的方式；所选方式不可用时按 验证器 > 邮箱 > 短信 回退
  let method: TwoFactorMethod | null = null;
  if (requested === 'authenticator' && hasAuthenticator) method = 'authenticator';
  else if (requested === 'email' && hasEmail) method = 'email';
  else if (requested === 'sms' && hasSms) method = 'sms';
  else if (hasAuthenticator) method = 'authenticator';
  else if (hasEmail) method = 'email';
  else if (hasSms) method = 'sms';
  // 未配置可用的验证方式时该设置不生效 避免锁死登录
  if (!method) return null;

  if (method === 'authenticator') {
    if (!code) throw new LoginError('TWO_FACTOR_AUTHENTICATOR_REQUIRED');
    const matched = await matchAuthenticatorCode(credentials, code);
    if (!matched) {
      await recordUserLoginFailure(user.id, loginLockMs(site.loginLockMinutes));
      throw new LoginError('TWO_FACTOR_INVALID');
    }
    return 'authenticator';
  }

  const channel: 'EMAIL' | 'PHONE' = method === 'email' ? 'EMAIL' : 'PHONE';
  const target = method === 'email' ? user.email! : user.phone!;
  if (!code) {
    try {
      await sendVerificationCode({ target, channel, purpose: 'LOGIN' });
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      // 60 秒内重复触发仍视为已发送 让用户输入已收到的验证码
      if (!message.includes('频繁')) throw new LoginError('TWO_FACTOR_SEND_FAILED');
    }
    throw new LoginError(method === 'sms' ? 'TWO_FACTOR_SMS_REQUIRED' : 'TWO_FACTOR_REQUIRED');
  }

  const ok = await verifyCode({ target, channel, purpose: 'LOGIN', code });
  if (!ok) {
    await recordUserLoginFailure(user.id, loginLockMs(site.loginLockMinutes));
    throw new LoginError('TWO_FACTOR_INVALID');
  }
  return method;
}

/** 读取通用人机验证 Cookie 中的签名 token */
async function readCaptchaCookie(): Promise<string | undefined> {
  try {
    const { cookies } = await import('next/headers');
    const store = await cookies();
    return store.get(CAPTCHA_COOKIE)?.value;
  } catch {
    return undefined;
  }
}

/** 登录场景人机验证：开启后凭据类登录方式（密码 / LDAP / 验证码 / 验证器 / 插件表单）必须先通过验证 */
async function assertLoginCaptcha(credentials?: Partial<Record<string, unknown>>): Promise<void> {
  const meta = await readRequestMeta();
  const captchaError = await verifyCaptcha({
    scene: 'login',
    token: await readCaptchaCookie(),
    input: typeof credentials?.captchaCode === 'string' ? credentials.captchaCode : '',
    turnstileToken:
      typeof credentials?.captchaTurnstileToken === 'string' ? credentials.captchaTurnstileToken : '',
    ip: meta.ip,
  });
  if (captchaError) {
    throw new LoginError(captchaError === '请填写验证码' ? 'CAPTCHA_REQUIRED' : 'CAPTCHA_INVALID');
  }
}

/** 读取当前请求的 UA / IP（用于登录设备记录，失败不影响登录） */
async function readRequestMeta(): Promise<{ userAgent?: string; ip?: string }> {
  try {
    const { headers } = await import('next/headers');
    const h = await headers();
    const ip =
      h.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      h.get('x-real-ip') ||
      h.get('cf-connecting-ip') ||
      undefined;
    return { userAgent: h.get('user-agent') || undefined, ip };
  } catch {
    return {};
  }
}

/** 读取通行密钥挑战 Cookie */
async function readPasskeyChallenge(): Promise<PasskeyChallengePayload | null> {
  try {
    const { cookies } = await import('next/headers');
    const store = await cookies();
    return decodePasskeyChallenge(store.get(PASSKEY_CHALLENGE_COOKIE)?.value);
  } catch {
    return null;
  }
}

/** 清理通行密钥挑战 Cookie（尽力而为） */
async function clearPasskeyChallenge(): Promise<void> {
  try {
    const { cookies } = await import('next/headers');
    const store = await cookies();
    store.set(PASSKEY_CHALLENGE_COOKIE, '', { maxAge: 0, path: '/' });
  } catch {
    /* 清理失败不影响登录 */
  }
}

/** 读取 WebAuthn 校验所需的 Origin / RP ID */
async function readWebAuthnContext(): Promise<{ rpID: string; origin: string }> {
  try {
    const { headers } = await import('next/headers');
    const h = await headers();
    return resolveWebAuthnHeaders((name) => h.get(name));
  } catch {
    return { rpID: 'localhost', origin: 'http://localhost:3000' };
  }
}

/** 第三方返回的邮箱是否已验证（GitHub / Google 视为已验证；其余读取 raw 中的 verified 标志） */
function isThirdPartyEmailVerified(providerId: string, attrs: Record<string, unknown>): boolean {
  if (providerId === 'github' || providerId === 'google') return true;
  for (const key of ['email_verified', 'emailVerified', 'verified_email', 'verifiedEmail']) {
    const value = attrs[key];
    if (value === true || value === 1 || value === 'true' || value === '1') return true;
  }
  return false;
}

/** 自定义 OAuth2 / OIDC：优先按已绑定 Identity 查找 未绑定时按已双验证的邮箱自动绑定 */
async function resolveCustomOAuthLocalUser(
  user: User | { email?: string | null },
  account: Account,
  profile: Profile | undefined,
  provider: OAuthProvider,
): Promise<UserWithRoles | null> {
  const attrs = (profile ?? {}) as Record<string, unknown>;
  const rawProfileId = provider.userIdAttribute ? attrs[provider.userIdAttribute] : undefined;
  const identifier = (
    account.providerAccountId ||
    (typeof rawProfileId === 'string' ? rawProfileId : '') ||
    ''
  ).trim();
  if (!identifier) return null;

  const identityProvider = buildOAuthIdentityProvider(provider.slug);
  const bound = await db.identity.findUnique({
    where: { provider_identifier: { provider: identityProvider, identifier } },
    include: { user: { include: userInclude } },
  });
  const customProfileData = serializeProfileSnapshot({
    provider: { slug: provider.slug, displayName: provider.displayName },
    userinfo: attrs,
  });
  if (bound?.user) {
    void db.identity
      .update({
        where: { id: bound.id },
        data: { lastUsedAt: new Date(), profileData: customProfileData },
      })
      .catch(() => {});
    return bound.user;
  }

  const emailAttr = provider.emailAttribute || 'email';
  const rawEmail = attrs[emailAttr] ?? attrs.email ?? user?.email;
  const email = typeof rawEmail === 'string' ? normalizeEmail(rawEmail) : '';
  if (!email) return null;
  const local = await findUserByEmail(email);
  if (!local) return null;

  // 自动绑定仅允许双方邮箱均已验证 避免未验证邮箱抢占已有账号
  if (!local.emailVerified || !isThirdPartyEmailVerified(provider.slug, attrs)) return null;

  // 已绑定该提供方的其他第三方身份时不自动覆盖 需先解绑
  const existing = await db.identity.findFirst({
    where: { userId: local.id, provider: identityProvider },
    select: { id: true },
  });
  if (existing) return null;

  // 仅对可用账号落绑定 禁用 / 锁定账号交由 signIn 回调拒绝
  if (local.status === 'ENABLED' && !isAccountBanned(local) && !(local.lockedUntil && local.lockedUntil > new Date())) {
    try {
      await db.identity.create({
        data: {
          userId: local.id,
          provider: identityProvider,
          identifier,
          authUrl: provider.userInfoUrl,
          profileData: customProfileData,
          lastUsedAt: new Date(),
        },
      });
    } catch {
      // 绑定写入失败（标识冲突等）时拒绝登录 避免静默登录到未绑定账号
      return null;
    }
  }
  return local;
}

/** 内置社交登录（微信公众号 / 企业微信 / QQ / 钉钉 / 飞书 / 百度 / 微博 / 阿里云）账号绑定 */
async function resolveSocialLocalUser(
  providerId: string,
  profile: SocialProfile
): Promise<UserWithRoles | null> {
  if (!profile.id) return null;
  const identityProvider = buildSocialIdentityProvider(providerId);
  const bound = await db.identity.findUnique({
    where: { provider_identifier: { provider: identityProvider, identifier: profile.id } },
    include: { user: { include: userInclude } },
  });
  const socialProfileData = serializeProfileSnapshot({ provider: providerId, profile });
  if (bound?.user) {
    void db.identity
      .update({
        where: { id: bound.id },
        data: { lastUsedAt: new Date(), profileData: socialProfileData },
      })
      .catch(() => {});
    return bound.user;
  }
  const email = normalizeEmail(profile.email);
  if (!email) return null;
  const local = await findUserByEmail(email);
  if (!local) return null;
  // 社交渠道自动绑定同样要求双方邮箱已验证
  if (
    !local.emailVerified ||
    !isThirdPartyEmailVerified(providerId, (profile.raw ?? {}) as Record<string, unknown>)
  ) {
    return null;
  }
  const existing = await db.identity.findFirst({
    where: { userId: local.id, provider: identityProvider },
    select: { id: true },
  });
  if (existing) return null;
  if (local.status === 'ENABLED' && !isAccountBanned(local) && !(local.lockedUntil && local.lockedUntil > new Date())) {
    try {
      await db.identity.create({
        data: {
          userId: local.id,
          provider: identityProvider,
          identifier: profile.id,
          authUrl: providerId,
          profileData: socialProfileData,
          lastUsedAt: new Date(),
        },
      });
    } catch {
      return null;
    }
  }
  return local;
}

/**
 * 插件登录方式：把插件返回的归一化资料映射到本地用户。
 * 顺序：已绑定身份 → 同邮箱本地账号自动绑定 → 插件声明 autoCreate 时按注册默认角色创建账号。
 * 禁止自动创建超级管理员；同一本地账号已绑定该方式其它身份时不覆盖。
 */
async function resolvePluginLocalUser(
  provider: RegisteredPluginAuthProvider,
  profile: PluginAuthProviderProfile,
  site: SiteSetting
): Promise<UserWithRoles | null> {
  if (!profile.id) return null;
  const identityProvider = buildPluginAuthIdentityProvider(provider.pluginSlug, provider.key);
  const profileData = serializeProfileSnapshot({
    provider: provider.id,
    profile: {
      ...profile,
      pluginSlug: provider.pluginSlug,
      pluginKey: provider.key,
      pluginName: provider.pluginName,
    },
  });
  const bound = await db.identity.findUnique({
    where: { provider_identifier: { provider: identityProvider, identifier: profile.id } },
    include: { user: { include: userInclude } },
  });
  if (bound?.user) {
    void db.identity
      .update({
        where: { id: bound.id },
        data: { lastUsedAt: new Date(), profileData },
      })
      .catch(() => {});
    invalidateUserAvatarCache(bound.user.id);
    return bound.user;
  }

  const email = normalizeEmail(profile.email);
  if (email) {
    const local = await findUserByEmail(email);
    if (local) {
      // 自动绑定要求本地与插件返回邮箱均已验证 否则需先在个人中心手动绑定
      if (
        !local.emailVerified ||
        !isThirdPartyEmailVerified('plugin', (profile.raw ?? {}) as Record<string, unknown>)
      ) {
        return null;
      }
      // 本地账号已绑定该登录方式的其它身份时不自动覆盖 需先在个人中心解绑
      const existing = await db.identity.findFirst({
        where: { userId: local.id, provider: identityProvider },
        select: { id: true },
      });
      if (existing) return null;
      if (local.status === 'ENABLED' && !isAccountBanned(local) && !(local.lockedUntil && local.lockedUntil > new Date())) {
        try {
          await db.identity.create({
            data: {
              userId: local.id,
              provider: identityProvider,
              identifier: profile.id,
              authUrl: provider.id,
              profileData,
              lastUsedAt: new Date(),
            },
          });
          invalidateUserAvatarCache(local.id);
        } catch {
          return null;
        }
      }
      return local;
    }
  }

  // 未匹配到本地账号：仅插件显式声明 autoCreate 且站点允许注册时自动建号（授予注册默认角色 不允许管理员）
  if (provider.def.autoCreate !== true || !email || site.allowRegister !== true) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  const configuredRole = (site.defaultRegisterRole || 'viewer').trim();
  const roleName = configuredRole && configuredRole !== 'administrator' ? configuredRole : 'viewer';
  let role = await db.role.findUnique({ where: { name: roleName }, select: { id: true } });
  if (!role && roleName !== 'viewer') {
    role = await db.role.findUnique({ where: { name: 'viewer' }, select: { id: true } });
  }
  if (!role) return null;
  const reserved = parseReservedNames(site.reservedUsernames);
  const baseRaw = (email.split('@')[0] || profile.name || provider.key)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 24);
  const base = USERNAME_RE.test(baseRaw) ? baseRaw : `user_${provider.key}`;
  let username = base;
  let created: UserWithRoles | null = null;
  for (let attempt = 0; attempt < 8; attempt++) {
    if (reserved.has(username.toLowerCase())) {
      username = `${base}${Math.floor(Math.random() * 9000 + 1000)}`;
      continue;
    }
    // 用户名查重忽略大小写 同时检查历史用户名
    if (
      (await isUsernameTaken(username)) ||
      (await isUsernameHistoryTaken(username)) ||
      (await isEmailTaken(email))
    ) {
      username = `${base}${Math.floor(Math.random() * 9000 + 1000)}`;
      continue;
    }
    try {
      created = await db.user.create({
        data: {
          username,
          email,
          displayName: (profile.name || username).trim().slice(0, 50),
          emailVerified: new Date(),
          status: 'ENABLED',
          bio: `由 ${provider.def.title} 自动创建`,
          roles: { create: [{ roleId: role.id }] },
        },
        include: userInclude,
      });
      break;
    } catch {
      username = `${base}${Math.floor(Math.random() * 9000 + 1000)}`;
    }
  }
  if (!created) return null;
  try {
    await db.identity.create({
      data: {
        userId: created.id,
        provider: identityProvider,
        identifier: profile.id,
        authUrl: provider.id,
        profileData,
        lastUsedAt: new Date(),
      },
    });
  } catch {
    // 身份绑定失败时回滚新建账号 避免产生无法登录的孤儿账号
    await db.user.delete({ where: { id: created.id } }).catch(() => {});
    return null;
  }
  return created;
}

/** 是否为第三方 OAuth 账号（OIDC 提供方如 Google 的 account.type 为 oidc） */
function isOAuthAccount(account?: Account | null): account is Account {
  return Boolean(account && (account.type === 'oauth' || account.type === 'oidc'));
}

/** OAuth 登录：把第三方账号映射到本地用户（找不到则由 signIn 回调拒绝） */
async function resolveOAuthLocalUser(
  user: User | { email?: string | null },
  account?: Account | null,
  profile?: Profile,
): Promise<UserWithRoles | null> {
  if (!isOAuthAccount(account)) return null;

  // 自定义 OAuth2 / OIDC 提供方：slug 即 provider id
  const customProvider = await db.oAuthProvider.findUnique({ where: { slug: account.provider } });
  if (customProvider) {
    return resolveCustomOAuthLocalUser(user, account, profile, customProvider);
  }

  const rawProfileSnapshot = serializeProfileSnapshot({
    provider: account.provider,
    providerAccountId: account.providerAccountId,
    profile: profile ?? user,
  });
  if (account.provider === 'wechat') {
    const openid = (profile as { openid?: string } | undefined)?.openid;
    if (!openid) return null;
    const identity = await db.identity.findUnique({
      where: { provider_identifier: { provider: 'OAUTH2_WECHAT', identifier: openid } },
      include: { user: { include: userInclude } },
    });
    if (identity?.user) {
      void db.identity
        .update({
          where: { id: identity.id },
          data: { lastUsedAt: new Date(), profileData: rawProfileSnapshot },
        })
        .catch(() => {});
    }
    return identity?.user ?? null;
  }
  const providerKey =
    account.provider === 'github'
      ? 'OAUTH2_GITHUB'
      : account.provider === 'google'
        ? 'OAUTH2_GOOGLE'
        : '';
  const identifier = String(
    account.providerAccountId || (profile as { sub?: string } | undefined)?.sub || ''
  ).trim();

  // 标准 OAuth（GitHub / Google）：先按已绑定的第三方身份查找 未绑定时才按已验证邮箱自动绑定
  if (providerKey) {
    if (identifier) {
      const bound = await db.identity.findUnique({
        where: { provider_identifier: { provider: providerKey, identifier } },
        include: { user: { include: userInclude } },
      });
      if (bound?.user) {
        void db.identity
          .update({
            where: { id: bound.id },
            data: { lastUsedAt: new Date(), profileData: rawProfileSnapshot },
          })
          .catch(() => {});
        return bound.user;
      }
    }
    const email = normalizeEmail(user?.email);
    if (!email || !identifier) return null;
    const local = await findUserByEmail(email);
    if (!local) return null;
    if (!local.emailVerified) return null;
    // 本地账号已绑定该提供方的其它第三方身份时不自动覆盖
    const existing = await db.identity.findFirst({
      where: { userId: local.id, provider: providerKey },
      select: { id: true },
    });
    if (existing) return null;
    if (local.status === 'ENABLED' && !isAccountBanned(local) && !(local.lockedUntil && local.lockedUntil > new Date())) {
      try {
        await db.identity.create({
          data: {
            userId: local.id,
            provider: providerKey,
            identifier,
            authUrl: account.provider,
            profileData: rawProfileSnapshot,
            lastUsedAt: new Date(),
          },
        });
      } catch {
        return null;
      }
    }
    return local;
  }

  const email = normalizeEmail(user?.email);
  if (!email) return null;
  return findUserByEmail(email);
}

/** LDAP 登录成功后解析并自动绑定本地账号：优先已绑定身份 再按用户名/邮箱匹配 */
async function resolveLdapLocalUser(
  profile: LdapProfile,
  site: SiteSetting,
  loginName: string
): Promise<UserWithRoles | null> {
  const identifier = getLdapIdentityKey(profile);
  if (!identifier) return null;

  const ldapProfileData = serializeProfileSnapshot({ provider: 'LDAP', profile });
  const bound = await db.identity.findUnique({
    where: { provider_identifier: { provider: 'LDAP', identifier } },
    include: { user: { include: userInclude } },
  });
  if (bound?.user) {
    void db.identity
      .update({
        where: { id: bound.id },
        data: { lastUsedAt: new Date(), profileData: ldapProfileData },
      })
      .catch(() => {});
    return bound.user;
  }

  // 未绑定时只允许按已验证邮箱匹配普通账号 不按登录名 / uid 自动匹配 避免接管 admin 等高权限账号
  let local: UserWithRoles | null = null;
  if (profile.mail) {
    local = await findUserByEmail(profile.mail);
    if (local) {
      const isAdmin = local.roles.some((ur) => ur.role.name === 'administrator');
      if (!local.emailVerified || isAdmin || local.siteOwner) {
        return null;
      }
    }
  }

  if (!local) {
    // 未匹配到本地账号：仅在开启自动创建且站点允许注册时按 LDAP 属性创建账号并授予默认角色
    if (site.ldapAutoCreate !== true || site.allowRegister !== true) return null;
    const username = (profile.uid || loginName || '').trim();
    const email = normalizeEmail(profile.mail);
    const displayName = (profile.cn || username).trim().slice(0, 50);
    const reserved = parseReservedNames(site.reservedUsernames);
    if (
      !username ||
      !USERNAME_RE.test(username) ||
      !displayName ||
      !email ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      reserved.has(username.toLowerCase())
    ) {
      throw new LoginError('LDAP_AUTO_CREATE_FAILED');
    }
    if (
      (await isUsernameTaken(username)) ||
      (await isUsernameHistoryTaken(username)) ||
      (await isEmailTaken(email))
    ) {
      throw new LoginError('LDAP_AUTO_CREATE_FAILED');
    }
    const configuredRole = (site.ldapDefaultRole || site.defaultRegisterRole || 'viewer').trim();
    // 禁止通过 LDAP 自动创建超级管理员
    const roleName = configuredRole && configuredRole !== 'administrator' ? configuredRole : 'viewer';
    let role = await db.role.findUnique({ where: { name: roleName }, select: { id: true } });
    if (!role && roleName !== 'viewer') {
      role = await db.role.findUnique({ where: { name: 'viewer' }, select: { id: true } });
    }
    if (!role) throw new LoginError('LDAP_AUTO_CREATE_FAILED');
    let created: UserWithRoles;
    try {
      created = await db.user.create({
        data: {
          username,
          email,
          displayName,
          emailVerified: new Date(),
          status: 'ENABLED',
          bio: 'LDAP 账号',
          roles: { create: [{ roleId: role.id }] },
        },
        include: userInclude,
      });
    } catch {
      throw new LoginError('LDAP_AUTO_CREATE_FAILED');
    }
    try {
      await db.identity.create({
        data: {
          userId: created.id,
          provider: 'LDAP',
          identifier,
          authUrl: site.ldapUrl || null,
          profileData: ldapProfileData,
          lastUsedAt: new Date(),
        },
      });
    } catch {
      await db.user.delete({ where: { id: created.id } }).catch(() => {});
      throw new LoginError('LDAP_AUTO_CREATE_FAILED');
    }
    return created;
  }

  // 本地账号已绑定其他 LDAP 账号时不自动覆盖 需先在个人中心解绑
  const existing = await db.identity.findFirst({
    where: { userId: local.id, provider: 'LDAP' },
    select: { id: true },
  });
  if (existing) return null;

  try {
    await db.identity.create({
      data: {
        userId: local.id,
        provider: 'LDAP',
        identifier,
        authUrl: site.ldapUrl || null,
        profileData: ldapProfileData,
        lastUsedAt: new Date(),
      },
    });
  } catch {
    return null;
  }
  return local;
}

/** 构造自定义出站 fetch：可按渠道独立走 HTTP 代理 并可忽略 SSL 证书校验 */
function createOutboundFetch(
  proxyUrl?: string | null,
  ignoreSsl = false
): ((input: unknown, init?: unknown) => Promise<Response>) | null {
  if (!proxyUrl && !ignoreSsl) return null;
  let agentPromise: Promise<unknown> | null = null;
  return async (input, init) => {
    const undici = await import('undici');
    if (!agentPromise) {
      if (proxyUrl) {
        agentPromise = Promise.resolve(
          new undici.ProxyAgent({
            uri: proxyUrl,
            connect: ignoreSsl ? { rejectUnauthorized: false } : undefined,
          })
        );
      } else {
        agentPromise = Promise.resolve(
          new undici.Agent({ connect: { rejectUnauthorized: false } })
        );
      }
    }
    const dispatcher = await agentPromise;
    return undici.fetch(input as Parameters<typeof undici.fetch>[0], {
      ...(init as Record<string, unknown>),
      dispatcher,
    } as Parameters<typeof undici.fetch>[1]) as unknown as Promise<Response>;
  };
}

/** 解析授权附加参数：支持 key=value&key2=value2 或 JSON 对象 */
function parseAuthExtraParams(raw?: string | null): Record<string, string> {
  const result: Record<string, string> = {};
  const text = (raw ?? '').trim().replace(/^\?/, '');
  if (!text) return result;
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      for (const [key, value] of Object.entries(parsed)) {
        if (!key || key === 'state' || value == null) continue;
        result[key] = String(value);
      }
      return result;
    } catch {
      return result;
    }
  }
  new URLSearchParams(text).forEach((value, key) => {
    if (key && key !== 'state') result[key] = value;
  });
  return result;
}

/** 构造动态 providers（OAuth 凭据留空即不启用） */
function buildProviders(
  site: SiteSetting,
  customProviders: OAuthProvider[] = []
): NextAuthConfig['providers'] {
  const providers: NextAuthConfig['providers'] = [
    // 用户名 / 邮箱 + 密码登录
    Credentials({
      credentials: {
        username: {},
        password: {},
        twoFactorCode: {},
        twoFactorMethod: {},
        captchaCode: {},
        captchaTurnstileToken: {},
        loginMethod: {},
        remember: {},
      },
      authorize: async (credentials) => {
        const username = typeof credentials?.username === 'string' ? credentials.username.trim() : '';
        const password = typeof credentials?.password === 'string' ? credentials.password : '';
        if (!username || !password) return null;

        // 登录场景人机验证：开启后密码校验前必须先通过验证
        await assertLoginCaptcha(credentials);
        // 登录失败限速：同一标识短时间多次失败后直接拒绝 防止撞库
        if (isLoginThrottled(username)) throw new LoginError('TOO_MANY_ATTEMPTS');

        const ldapEnabled = site.enableLdap === true;

        // LDAP 认证成功后的统一收尾（账号可用性 + 登录双重验证 + 清理失败计数）
        const finishLdapLogin = async (ldapProfile: LdapProfile) => {
          const local = await resolveLdapLocalUser(ldapProfile, site, username);
          if (!local) throw new LoginError('LDAP_NOT_REGISTERED');
          assertAccountUsable(local);
          let second: 'authenticator' | 'email' | 'sms' | null = null;
          try {
            second = await assertLoginTwoFactor(
              site,
              local,
              credentials?.twoFactorCode,
              credentials?.twoFactorMethod
            );
          } catch (err) {
            recordLoginThrottleFailure(username);
            throw err;
          }
          await clearUserLoginFailures(local.id);
          clearLoginThrottle(username);
          void db.user.update({ where: { id: local.id }, data: { lastLoginAt: new Date() } }).catch(() => {});
          return withLoginMethod(
            local,
            second ? `ldap+${second}` : 'ldap',
            parseRememberFlag(credentials?.remember)
          );
        };

        // 尝试 LDAP 目录认证（失败返回 null 由调用方返回通用失败）
        const tryLdapLogin = async () => {
          if (!ldapEnabled) return null;
          let ldapProfile: LdapProfile;
          try {
            ldapProfile = await authenticateLdap(username, password);
          } catch {
            return null;
          }
          return finishLdapLogin(ldapProfile);
        };

        // 登录页 LDAP 图标入口：强制走 LDAP 目录认证，不回退本地密码
        if (credentials?.loginMethod === 'ldap') {
          if (!ldapEnabled) return null;
          const result = await tryLdapLogin();
          if (!result) {
            recordLoginThrottleFailure(username);
            return null;
          }
          return result;
        }

        const user = await findUserByIdentifier(username);

        // 本地无账号时尝试 LDAP（支持已绑定身份与自动绑定）
        if (!user) {
          const result = await tryLdapLogin();
          if (result) return result;
          recordLoginThrottleFailure(username);
          return null;
        }

        // 先校验密码再判断账号状态 避免未通过密码验证就泄露禁用 / 锁定状态
        const hasPassword = Boolean(user.passwordHash);
        const valid = hasPassword ? await bcrypt.compare(password, user.passwordHash as string) : false;
        if (!valid) {
          if (hasPassword) {
            await recordUserLoginFailure(user.id, loginLockMs(site.loginLockMinutes));
          }
          recordLoginThrottleFailure(username);
          const result = await tryLdapLogin();
          if (result) return result;
          return null;
        }

        assertAccountUsable(user);
        let second: 'authenticator' | 'email' | 'sms' | null = null;
        try {
          second = await assertLoginTwoFactor(
            site,
            user,
            credentials?.twoFactorCode,
            credentials?.twoFactorMethod
          );
        } catch (err) {
          recordLoginThrottleFailure(username);
          throw err;
        }
        await clearUserLoginFailures(user.id);
        clearLoginThrottle(username);

        // 记录最后登录时间（fire-and-forget，失败不影响登录）
        void db.user
          .update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
          .catch(() => {});

        return withLoginMethod(
          user,
          second ? `password+${second}` : 'password',
          parseRememberFlag(credentials?.remember)
        );
      },
    }),

    // 通行密钥（WebAuthn / Passkey）登录：浏览器完成断言后用凭证公钥验签
    Credentials({
      id: 'passkey',
      name: '通行密钥',
      credentials: { response: {}, remember: {} },
      authorize: async (credentials) => {
        const raw = typeof credentials?.response === 'string' ? credentials.response : '';
        if (!raw) return null;
        const site = await getSiteSetting();
        if (site.enablePasskey !== true) throw new LoginError('PASSKEY_DISABLED');
        // 通行密钥已完成 WebAuthn 签名与用户验证 不再要求人机验证
        let assertion: AuthenticationResponseJSON;
        try {
          const parsed = JSON.parse(raw) as AuthenticationResponseJSON;
          if (
            !parsed ||
            typeof parsed.id !== 'string' ||
            typeof parsed.response?.clientDataJSON !== 'string' ||
            typeof parsed.response?.authenticatorData !== 'string' ||
            typeof parsed.response?.signature !== 'string'
          ) {
            throw new Error('invalid assertion');
          }
          assertion = parsed;
        } catch {
          throw new LoginError('PASSKEY_INVALID');
        }

        const challenge = await readPasskeyChallenge();
        if (!challenge || challenge.type !== 'authentication') {
          throw new LoginError('PASSKEY_CHALLENGE_EXPIRED');
        }
        if (!consumePasskeyChallenge(challenge.challenge)) {
          throw new LoginError('PASSKEY_CHALLENGE_EXPIRED');
        }

        const record = await db.passkeyCredential.findUnique({
          where: { credentialId: assertion.id },
          include: { user: { include: userInclude } },
        });
        if (!record?.user) throw new LoginError('PASSKEY_NOT_FOUND');

        const ctx = await readWebAuthnContext();
        let verified = false;
        let newCounter = record.counter;
        try {
          const result = await verifyAuthenticationResponse({
            response: assertion,
            expectedChallenge: challenge.challenge,
            expectedOrigin: ctx.origin,
            expectedRPID: ctx.rpID,
            authenticator: {
              credentialID: Buffer.from(record.credentialId, 'base64url'),
              credentialPublicKey: new Uint8Array(record.publicKey),
              counter: record.counter,
              transports: parseTransports(record.transports),
            },
            requireUserVerification: true,
          });
          verified = result.verified;
          if (result.verified && result.authenticationInfo) {
            newCounter = result.authenticationInfo.newCounter;
          }
        } catch {
          verified = false;
        }
        if (!verified) throw new LoginError('PASSKEY_INVALID');

        const user = record.user;
        assertAccountUsable(user);
        await clearPasskeyChallenge();

        void db.passkeyCredential
          .update({ where: { id: record.id }, data: { counter: newCounter, lastUsedAt: new Date() } })
          .catch(() => {});
        void db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }).catch(() => {});

        return withLoginMethod(user, 'passkey', parseRememberFlag(credentials?.remember));
      },
    }),

    // Authenticator 验证器（TOTP）登录：用户名或邮箱 + 6 位动态验证码
    Credentials({
      id: 'authenticator',
      name: 'Authenticator 登录',
      credentials: { username: {}, code: {}, captchaCode: {}, captchaTurnstileToken: {}, remember: {} },
      authorize: async (credentials) => {
        const identifier = typeof credentials?.username === 'string' ? credentials.username.trim() : '';
        const code = typeof credentials?.code === 'string' ? credentials.code.trim() : '';
        if (!identifier || !code) return null;
        const site = await getSiteSetting();
        if (site.enableAuthenticator !== true) throw new LoginError('AUTHENTICATOR_DISABLED');
        await assertLoginCaptcha(credentials);
        const throttleKey = `authenticator:${identifier}`;
        if (isLoginThrottled(throttleKey)) throw new LoginError('TOO_MANY_ATTEMPTS');

        const user = await findUserByIdentifier(identifier);
        if (!user) {
          recordLoginThrottleFailure(throttleKey);
          throw new LoginError('AUTHENTICATOR_INVALID');
        }
        const list = await loadActiveAuthenticators(user.id);
        const matched = await matchAuthenticatorCode(list, code);
        if (!matched) {
          await recordUserLoginFailure(user.id, loginLockMs(site.loginLockMinutes));
          recordLoginThrottleFailure(throttleKey);
          throw new LoginError('AUTHENTICATOR_INVALID');
        }
        assertAccountUsable(user);
        await clearUserLoginFailures(user.id);
        clearLoginThrottle(throttleKey);

        void db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }).catch(() => {});
        return withLoginMethod(user, 'authenticator', parseRememberFlag(credentials?.remember));
      },
    }),

    // 邮箱验证码登录（仅登录已存在的用户）
    Credentials({
      id: 'email-code',
      name: '邮箱验证码',
      credentials: { email: {}, code: {}, captchaCode: {}, captchaTurnstileToken: {}, remember: {} },
      authorize: async (credentials) => {
        const email = normalizeEmail(typeof credentials?.email === 'string' ? credentials.email : '');
        const code = typeof credentials?.code === 'string' ? credentials.code.trim() : '';
        if (!email || !code) return null;
        // 身份认证页开关关闭或邮件通道不可用时禁用该登录方式
        const currentSite = await getSiteSetting();
        if (!isMailChannelEnabled(currentSite) || currentSite.enableEmailCode === false) return null;
        const throttleKey = `email-code:${email}`;
        if (isLoginThrottled(throttleKey)) throw new LoginError('TOO_MANY_ATTEMPTS');
        await assertLoginCaptcha(credentials);

        const user = await findUserByEmail(email);
        // 先核验验证码再判断账号状态 避免未持有邮箱就泄露账号是否存在 / 被禁用
        const ok = await verifyCode({ target: email, channel: 'EMAIL', purpose: 'LOGIN', code });
        if (!ok) {
          if (user) {
            await recordUserLoginFailure(user.id, loginLockMs(currentSite.loginLockMinutes));
          }
          recordLoginThrottleFailure(throttleKey);
          throw new LoginError('CODE_INVALID');
        }
        if (!user) {
          recordLoginThrottleFailure(throttleKey);
          return null;
        }
        assertAccountUsable(user);
        await clearUserLoginFailures(user.id);
        clearLoginThrottle(throttleKey);

        void db.user
          .update({
            where: { id: user.id },
            data: { lastLoginAt: new Date(), ...(user.emailVerified ? {} : { emailVerified: new Date() }) },
          })
          .catch(() => {});

        return withLoginMethod(user, 'email-code', parseRememberFlag(credentials?.remember));
      },
    }),

    // 短信验证码登录（仅登录已存在且已绑定手机号的用户）
    Credentials({
      id: 'sms-code',
      name: '短信验证码',
      credentials: { phone: {}, code: {}, captchaCode: {}, captchaTurnstileToken: {}, remember: {} },
      authorize: async (credentials) => {
        // 站点未开启短信通道或身份认证页关闭短信登录时禁用该登录方式
        if (!isSmsChannelEnabled(site) || site.enableSmsCode === false) return null;
        const rawPhone = typeof credentials?.phone === 'string' ? credentials.phone.trim() : '';
        const phone = normalizePhone(rawPhone);
        const code = typeof credentials?.code === 'string' ? credentials.code.trim() : '';
        if (!phone || !code) return null;
        const throttleKey = `sms-code:${phone}`;
        if (isLoginThrottled(throttleKey)) throw new LoginError('TOO_MANY_ATTEMPTS');
        await assertLoginCaptcha(credentials);

        const user = await db.user.findFirst({
          where: { phone },
          include: userInclude,
        });
        // 先核验验证码再判断账号状态 避免泄露手机号是否已注册 / 账号状态
        const ok = await verifyCode({ target: phone, channel: 'PHONE', purpose: 'LOGIN', code });
        if (!ok) {
          if (user) {
            await recordUserLoginFailure(user.id, loginLockMs(site.loginLockMinutes));
          }
          recordLoginThrottleFailure(throttleKey);
          throw new LoginError('CODE_INVALID');
        }
        if (!user) {
          recordLoginThrottleFailure(throttleKey);
          return null;
        }
        assertAccountUsable(user);
        await clearUserLoginFailures(user.id);
        clearLoginThrottle(throttleKey);

        void db.user
          .update({
            where: { id: user.id },
            data: { lastLoginAt: new Date(), ...(user.phoneVerified ? {} : { phoneVerified: new Date() }) },
          })
          .catch(() => {});

        return withLoginMethod(user, 'sms-code', parseRememberFlag(credentials?.remember));
      },
    }),
  ];

  // 插件提供的表单登录方式：宿主渲染表单 校验由插件 verify 回调完成 会话与策略由宿主统一处理
  providers.push(
    Credentials({
      id: 'plugin-login',
      name: '插件登录',
      credentials: {
        providerKey: {},
        fields: {},
        twoFactorCode: {},
        twoFactorMethod: {},
        captchaCode: {},
        captchaTurnstileToken: {},
        remember: {},
      },
      authorize: async (credentials) => {
        const providerKey = typeof credentials?.providerKey === 'string' ? credentials.providerKey : '';
        const parsed = parsePluginAuthId(providerKey);
        if (!parsed) return null;
        await bootPlugins();
        const provider = await getEffectivePluginAuthProvider(parsed.slug, parsed.key);
        if (!provider || provider.group !== 'form' || !provider.enabled || !provider.ready) return null;
        const throttleKey = `plugin-login:${provider.id}`;
        if (isLoginThrottled(throttleKey)) throw new LoginError('TOO_MANY_ATTEMPTS');
        await assertLoginCaptcha(credentials);

        let fields: Record<string, string> = {};
        try {
          const raw = JSON.parse(String(credentials?.fields ?? '{}'));
          if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
            for (const field of provider.loginFields) {
              const value = (raw as Record<string, unknown>)[field.key];
              if (typeof value === 'string') fields[field.key] = value;
            }
          }
        } catch {
          return null;
        }
        for (const field of provider.loginFields) {
          if (field.required !== false && !String(fields[field.key] ?? '').trim()) {
            throw new LoginError('PLUGIN_FIELDS_REQUIRED');
          }
        }
        let rawProfile: PluginAuthProviderProfile | null = null;
        try {
          rawProfile = await provider.def.verify!({
            fields,
            config: provider.config,
            action: 'login',
          });
        } catch (err) {
          console.warn(`[PluginAuth] ${provider.id} 登录校验异常：`, err);
        }
        const profile = normalizePluginAuthProfile(rawProfile);
        if (!profile) {
          recordLoginThrottleFailure(throttleKey);
          throw new LoginError('PLUGIN_AUTH_FAILED');
        }
        const local = await resolvePluginLocalUser(provider, profile, site);
        if (!local) {
          recordLoginThrottleFailure(throttleKey);
          throw new LoginError('PLUGIN_NOT_BOUND');
        }
        assertAccountUsable(local);
        let second: 'authenticator' | 'email' | 'sms' | null = null;
        try {
          // 全站「登录双重验证」总开关开启时 再按该插件登录方式的独立开关决定是否二次验证
          second = await assertLoginTwoFactor(
            { ...site, loginTwoFactorEnabled: site.loginTwoFactorEnabled && provider.requireTwoFactor },
            local,
            credentials?.twoFactorCode,
            credentials?.twoFactorMethod
          );
        } catch (err) {
          recordLoginThrottleFailure(throttleKey);
          throw err;
        }
        await clearUserLoginFailures(local.id);
        clearLoginThrottle(throttleKey);
        void db.user.update({ where: { id: local.id }, data: { lastLoginAt: new Date() } }).catch(() => {});
        return withLoginMethod(
          local,
          second ? `${provider.id}+${second}` : provider.id,
          parseRememberFlag(credentials?.remember)
        );
      },
    }) as NextAuthConfig['providers'][number],
  );

  // 第三方登录桥接（内置社交 / 自定义 OAuth2 / 插件 OAuth2）：回调路由校验第三方后签发一次性票据 由此换取 NextAuth 会话
  providers.push(
    Credentials({
      id: 'social-bridge',
      name: '第三方登录',
      credentials: { ticket: {}, twoFactorCode: {}, twoFactorMethod: {}, remember: {} },
      authorize: async (credentials) => {
        const ticket = typeof credentials?.ticket === 'string' ? credentials.ticket : '';
        if (!ticket) return null;
        // 先读取票据但不消费 以便二次验证失败后可用同一票据重新提交
        const entry = peekBridgeTicket(ticket);
        if (!entry) return null;
        let twoFactorEnabled = false;
        let local: UserWithRoles | null;
        if (entry.plugin) {
          await bootPlugins();
          const effective = await getEffectivePluginAuthProvider(entry.plugin.slug, entry.plugin.key);
          const meta = effective ?? findRegisteredPluginAuthProvider(entry.plugin.slug, entry.plugin.key);
          const profile = normalizePluginAuthProfile(entry.profile);
          if (!meta || !profile) {
            deleteBridgeTicket(ticket);
            return null;
          }
          local = await resolvePluginLocalUser(meta, profile, site);
          // 总开关开启时再按插件 OAuth2 登录方式自身开关决定是否二次验证
          twoFactorEnabled = site.loginTwoFactorEnabled && (effective ? effective.requireTwoFactor : true);
        } else if (entry.pendingUserId) {
          // 内置 OAuth 直连登录已完成第三方校验 这里直接取本地账号并执行二次验证
          local = await findUserWithRoles({ id: entry.pendingUserId });
          twoFactorEnabled =
            site.loginTwoFactorEnabled && builtInOAuthRequiresTwoFactor(site, entry.provider);
        } else {
          local = await resolveSocialLocalUser(entry.provider, entry.profile);
          // 总开关开启时再按各内置社交登录方式的开关决定是否二次验证
          twoFactorEnabled =
            site.loginTwoFactorEnabled && builtInOAuthRequiresTwoFactor(site, entry.provider);
        }
        if (!local) {
          deleteBridgeTicket(ticket);
          return null;
        }
        try {
          assertAccountUsable(local);
        } catch {
          deleteBridgeTicket(ticket);
          return null;
        }
        let second: 'authenticator' | 'email' | 'sms' | null = null;
        try {
          second = await assertLoginTwoFactor(
            { ...site, loginTwoFactorEnabled: twoFactorEnabled },
            local,
            credentials?.twoFactorCode,
            credentials?.twoFactorMethod
          );
        } catch (err) {
          if (err instanceof LoginError) throw err;
          deleteBridgeTicket(ticket);
          return null;
        }
        await clearUserLoginFailures(local.id);
        deleteBridgeTicket(ticket);
        void db.user.update({ where: { id: local.id }, data: { lastLoginAt: new Date() } }).catch(() => {});
        return withLoginMethod(
          local,
          second ? `${entry.provider}+${second}` : entry.provider,
          parseRememberFlag(credentials?.remember)
        );
      },
    }) as NextAuthConfig['providers'][number],
  );

  if (site.oauthGithubId && site.oauthGithubSecret && site.enableOAuthGithub !== false) {
    providers.push(
      GitHub({
        clientId: site.oauthGithubId,
        clientSecret: site.oauthGithubSecret,
      }),
    );
  }
  if (site.oauthGoogleId && site.oauthGoogleSecret && site.enableOAuthGoogle !== false) {
    providers.push(
      Google({
        clientId: site.oauthGoogleId,
        clientSecret: site.oauthGoogleSecret,
      }),
    );
  }
  if (site.oauthWechatId && site.oauthWechatSecret && site.enableOAuthWechat !== false) {
    providers.push(
      WeChat({
        clientId: site.oauthWechatId,
        clientSecret: site.oauthWechatSecret,
        platformType: 'WebsiteApp',
      }),
    );
  }
  // 自定义 OAuth2 / OIDC 提供方（支持多套 每套可单独配置属性映射 用户信息认证方式与代理）
  for (const cp of customProviders) {
    const scopeRaw = (cp.scopes || 'openid profile email').trim();
    const separator = cp.scopeSeparator?.trim() ? cp.scopeSeparator : ' ';
    const scopeParam = separator !== ' ' ? scopeRaw.split(/\s+/).join(separator) : scopeRaw;
    const method =
      cp.userInfoMethod === 'query' || cp.userInfoMethod === 'form' ? cp.userInfoMethod : 'header';
    const proxyFetch = createOutboundFetch(cp.proxyUrl?.trim() || null, cp.ignoreSsl === true);
    const doFetch = proxyFetch
      ? proxyFetch
      : (input: unknown, init?: unknown) => fetch(input as RequestInfo, init as RequestInit);
    const extraParams = parseAuthExtraParams(cp.extraAuthParams);

    const customProviderConfig: Record<string | symbol, unknown> = {
      id: cp.slug,
      name: cp.displayName,
      type: 'oauth',
      clientId: cp.clientId,
      clientSecret: cp.clientSecret,
      authorization: {
        url: cp.authorizationUrl,
        params: { ...extraParams, scope: scopeParam },
      },
      token: cp.tokenUrl,
      userinfo: {
        url: cp.userInfoUrl,
        async request({ tokens }: { tokens: { access_token?: string | null } }) {
          const accessToken = tokens.access_token || '';
          let res: Response;
          if (method === 'query') {
            const target = new URL(cp.userInfoUrl);
            target.searchParams.set('access_token', accessToken);
            res = await doFetch(target.toString(), { headers: { Accept: 'application/json' } });
          } else if (method === 'form') {
            res = await doFetch(cp.userInfoUrl, {
              method: 'POST',
              headers: {
                Accept: 'application/json',
                'Content-Type': 'application/x-www-form-urlencoded',
              },
              body: `access_token=${encodeURIComponent(accessToken)}`,
            });
          } else {
            res = await doFetch(cp.userInfoUrl, {
              headers: {
                Authorization: `Bearer ${accessToken}`,
                Accept: 'application/json',
              },
            });
          }
          if (!res.ok) throw new Error('OAuth2 用户信息获取失败');
          return res.json();
        },
      },
      checks: ['state'] as ('state' | 'pkce' | 'none')[],
      profile(profile: Record<string, unknown>) {
        const read = (key?: string | null) => {
          if (!key) return undefined;
          const value = profile[key];
          return typeof value === 'string' && value.trim() ? value : undefined;
        };
        const rawId =
          read(cp.userIdAttribute) ??
          profile.sub ??
          profile.id ??
          profile.user_id ??
          read(cp.emailAttribute || 'email');
        const id = rawId != null ? String(rawId) : '';
        if (!id) throw new Error('OAuth2 用户信息缺少唯一标识');
        const email =
          read(cp.emailAttribute || 'email') ??
          (typeof profile.email === 'string' ? profile.email : undefined);
        const name =
          read(cp.nameAttribute || 'name') ??
          (typeof profile.preferred_username === 'string' && profile.preferred_username
            ? profile.preferred_username
            : typeof profile.login === 'string' && profile.login
              ? profile.login
              : email || id);
        const image =
          read(cp.avatarAttribute || 'picture') ??
          (typeof profile.avatar_url === 'string' ? profile.avatar_url : undefined);
        return { id, name, email, image };
      },
    };
    if (proxyFetch) customProviderConfig[customFetch] = proxyFetch;
    providers.push(customProviderConfig as unknown as NextAuthConfig['providers'][number]);
  }

  return providers;
}

const nextAuth = NextAuth(async () => {
  const site = await getSiteSetting();
  const customProviders = await listActiveOAuthProviders();

  // 记住登录天数：同时决定 JWT Cookie 的最大有效期（未勾选记住时由登录响应去掉持久化属性）
  const rememberDaysRaw = Number(site.rememberMeDays ?? 30);
  const rememberDays =
    Number.isFinite(rememberDaysRaw) && rememberDaysRaw > 0
      ? Math.min(365, Math.max(1, Math.round(rememberDaysRaw)))
      : 30;

  return {
    ...authConfig,
    session: {
      ...authConfig.session,
      strategy: 'jwt' as const,
      maxAge: rememberDays * 24 * 60 * 60,
    },
    providers: buildProviders(site, customProviders),
    // 登录失败属于正常的凭证校验结果 降级为简短提示并输出原因码 避免刷红色异常堆栈
    logger: {
      error(error) {
        if (
          error instanceof CredentialsSignin ||
          (error as { name?: string } | null)?.name === 'CredentialsSignin'
        ) {
          const code = (error as { code?: string }).code || 'credentials';
          console.warn(`[auth] 登录失败 (${code})`);
          return;
        }
        console.error('[auth]', error);
      },
      warn(code) {
        console.warn('[auth]', code);
      },
      debug() {
        /* 保持安静 */
      },
    },
    callbacks: {
      ...authConfig.callbacks,

      // OAuth 登录时只允许已存在且启用的本地账号；开启二次验证时转入统一桥接二次验证
      signIn: async ({ user, account, profile }) => {
        if (!isOAuthAccount(account)) return true;
        try {
          const local = await resolveOAuthLocalUser(user, account, profile);
          if (!local || local.status !== 'ENABLED' || isAccountBanned(local) || (local.lockedUntil && local.lockedUntil > new Date())) {
            return false;
          }
          if (site.loginTwoFactorEnabled && builtInOAuthRequiresTwoFactor(site, account.provider)) {
            const ret = await readOAuthReturnCookie();
            const ticket = createUserBridgeTicket(account.provider, local.id, ret.redirect);
            return `/signin/social-bridge?ticket=${encodeURIComponent(ticket)}&callbackUrl=${encodeURIComponent(
              ret.redirect
            )}&remember=${ret.remember ? '1' : '0'}`;
          }
          return true;
        } catch {
          return false;
        }
      },

      jwt: async ({ token, user, account, profile }) => {
        if (user) {
          // 登录成功：写入角色 / 权限，并创建一条登录设备记录
          type TokenUser = {
            id: string;
            username?: string;
            name?: string | null;
            email?: string | null;
            roles?: string[];
            permissions?: string[];
            forbidConsole?: boolean;
          };
          let authUser: TokenUser | null = null;
          let localUser: UserWithRoles | null = null;

          if (isOAuthAccount(account)) {
            try {
              localUser = await resolveOAuthLocalUser(user, account, profile);
            } catch {
              localUser = null;
            }
            if (localUser) authUser = toAuthUser(localUser);
          }

          if (!authUser) {
            authUser = {
              id: user.id ?? token.sub ?? '',
              username: user.username,
              name: user.name ?? null,
              email: user.email ?? null,
              roles: user.roles,
              permissions: user.permissions,
              forbidConsole: user.forbidConsole,
            };
          }

          token.sub = authUser.id;
          token.username = authUser.username;
          token.roles = authUser.roles;
          token.permissions = authUser.permissions;
          token.forbidConsole = authUser.forbidConsole;
          token.permSyncedAt = Date.now();

          const loginMethod =
            typeof (user as { loginMethod?: unknown }).loginMethod === 'string'
              ? (user as { loginMethod: string }).loginMethod
              : account?.provider;

          // 是否记住账户：凭据登录读取表单开关；OAuth 直连回调读取短时 Cookie
          const rawRemember = (user as { rememberMe?: unknown }).rememberMe;
          const rememberMe =
            rawRemember === undefined
              ? isOAuthAccount(account)
                ? !(await readNoRememberCookie())
                : true
              : parseRememberFlag(rawRemember);
          token.rememberMe = rememberMe;
          const ttlMs = rememberMe ? rememberMeTtlMs(site.rememberMeDays) : NON_REMEMBER_SESSION_TTL_MS;

          // ⭐ 仅登录时写一次 Session 表，后续请求不再写库
          const meta = await readRequestMeta();
          let loginIp: string | null = null;
          let sessionToken: string | null = null;
          try {
            loginIp = meta.ip ?? null;
            const created = await createSession({
              userId: authUser.id,
              userAgent: meta.userAgent,
              ip: meta.ip,
              loginMethod,
              ttlMs,
            });
            sessionToken = created.token;
            token.sessionToken = created.token;
          } catch {
            /* 会话记录失败不影响登录 */
          }
          // 登录记录统一在这里写，IP 归属地只解析一次
          const loginLocation = meta.ip
            ? await lookupIp(meta.ip)
                .then((geo) => (geo.internal ? '内网' : geo.location))
                .catch(() => null)
            : null;
          // ① 访问库：所有用户的所有登录记录，永久保留（后台统计按用户名 / IP 检索）
          void analytics.loginLog
            .create({
              data: {
                userId: authUser.id,
                username: authUser.username ?? '',
                method: loginMethod ?? null,
                ip: meta.ip ?? null,
                ipLocation: loginLocation,
                userAgent: meta.userAgent ?? null,
                sessionToken,
                success: true,
              },
            })
            .catch(() => {});
          // ② 主库：只记当前会话仍有效的登录，供个人中心查看（下线 / 过期后由定时任务清理）
          if (sessionToken) {
            void db.loginLog
              .create({
                data: {
                  userId: authUser.id,
                  username: authUser.username ?? '',
                  method: loginMethod ?? null,
                  ip: meta.ip ?? null,
                  ipLocation: loginLocation,
                  userAgent: meta.userAgent ?? null,
                  sessionToken,
                  success: true,
                },
              })
              .catch(() => {});
          }
          // 最后登录时间与 IP 统一在这里落库（所有登录方式都会经过这里）
          void db.user
            .update({
              where: { id: authUser.id },
              data: { lastLoginAt: new Date(), ...(loginIp ? { lastLoginIp: loginIp } : {}) },
            })
            .catch(() => {});
          // 登录成功清空失败计数与限速
          await clearUserLoginFailures(authUser.id);
        } else if (token.sub) {
          // 权限快照自愈：非登录请求每 60s 从 DB 刷新一次角色/权限（角色变更无需重新登录）
          // Edge middleware（/console 页面网关）仍用快照判定；API 路由的 requirePermission 走这里刷新
          const PERM_REFRESH_TTL = 60_000;
          const last = typeof token.permSyncedAt === 'number' ? token.permSyncedAt : 0;
          if (Date.now() - last > PERM_REFRESH_TTL) {
            try {
              const fresh = await findUserWithRoles({ id: token.sub });
              if (
                fresh &&
                fresh.status === 'ENABLED' &&
                !isAccountBanned(fresh) &&
                !(fresh.lockedUntil && fresh.lockedUntil > new Date())
              ) {
                const au = toAuthUser(fresh);
                token.username = au.username;
                token.roles = au.roles;
                token.permissions = au.permissions;
                token.forbidConsole = au.forbidConsole;
              } else {
                // 账号被删除 / 禁用 / 锁定：清空权限快照（auth 包装层会直接判定会话失效）
                token.roles = [];
                token.permissions = [];
                token.forbidConsole = true;
              }
              token.permSyncedAt = Date.now();
            } catch {
              /* DB 暂不可用时沿用旧快照，下个请求再试 */
            }
          }
        }
        return token;
      },

      session: ({ session, token }) => {
        if (session.user) {
          const u = session.user as { id?: string; sessionToken?: string };
          u.id = token.sub ?? u.id;
          session.user.username = token.username;
          session.user.roles = token.roles;
          session.user.permissions = token.permissions;
          session.user.forbidConsole = token.forbidConsole;
          u.sessionToken = token.sessionToken;
        }
        return session;
      },
    },
    events: {
      // 退出登录时立即吊销 Session 表记录 避免旧 JWT 被重放
      async signOut(message) {
        const token = (message as { token?: { sessionToken?: unknown } }).token;
        const sessionToken = typeof token?.sessionToken === 'string' ? token.sessionToken : '';
        if (sessionToken) {
          await revokeSessionByToken(sessionToken).catch(() => {});
        }
      },
    },
  };
});

export const handlers = nextAuth.handlers;
export const signIn = nextAuth.signIn;
export const signOut = nextAuth.signOut;

/**
 * 读取会话并校验 Session 表：
 * Session 被退出 / 管理员下线 / 用户被禁用或锁定后，旧 JWT 立即视为未登录。
 * 传参时保留 NextAuth 包装用法（如中间件），直接委托给底层实现。
 */
export const auth = (async (...args: unknown[]) => {
  if (args.length === 0) {
    const session = await nextAuth.auth();
    if (!session?.user?.id) return session;
    const valid = await validateActiveSession(session.user.sessionToken, session.user.id);
    return valid ? session : null;
  }
  return (nextAuth.auth as unknown as (...a: unknown[]) => unknown)(...args);
}) as unknown as typeof nextAuth.auth;
