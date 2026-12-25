// app/api/auth/reset-password/route.ts — 找回密码：校验验证码并重置密码（邮箱 / 短信）
// 匿名开放的原因：持有邮箱 / 手机验证码即可重置密码；先核验验证码再判断账号状态 避免账号枚举
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { normalizePhone } from '@/lib/sms';
import { invalidateVerificationCodes, verifyCode } from '@/lib/verification';
import { revokeAllSessions } from '@/lib/session-store';
import { verifyCaptcha, CAPTCHA_COOKIE } from '@/lib/captcha';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import {
  clearLoginThrottle,
  clearUserLoginFailures,
} from '@/lib/login-guard';
import { normalizeEmail, resolveUserIdByEmail } from '@/lib/user-lookup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z
  .object({
    email: z.string().email('邮箱格式不正确').max(100).optional(),
    phone: z.string().min(6, '请填写手机号').max(20).optional(),
    code: z.string().regex(/^\d{6}$/, '验证码为 6 位数字'),
    password: z.string().min(6, '密码至少 6 位').max(72),
    captchaCode: z.string().max(20).optional(),
    captchaTurnstileToken: z.string().max(4000).optional(),
  })
  .refine((data) => Boolean(data.email || data.phone), { message: '请填写邮箱或手机号' });

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const { code, password } = parsed.data;

  const site = await getSiteSetting();
  const ip = resolveClientIp(req.headers, site) || 'unknown';

  // 按 IP 限流 防止批量尝试重置
  if (isRateLimited(`auth-reset:${ip}`, 15, 10 * 60_000)) {
    return NextResponse.json({ error: '操作过于频繁 请稍后再试' }, { status: 429 });
  }

  const captchaError = await verifyCaptcha({
    scene: 'forgot-password',
    token: req.cookies.get(CAPTCHA_COOKIE)?.value,
    input: parsed.data.captchaCode,
    turnstileToken: parsed.data.captchaTurnstileToken,
    ip: ip === 'unknown' ? undefined : ip,
  });
  if (captchaError) {
    return NextResponse.json({ error: captchaError }, { status: 400 });
  }

  let target = '';
  let channel: 'EMAIL' | 'PHONE' = 'EMAIL';
  let emailForThrottle = '';

  if (parsed.data.email) {
    const email = normalizeEmail(parsed.data.email);
    channel = 'EMAIL';
    target = email;
    emailForThrottle = email;
  } else {
    const phone = normalizePhone(parsed.data.phone);
    if (!phone) {
      return NextResponse.json({ error: '手机号格式不正确' }, { status: 400 });
    }
    channel = 'PHONE';
    target = phone;
  }

  // 先核验验证码（验证码只对对应目标签发 未注册的邮箱/手机号不会验证通过）
  const ok = await verifyCode({ target, channel, purpose: 'RESET', code });
  if (!ok) {
    return NextResponse.json({ error: '验证码错误或已过期' }, { status: 400 });
  }

  const userId =
    channel === 'EMAIL' ? await resolveUserIdByEmail(target) : null;
  const user =
    channel === 'EMAIL'
      ? userId
        ? await db.user.findUnique({ where: { id: userId }, select: { id: true, status: true, username: true } })
        : null
      : await db.user.findFirst({ where: { phone: target }, select: { id: true, status: true, username: true } });
  if (!user) {
    return NextResponse.json({ error: '验证码错误或已过期' }, { status: 400 });
  }
  if (user.status !== 'ENABLED') {
    return NextResponse.json({ error: '账号已被禁用 请联系管理员' }, { status: 403 });
  }

  await db.user.update({
    where: { id: user.id },
    data: { passwordHash: await bcrypt.hash(password, 10), loginFailCount: 0, lockedUntil: null },
  });

  // 收尾：作废该目标其余重置验证码 清理失败计数与限速 并吊销该用户全部登录会话
  await invalidateVerificationCodes({ target, channel, purpose: 'RESET' });
  await clearUserLoginFailures(user.id);
  clearLoginThrottle(user.username);
  if (emailForThrottle) clearLoginThrottle(emailForThrottle);
  await revokeAllSessions(user.id);

  return NextResponse.json({ ok: true });
}
