// app/api/auth/email-code/route.ts — 发送邮箱验证码（登录 / 注册）
// 匿名开放的原因：未登录用户登录或注册前需要先接收邮箱验证码；接口只发送含 6 位验证码的邮件，
// 不返回任何账号或站点数据。限制：对应功能开关、60 秒冷却、IP 限流。
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/prisma';
import { getSiteSetting, isEmailDomainAllowed } from '@/lib/site';
import { isMailChannelEnabled } from '@/lib/notify/inbox';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { sendVerificationCode } from '@/lib/verification';
import { canonicalizeEmail, validateEmailPolicy } from '@/lib/email-policy';
import { verifyCaptcha, CAPTCHA_COOKIE } from '@/lib/captcha';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  email: z.string().email('邮箱格式不正确').max(100),
  // login 登录验证码（默认） | register 注册邮箱验证码
  purpose: z.enum(['login', 'register']).optional(),
  captchaCode: z.string().max(20).optional(),
  captchaTurnstileToken: z.string().max(4000).optional(),
});

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const email = parsed.data.email.trim();
  const purpose = parsed.data.purpose ?? 'login';

  const site = await getSiteSetting();
  if (!isMailChannelEnabled(site)) {
    return NextResponse.json({ error: '站点暂未开启邮件通知 无法发送验证码' }, { status: 503 });
  }

  const ip = resolveClientIp(req.headers, site) || 'unknown';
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

  // 注册邮箱验证码：仅开放注册且开启邮箱验证时可用
  if (purpose === 'register') {
    if (!site.allowRegister) {
      return NextResponse.json({ error: '站点已关闭注册' }, { status: 403 });
    }
    if (!site.registerRequireEmail) {
      return NextResponse.json({ error: '站点未开启注册邮箱验证' }, { status: 400 });
    }
    if (!isEmailDomainAllowed(email, site.allowedEmailDomains)) {
      return NextResponse.json({ error: '该邮箱域名不允许注册' }, { status: 400 });
    }
    const policyError = validateEmailPolicy(email, site);
    if (policyError) {
      return NextResponse.json({ error: policyError }, { status: 400 });
    }
    if (isRateLimited(`auth-email-code:${ip}`, 10, 10 * 60_000)) {
      return NextResponse.json({ error: '发送过于频繁，请稍后再试' }, { status: 429 });
    }
    const canonicalEmail = canonicalizeEmail(email);
    const existingEmails = await db.user.findMany({ select: { email: true } });
    if (existingEmails.some((item) => canonicalizeEmail(item.email) === canonicalEmail)) {
      return NextResponse.json({ error: '该邮箱已被注册' }, { status: 409 });
    }
    try {
      const result = await sendVerificationCode({ target: email, channel: 'EMAIL', purpose: 'REGISTER' });
      return NextResponse.json({ ok: true, expiresIn: result.expiresIn });
    } catch (err) {
      const message = err instanceof Error ? err.message : '验证码发送失败';
      return NextResponse.json({ error: message }, { status: message.includes('频繁') ? 429 : 500 });
    }
  }

  const user = await db.user.findUnique({
    where: { email },
    select: { id: true, status: true, lockedUntil: true },
  });
  if (!user) {
    return NextResponse.json({ error: '该邮箱尚未注册，请先注册账号' }, { status: 404 });
  }
  if (user.status !== 'ENABLED') {
    return NextResponse.json({ error: '账号已被禁用，无法登录' }, { status: 403 });
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    return NextResponse.json({ error: '账号已被锁定，请稍后再试' }, { status: 403 });
  }

  try {
    const result = await sendVerificationCode({ target: email, channel: 'EMAIL', purpose: 'LOGIN' });
    return NextResponse.json({ ok: true, expiresIn: result.expiresIn });
  } catch (err) {
    const message = err instanceof Error ? err.message : '验证码发送失败';
    // 60 秒限频返回 429，便于前端区分
    const status = message.includes('频繁') ? 429 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
