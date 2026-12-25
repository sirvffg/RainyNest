// lib/oauth-providers.ts — 自定义 OAuth2 / OIDC 登录提供方的公共校验与查询
import type { OAuthProvider } from '@prisma/client';
import { db } from './prisma';

/** 保留 slug：避免与内置 NextAuth / 系统登录方式冲突 */
export const RESERVED_OAUTH_SLUGS = new Set([
  'credentials',
  'passkey',
  'authenticator',
  'email-code',
  'sms-code',
  'github',
  'google',
  'wechat',
  'oauth2',
  'ldap',
  'callback',
  'signin',
  'signout',
  'error',
  'providers',
  'session',
  'csrf',
]);

/** slug 即 NextAuth provider id 与回调地址末段：小写字母开头 仅允许小写字母 数字 横线 */
export const OAUTH_SLUG_RE = /^[a-z][a-z0-9-]{1,29}$/;

export function normalizeOAuthSlug(input: string): string {
  return input.trim().toLowerCase();
}

export function validateOAuthSlug(slug: string): string | null {
  if (!OAUTH_SLUG_RE.test(slug)) {
    return '标识只能包含小写字母 数字与横线 需以小写字母开头 长度 2-30 位';
  }
  if (RESERVED_OAUTH_SLUGS.has(slug)) return '该标识为系统保留 请更换';
  return null;
}

/** 该提供方在 Identity 表中的 provider 前缀 */
export function buildOAuthIdentityProvider(slug: string): string {
  return `OAUTH2_${slug.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
}

type CompletenessFields = Pick<
  OAuthProvider,
  'clientId' | 'clientSecret' | 'authorizationUrl' | 'tokenUrl' | 'userInfoUrl'
>;

export function isOAuthProviderComplete(provider: CompletenessFields): boolean {
  return Boolean(
    provider.clientId?.trim() &&
      provider.clientSecret?.trim() &&
      provider.authorizationUrl?.trim() &&
      provider.tokenUrl?.trim() &&
      provider.userInfoUrl?.trim()
  );
}

/** 后台接口返回：密钥脱敏为空串 只暴露是否已设置 */
export function maskOAuthProvider(provider: OAuthProvider) {
  return {
    ...provider,
    clientSecret: '',
    hasClientSecret: Boolean(provider.clientSecret),
  };
}

export interface PublicOAuthProviderItem {
  slug: string;
  displayName: string;
  description: string | null;
  logoUrl: string | null;
  helpUrl: string | null;
}

/** 登录页展示用：已启用且配置完整的提供方 按展示顺序排序 */
export async function listPublicOAuthProviders(): Promise<PublicOAuthProviderItem[]> {
  try {
    const rows = await db.oAuthProvider.findMany({
      where: { enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.filter(isOAuthProviderComplete).map((row) => ({
      slug: row.slug,
      displayName: row.displayName,
      description: row.description,
      logoUrl: row.logoUrl,
      helpUrl: row.helpUrl,
    }));
  } catch {
    return [];
  }
}

/** 登录认证用：已启用且配置完整的提供方完整配置 按展示顺序排序 */
export async function listActiveOAuthProviders(): Promise<OAuthProvider[]> {
  try {
    const rows = await db.oAuthProvider.findMany({
      where: { enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.filter(isOAuthProviderComplete);
  } catch {
    return [];
  }
}
