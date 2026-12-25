// app/api/profile/social-bindings/route.ts — 解除当前账号的第三方账号绑定
import { NextResponse, NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { buildSocialIdentityProvider, isKnownSocialProvider } from '@/lib/social-providers';
import {
  buildPluginAuthIdentityProvider,
  parsePluginAuthId,
} from '@/lib/plugin/auth-providers';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { invalidateUserAvatarCache } from '@/lib/avatar';
import { requireStepUp } from '@/lib/step-up';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });
  const stepUp = await requireStepUp(session);
  if (stepUp) return stepUp;

  const provider = req.nextUrl.searchParams.get('provider') || '';
  const parsedPlugin = parsePluginAuthId(provider);
  let identityProvider: string;
  if (parsedPlugin) {
    identityProvider = buildPluginAuthIdentityProvider(parsedPlugin.slug, parsedPlugin.key);
  } else if (isKnownSocialProvider(provider)) {
    identityProvider = buildSocialIdentityProvider(provider);
  } else {
    return NextResponse.json({ error: '不支持的第三方登录方式' }, { status: 400 });
  }
  if (isRateLimited(`social-unbind:${userId}`, 20, 10 * 60_000)) {
    return NextResponse.json({ error: '操作过于频繁，请稍后再试' }, { status: 429 });
  }

  await db.identity.deleteMany({ where: { userId, provider: identityProvider } });
  invalidateUserAvatarCache(userId);
  return NextResponse.json({ ok: true });
}
