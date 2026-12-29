// app/api/profile/email/route.ts — 当前登录用户修改邮箱
// 必须通过邮箱验证码验证（所有账号一致 不区分超级管理员）且需要最近的身份验证
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting, isEmailDomainAllowed } from '@/lib/site';
import { isMailChannelEnabled } from '@/lib/notify/inbox';
import { sendVerificationCode, verifyCode } from '@/lib/verification';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { validateEmailPolicy } from '@/lib/email-policy';
import { syncLinkContactForUser } from '@/lib/link/contact';
import {
  hasCanonicalEmailConflict,
  isEmailTaken,
  normalizeEmail,
} from '@/lib/user-lookup';
import { requireStepUp } from '@/lib/step-up';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  email: z.string().trim().email('邮箱格式不正确').max(120),
  code: z.string().max(10).optional(),
});

/** 邮箱格式 / 域名 / 格式策略校验 */
function validateTargetEmail(
  email: string,
  site: Awaited<ReturnType<typeof getSiteSetting>>
): string | null {
  if (!isEmailDomainAllowed(email, site.allowedEmailDomains)) {
    return '该邮箱域名不允许使用';
  }
  return validateEmailPolicy(email, site);
}

// POST：向新邮箱发送验证码
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: '未登录' }, { status: 401 });
  const stepUp = await requireStepUp(session);
  if (stepUp) return stepUp;
  const userId = session.user.id;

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
  const email = normalizeEmail(parsed.data.email);
  const formatError = validateTargetEmail(email, site);
  if (formatError) return NextResponse.json({ error: formatError }, { status: 400 });

  if (await isEmailTaken(email, userId)) {
    return NextResponse.json({ error: '该邮箱已被其他账号使用' }, { status: 409 });
  }
  if (await hasCanonicalEmailConflict(email, userId)) {
    return NextResponse.json({ error: '该邮箱已被其他账号使用' }, { status: 409 });
  }

  try {
    const result = await sendVerificationCode({ target: email, channel: 'EMAIL', purpose: 'BIND' });
    return NextResponse.json({ ok: true, expiresIn: result.expiresIn });
  } catch (err) {
    const message = err instanceof Error ? err.message : '验证码发送失败';
    return NextResponse.json({ error: message }, { status: message.includes('频繁') ? 429 : 500 });
  }
}

// PUT：校验验证码并保存邮箱（所有账号都必须完成邮箱验证）
export async function PUT(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: '未登录' }, { status: 401 });
  const stepUp = await requireStepUp(session);
  if (stepUp) return stepUp;
  const userId = session.user.id;

  const site = await getSiteSetting();
  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const email = normalizeEmail(parsed.data.email);
  const formatError = validateTargetEmail(email, site);
  if (formatError) return NextResponse.json({ error: formatError }, { status: 400 });

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerified: true },
  });
  if (!user) return NextResponse.json({ error: '用户不存在' }, { status: 404 });

  // 邮箱没有变化时：已验证直接成功；未验证需完成验证码校验
  if (email === normalizeEmail(user.email)) {
    if (user.emailVerified) {
      return NextResponse.json({
        ok: true,
        email,
        emailVerified: user.emailVerified.toISOString(),
        unchanged: true,
      });
    }
    const code = (parsed.data.code || '').trim();
    if (!code) return NextResponse.json({ error: '请填写邮箱验证码' }, { status: 400 });
    const valid = await verifyCode({ target: email, code, channel: 'EMAIL', purpose: 'BIND' });
    if (!valid) return NextResponse.json({ error: '验证码不正确或已过期' }, { status: 400 });
    const verifiedAt = new Date();
    await db.user.update({ where: { id: userId }, data: { emailVerified: verifiedAt } });
    return NextResponse.json({
      ok: true,
      email,
      emailVerified: verifiedAt.toISOString(),
      verifiedNow: true,
    });
  }

  if (!isMailChannelEnabled(site)) {
    return NextResponse.json({ error: '站点暂未开启邮件通道 无法验证新邮箱' }, { status: 503 });
  }
  if (await isEmailTaken(email, userId)) {
    return NextResponse.json({ error: '该邮箱已被其他账号使用' }, { status: 409 });
  }
  if (await hasCanonicalEmailConflict(email, userId)) {
    return NextResponse.json({ error: '该邮箱已被其他账号使用' }, { status: 409 });
  }

  const code = (parsed.data.code || '').trim();
  if (!code) return NextResponse.json({ error: '请填写邮箱验证码' }, { status: 400 });
  const valid = await verifyCode({ target: email, code, channel: 'EMAIL', purpose: 'BIND' });
  if (!valid) return NextResponse.json({ error: '验证码不正确或已过期' }, { status: 400 });

  const verifiedAt = new Date();
  await db.user.update({
    where: { id: userId },
    data: { email, emailVerified: verifiedAt },
  });
  // 已关联归属的友链自动跟随新邮箱
  void syncLinkContactForUser(userId);
  return NextResponse.json({ ok: true, email, emailVerified: verifiedAt.toISOString() });
}
