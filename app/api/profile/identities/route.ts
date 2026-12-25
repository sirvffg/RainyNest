// app/api/profile/identities/route.ts — 当前登录用户的 LDAP 账号绑定
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { invalidateUserAvatarCache } from '@/lib/avatar';
import { getSiteSetting } from '@/lib/site';
import { authenticateLdap, getLdapIdentityKey } from '@/lib/ldap';
import {
  SOCIAL_SIGNIN_PROVIDERS,
  buildSocialIdentityProvider,
  isSocialProviderReady,
} from '@/lib/social-providers';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { requireStepUp } from '@/lib/step-up';
import { serializeProfileSnapshot, parseProfileSnapshot } from '@/lib/identity-profile';
import { bootPlugins } from '@/lib/plugin/engine';
import {
  buildPluginAuthIdentityProvider,
  listEffectivePluginAuthProviders,
} from '@/lib/plugin/auth-providers';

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
  const source = nested;
  const pick = (...keys: string[]): string | null => {
    for (const key of keys) {
      const value = source[key];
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

const SOCIAL_ICON_FILES: Record<string, string> = {
  'wechat-mp': 'wechat_mp',
  wecom: 'wechatwork',
  'wecom-third': 'wechatwork',
  qq: 'qq',
  dingtalk: 'dingtalk',
  feishu: 'feishu',
  baidu: 'baidu',
  weibo: 'weibo',
  aliyun: 'aliyun',
};

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bindSchema = z.object({
  username: z.string().trim().min(1, '请填写 LDAP 账号').max(120),
  password: z.string().min(1, '请填写 LDAP 密码').max(200),
});

async function getUserId() {
  const session = await auth();
  return session?.user?.id ?? null;
}

// GET：查看当前账号已绑定的 LDAP 身份
export async function GET() {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const site = await getSiteSetting();
  await bootPlugins();
  const socialKeys = SOCIAL_SIGNIN_PROVIDERS.map((item) => buildSocialIdentityProvider(item.id));
  const [identities, oauthProviders, socialIdentities, pluginIdentities, effectivePlugins] =
    await Promise.all([
      db.identity.findMany({
        where: { userId, provider: 'LDAP' },
        select: { identifier: true, createdAt: true, lastUsedAt: true },
        orderBy: { createdAt: 'desc' },
      }),
      db.oAuthProvider.findMany({
        select: { slug: true, displayName: true },
        orderBy: { createdAt: 'asc' },
      }).catch(() => []),
      db.identity.findMany({
        where: { userId, provider: { in: socialKeys } },
        select: { provider: true, identifier: true, createdAt: true, profileData: true },
      }),
      db.identity.findMany({
        where: { userId, provider: { startsWith: 'PLUGIN_' } },
        select: { provider: true, identifier: true, createdAt: true, profileData: true },
      }),
      listEffectivePluginAuthProviders(),
    ]);

  const pluginIdentityMap = new Map(pluginIdentities.map((item) => [item.provider, item] as const));
  // 个人中心只展示：已绑定的（可解绑）或 已启用+配置齐全+支持绑定的
  const pluginProviders = effectivePlugins
    .map((item) => {
      const identityProvider = buildPluginAuthIdentityProvider(item.pluginSlug, item.key);
      const bound = pluginIdentityMap.get(identityProvider);
      const summary = bound ? extractProfileSummary(bound.profileData) : null;
      return {
        id: item.id,
        slug: item.pluginSlug,
        key: item.key,
        title: item.def.title,
        description: item.def.description ?? null,
        logo: item.def.logo ?? null,
        group: item.group,
        supportsBinding: item.def.supportsBinding === true,
        ready: item.ready,
        enabled: item.enabled,
        loginFields: item.group === 'form' ? item.loginFields : [],
        bound: Boolean(bound),
        identifier: bound?.identifier ?? null,
        boundAt: bound?.createdAt ?? null,
        displayName: summary?.name ?? null,
        avatar: summary?.avatar ?? null,
        unionId: summary?.unionId ?? null,
      };
    })
    .filter((item) => item.bound || (item.enabled && item.ready && item.supportsBinding))
    .sort((a, b) => Number(b.bound) - Number(a.bound));

  const socialBoundMap = new Map(
    socialIdentities.map((item) => [item.provider, item] as const)
  );
  const socialProviders = SOCIAL_SIGNIN_PROVIDERS.map((item) => {
    const bound = socialBoundMap.get(buildSocialIdentityProvider(item.id));
    const summary = bound ? extractProfileSummary(bound.profileData) : null;
    return {
      id: item.id,
      title: item.title,
      icon: `/icons/auth/${SOCIAL_ICON_FILES[item.id] || item.id}.svg`,
      ready: isSocialProviderReady(site, item.id),
      bound: Boolean(bound),
      identifier: bound?.identifier ?? null,
      boundAt: bound?.createdAt ?? null,
      displayName: summary?.name ?? null,
      avatar: summary?.avatar ?? null,
      unionId: summary?.unionId ?? null,
    };
  });

  return NextResponse.json({
    ldapEnabled: site.enableLdap === true,
    ldap: identities,
    // 自定义 OAuth2 提供方名称：供登录设备展示登录方式
    oauthProviders,
    // 内置第三方账号绑定状态
    socialProviders,
    // 插件提供的登录方式绑定状态
    pluginProviders,
  });
}

// POST：校验 LDAP 账号密码后绑定到当前本地账号（一个本地账号仅保留一个 LDAP 绑定）
export async function POST(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });
  const stepUp = await requireStepUp(session);
  if (stepUp) return stepUp;

  const site = await getSiteSetting();
  if (site.enableLdap !== true) {
    return NextResponse.json({ error: '站点未开启 LDAP 登录' }, { status: 400 });
  }
  if (isRateLimited(`profile-ldap-bind:${userId}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: '操作过于频繁，请稍后再试' }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const parsed = bindSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }

  let profile;
  try {
    profile = await authenticateLdap(parsed.data.username, parsed.data.password);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'LDAP 认证失败';
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const identifier = getLdapIdentityKey(profile);
  if (!identifier) {
    return NextResponse.json({ error: 'LDAP 未返回可用的用户标识' }, { status: 400 });
  }

  const bound = await db.identity.findUnique({
    where: { provider_identifier: { provider: 'LDAP', identifier } },
    select: { userId: true },
  });
  if (bound && bound.userId !== userId) {
    return NextResponse.json({ error: '该 LDAP 账号已绑定其他本地账号' }, { status: 409 });
  }

  const ldapProfileData = serializeProfileSnapshot({ provider: 'LDAP', profile });
  await db.$transaction(async (tx) => {
    // 一个本地账号只保留一个 LDAP 绑定，绑定新账号时替换旧绑定
    await tx.identity.deleteMany({
      where: { userId, provider: 'LDAP', NOT: { identifier } },
    });
    await tx.identity.upsert({
      where: { provider_identifier: { provider: 'LDAP', identifier } },
      create: {
        userId,
        provider: 'LDAP',
        identifier,
        authUrl: site.ldapUrl || null,
        profileData: ldapProfileData,
        lastUsedAt: new Date(),
      },
      update: {
        userId,
        authUrl: site.ldapUrl || null,
        profileData: ldapProfileData,
        lastUsedAt: new Date(),
      },
    });
  });

  return NextResponse.json({ ok: true, identifier });
}

// DELETE：解除当前账号的 LDAP 绑定
export async function DELETE() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });
  const stepUp = await requireStepUp(session);
  if (stepUp) return stepUp;

  await db.identity.deleteMany({ where: { userId, provider: 'LDAP' } });
  invalidateUserAvatarCache(userId);
  return NextResponse.json({ ok: true });
}
