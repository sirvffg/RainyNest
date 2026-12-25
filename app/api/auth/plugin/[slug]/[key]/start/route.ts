// app/api/auth/plugin/[slug]/[key]/start/route.ts — 发起插件提供的 OAuth2 登录方式
// 宿主校验启用状态与配置后生成 state，调用插件的 authorize 回调拿到第三方授权地址并跳转。
import { NextResponse, NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { bootPlugins } from '@/lib/plugin/engine';
import { getEffectivePluginAuthProvider, parsePluginAuthId } from '@/lib/plugin/auth-providers';
import {
  OAUTH_STATE_COOKIE,
  createSocialState,
  oauthStateCookieOptions,
} from '@/lib/social-oauth-store';
import { hasRecentVerification } from '@/lib/step-up';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string; key: string }> };

function resolveOrigin(req: NextRequest): string {
  const env = process.env.AUTH_URL || process.env.NEXTAUTH_URL;
  if (env) return env.replace(/\/+$/, '');
  const proto = req.headers.get('x-forwarded-proto') || req.nextUrl.protocol.replace(':', '');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || req.nextUrl.host;
  return `${proto}://${host}`;
}

export async function GET(req: NextRequest, { params }: Params) {
  const { slug, key } = await params;
  const bindMode = req.nextUrl.searchParams.get('bind') === '1';
  const fail = (reason: string) =>
    bindMode
      ? NextResponse.redirect(new URL(`/uc/profile?tab=identity&socialError=${reason}`, req.url))
      : NextResponse.redirect(new URL(`/signin?error=${reason}`, req.url));

  const providerId = `plugin:${slug}:${key}`;
  const parsed = parsePluginAuthId(providerId);
  if (!parsed) return fail('plugin_invalid');

  await bootPlugins();
  const provider = await getEffectivePluginAuthProvider(parsed.slug, parsed.key);
  if (!provider || provider.group !== 'oauth2') return fail('plugin_invalid');
  if (!provider.enabled || !provider.ready) return fail('plugin_unavailable');

  let bindUserId: string | undefined;
  if (bindMode) {
    if (provider.def.supportsBinding !== true) return fail('plugin_bind_disabled');
    const session = await auth();
    bindUserId = session?.user?.id;
    if (!bindUserId) {
      return NextResponse.redirect(
        new URL('/signin?redirect=%2Fuc%2Fprofile%3Ftab%3Didentity', req.url)
      );
    }
    // 绑定第三方账号属于敏感操作 需要最近一次登录/重新验证在有效窗口内
    if (!(await hasRecentVerification(session?.user?.sessionToken))) {
      return fail('reauth');
    }
  }

  const returnTo = req.nextUrl.searchParams.get('callbackUrl') || '/';
  const rememberMe = req.nextUrl.searchParams.get('remember') !== '0';
  const state = createSocialState(
    provider.id,
    bindMode ? '/uc/profile?tab=identity' : returnTo,
    bindUserId,
    rememberMe
  );
  const redirectUri = `${resolveOrigin(req)}/api/auth/plugin/${slug}/${key}/callback`;

  try {
    const target = await provider.def.authorize!({
      config: provider.config,
      redirectUri,
      state,
      requestUrl: req.url,
    });
    if (typeof target !== 'string' || !/^https?:\/\//i.test(target.trim())) {
      return fail('plugin_error');
    }
    const res = NextResponse.redirect(target.trim());
    res.cookies.set(OAUTH_STATE_COOKIE, state, oauthStateCookieOptions());
    return res;
  } catch (err) {
    console.warn(`[plugin-auth] ${provider.id} authorize 失败：`, err);
    return fail('plugin_error');
  }
}
