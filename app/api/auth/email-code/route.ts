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
import { normalizeEmail, resolveUserIdByEmail } from '@/lib/user-lookup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_EXPIRES_IN = 300;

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
  const email = normalizeEmail(parsed.data.email);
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

  if (isRateLimited(`auth-email-code:${ip}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: '发送过于频繁，请稍后再试' }, { status: 429 });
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

  if (site.enableEmailCode === false) {
    return NextResponse.json({ error: '站点未开启邮箱验证码登录' }, { status: 400 });
  }

  // 登录验证码：不区分账号是否存在 / 被禁用 / 被锁定 统一返回成功
  // 不存在或不可用的账号不会真正发送验证码 避免账号枚举
  const userId = await resolveUserIdByEmail(email);
  const user = userId
    ? await db.user.findUnique({
        where: { id: userId },
        select: { id: true, status: true, lockedUntil: true },
      })
    : null;
  const usable =
    Boolean(user) &&
    user!.status === 'ENABLED' &&
    !(user!.lockedUntil && user!.lockedUntil > new Date());
  if (!usable) {
    return NextResponse.json({ ok: true, expiresIn: DEFAULT_EXPIRES_IN });
  }

  try {
    const result = await sendVerificationCode({ target: email, channel: 'EMAIL', purpose: 'LOGIN' });
    return NextResponse.json({ ok: true, expiresIn: result.expiresIn });
  } catch (err) {
    const message = err instanceof Error ? err.message : '验证码发送失败';
    // 60 秒内重复触发仍视为成功（上一条验证码依然有效）
    if (message.includes('频繁')) {
      return NextResponse.json({ ok: true, expiresIn: DEFAULT_EXPIRES_IN });
    }
    return NextResponse.json({ error: '验证码发送失败 请稍后重试' }, { status: 500 });
  }
}
