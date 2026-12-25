// app/api/profile/authenticator/verify/route.ts — 校验 6 位动态码并完成 Authenticator 绑定或换绑
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { verifyTotpCodeStep } from '@/lib/totp';
import { requireStepUp } from '@/lib/step-up';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  id: z.string().trim().min(1),
  code: z.string().transform((value) => value.replace(/\D/g, '')).pipe(z.string().length(6)),
});

export async function POST(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });
  const stepUp = await requireStepUp(session);
  if (stepUp) return stepUp;
  if (isRateLimited(`authenticator-verify:${userId}`, 20, 10 * 60_000)) {
    return NextResponse.json({ error: '操作过于频繁，请稍后再试' }, { status: 429 });
  }

  const site = await getSiteSetting();
  if (site.enableAuthenticator !== true) {
    return NextResponse.json({ error: '站点未开启 Authenticator 登录' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: '请输入 6 位数字验证码' }, { status: 400 });
  }

  const credential = await db.authenticatorCredential.findFirst({
    where: { id: parsed.data.id, userId },
    select: { id: true, secret: true, pendingSecret: true, verifiedAt: true },
  });
  if (!credential) {
    return NextResponse.json({ error: '未找到对应的 Authenticator 验证器' }, { status: 404 });
  }
  if (!credential.pendingSecret) {
    return NextResponse.json({ error: '请先发起绑定或换绑' }, { status: 400 });
  }
  const step = verifyTotpCodeStep(credential.pendingSecret, parsed.data.code);
  if (step === null) {
    return NextResponse.json({ error: '验证码错误或已过期' }, { status: 400 });
  }

  const isRebind = Boolean(credential.verifiedAt && credential.secret);
  await db.authenticatorCredential.update({
    where: { id: credential.id },
    data: {
      secret: credential.pendingSecret,
      pendingSecret: null,
      verifiedAt: credential.verifiedAt ?? new Date(),
      lastUsedStep: step,
    },
  });
  return NextResponse.json({ ok: true, rebound: isRebind, id: credential.id });
}
