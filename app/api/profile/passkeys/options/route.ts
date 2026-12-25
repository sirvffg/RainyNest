// app/api/profile/passkeys/options/route.ts — 生成通行密钥注册参数（需登录）
import { NextResponse, NextRequest } from 'next/server';
import { generateRegistrationOptions } from '@simplewebauthn/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { isRateLimited } from '@/lib/comment/rate-limit';
import {
  PASSKEY_CHALLENGE_COOKIE,
  PASSKEY_CHALLENGE_TTL_SECONDS,
  encodePasskeyChallenge,
  parseTransports,
  passkeyCookieOptions,
  resolveWebAuthnContext,
} from '@/lib/passkey';
import { requireStepUp } from '@/lib/step-up';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });
  const stepUp = await requireStepUp(session);
  if (stepUp) return stepUp;
  if (isRateLimited(`passkey-register:${userId}`, 20, 10 * 60_000)) {
    return NextResponse.json({ error: '操作过于频繁，请稍后再试' }, { status: 429 });
  }

  const site = await getSiteSetting();
  if (site.enablePasskey !== true) {
    return NextResponse.json({ error: '站点未开启通行密钥登录' }, { status: 403 });
  }

  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      username: true,
      displayName: true,
      passkeys: { select: { credentialId: true, transports: true } },
    },
  });
  if (!user) return NextResponse.json({ error: '用户不存在' }, { status: 404 });

  const { rpID } = resolveWebAuthnContext((name) => req.headers.get(name));

  try {
    const options = await generateRegistrationOptions({
      rpName: site.title?.trim() || 'RainyNest',
      rpID,
      userID: Buffer.from(user.id).toString('base64url'),
      userName: user.username,
      userDisplayName: user.displayName || user.username,
      timeout: 60_000,
      attestationType: 'none',
      excludeCredentials: user.passkeys.map((item) => ({
        id: new Uint8Array(Buffer.from(item.credentialId, 'base64url')),
        type: 'public-key' as const,
        transports: parseTransports(item.transports),
      })),
      authenticatorSelection: {
        residentKey: 'required',
        userVerification: 'required',
      },
    });

    const res = NextResponse.json(options);
    res.cookies.set(
      PASSKEY_CHALLENGE_COOKIE,
      encodePasskeyChallenge({
        challenge: options.challenge,
        type: 'registration',
        userId,
        exp: Date.now() + PASSKEY_CHALLENGE_TTL_SECONDS * 1000,
      }),
      passkeyCookieOptions()
    );
    return res;
  } catch {
    return NextResponse.json({ error: '无法发起通行密钥注册 请确认站点环境支持 WebAuthn' }, { status: 500 });
  }
}
