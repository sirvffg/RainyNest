// app/api/console/users/[id]/detail/route.ts — 后台用户详情：资料 / 绑定身份 / 登录安全 / 登录设备
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { analytics } from '@/lib/analytics';
import { listSessions } from '@/lib/session-store';
import { isPlaceholderEmail } from '@/lib/user-lookup';
import { lookupIp } from '@/lib/geo/ip';
import { parseProfileSnapshot } from '@/lib/identity-profile';
import { SOCIAL_SIGNIN_PROVIDERS, buildSocialIdentityProvider } from '@/lib/social-providers';
import { buildOAuthIdentityProvider } from '@/lib/oauth-providers';
import { buildPluginAuthIdentityProvider, listEffectivePluginAuthProviders } from '@/lib/plugin/auth-providers';
import { bootPlugins } from '@/lib/plugin/engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** 内置身份提供方展示名（其余按插件 / 自定义 OAuth2 注册表解析） */
const BUILTIN_PROVIDER_LABELS: Record<string, string> = {
  PASSWORD: '密码',
  EMAIL_CODE: '邮箱验证码',
  PHONE_CODE: '手机验证码',
  LDAP: 'LDAP',
  OAUTH2_GITHUB: 'GitHub',
  OAUTH2_GOOGLE: 'Google',
  OAUTH2_WECHAT: '微信',
};

/** 归属分类：用于前端分组展示与图标 */
type DetailKind = 'password' | 'email' | 'phone' | 'ldap' | 'social' | 'oauth2' | 'plugin';

/** 身份提供方 → 平台图标键（对应 app/console/users/auth-providers/icons 的 ProviderKey） */
const IDENTITY_ICON_KEYS: Record<string, string> = {
  PASSWORD: 'password',
  EMAIL_CODE: 'email-code',
  PHONE_CODE: 'sms-code',
  LDAP: 'ldap',
  OAUTH2_GITHUB: 'github',
  OAUTH2_GOOGLE: 'google',
  OAUTH2_WECHAT: 'wechat',
  OAUTH2_WECHAT_MP: 'wechat-mp',
  OAUTH2_WECOM: 'wecom',
  OAUTH2_WECOM_THIRD: 'wecom-third',
  OAUTH2_QQ: 'qq',
  OAUTH2_DINGTALK: 'dingtalk',
  OAUTH2_FEISHU: 'feishu',
  OAUTH2_BAIDU: 'baidu',
  OAUTH2_WEIBO: 'weibo',
  OAUTH2_ALIYUN: 'aliyun',
};

function providerKind(provider: string): DetailKind {
  if (provider === 'PASSWORD') return 'password';
  if (provider === 'EMAIL_CODE') return 'email';
  if (provider === 'PHONE_CODE') return 'phone';
  if (provider === 'LDAP') return 'ldap';
  if (provider.startsWith('PLUGIN_')) return 'plugin';
  return 'oauth2';
}

/** 从第三方 / LDAP 资料快照中提取展示用的名称与头像 */
function extractProfileSummary(raw?: string | null): {
  name: string | null;
  avatar: string | null;
  unionId: string | null;
} | null {
  const snapshot = parseProfileSnapshot(raw);
  if (!snapshot) return null;
  const nested =
    snapshot.profile && typeof snapshot.profile === 'object' && !Array.isArray(snapshot.profile)
      ? (snapshot.profile as Record<string, unknown>)
      : snapshot.userinfo && typeof snapshot.userinfo === 'object' && !Array.isArray(snapshot.userinfo)
        ? (snapshot.userinfo as Record<string, unknown>)
        : snapshot;
  const pick = (...keys: string[]): string | null => {
    for (const key of keys) {
      const value = nested[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (typeof value === 'number') return String(value);
    }
    return null;
  };
  return {
    name: pick('name', 'nickname', 'displayName', 'screen_name', 'login_name', 'uname', 'nick', 'cn'),
    avatar: pick(
      'image',
      'avatar',
      'avatar_url',
      'avatarUrl',
      'headimgurl',
      'avatar_large',
      'profile_image_url',
      'figureurl_qq_2',
      'figureurl_qq_1',
      'portrait',
      'thumb_avatar'
    ),
    unionId: pick('unionId', 'unionid', 'union_id', 'openid'),
  };
}

export async function GET(_req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('user:list');
  if (check) return check;

  const { id } = await params;
  await bootPlugins();

  // 查看自己时标记当前登录设备（该设备不可下线）
  const current = await auth();
  const currentToken =
    current?.user?.id === id ? current.user.sessionToken : undefined;

  const user = await db.user.findUnique({
    where: { id },
    select: {
      id: true,
      username: true,
      displayName: true,
      email: true,
      emailVerified: true,
      phone: true,
      phoneVerified: true,
      avatar: true,
      bio: true,
      description: true,
      status: true,
      siteOwner: true,
      loginFailCount: true,
      lockedUntil: true,
      createdAt: true,
      updatedAt: true,
      lastLoginAt: true,
      lastLoginIp: true,
      roles: {
        select: {
          userId: true,
          roleId: true,
          role: { select: { id: true, name: true, displayName: true, description: true } },
        },
      },
    },
  });
  if (!user) return NextResponse.json({ error: '用户不存在' }, { status: 404 });

  const [
    identities,
    passkeys,
    authenticators,
    usernameHistory,
    sessions,
    customOAuthRows,
    pluginProviders,
    postCount,
    pageCount,
    commentCount,
    momentCount,
    linkCount,
    attachmentCount,
    loginLogs,
  ] = await Promise.all([
    db.identity.findMany({
      where: { userId: id },
      select: {
        id: true,
        provider: true,
        identifier: true,
        authUrl: true,
        profileData: true,
        createdAt: true,
        lastUsedAt: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    db.passkeyCredential.findMany({
      where: { userId: id },
      select: {
        id: true,
        name: true,
        deviceType: true,
        backedUp: true,
        transports: true,
        createdAt: true,
        lastUsedAt: true,
      },
      orderBy: { createdAt: 'desc' },
    }),
    db.authenticatorCredential.findMany({
      where: { userId: id, verifiedAt: { not: null } },
      select: { id: true, name: true, createdAt: true, lastUsedAt: true },
      orderBy: { createdAt: 'asc' },
    }),
    db.usernameHistory.findMany({
      where: { userId: id },
      select: { username: true, changedAt: true },
      orderBy: { changedAt: 'desc' },
    }),
    listSessions(id, currentToken),
    db.oAuthProvider.findMany({ select: { slug: true, displayName: true } }).catch(() => []),
    listEffectivePluginAuthProviders(),
    db.post.count({ where: { authorId: id } }),
    db.page.count({ where: { authorId: id } }),
    db.comment.count({ where: { userId: id } }),
    db.moment.count({ where: { userId: id } }),
    db.link.count({ where: { ownerUserId: id } }),
    db.attachment.count({ where: { uploaderId: id } }),
    // 登录记录：访问库 LoginLog 保留全量历史（含失败），主库只留有效会话
    analytics.loginLog
      .findMany({
        where: { userId: id },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true,
          username: true,
          method: true,
          ip: true,
          ipLocation: true,
          userAgent: true,
          success: true,
          reason: true,
          createdAt: true,
        },
      })
      .catch(() => []),
  ]);

  // 会话补充 IP 归属地（本地 ip2region 库，进程内有缓存）
  const sessionsWithLocation = await Promise.all(
    sessions.map(async (item) => ({
      ...item,
      location: item.ip ? (await lookupIp(item.ip)).location : null,
    }))
  );

  const socialLabelMap = new Map(
    SOCIAL_SIGNIN_PROVIDERS.map((item) => [buildSocialIdentityProvider(item.id), item.title] as const)
  );
  const customOAuthLabelMap = new Map(
    customOAuthRows.map((row) => [buildOAuthIdentityProvider(row.slug), row.displayName] as const)
  );
  const pluginLabelMap = new Map(
    pluginProviders.map(
      (item) =>
        [buildPluginAuthIdentityProvider(item.pluginSlug, item.key), item.def.title] as const
    )
  );

  const identityList = identities.map((item) => {
    const summary = extractProfileSummary(item.profileData);
    // 分类：插件 > 内置社交 > 自定义 OAuth2 > 基础方式
    const kind: DetailKind = item.provider.startsWith('PLUGIN_')
      ? 'plugin'
      : socialLabelMap.has(item.provider)
        ? 'social'
        : customOAuthLabelMap.has(item.provider)
          ? 'oauth2'
          : providerKind(item.provider);
    return {
      id: item.id,
      provider: item.provider,
      kind,
      label:
        BUILTIN_PROVIDER_LABELS[item.provider] ||
        socialLabelMap.get(item.provider) ||
        customOAuthLabelMap.get(item.provider) ||
        pluginLabelMap.get(item.provider) ||
        item.provider,
      identifier: item.identifier,
      boundAt: item.createdAt,
      lastUsedAt: item.lastUsedAt,
      displayName: summary?.name ?? null,
      avatar: summary?.avatar ?? null,
      authUrl: item.authUrl,
      rawProfile: item.profileData,
      iconKey: IDENTITY_ICON_KEYS[item.provider] ?? null,
    };
  });

  // 老数据里 lastLoginIp 可能为空：用最近一条登录设备记录的 IP 兜底
  const lastLoginIp = user.lastLoginIp ?? sessionsWithLocation.find((item) => item.ip)?.ip ?? null;
  const lastLoginLocation = lastLoginIp ? (await lookupIp(lastLoginIp)).location : null;

  return NextResponse.json({
    // 占位邮箱视为未绑定
    user: { ...user, email: isPlaceholderEmail(user.email) ? null : user.email, lastLoginIp },
    stats: {
      posts: postCount,
      pages: pageCount,
      comments: commentCount,
      moments: momentCount,
      links: linkCount,
      attachments: attachmentCount,
    },
    identities: identityList,
    passkeys,
    authenticators,
    usernameHistory,
    sessions: sessionsWithLocation,
    loginLogs,
    lastLoginLocation,
  });
}
