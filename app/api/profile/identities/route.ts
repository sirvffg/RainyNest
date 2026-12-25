// app/api/profile/identities/route.ts — 当前登录用户的 LDAP 账号绑定
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { authenticateLdap, getLdapIdentityKey } from '@/lib/ldap';
import {
  SOCIAL_SIGNIN_PROVIDERS,
  buildSocialIdentityProvider,
  isSocialProviderReady,
} from '@/lib/social-providers';
import { isRateLimited } from '@/lib/comment/rate-limit';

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
  const socialKeys = SOCIAL_SIGNIN_PROVIDERS.map((item) => buildSocialIdentityProvider(item.id));
  const [identities, oauthProviders, socialIdentities] = await Promise.all([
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
      select: { provider: true, identifier: true, createdAt: true },
    }),
  ]);

  const socialBoundMap = new Map(
    socialIdentities.map((item) => [item.provider, item] as const)
  );
  const socialProviders = SOCIAL_SIGNIN_PROVIDERS.map((item) => {
    const bound = socialBoundMap.get(buildSocialIdentityProvider(item.id));
    return {
      id: item.id,
      title: item.title,
      ready: isSocialProviderReady(site, item.id),
      bound: Boolean(bound),
      identifier: bound?.identifier ?? null,
      boundAt: bound?.createdAt ?? null,
    };
  });

  return NextResponse.json({
    ldapEnabled: site.enableLdap === true,
    ldap: identities,
    // 自定义 OAuth2 提供方名称：供登录设备展示登录方式
    oauthProviders,
    // 内置第三方账号绑定状态
    socialProviders,
  });
}

// POST：校验 LDAP 账号密码后绑定到当前本地账号（一个本地账号仅保留一个 LDAP 绑定）
export async function POST(req: NextRequest) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });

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
        lastUsedAt: new Date(),
      },
      update: {
        userId,
        authUrl: site.ldapUrl || null,
        lastUsedAt: new Date(),
      },
    });
  });

  return NextResponse.json({ ok: true, identifier });
}

// DELETE：解除当前账号的 LDAP 绑定
export async function DELETE() {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });

  await db.identity.deleteMany({ where: { userId, provider: 'LDAP' } });
  return NextResponse.json({ ok: true });
}
