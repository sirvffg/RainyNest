// app/api/auth/forgot-password/route.ts — 找回密码：发送重置验证码（邮箱 / 短信）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import { normalizePhone } from '@/lib/sms';
import { sendVerificationCode } from '@/lib/verification';
import { verifyCaptcha, CAPTCHA_COOKIE } from '@/lib/captcha';
import { resolveClientIp } from '@/lib/comment/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const captchaFields = {
  captchaCode: z.string().max(20).optional(),
  captchaTurnstileToken: z.string().max(4000).optional(),
};

const schema = z.union([
  z.object({ email: z.string().email('邮箱格式不正确').max(100), ...captchaFields }),
  z.object({ phone: z.string().min(6, '请填写手机号').max(20), ...captchaFields }),
]);

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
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

  if ('email' in parsed.data) {
    const email = parsed.data.email.trim();
    if (!isMailChannelEnabled(site)) {
      return NextResponse.json({ error: '站点暂未开启邮件通知 无法发送重置验证码' }, { status: 503 });
    }
    const user = await db.user.findUnique({
      where: { email },
      select: { id: true, status: true },
    });
    if (!user) {
      return NextResponse.json({ error: '该邮箱尚未注册' }, { status: 404 });
    }
    if (user.status !== 'ENABLED') {
      return NextResponse.json({ error: '账号已被禁用，请联系管理员' }, { status: 403 });
    }
    try {
      const result = await sendVerificationCode({ target: email, channel: 'EMAIL', purpose: 'RESET' });
      return NextResponse.json({ ok: true, expiresIn: result.expiresIn });
    } catch (err) {
      const message = err instanceof Error ? err.message : '验证码发送失败';
      return NextResponse.json({ error: message }, { status: message.includes('频繁') ? 429 : 500 });
    }
  }

  const phone = normalizePhone(parsed.data.phone);
  if (!phone) {
    return NextResponse.json({ error: '手机号格式不正确' }, { status: 400 });
  }
  if (!isSmsChannelEnabled(site)) {
    return NextResponse.json({ error: '站点暂未开启短信通道 无法发送重置验证码' }, { status: 503 });
  }
  const user = await db.user.findFirst({
    where: { phone },
    select: { id: true, status: true },
  });
  if (!user) {
    return NextResponse.json({ error: '该手机号尚未注册' }, { status: 404 });
  }
  if (user.status !== 'ENABLED') {
    return NextResponse.json({ error: '账号已被禁用，请联系管理员' }, { status: 403 });
  }
  try {
    const result = await sendVerificationCode({ target: phone, channel: 'PHONE', purpose: 'RESET' });
    return NextResponse.json({ ok: true, expiresIn: result.expiresIn });
  } catch (err) {
    const message = err instanceof Error ? err.message : '验证码发送失败';
    return NextResponse.json({ error: message }, { status: message.includes('频繁') ? 429 : 500 });
  }
}
