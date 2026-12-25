// app/api/profile/reauth/route.ts — 敏感操作二次验证（刷新当前会话的验证时间）
// 需要登录：校验当前密码或已绑定 Authenticator 的 6 位动态码 通过后 15 分钟内可执行敏感操作
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { markSessionReauth } from '@/lib/step-up';
import { verifyTotpCodeStep } from '@/lib/totp';
import { isRateLimited } from '@/lib/comment/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  password: z.string().max(200).optional(),
  code: z.string().max(12).optional(),
});

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id || !session.user.sessionToken) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  const userId = session.user.id;
  if (isRateLimited(`profile-reauth:${userId}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: '操作过于频繁 请稍后再试' }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: '参数不正确' }, { status: 400 });
  }
  const password = (parsed.data.password || '').trim();
  const code = (parsed.data.code || '').replace(/\s+/g, '');
  if (!password && !code) {
    return NextResponse.json({ error: '请输入当前密码或验证器动态码' }, { status: 400 });
  }

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { passwordHash: true },
  });
  if (!user) return NextResponse.json({ error: '用户不存在' }, { status: 404 });

  let verified = false;
  if (password && user.passwordHash) {
    verified = await bcrypt.compare(password, user.passwordHash);
  }
  if (!verified && code) {
    const list = await db.authenticatorCredential.findMany({
      where: { userId, verifiedAt: { not: null }, secret: { not: null } },
      select: { id: true, secret: true, lastUsedStep: true },
    });
    for (const credential of list) {
      if (!credential.secret) continue;
      const step = verifyTotpCodeStep(credential.secret, code);
      if (step === null) continue;
      if (credential.lastUsedStep !== null && step <= credential.lastUsedStep) continue;
      // 原子消费时间步 防止同一动态码重放
      const updated = await db.authenticatorCredential.updateMany({
        where: {
          id: credential.id,
          OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }],
        },
        data: { lastUsedStep: step, lastUsedAt: new Date() },
      });
      if (updated.count === 1) {
        verified = true;
        break;
      }
    }
  }
  if (!verified) {
    return NextResponse.json({ error: '验证失败 请检查密码或动态码' }, { status: 400 });
  }

  const ok = await markSessionReauth(session.user.sessionToken);
  if (!ok) {
    return NextResponse.json({ error: '当前会话已失效 请重新登录' }, { status: 401 });
  }
  return NextResponse.json({ ok: true, verifiedAt: new Date().toISOString() });
}
