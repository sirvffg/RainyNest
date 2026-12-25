// app/api/profile/passkeys/verify/route.ts — 校验通行密钥注册结果并保存凭证（需登录）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { verifyRegistrationResponse } from '@simplewebauthn/server';
import type { RegistrationResponseJSON } from '@simplewebauthn/types';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { isRateLimited } from '@/lib/comment/rate-limit';
import {
  PASSKEY_CHALLENGE_COOKIE,
  consumePasskeyChallenge,
  decodePasskeyChallenge,
  describePasskeyDevice,
  passkeyCookieOptions,
  resolveWebAuthnContext,
} from '@/lib/passkey';
import { requireStepUp } from '@/lib/step-up';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  response: z.any(),
  name: z.string().trim().max(40).optional(),
});

function clearChallenge(res: NextResponse) {
  res.cookies.set(PASSKEY_CHALLENGE_COOKIE, '', { ...passkeyCookieOptions(), maxAge: 0 });
  return res;
}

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
    return clearChallenge(NextResponse.json({ error: '站点未开启通行密钥登录' }, { status: 403 }));
  }

  const challengePayload = decodePasskeyChallenge(req.cookies.get(PASSKEY_CHALLENGE_COOKIE)?.value);
  if (!challengePayload || challengePayload.type !== 'registration' || challengePayload.userId !== userId) {
    return clearChallenge(NextResponse.json({ error: '验证已过期 请重新添加' }, { status: 400 }));
  }
  if (!consumePasskeyChallenge(challengePayload.challenge)) {
    return clearChallenge(NextResponse.json({ error: '验证已过期 请重新添加' }, { status: 400 }));
  }

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success || !parsed.data.response || typeof parsed.data.response !== 'object') {
    return clearChallenge(NextResponse.json({ error: '通行密钥数据不完整' }, { status: 400 }));
  }

  const ctx = resolveWebAuthnContext((name) => req.headers.get(name));
  try {
    const verification = await verifyRegistrationResponse({
      response: parsed.data.response as RegistrationResponseJSON,
      expectedChallenge: challengePayload.challenge,
      expectedOrigin: ctx.origin,
      expectedRPID: ctx.rpID,
      requireUserVerification: true,
    });
    const info = verification.registrationInfo;
    if (!verification.verified || !info) {
      return clearChallenge(NextResponse.json({ error: '通行密钥验证失败 请重试' }, { status: 400 }));
    }

    const credentialId = Buffer.from(info.credentialID).toString('base64url');
    const exists = await db.passkeyCredential.findUnique({
      where: { credentialId },
      select: { id: true },
    });
    if (exists) {
      return clearChallenge(NextResponse.json({ error: '该通行密钥已绑定' }, { status: 409 }));
    }

    const rawTransports = (parsed.data.response as { response?: { transports?: unknown } })?.response?.transports;
    const transports = Array.isArray(rawTransports)
      ? rawTransports.filter((item): item is string => typeof item === 'string')
      : [];
    const name = parsed.data.name?.trim() || describePasskeyDevice(req.headers.get('user-agent'));

    const created = await db.passkeyCredential.create({
      data: {
        userId,
        credentialId,
        publicKey: Buffer.from(info.credentialPublicKey),
        counter: info.counter || 0,
        transports: transports.length ? JSON.stringify(transports) : null,
        deviceType: info.credentialDeviceType || null,
        backedUp: Boolean(info.credentialBackedUp),
        aaguid: info.aaguid || null,
        name,
      },
      select: { id: true, name: true },
    });

    return clearChallenge(NextResponse.json({ ok: true, id: created.id, name: created.name }, { status: 201 }));
  } catch {
    return clearChallenge(NextResponse.json({ error: '通行密钥验证失败 请重试' }, { status: 400 }));
  }
}
