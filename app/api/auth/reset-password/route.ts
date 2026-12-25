// app/api/auth/reset-password/route.ts — 找回密码：校验验证码并重置密码（邮箱 / 短信）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { normalizePhone } from '@/lib/sms';
import { verifyCode } from '@/lib/verification';
import { revokeAllSessions } from '@/lib/session-store';
import { verifyCaptcha, CAPTCHA_COOKIE } from '@/lib/captcha';
import { resolveClientIp } from '@/lib/comment/ip';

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
  const captchaError = await verifyCaptcha({
    scene: 'forgot-password',
    token: req.cookies.get(CAPTCHA_COOKIE)?.value,
    input: parsed.data.captchaCode,
    turnstileToken: parsed.data.captchaTurnstileToken,
    ip: resolveClientIp(req.headers, site) || undefined,
  });
  if (captchaError) {
    return NextResponse.json({ error: captchaError }, { status: 400 });
  }

  let user: { id: string; status: string } | null = null;
  let target = '';
  let channel: 'EMAIL' | 'PHONE' = 'EMAIL';

  if (parsed.data.email) {
    const email = parsed.data.email.trim();
    channel = 'EMAIL';
    target = email;
    user = await db.user.findUnique({
      where: { email },
      select: { id: true, status: true },
    });
    if (!user) {
      return NextResponse.json({ error: '该邮箱尚未注册' }, { status: 404 });
    }
  } else {
    const phone = normalizePhone(parsed.data.phone);
    if (!phone) {
      return NextResponse.json({ error: '手机号格式不正确' }, { status: 400 });
    }
    channel = 'PHONE';
    target = phone;
    user = await db.user.findFirst({
      where: { phone },
      select: { id: true, status: true },
    });
    if (!user) {
      return NextResponse.json({ error: '该手机号尚未注册' }, { status: 404 });
    }
  }

  if (user.status !== 'ENABLED') {
    return NextResponse.json({ error: '账号已被禁用，请联系管理员' }, { status: 403 });
  }

  const ok = await verifyCode({ target, channel, purpose: 'RESET', code });
  if (!ok) {
    return NextResponse.json({ error: '验证码错误或已过期' }, { status: 400 });
  }

  await db.user.update({
    where: { id: user.id },
    data: { passwordHash: await bcrypt.hash(password, 10), loginFailCount: 0, lockedUntil: null },
  });

  // 密码已变更 → 吊销该用户全部登录会话
  await revokeAllSessions(user.id);

  return NextResponse.json({ ok: true });
}
