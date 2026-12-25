// app/api/auth/forgot-password/route.ts — 找回密码：发送重置验证码（邮箱 / 短信）
// 匿名开放的原因：忘记密码的访客需要先接收重置验证码；统一返回成功 不泄露账号是否存在或状态
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import { normalizePhone } from '@/lib/sms';
import { sendVerificationCode } from '@/lib/verification';
import { verifyCaptcha, CAPTCHA_COOKIE } from '@/lib/captcha';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { normalizeEmail, resolveUserIdByEmail } from '@/lib/user-lookup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_EXPIRES_IN = 300;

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
  const ip = resolveClientIp(req.headers, site) || 'unknown';

  // 按 IP 限流 防止批量探测邮箱 / 手机号是否注册
  if (isRateLimited(`auth-forgot:${ip}`, 8, 10 * 60_000)) {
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

  if ('email' in parsed.data) {
    const email = normalizeEmail(parsed.data.email);
    if (!isMailChannelEnabled(site)) {
      return NextResponse.json({ error: '站点暂未开启邮件通知 无法发送重置验证码' }, { status: 503 });
    }
    const userId = await resolveUserIdByEmail(email);
    const user = userId
      ? await db.user.findUnique({ where: { id: userId }, select: { id: true, status: true } })
      : null;
    // 账号不存在 / 被禁用也不透露 统一返回成功 仅对可用账号真正发送
    if (!user || user.status !== 'ENABLED') {
      return NextResponse.json({ ok: true, expiresIn: DEFAULT_EXPIRES_IN });
    }
    try {
      const result = await sendVerificationCode({ target: email, channel: 'EMAIL', purpose: 'RESET' });
      return NextResponse.json({ ok: true, expiresIn: result.expiresIn });
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message.includes('频繁')) {
        return NextResponse.json({ ok: true, expiresIn: DEFAULT_EXPIRES_IN });
      }
      return NextResponse.json({ error: '验证码发送失败 请稍后重试' }, { status: 500 });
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
  if (!user || user.status !== 'ENABLED') {
    return NextResponse.json({ ok: true, expiresIn: DEFAULT_EXPIRES_IN });
  }
  try {
    const result = await sendVerificationCode({ target: phone, channel: 'PHONE', purpose: 'RESET' });
    return NextResponse.json({ ok: true, expiresIn: result.expiresIn });
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (message.includes('频繁')) {
      return NextResponse.json({ ok: true, expiresIn: DEFAULT_EXPIRES_IN });
    }
    return NextResponse.json({ error: '验证码发送失败 请稍后重试' }, { status: 500 });
  }
}
