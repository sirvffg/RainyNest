// app/api/profile/email/route.ts — 当前登录用户修改邮箱
// 普通用户必须通过邮箱验证码；超级管理员保存邮箱无需验证
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled } from '@/lib/notify/inbox';
import { hasPermission } from '@/lib/api-auth';
import { sendVerificationCode, verifyCode } from '@/lib/verification';
import { isRateLimited } from '@/lib/comment/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  email: z.string().trim().email('邮箱格式不正确').max(120),
  code: z.string().max(10).optional(),
});

async function getAuth() {
  const session = await auth();
  return {
    userId: session?.user?.id ?? null,
    isSuperAdmin: hasPermission(session, '*'),
  };
}

// POST：向新邮箱发送验证码
export async function POST(req: NextRequest) {
  const { userId } = await getAuth();
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const site = await getSiteSetting();
  if (!isMailChannelEnabled(site)) {
    return NextResponse.json({ error: '站点暂未开启邮件通道' }, { status: 503 });
  }
  if (isRateLimited(`profile-email:${userId}`, 5, 10 * 60_000)) {
    return NextResponse.json({ error: '操作过于频繁，请稍后再试' }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const email = parsed.data.email;

  const taken = await db.user.findFirst({
    where: { email, NOT: { id: userId } },
    select: { id: true },
  });
  if (taken) return NextResponse.json({ error: '该邮箱已被其他账号使用' }, { status: 409 });

  try {
    const result = await sendVerificationCode({ target: email, channel: 'EMAIL', purpose: 'BIND' });
    return NextResponse.json({ ok: true, expiresIn: result.expiresIn });
  } catch (err) {
    const message = err instanceof Error ? err.message : '验证码发送失败';
    return NextResponse.json({ error: message }, { status: message.includes('频繁') ? 429 : 500 });
  }
}

// PUT：校验验证码并保存邮箱（超级管理员无需验证码）
export async function PUT(req: NextRequest) {
  const { userId, isSuperAdmin } = await getAuth();
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const email = parsed.data.email;

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerified: true },
  });
  if (!user) return NextResponse.json({ error: '用户不存在' }, { status: 404 });

  // 邮箱没有变化时：已验证直接成功；未验证需完成验证码校验（超级管理员免验证）
  if (email === user.email) {
    let verifiedAt = user.emailVerified;
    if (!verifiedAt) {
      if (!isSuperAdmin) {
        const code = (parsed.data.code || '').trim();
        if (!code) return NextResponse.json({ error: '请填写邮箱验证码' }, { status: 400 });
        const valid = await verifyCode({ target: email, code, channel: 'EMAIL', purpose: 'BIND' });
        if (!valid) return NextResponse.json({ error: '验证码不正确或已过期' }, { status: 400 });
      }
      verifiedAt = new Date();
      await db.user.update({
        where: { id: userId },
        data: { emailVerified: verifiedAt },
      });
      return NextResponse.json({
        ok: true,
        email,
        emailVerified: verifiedAt.toISOString(),
        verifiedNow: true,
      });
    }
    return NextResponse.json({
      ok: true,
      email,
      emailVerified: verifiedAt.toISOString(),
      unchanged: true,
    });
  }

  const taken = await db.user.findFirst({
    where: { email, NOT: { id: userId } },
    select: { id: true },
  });
  if (taken) return NextResponse.json({ error: '该邮箱已被其他账号使用' }, { status: 409 });

  if (!isSuperAdmin) {
    const code = (parsed.data.code || '').trim();
    if (!code) return NextResponse.json({ error: '请填写邮箱验证码' }, { status: 400 });
    const valid = await verifyCode({ target: email, code, channel: 'EMAIL', purpose: 'BIND' });
    if (!valid) return NextResponse.json({ error: '验证码不正确或已过期' }, { status: 400 });
  }

  const verifiedAt = new Date();
  await db.user.update({
    where: { id: userId },
    data: { email, emailVerified: verifiedAt },
  });
  return NextResponse.json({ ok: true, email, emailVerified: verifiedAt.toISOString() });
}
