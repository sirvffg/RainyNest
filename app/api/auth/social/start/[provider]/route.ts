// app/api/auth/social/start/[provider]/route.ts — 发起内置社交登录（跳转第三方授权页）
import { NextResponse, NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { getSiteSetting } from '@/lib/site';
import {
  buildSocialAuthorizeUrl,
  isKnownSocialProvider,
  isSocialProviderReady,
} from '@/lib/social-providers';
import {
  OAUTH_STATE_COOKIE,
  createSocialState,
  oauthStateCookieOptions,
} from '@/lib/social-oauth-store';
import { hasRecentVerification } from '@/lib/step-up';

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
  const fail = (reason: string) =>
    NextResponse.redirect(new URL(`/signin?error=${reason}`, req.url));

  if (!isKnownSocialProvider(provider)) return fail('social_invalid');
  const site = await getSiteSetting();
  if (!isSocialProviderReady(site, provider)) return fail('social_unavailable');

  const bindMode = req.nextUrl.searchParams.get('bind') === '1';
  let bindUserId: string | undefined;
  if (bindMode) {
    const session = await auth();
    bindUserId = session?.user?.id;
    if (!bindUserId) {
      return NextResponse.redirect(
        new URL('/signin?redirect=%2Fuc%2Fprofile%3Ftab%3Didentity', req.url)
      );
    }
    // 绑定第三方账号属于敏感操作 需要最近一次登录/重新验证在有效窗口内
    if (!(await hasRecentVerification(session?.user?.sessionToken))) {
      return NextResponse.redirect(
        new URL('/uc/profile?tab=identity&socialError=reauth', req.url)
      );
    }
  }
  const returnTo = req.nextUrl.searchParams.get('callbackUrl') || '/';
  const rememberMe = req.nextUrl.searchParams.get('remember') !== '0';
  const state = createSocialState(
    provider,
    bindMode ? '/uc/profile?tab=identity' : returnTo,
    bindUserId,
    rememberMe
  );
  const redirectUri = `${resolveOrigin(req)}/api/auth/social/callback/${provider}`;

  try {
    const url = buildSocialAuthorizeUrl(site, provider, {
      state,
      redirectUri,
      userAgent: req.headers.get('user-agent') || '',
    });
    const res = NextResponse.redirect(url);
    res.cookies.set(OAUTH_STATE_COOKIE, state, oauthStateCookieOptions());
    return res;
  } catch {
    return fail('social_error');
  }
}
