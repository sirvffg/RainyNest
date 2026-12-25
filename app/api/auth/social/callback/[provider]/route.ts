// app/api/auth/social/callback/[provider]/route.ts — 内置社交登录回调
import { NextResponse, NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import {
  buildSocialIdentityProvider,
  completeSocialLogin,
  isKnownSocialProvider,
  isSocialProviderReady,
  pickSocialCode,
} from '@/lib/social-providers';
import {
  OAUTH_STATE_COOKIE,
  consumeSocialState,
  createBridgeTicket,
} from '@/lib/social-oauth-store';
import { serializeProfileSnapshot } from '@/lib/identity-profile';
import { invalidateUserAvatarCache } from '@/lib/avatar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ provider: string }> };

function resolveOrigin(req: NextRequest): string {
  const env = process.env.AUTH_URL || process.env.NEXTAUTH_URL;
  if (env) return env.replace(/\/+$/, '');
  const proto = req.headers.get('x-forwarded-proto') || req.nextUrl.protocol.replace(':', '');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || req.nextUrl.host;
  return `${proto}://${host}`;
}

export async function GET(req: NextRequest, { params }: Params) {
  const { provider } = await params;

  // 所有响应都清除 state Cookie
  const clearState = (res: NextResponse) => {
    res.cookies.set(OAUTH_STATE_COOKIE, '', {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    });
    return res;
  };
  const redirectTo = (pathname: string) =>
    clearState(NextResponse.redirect(new URL(pathname, req.url)));
  const fail = (reason: string, bindMode = false) =>
    redirectTo(
      bindMode
        ? `/uc/profile?tab=identity&socialError=${reason}`
        : `/signin?error=${reason}`
    );

  if (!isKnownSocialProvider(provider)) return fail('social_invalid');

  const query = req.nextUrl.searchParams;
  const state = query.get('state') || '';
  const cookieState = req.cookies.get(OAUTH_STATE_COOKIE)?.value || '';
  // state 必须与发起登录时写入当前浏览器的 Cookie 一致 防止登录 CSRF
  if (!state || !cookieState || cookieState !== state) return fail('social_state');
  const entry = consumeSocialState(state);
  if (!entry || entry.provider !== provider) return fail('social_state');

  const bindMode = Boolean(entry.bindUserId);
  // 绑定回调必须由发起绑定的同一个已登录用户完成 不能只信任 state 中记录的 userId
  if (bindMode) {
    const session = await auth();
    if (!session?.user?.id || session.user.id !== entry.bindUserId) {
      return fail('social_session', true);
    }
  }

  const code = pickSocialCode(query);
  if (!code) return fail('social_denied', bindMode);

  const site = await getSiteSetting();
  if (!isSocialProviderReady(site, provider)) return fail('social_unavailable', bindMode);

  const redirectUri = `${resolveOrigin(req)}/api/auth/social/callback/${provider}`;
  try {
    const profile = await completeSocialLogin(site, provider, {
      code,
      redirectUri,
      params: query,
    });

    // 绑定模式：把该第三方身份绑定到当前已登录账号（同一平台只保留一个绑定）
    if (entry.bindUserId) {
      const identityProvider = buildSocialIdentityProvider(provider);
      const taken = await db.identity.findUnique({
        where: { provider_identifier: { provider: identityProvider, identifier: profile.id } },
        select: { userId: true },
      });
      if (taken && taken.userId !== entry.bindUserId) {
        return fail('conflict', true);
      }
      const bindUserId = entry.bindUserId;
      const profileData = serializeProfileSnapshot({
        provider,
        title: provider,
        profile,
      });
      await db.$transaction(async (tx) => {
        await tx.identity.deleteMany({
          where: {
            userId: bindUserId,
            provider: identityProvider,
            NOT: { identifier: profile.id },
          },
        });
        await tx.identity.upsert({
          where: { provider_identifier: { provider: identityProvider, identifier: profile.id } },
          create: {
            userId: bindUserId,
            provider: identityProvider,
            identifier: profile.id,
            authUrl: provider,
            profileData,
            lastUsedAt: new Date(),
          },
          update: {
            userId: bindUserId,
            authUrl: provider,
            profileData,
            lastUsedAt: new Date(),
          },
        });
      });
      invalidateUserAvatarCache(bindUserId);
      return redirectTo(`/uc/profile?tab=identity&socialBound=${encodeURIComponent(provider)}`);
    }

    const ticket = createBridgeTicket(provider, profile, entry.returnTo);
    return redirectTo(
      `/signin/social-bridge?ticket=${encodeURIComponent(ticket)}&callbackUrl=${encodeURIComponent(
        entry.returnTo
      )}&remember=${entry.rememberMe === false ? '0' : '1'}`
    );
  } catch (err) {
    console.warn('[social-login] 回调失败', provider, err instanceof Error ? err.message : err);
    return fail('social_failed', bindMode);
  }
}
