// app/api/auth/passkey/options/route.ts — 生成通行密钥登录参数（公开匿名）
// 匿名开放原因：登录前尚未获得会话 需要先拿到 WebAuthn 挑战；接口只返回随机挑战与 RP 信息，
// 不泄露账号数据，并按 IP 限流；验证结果由 NextAuth passkey 凭证提供者校验。
import { NextResponse, NextRequest } from 'next/server';
import { generateAuthenticationOptions } from '@simplewebauthn/server';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import {
  PASSKEY_CHALLENGE_COOKIE,
  PASSKEY_CHALLENGE_TTL_SECONDS,
  encodePasskeyChallenge,
  passkeyCookieOptions,
  resolveWebAuthnContext,
} from '@/lib/passkey';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const site = await getSiteSetting();
  if (site.enablePasskey !== true) {
    return NextResponse.json({ error: '站点未开启通行密钥登录' }, { status: 403 });
  }
  const ip = resolveClientIp(req.headers, site) || 'unknown';
  if (isRateLimited(`passkey-login-options:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: '请求过于频繁，请稍后再试' }, { status: 429 });
  }

  const total = await db.passkeyCredential.count();
  if (total === 0) {
    return NextResponse.json({ error: '尚未绑定通行密钥 请先登录后在个人中心添加' }, { status: 404 });
  }

  const { rpID } = resolveWebAuthnContext((name) => req.headers.get(name));
  try {
    const options = await generateAuthenticationOptions({
      rpID,
      timeout: 60_000,
      userVerification: 'preferred',
    });
    const res = NextResponse.json(options);
    res.cookies.set(
      PASSKEY_CHALLENGE_COOKIE,
      encodePasskeyChallenge({
        challenge: options.challenge,
        type: 'authentication',
        exp: Date.now() + PASSKEY_CHALLENGE_TTL_SECONDS * 1000,
      }),
      passkeyCookieOptions()
    );
    return res;
  } catch {
    return NextResponse.json({ error: '无法发起通行密钥验证 请确认站点环境支持 WebAuthn' }, { status: 500 });
  }
}
