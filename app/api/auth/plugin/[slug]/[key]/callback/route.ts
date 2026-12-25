// app/api/auth/plugin/[slug]/[key]/callback/route.ts — 插件 OAuth2 登录方式统一回调
// 宿主校验一次性 state 与配置后调用插件 exchange 换取归一化资料，再统一处理绑定 / 登录票据。
import { NextResponse, NextRequest } from 'next/server';
import { db } from '@/lib/prisma';
import { bootPlugins } from '@/lib/plugin/engine';
import {
  buildPluginAuthIdentityProvider,
  getEffectivePluginAuthProvider,
  normalizePluginAuthProfile,
  parsePluginAuthId,
} from '@/lib/plugin/auth-providers';
import { consumeSocialState, createBridgeTicket } from '@/lib/social-oauth-store';
import { serializeProfileSnapshot } from '@/lib/identity-profile';
import { invalidateUserAvatarCache } from '@/lib/avatar';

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
  const query = req.nextUrl.searchParams;
  const providerId = `plugin:${slug}:${key}`;
  const parsed = parsePluginAuthId(providerId);
  const fail = (reason: string, bindMode = false) =>
    bindMode
      ? NextResponse.redirect(new URL(`/uc/profile?tab=identity&socialError=${reason}`, req.url))
      : NextResponse.redirect(new URL(`/signin?error=${reason}`, req.url));
  if (!parsed) return fail('plugin_invalid');

  const state = query.get('state') || '';
  const entry = consumeSocialState(state);
  if (!entry || entry.provider !== providerId) return fail('plugin_state');

  const bindMode = Boolean(entry.bindUserId);
  if (query.get('error')) return fail('plugin_denied', bindMode);
  const code = query.get('code') || '';
  if (!code) return fail('plugin_denied', bindMode);

  await bootPlugins();
  const provider = await getEffectivePluginAuthProvider(parsed.slug, parsed.key);
  if (!provider || provider.group !== 'oauth2') return fail('plugin_invalid', bindMode);
  if (!provider.enabled || !provider.ready) return fail('plugin_unavailable', bindMode);

  const redirectUri = `${resolveOrigin(req)}/api/auth/plugin/${slug}/${key}/callback`;
  const extraParams: Record<string, string> = {};
  query.forEach((value, name) => {
    if (name !== 'state' && name !== 'code') extraParams[name] = value;
  });

  try {
    const rawProfile = await provider.def.exchange!({
      config: provider.config,
      code,
      redirectUri,
      state,
      params: extraParams,
      requestUrl: req.url,
    });
    const profile = normalizePluginAuthProfile(rawProfile);
    if (!profile) return fail('plugin_failed', bindMode);

    // 绑定模式：把该插件身份绑定到当前已登录账号（同一方式只保留一个绑定）
    if (entry.bindUserId) {
      if (provider.def.supportsBinding !== true) return fail('plugin_bind_disabled', true);
      const identityProvider = buildPluginAuthIdentityProvider(slug, key);
      const taken = await db.identity.findUnique({
        where: { provider_identifier: { provider: identityProvider, identifier: profile.id } },
        select: { userId: true },
      });
      if (taken && taken.userId !== entry.bindUserId) return fail('conflict', true);
      const bindUserId = entry.bindUserId;
      const profileData = serializeProfileSnapshot({
        provider: provider.id,
        title: provider.def.title,
        profile: {
          ...profile,
          pluginSlug: slug,
          pluginKey: key,
          pluginName: provider.pluginName,
        },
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
            authUrl: provider.id,
            profileData,
            lastUsedAt: new Date(),
          },
          update: {
            userId: bindUserId,
            authUrl: provider.id,
            profileData,
            lastUsedAt: new Date(),
          },
        });
      });
      invalidateUserAvatarCache(bindUserId);
      return NextResponse.redirect(
        new URL(`/uc/profile?tab=identity&socialBound=${encodeURIComponent(provider.id)}`, req.url)
      );
    }

    // 登录模式：资料交给宿主统一解析账号 / 自动绑定 / 可选自动建号
    const ticket = createBridgeTicket(
      provider.id,
      {
        id: profile.id,
        name: profile.name,
        email: profile.email,
        image: profile.image,
        unionId: profile.unionId,
        raw: profile.raw,
      },
      entry.returnTo,
      { slug, key }
    );
    return NextResponse.redirect(
      new URL(`/signin/social-bridge?ticket=${encodeURIComponent(ticket)}`, req.url)
    );
  } catch (err) {
    console.warn(`[plugin-auth] ${provider.id} 回调失败：`, err);
    return fail('plugin_failed', bindMode);
  }
}
