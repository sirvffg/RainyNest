// app/api/auth/sms-code/route.ts — 发送短信验证码（注册 / 登录）
// 匿名开放的原因：未登录用户注册或登录前需要先接收手机验证码；接口只发一条含 6 位验证码的短信，
// 不返回任何账号或站点数据。限制：短信通道必须开启、同一手机号 60 秒冷却、IP 限流。
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { normalizePhone } from '@/lib/sms';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { sendVerificationCode } from '@/lib/verification';
import { verifyCaptcha, CAPTCHA_COOKIE } from '@/lib/captcha';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  phone: z.string().min(6, '请填写手机号').max(20),
  // register 注册验证码（默认，兼容旧调用） | login 登录验证码
  purpose: z.enum(['register', 'login']).optional(),
  captchaCode: z.string().max(20).optional(),
  captchaTurnstileToken: z.string().max(4000).optional(),
});

export async function POST(req: NextRequest) {
  const site = await getSiteSetting();
  if (!site.smsEnabled || site.smsProvider === 'none') {
    return NextResponse.json({ error: '站点暂未开启短信通道' }, { status: 503 });
  }

  const ip = resolveClientIp(req.headers, site) || 'unknown';
  if (isRateLimited(`auth-sms-code:${ip}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: '发送过于频繁，请稍后再试' }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const phone = normalizePhone(parsed.data.phone);
  if (!phone) {
    return NextResponse.json({ error: '手机号格式不正确' }, { status: 400 });
  }
  const purpose = parsed.data.purpose ?? 'register';

  const captchaError = await verifyCaptcha({
    scene: purpose === 'register' ? 'register' : 'login',
    token: req.cookies.get(CAPTCHA_COOKIE)?.value,
    input: parsed.data.captchaCode,
    turnstileToken: parsed.data.captchaTurnstileToken,
    ip,
  });
  if (captchaError) {
    return NextResponse.json({ error: captchaError }, { status: 400 });
  }

  if (purpose === 'register') {
    const taken = await db.user.findFirst({ where: { phone }, select: { id: true } });
    if (taken) {
      return NextResponse.json({ error: '该手机号已被注册' }, { status: 409 });
    }
    try {
      const result = await sendVerificationCode({ target: phone, channel: 'PHONE', purpose: 'REGISTER' });
      return NextResponse.json({ ok: true, expiresIn: result.expiresIn });
    } catch (err) {
      const message = err instanceof Error ? err.message : '验证码发送失败';
      return NextResponse.json({ error: message }, { status: message.includes('频繁') ? 429 : 500 });
    }
  }

  // 登录验证码：仅允许已存在且可用的账号
  const user = await db.user.findFirst({
    where: { phone },
    select: { id: true, status: true, lockedUntil: true },
  });
  if (!user) {
    return NextResponse.json({ error: '该手机号尚未注册，请先注册账号' }, { status: 404 });
  }
  if (user.status !== 'ENABLED') {
    return NextResponse.json({ error: '账号已被禁用，无法登录' }, { status: 403 });
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    return NextResponse.json({ error: '账号已被锁定，请稍后再试' }, { status: 403 });
  }

  try {
    const result = await sendVerificationCode({ target: phone, channel: 'PHONE', purpose: 'LOGIN' });
    return NextResponse.json({ ok: true, expiresIn: result.expiresIn });
  } catch (err) {
    const message = err instanceof Error ? err.message : '验证码发送失败';
    return NextResponse.json({ error: message }, { status: message.includes('频繁') ? 429 : 500 });
  }
}
