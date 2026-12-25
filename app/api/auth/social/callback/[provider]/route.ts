// app/api/auth/social/callback/[provider]/route.ts — 内置社交登录回调
import { NextResponse, NextRequest } from 'next/server';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import {
  buildSocialIdentityProvider,
  completeSocialLogin,
  isKnownSocialProvider,
  isSocialProviderReady,
  pickSocialCode,
} from '@/lib/social-providers';
import { consumeSocialState, createBridgeTicket } from '@/lib/social-oauth-store';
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
  const fail = (reason: string) =>
    NextResponse.redirect(new URL(`/signin?error=${reason}`, req.url));

  if (!isKnownSocialProvider(provider)) return fail('social_invalid');

  const query = req.nextUrl.searchParams;
  const state = query.get('state') || '';
  const entry = consumeSocialState(state);
  if (!entry || entry.provider !== provider) return fail('social_state');

  const code = pickSocialCode(query);
  if (!code) return fail('social_denied');

  const site = await getSiteSetting();
  if (!isSocialProviderReady(site, provider)) return fail('social_unavailable');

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
        return NextResponse.redirect(
          new URL('/uc/profile?tab=identity&socialError=conflict', req.url)
        );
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
      return NextResponse.redirect(
        new URL(`/uc/profile?tab=identity&socialBound=${encodeURIComponent(provider)}`, req.url)
      );
    }

    const ticket = createBridgeTicket(provider, profile, entry.returnTo);
    return NextResponse.redirect(
      new URL(`/signin/social-bridge?ticket=${encodeURIComponent(ticket)}`, req.url)
    );
  } catch (err) {
    console.warn('[social-login] 回调失败', provider, err instanceof Error ? err.message : err);
    if (entry.bindUserId) {
      return NextResponse.redirect(
        new URL('/uc/profile?tab=identity&socialError=failed', req.url)
      );
    }
    return fail('social_failed');
  }
}
