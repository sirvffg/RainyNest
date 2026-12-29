// app/api/ban/code/route.ts — 封禁页专用验证码登录（邮箱 / 短信）
// 匿名开放原因：被封 IP 与账号都进不了正常登录，只能在申诉页内先验证身份再提交申诉；
// 接口只能签发申诉身份 Cookie，不建立站点会话、不返回任何账号资料。
// 限制：必须持有进入 /banned 时签发的 rn_ban_gate 通行凭证，发送侧有人机验证 + IP 限流。
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/prisma';
import { getSiteSetting, isEmailDomainAllowed } from '@/lib/site';
import { isMailChannelEnabled } from '@/lib/notify/inbox';
import { getRequestIp } from '@/lib/ban';
import { clearLoginFailures, getLoginLock } from '@/lib/ban-login-guard';
import { normalizePhone } from '@/lib/sms';
import { normalizeEmail, resolveUserIdByEmail } from '@/lib/user-lookup';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { sendVerificationCode, verifyCode } from '@/lib/verification';
import { verifyCaptcha, CAPTCHA_COOKIE } from '@/lib/captcha';
import {
  GATE_COOKIE,
  IDENTITY_COOKIE,
  IDENTITY_COOKIE_OPTIONS,
  issueIdentityToken,
  verifyGateToken,
} from '@/lib/ban-identity';

export const runtime = 'nodejs';

const DEFAULT_EXPIRES_IN = 300;

const sendSchema = z.object({
  channel: z.enum(['email', 'sms']),
  target: z.string().trim().min(3, '请填写接收地址').max(120),
  captcha: z.string().max(20).optional(),
  turnstileToken: z.string().max(4000).optional(),
});

const loginSchema = sendSchema.omit({ captcha: true, turnstileToken: true }).extend({
  code: z.string().trim().min(4, '请填写验证码').max(10),
});

type Channel = 'email' | 'sms';

/** 归一化接收地址：邮箱统一小写，手机号统一 11 位 */
function normalizeTarget(channel: Channel, raw: string): string {
  return channel === 'email' ? normalizeEmail(raw) : normalizePhone(raw) ?? '';
}

/** 按邮箱 / 手机号取账号（只用于判断是否可发送与签发身份） */
async function resolveUser(channel: Channel, target: string) {
  const select = { id: true, username: true, displayName: true, status: true, bannedAt: true, banExpiresAt: true } as const;
  if (channel === 'email') {
    const id = await resolveUserIdByEmail(target);
    return id ? db.user.findUnique({ where: { id }, select }) : null;
  }
  return db.user.findFirst({ where: { phone: target }, select });
}

/** 发送验证码 */
export async function POST(req: NextRequest) {
  if (!verifyGateToken(req.cookies.get(GATE_COOKIE)?.value)) {
    return NextResponse.json({ error: '请先打开封禁申诉页后再获取验证码' }, { status: 403 });
  }

  const parsed = sendSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数不合法' }, { status: 400 });
  }

  const { channel } = parsed.data;
  const target = normalizeTarget(channel, parsed.data.target);
  if (!target) {
    return NextResponse.json(
      { error: channel === 'email' ? '邮箱格式不正确' : '手机号格式不正确' },
      { status: 400 }
    );
  }

  const site = await getSiteSetting();
  if (channel === 'email') {
    if (site.enableEmailCode === false) {
      return NextResponse.json({ error: '站点未开启邮箱验证码登录' }, { status: 400 });
    }
    if (!isMailChannelEnabled(site)) {
      return NextResponse.json({ error: '站点暂未开启邮件通知 无法发送验证码' }, { status: 503 });
    }
    if (!isEmailDomainAllowed(target, site.allowedEmailDomains)) {
      return NextResponse.json({ error: '该邮箱域名不可用' }, { status: 400 });
    }
  } else {
    if (site.enableSmsCode === false) {
      return NextResponse.json({ error: '站点未开启短信验证码登录' }, { status: 400 });
    }
    if (!site.smsEnabled || site.smsProvider === 'none') {
      return NextResponse.json({ error: '站点暂未开启短信通道' }, { status: 503 });
    }
  }

  const ip = await getRequestIp(req);
  const captchaError = await verifyCaptcha({
    scene: 'login',
    token: req.cookies.get(CAPTCHA_COOKIE)?.value,
    input: parsed.data.captcha,
    turnstileToken: parsed.data.turnstileToken,
    ip: ip || undefined,
  });
  if (captchaError) {
    return NextResponse.json({ error: captchaError }, { status: 400 });
  }
  if (isRateLimited(`ban-code:${ip || 'unknown'}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: '发送过于频繁 请稍后再试' }, { status: 429 });
  }

  // 账号不存在 / 被禁用时同样返回成功 避免被用来枚举账号
  const user = await resolveUser(channel, target);
  if (!user || user.status !== 'ENABLED') {
    return NextResponse.json({ ok: true, expiresIn: DEFAULT_EXPIRES_IN });
  }

  try {
    const result = await sendVerificationCode({
      target,
      channel: channel === 'email' ? 'EMAIL' : 'PHONE',
      purpose: 'LOGIN',
    });
    return NextResponse.json({ ok: true, expiresIn: result.expiresIn });
  } catch (err) {
    const message = err instanceof Error ? err.message : '验证码发送失败';
    // 60 秒内重复发送仍按成功处理：上一条验证码依然可用
    if (message.includes('频繁')) {
      return NextResponse.json({ ok: true, expiresIn: DEFAULT_EXPIRES_IN });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** 验证码校验通过后签发申诉身份 Cookie */
export async function PUT(req: NextRequest) {
  if (!verifyGateToken(req.cookies.get(GATE_COOKIE)?.value)) {
    return NextResponse.json({ error: '请先打开封禁申诉页后再登录' }, { status: 403 });
  }

  const ip = await getRequestIp(req);
  const lock = getLoginLock(ip);
  if (lock.locked) {
    return NextResponse.json({ error: `登录已锁定 请 ${lock.minutes} 分钟后再试` }, { status: 429 });
  }

  const parsed = loginSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数不合法' }, { status: 400 });
  }

  const { channel, code } = parsed.data;
  const target = normalizeTarget(channel, parsed.data.target);
  if (!target) {
    return NextResponse.json({ error: '接收地址不正确' }, { status: 400 });
  }

  const ok = await verifyCode({
    target,
    code,
    channel: channel === 'email' ? 'EMAIL' : 'PHONE',
    purpose: 'LOGIN',
  });
  if (!ok) {
    return NextResponse.json({ error: '验证码不正确或已过期' }, { status: 401 });
  }

  const user = await resolveUser(channel, target);
  if (!user) {
    return NextResponse.json({ error: '该账号不存在' }, { status: 404 });
  }
  if (user.status !== 'ENABLED') {
    return NextResponse.json({ error: '该账号已被禁用 请使用其他方式联系站长' }, { status: 403 });
  }

  clearLoginFailures(ip);
  const res = NextResponse.json({
    ok: true,
    user: {
      username: user.username,
      displayName: user.displayName,
      banned: Boolean(user.bannedAt && (!user.banExpiresAt || user.banExpiresAt > new Date())),
    },
  });
  res.cookies.set(IDENTITY_COOKIE, issueIdentityToken(user.id), IDENTITY_COOKIE_OPTIONS);
  return res;
}
