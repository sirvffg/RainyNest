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
import { authConfig } from './auth.config';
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
  createSession,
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
  recordLoginThrottleFailure,
  recordUserLoginFailure,
} from './login-guard';
import {
  buildOAuthIdentityProvider,
  listActiveOAuthProviders,
} from './oauth-providers';
import { buildSocialIdentityProvider } from './social-providers';
import { consumeBridgeTicket, type SocialProfile } from './social-oauth-store';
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
  const forbidConsole = user.roles.some((ur) => ur.role.forbidConsole);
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

/** 账号可用性检查（禁用 / 锁定） */
function assertAccountUsable(user: UserWithRoles) {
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

/** 给认证用户附加登录方式 供登录设备记录展示 */
function withLoginMethod(user: UserWithRoles, loginMethod: string) {
  return { ...toAuthUser(user), loginMethod };
}

/** 登录双重验证：密码校验通过后要求 Authenticator 或邮箱/短信验证码 */
async function assertLoginTwoFactor(
  site: SiteSetting,
  user: UserWithRoles,
  rawCode: unknown
): Promise<'authenticator' | 'email' | 'sms' | null> {
  if (!site.loginTwoFactorEnabled) return null;
  // 已绑定 Authenticator 验证器且站点开启时优先使用验证器动态码
  if (site.enableAuthenticator !== false) {
    const credentials = await loadActiveAuthenticators(user.id);
    if (credentials.length > 0) {
      const code = typeof rawCode === 'string' ? rawCode.trim() : '';
      if (!code) throw new LoginError('TWO_FACTOR_AUTHENTICATOR_REQUIRED');
      const matched = await matchAuthenticatorCode(credentials, code);
      if (!matched) {
        await recordUserLoginFailure(user.id);
        throw new LoginError('TWO_FACTOR_INVALID');
      }
      return 'authenticator';
    }
  }
  let channel: 'EMAIL' | 'PHONE';
  let target: string;
  if (isMailChannelEnabled(site) && user.email) {
    channel = 'EMAIL';
    target = user.email;
  } else if (isSmsChannelEnabled(site) && user.phone) {
    channel = 'PHONE';
    target = user.phone;
  } else {
    // 未配置可用的验证通道时该设置不生效 避免锁死登录
    return null;
  }

  const code = typeof rawCode === 'string' ? rawCode.trim() : '';
  if (!code) {
    try {
      await sendVerificationCode({ target, channel, purpose: 'LOGIN' });
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      // 60 秒内重复触发仍视为已发送 让用户输入已收到的验证码
      if (!message.includes('频繁')) throw new LoginError('TWO_FACTOR_SEND_FAILED');
    }
    throw new LoginError('TWO_FACTOR_REQUIRED');
  }

  const ok = await verifyCode({ target, channel, purpose: 'LOGIN', code });
  if (!ok) {
    await recordUserLoginFailure(user.id);
    throw new LoginError('TWO_FACTOR_INVALID');
  }
  return channel === 'EMAIL' ? 'email' : 'sms';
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

/** 自定义 OAuth2 / OIDC：优先按已绑定 Identity 查找 未绑定时按邮箱匹配并自动绑定 */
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
  const email = typeof rawEmail === 'string' ? rawEmail.trim() : '';
  if (!email) return null;
  const local = await findUserWithRoles({ email });
  if (!local) return null;

  // 已绑定该提供方的其他第三方身份时不自动覆盖 需先解绑
  const existing = await db.identity.findFirst({
    where: { userId: local.id, provider: identityProvider },
    select: { id: true },
  });
  if (existing) return null;

  // 仅对可用账号落绑定 禁用 / 锁定账号交由 signIn 回调拒绝
  if (local.status === 'ENABLED' && !(local.lockedUntil && local.lockedUntil > new Date())) {
    await db.identity
      .create({
        data: {
          userId: local.id,
          provider: identityProvider,
          identifier,
          authUrl: provider.userInfoUrl,
          profileData: customProfileData,
          lastUsedAt: new Date(),
        },
      })
      .catch(() => {});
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
  const email = profile.email?.trim();
  if (!email) return null;
  const local = await findUserWithRoles({ email });
  if (!local) return null;
  const existing = await db.identity.findFirst({
    where: { userId: local.id, provider: identityProvider },
    select: { id: true },
  });
  if (existing) return null;
  if (local.status === 'ENABLED' && !(local.lockedUntil && local.lockedUntil > new Date())) {
    await db.identity
      .create({
        data: {
          userId: local.id,
          provider: identityProvider,
          identifier: profile.id,
          authUrl: providerId,
          profileData: socialProfileData,
          lastUsedAt: new Date(),
        },
      })
      .catch(() => {});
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

  const email = profile.email?.trim().toLowerCase();
  if (email) {
    const local = await findUserWithRoles({ email });
    if (local) {
      // 本地账号已绑定该登录方式的其它身份时不自动覆盖 需先在个人中心解绑
      const existing = await db.identity.findFirst({
        where: { userId: local.id, provider: identityProvider },
        select: { id: true },
      });
      if (existing) return null;
      if (local.status === 'ENABLED' && !(local.lockedUntil && local.lockedUntil > new Date())) {
        await db.identity
          .create({
            data: {
              userId: local.id,
              provider: identityProvider,
              identifier: profile.id,
              authUrl: provider.id,
              profileData,
              lastUsedAt: new Date(),
            },
          })
          .catch(() => {});
        invalidateUserAvatarCache(local.id);
      }
      return local;
    }
  }

  // 未匹配到本地账号：仅插件显式声明 autoCreate 时自动建号（授予注册默认角色 不允许管理员）
  if (provider.def.autoCreate !== true || !email) return null;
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
    const taken = await db.user.findUnique({ where: { username }, select: { id: true } });
    if (taken) {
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
  await db.identity
    .create({
      data: {
        userId: created.id,
        provider: identityProvider,
        identifier: profile.id,
        authUrl: provider.id,
        profileData,
        lastUsedAt: new Date(),
      },
    })
    .catch(() => {});
  return created;
}

/** OAuth 登录：把第三方账号映射到本地用户（找不到则由 signIn 回调拒绝） */
async function resolveOAuthLocalUser(
  user: User | { email?: string | null },
  account?: Account | null,
  profile?: Profile,
): Promise<UserWithRoles | null> {
  if (!account || account.type !== 'oauth') return null;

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
  if (!user?.email) return null;
  const local = await findUserWithRoles({ email: user.email });
  // GitHub / Google 等标准 OAuth：登录时保留完整资料快照到 Identity
  if (local && (account.provider === 'github' || account.provider === 'google')) {
    const providerKey = account.provider === 'github' ? 'OAUTH2_GITHUB' : 'OAUTH2_GOOGLE';
    const identifier = String(account.providerAccountId || (profile as { sub?: string } | undefined)?.sub || '').trim();
    if (identifier) {
      try {
        const taken = await db.identity.findUnique({
          where: { provider_identifier: { provider: providerKey, identifier } },
          select: { userId: true },
        });
        if (!taken || taken.userId === local.id) {
          await db.identity.upsert({
            where: { provider_identifier: { provider: providerKey, identifier } },
            create: {
              userId: local.id,
              provider: providerKey,
              identifier,
              authUrl: account.provider,
              profileData: rawProfileSnapshot,
              lastUsedAt: new Date(),
            },
            update: { profileData: rawProfileSnapshot, lastUsedAt: new Date() },
          });
        }
      } catch {
        /* 资料快照写入失败不影响登录 */
      }
    }
  }
  return local;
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

  const candidates: Array<{ username: string } | { email: string }> = [{ username: loginName }];
  if (profile.uid && profile.uid !== loginName) candidates.push({ username: profile.uid });
  if (profile.mail) candidates.push({ email: profile.mail });

  let local: UserWithRoles | null = null;
  for (const where of candidates) {
    local = await db.user.findUnique({ where, include: userInclude });
    if (local) break;
  }
  if (!local) {
    // 未匹配到本地账号：仅在开启自动创建时按 LDAP 属性创建账号并授予默认角色
    if (site.ldapAutoCreate !== true) return null;
    const username = (profile.uid || loginName || '').trim();
    const email = (profile.mail || '').trim();
    const displayName = (profile.cn || username).trim().slice(0, 50);
    const reserved = parseReservedNames(site.reservedUsernames);
    if (
      !username ||
      !USERNAME_RE.test(username) ||
      !displayName ||
      !email ||
      reserved.has(username.toLowerCase())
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
    try {
      const created = await db.user.create({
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
      await db.identity
        .create({
          data: {
            userId: created.id,
            provider: 'LDAP',
            identifier,
            authUrl: site.ldapUrl || null,
            profileData: ldapProfileData,
            lastUsedAt: new Date(),
          },
        })
        .catch(() => {});
      return created;
    } catch {
      throw new LoginError('LDAP_AUTO_CREATE_FAILED');
    }
  }

  // 本地账号已绑定其他 LDAP 账号时不自动覆盖 需先在个人中心解绑
  const existing = await db.identity.findFirst({
    where: { userId: local.id, provider: 'LDAP' },
    select: { id: true },
  });
  if (existing) return null;

  await db.identity
    .create({
      data: {
        userId: local.id,
        provider: 'LDAP',
        identifier,
        authUrl: site.ldapUrl || null,
        profileData: ldapProfileData,
        lastUsedAt: new Date(),
      },
    })
    .catch(() => {});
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
        captchaCode: {},
        captchaTurnstileToken: {},
        loginMethod: {},
      },
      authorize: async (credentials) => {
        const username = typeof credentials?.username === 'string' ? credentials.username.trim() : '';
        const password = typeof credentials?.password === 'string' ? credentials.password : '';
        if (!username || !password) return null;

        // 登录场景人机验证：开启后密码校验前必须先通过验证
        await assertLoginCaptcha(credentials);

        const ldapEnabled = site.enableLdap === true;

        // 登录页 LDAP 图标入口：强制走 LDAP 目录认证，不回退本地密码
        if (credentials?.loginMethod === 'ldap') {
          if (!ldapEnabled) return null;
          let ldapProfile: LdapProfile;
          try {
            ldapProfile = await authenticateLdap(username, password);
          } catch {
            return null;
          }
          const local = await resolveLdapLocalUser(ldapProfile, site, username);
          if (!local) throw new LoginError('LDAP_NOT_REGISTERED');
          assertAccountUsable(local);
          const second = await assertLoginTwoFactor(site, local, credentials?.twoFactorCode);

          void db.user.update({ where: { id: local.id }, data: { lastLoginAt: new Date() } }).catch(() => {});
          return withLoginMethod(local, second ? `ldap+${second}` : 'ldap');
        }

        const user = await db.user.findFirst({
          where: { OR: [{ username }, { email: username }] },
          include: userInclude,
        });

        // 本地无账号或本地密码不正确时尝试 LDAP（支持已绑定身份与自动绑定）
        if (!user) {
          if (!ldapEnabled) return null;
          let ldapProfile: LdapProfile;
          try {
            ldapProfile = await authenticateLdap(username, password);
          } catch {
            return null;
          }
          const local = await resolveLdapLocalUser(ldapProfile, site, username);
          if (!local) throw new LoginError('LDAP_NOT_REGISTERED');
          assertAccountUsable(local);
          const second = await assertLoginTwoFactor(site, local, credentials?.twoFactorCode);

          void db.user.update({ where: { id: local.id }, data: { lastLoginAt: new Date() } }).catch(() => {});
          return withLoginMethod(local, second ? `ldap+${second}` : 'ldap');
        }

        assertAccountUsable(user);

        const valid = await bcrypt.compare(password, user.passwordHash || '');
        if (!valid) {
          if (!ldapEnabled) return null;
          let ldapProfile: LdapProfile;
          try {
            ldapProfile = await authenticateLdap(username, password);
          } catch {
            return null;
          }
          const local = await resolveLdapLocalUser(ldapProfile, site, username);
          if (!local) throw new LoginError('LDAP_NOT_REGISTERED');
          assertAccountUsable(local);
          const second = await assertLoginTwoFactor(site, local, credentials?.twoFactorCode);

          void db.user.update({ where: { id: local.id }, data: { lastLoginAt: new Date() } }).catch(() => {});
          return withLoginMethod(local, second ? `ldap+${second}` : 'ldap');
        }

        const second = await assertLoginTwoFactor(site, user, credentials?.twoFactorCode);

        // 记录最后登录时间（fire-and-forget，失败不影响登录）
        void db.user
          .update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
          .catch(() => {});

        return withLoginMethod(user, second ? `password+${second}` : 'password');
      },
    }),

    // 通行密钥（WebAuthn / Passkey）登录：浏览器完成断言后用凭证公钥验签
    Credentials({
      id: 'passkey',
      name: '通行密钥',
      credentials: { response: {} },
      authorize: async (credentials) => {
        const raw = typeof credentials?.response === 'string' ? credentials.response : '';
        if (!raw) return null;
        const site = await getSiteSetting();
        if (site.enablePasskey !== true) throw new LoginError('PASSKEY_DISABLED');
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
            requireUserVerification: false,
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

        return withLoginMethod(user, 'passkey');
      },
    }),

    // Authenticator 验证器（TOTP）登录：用户名或邮箱 + 6 位动态验证码
    Credentials({
      id: 'authenticator',
      name: 'Authenticator 登录',
      credentials: { username: {}, code: {}, captchaCode: {}, captchaTurnstileToken: {} },
      authorize: async (credentials) => {
        const identifier = typeof credentials?.username === 'string' ? credentials.username.trim() : '';
        const code = typeof credentials?.code === 'string' ? credentials.code.trim() : '';
        if (!identifier || !code) return null;
        const site = await getSiteSetting();
        if (site.enableAuthenticator !== true) throw new LoginError('AUTHENTICATOR_DISABLED');
        await assertLoginCaptcha(credentials);

        const user = await db.user.findFirst({
          where: { OR: [{ username: identifier }, { email: identifier }] },
          include: userInclude,
        });
        if (!user) {
          throw new LoginError('AUTHENTICATOR_INVALID');
        }
        const list = await loadActiveAuthenticators(user.id);
        const matched = matchAuthenticatorCode(list, code);
        if (!matched) {
          throw new LoginError('AUTHENTICATOR_INVALID');
        }
        assertAccountUsable(user);
        touchAuthenticator(matched.id);

        void db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }).catch(() => {});
        return withLoginMethod(user, 'authenticator');
      },
    }),

    // 邮箱验证码登录（仅登录已存在的用户）
    Credentials({
      id: 'email-code',
      name: '邮箱验证码',
      credentials: { email: {}, code: {}, captchaCode: {}, captchaTurnstileToken: {} },
      authorize: async (credentials) => {
        const email = typeof credentials?.email === 'string' ? credentials.email.trim() : '';
        const code = typeof credentials?.code === 'string' ? credentials.code.trim() : '';
        if (!email || !code) return null;
        // 身份认证页开关关闭或邮件通道不可用时禁用该登录方式
        const currentSite = await getSiteSetting();
        if (!isMailChannelEnabled(currentSite) || currentSite.enableEmailCode === false) return null;
        await assertLoginCaptcha(credentials);

        const user = await findUserWithRoles({ email });
        if (!user) return null;
        assertAccountUsable(user);

        const ok = await verifyCode({ target: email, channel: 'EMAIL', purpose: 'LOGIN', code });
        if (!ok) throw new LoginError('CODE_INVALID');

        void db.user
          .update({
            where: { id: user.id },
            data: { lastLoginAt: new Date(), ...(user.emailVerified ? {} : { emailVerified: new Date() }) },
          })
          .catch(() => {});

        return withLoginMethod(user, 'email-code');
      },
    }),

    // 短信验证码登录（仅登录已存在且已绑定手机号的用户）
    Credentials({
      id: 'sms-code',
      name: '短信验证码',
      credentials: { phone: {}, code: {}, captchaCode: {}, captchaTurnstileToken: {} },
      authorize: async (credentials) => {
        // 站点未开启短信通道或身份认证页关闭短信登录时禁用该登录方式
        if (!isSmsChannelEnabled(site) || site.enableSmsCode === false) return null;
        const rawPhone = typeof credentials?.phone === 'string' ? credentials.phone.trim() : '';
        const phone = normalizePhone(rawPhone);
        const code = typeof credentials?.code === 'string' ? credentials.code.trim() : '';
        if (!phone || !code) return null;
        await assertLoginCaptcha(credentials);

        const user = await db.user.findFirst({
          where: { phone },
          include: userInclude,
        });
        if (!user) return null;
        assertAccountUsable(user);

        const ok = await verifyCode({ target: phone, channel: 'PHONE', purpose: 'LOGIN', code });
        if (!ok) throw new LoginError('CODE_INVALID');

        void db.user
          .update({
            where: { id: user.id },
            data: { lastLoginAt: new Date(), ...(user.phoneVerified ? {} : { phoneVerified: new Date() }) },
          })
          .catch(() => {});

        return withLoginMethod(user, 'sms-code');
      },
    }),
  ];

  // 插件提供的表单登录方式：宿主渲染表单 校验由插件 verify 回调完成 会话与策略由宿主统一处理
  providers.push(
    Credentials({
      id: 'plugin-login',
      name: '插件登录',
      credentials: { providerKey: {}, fields: {}, twoFactorCode: {}, captchaCode: {}, captchaTurnstileToken: {} },
      authorize: async (credentials) => {
        const providerKey = typeof credentials?.providerKey === 'string' ? credentials.providerKey : '';
        const parsed = parsePluginAuthId(providerKey);
        if (!parsed) return null;
        await bootPlugins();
        const provider = await getEffectivePluginAuthProvider(parsed.slug, parsed.key);
        if (!provider || provider.group !== 'form' || !provider.enabled || !provider.ready) return null;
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
        if (!profile) throw new LoginError('PLUGIN_AUTH_FAILED');
        const local = await resolvePluginLocalUser(provider, profile, site);
        if (!local) throw new LoginError('PLUGIN_NOT_BOUND');
        assertAccountUsable(local);
        const second = await assertLoginTwoFactor(site, local, credentials?.twoFactorCode);
        void db.user.update({ where: { id: local.id }, data: { lastLoginAt: new Date() } }).catch(() => {});
        return withLoginMethod(local, second ? `${provider.id}+${second}` : provider.id);
      },
    }) as NextAuthConfig['providers'][number],
  );

  // 第三方登录桥接（内置社交 / 自定义 OAuth2 / 插件 OAuth2）：回调路由校验第三方后签发一次性票据 由此换取 NextAuth 会话
  providers.push(
    Credentials({
      id: 'social-bridge',
      name: '第三方登录',
      credentials: { ticket: {} },
      authorize: async (credentials) => {
        const ticket = typeof credentials?.ticket === 'string' ? credentials.ticket : '';
        if (!ticket) return null;
        const entry = consumeBridgeTicket(ticket);
        if (!entry) return null;
        let local: UserWithRoles | null;
        if (entry.plugin) {
          await bootPlugins();
          const meta = findRegisteredPluginAuthProvider(entry.plugin.slug, entry.plugin.key);
          const profile = normalizePluginAuthProfile(entry.profile);
          if (!meta || !profile) return null;
          local = await resolvePluginLocalUser(meta, profile, site);
        } else {
          local = await resolveSocialLocalUser(entry.provider, entry.profile);
        }
        if (!local) return null;
        try {
          assertAccountUsable(local);
        } catch {
          return null;
        }
        void db.user.update({ where: { id: local.id }, data: { lastLoginAt: new Date() } }).catch(() => {});
        return withLoginMethod(local, entry.provider);
      },
    }) as NextAuthConfig['providers'][number],
  );

  if (site.oauthGithubId && site.oauthGithubSecret && site.enableOAuthGithub !== false) {
    providers.push(
      GitHub({
        clientId: site.oauthGithubId,
        clientSecret: site.oauthGithubSecret,
        allowDangerousEmailAccountLinking: true,
      }),
    );
  }
  if (site.oauthGoogleId && site.oauthGoogleSecret && site.enableOAuthGoogle !== false) {
    providers.push(
      Google({
        clientId: site.oauthGoogleId,
        clientSecret: site.oauthGoogleSecret,
        allowDangerousEmailAccountLinking: true,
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

export const { handlers, auth, signIn, signOut } = NextAuth(async () => {
  const site = await getSiteSetting();
  const customProviders = await listActiveOAuthProviders();

  return {
    ...authConfig,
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

      // OAuth 登录时只允许已存在且启用的本地账号
      signIn: async ({ user, account, profile }) => {
        if (!account || account.type !== 'oauth') return true;
        try {
          const local = await resolveOAuthLocalUser(user, account, profile);
          return !!local && local.status === 'ENABLED' && !(local.lockedUntil && local.lockedUntil > new Date());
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

          if (account?.type === 'oauth') {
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

          // ⭐ 仅登录时写一次 Session 表，后续请求不再写库
          try {
            const meta = await readRequestMeta();
            const created = await createSession({
              userId: authUser.id,
              userAgent: meta.userAgent,
              ip: meta.ip,
              loginMethod,
            });
            token.sessionToken = created.token;
          } catch {
            /* 会话记录失败不影响登录 */
          }
        } else if (token.sub) {
          // 权限快照自愈：非登录请求每 60s 从 DB 刷新一次角色/权限（角色变更无需重新登录）
          // Edge middleware（/console 页面网关）仍用快照判定；API 路由的 requirePermission 走这里刷新
          const PERM_REFRESH_TTL = 60_000;
          const last = typeof token.permSyncedAt === 'number' ? token.permSyncedAt : 0;
          if (Date.now() - last > PERM_REFRESH_TTL) {
            try {
              const fresh = await findUserWithRoles({ id: token.sub });
              if (fresh && fresh.status === 'ENABLED') {
                const au = toAuthUser(fresh);
                token.username = au.username;
                token.roles = au.roles;
                token.permissions = au.permissions;
                token.forbidConsole = au.forbidConsole;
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
  };
});
