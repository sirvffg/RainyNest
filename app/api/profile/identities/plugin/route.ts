// app/api/profile/identities/plugin/route.ts — 绑定插件提供的表单登录方式
// 插件只负责校验用户输入并返回归一化资料，冲突检查、落库、头像缓存刷新由宿主统一处理。
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { invalidateUserAvatarCache } from '@/lib/avatar';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { requireStepUp } from '@/lib/step-up';
import { serializeProfileSnapshot } from '@/lib/identity-profile';
import { bootPlugins } from '@/lib/plugin/engine';
import {
  buildPluginAuthIdentityProvider,
  getEffectivePluginAuthProvider,
  normalizePluginAuthProfile,
  parsePluginAuthId,
} from '@/lib/plugin/auth-providers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bindSchema = z.object({
  provider: z.string().trim().min(1).max(120),
  fields: z.record(z.string(), z.string().max(500)).optional().default({}),
});

export async function POST(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });
  const stepUp = await requireStepUp(session);
  if (stepUp) return stepUp;

  if (isRateLimited(`profile-plugin-bind:${userId}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: '操作过于频繁，请稍后再试' }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const parsed = bindSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: '绑定参数不正确' }, { status: 400 });
  }

  const parsedId = parsePluginAuthId(parsed.data.provider);
  if (!parsedId) return NextResponse.json({ error: '不支持的登录方式' }, { status: 400 });

  await bootPlugins();
  const provider = await getEffectivePluginAuthProvider(parsedId.slug, parsedId.key);
  if (!provider || provider.group !== 'form') {
    return NextResponse.json({ error: '该登录方式不支持账号密码绑定' }, { status: 400 });
  }
  if (!provider.enabled || !provider.ready) {
    return NextResponse.json({ error: '该登录方式尚未启用或配置不完整' }, { status: 400 });
  }
  if (provider.def.supportsBinding !== true) {
    return NextResponse.json({ error: '该登录方式不支持绑定' }, { status: 400 });
  }

  const fields: Record<string, string> = {};
  for (const field of provider.loginFields) {
    const value = parsed.data.fields[field.key];
    if (typeof value === 'string') fields[field.key] = value;
    if (field.required !== false && !String(fields[field.key] ?? '').trim()) {
      return NextResponse.json({ error: `请填写${field.label}` }, { status: 400 });
    }
  }

  let rawProfile;
  try {
    rawProfile = await provider.def.verify!({
      fields,
      config: provider.config,
      action: 'bind',
    });
  } catch (err) {
    console.warn(`[plugin-auth] ${provider.id} 绑定校验异常：`, err);
    return NextResponse.json({ error: '验证失败 请检查填写内容' }, { status: 400 });
  }
  const profile = normalizePluginAuthProfile(rawProfile);
  if (!profile) {
    return NextResponse.json({ error: '验证失败 请检查填写内容' }, { status: 400 });
  }

  const identityProvider = buildPluginAuthIdentityProvider(parsedId.slug, parsedId.key);
  const taken = await db.identity.findUnique({
    where: { provider_identifier: { provider: identityProvider, identifier: profile.id } },
    select: { userId: true },
  });
  if (taken && taken.userId !== userId) {
    return NextResponse.json({ error: '该账号已绑定其他本地账号' }, { status: 409 });
  }

  const profileData = serializeProfileSnapshot({
    provider: provider.id,
    title: provider.def.title,
    profile: {
      ...profile,
      pluginSlug: provider.pluginSlug,
      pluginKey: provider.key,
      pluginName: provider.pluginName,
    },
  });
  await db.$transaction(async (tx) => {
    // 同一登录方式只保留一个绑定，绑定新身份时替换旧绑定
    await tx.identity.deleteMany({
      where: { userId, provider: identityProvider, NOT: { identifier: profile.id } },
    });
    await tx.identity.upsert({
      where: { provider_identifier: { provider: identityProvider, identifier: profile.id } },
      create: {
        userId,
        provider: identityProvider,
        identifier: profile.id,
        authUrl: provider.id,
        profileData,
        lastUsedAt: new Date(),
      },
      update: {
        userId,
        authUrl: provider.id,
        profileData,
        lastUsedAt: new Date(),
      },
    });
  });
  invalidateUserAvatarCache(userId);
  return NextResponse.json({ ok: true, identifier: profile.id });
}
