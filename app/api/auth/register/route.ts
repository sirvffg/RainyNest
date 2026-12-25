// app/api/auth/register/route.ts — 用户注册（支持邮箱 / 手机短信验证码）
// 匿名开放的原因：访客尚未登录就需要创建账号；受「开放注册」开关控制，包含保留名 / 协议 / 验证码 / 默认角色校验
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { db } from '@/lib/prisma';
import { getSiteSetting, isEmailDomainAllowed } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import { normalizePhone } from '@/lib/sms';
import { verifyCode } from '@/lib/verification';
import { USERNAME_RE, USERNAME_RULE_HINT, parseReservedNames } from '@/lib/username';
import { validateEmailPolicy } from '@/lib/email-policy';
import { verifyCaptcha, CAPTCHA_COOKIE } from '@/lib/captcha';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import {
  hasCanonicalEmailConflict,
  isEmailTaken,
  isUsernameHistoryTaken,
  isUsernameTaken,
  normalizeEmail,
} from '@/lib/user-lookup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const registerSchema = z.object({
  username: z
    .string()
    .min(3, '用户名至少 3 个字符')
    .max(20, '用户名最长 20 个字符')
    .regex(USERNAME_RE, USERNAME_RULE_HINT),
  email: z.string().email('邮箱格式不正确').max(100),
  displayName: z.string().trim().min(1, '昵称不能为空').max(30).optional(),
  password: z.string().min(6, '密码至少 6 位').max(72),
  phone: z.string().max(20).optional(),
  phoneCode: z.string().max(10).optional(),
  emailCode: z.string().max(10).optional(),
  agreed: z.boolean().optional(),
  captchaCode: z.string().max(20).optional(),
  captchaTurnstileToken: z.string().max(4000).optional(),
});

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const username = parsed.data.username.trim();
  // 邮箱统一小写归一 避免大小写变体绕过唯一校验
  const email = normalizeEmail(parsed.data.email);
  const { password } = parsed.data;
  const displayName = parsed.data.displayName?.trim() || username;
  const site = await getSiteSetting();
  const ip = resolveClientIp(req.headers, site) || 'unknown';

  // 开放注册开关：关闭时前台注册页与接口同时拒绝
  if (!site.allowRegister) {
    return NextResponse.json({ error: '站点已关闭注册' }, { status: 403 });
  }

  // 注册接口按 IP 限流 防止批量注册 / 撞库
  if (isRateLimited(`auth-register:${ip}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: '注册过于频繁 请稍后再试' }, { status: 429 });
  }

  // 注册场景人机验证
  const captchaError = await verifyCaptcha({
    scene: 'register',
    token: req.cookies.get(CAPTCHA_COOKIE)?.value,
    input: parsed.data.captchaCode,
    turnstileToken: parsed.data.captchaTurnstileToken,
    ip: ip === 'unknown' ? undefined : ip,
  });
  if (captchaError) {
    return NextResponse.json({ error: captchaError }, { status: 400 });
  }

  // 允许注册的邮箱域名：配置后仅允许名单内的邮箱域名注册
  if (!isEmailDomainAllowed(email, site.allowedEmailDomains)) {
    return NextResponse.json({ error: '该邮箱域名不允许注册' }, { status: 400 });
  }

  // 别名与格式策略：QQ 纯数字 / 禁止 + 别名 / 禁止 Gmail 点号变体
  const policyError = validateEmailPolicy(email, site);
  if (policyError) {
    return NextResponse.json({ error: policyError }, { status: 400 });
  }

  // 注册时所需协议：开启后必须勾选同意
  if (site.registerAgreementEnabled && parsed.data.agreed !== true) {
    const agreementTitle = site.registerAgreementTitle?.trim() || '用户协议';
    return NextResponse.json({ error: `请先阅读并同意《${agreementTitle}》` }, { status: 400 });
  }

  // 保留名单统一一份（用户名与显示名称共用，不区分大小写）
  const reservedNames = parseReservedNames(site.reservedUsernames);
  if (reservedNames.has(username.toLowerCase())) {
    return NextResponse.json({ error: '该用户名已被保留 不允许注册' }, { status: 400 });
  }
  if (reservedNames.has(displayName.toLowerCase())) {
    return NextResponse.json({ error: '该昵称已被保留 请更换显示名称' }, { status: 400 });
  }

  // 改名后保留的旧用户名（忽略大小写）：在保留期内或永久保留时禁止再次注册
  const keepDays = Number(site.usernameHistoryKeepDays ?? 10);
  const historyHit =
    keepDays > 0
      ? await db.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "UsernameHistory"
          WHERE LOWER(TRIM("username")) = ${username.toLowerCase()}
            AND "changedAt" >= ${new Date(Date.now() - keepDays * 86400000)}
          LIMIT 1
        `
      : await db.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "UsernameHistory"
          WHERE LOWER(TRIM("username")) = ${username.toLowerCase()}
          LIMIT 1
        `;
  if (historyHit.length > 0 || (await isUsernameHistoryTaken(username))) {
    return NextResponse.json({ error: '该用户名已被保留 不允许注册' }, { status: 400 });
  }

  // 用户名 / 邮箱查重忽略大小写
  if (await isUsernameTaken(username)) {
    return NextResponse.json({ error: '用户名已被占用' }, { status: 409 });
  }
  if (await isEmailTaken(email)) {
    return NextResponse.json({ error: '邮箱已被注册' }, { status: 409 });
  }

  // 归一化邮箱查重：Gmail / Googlemail 去点去 + 统一域名；Outlook 系列去 + 保留点
  if (await hasCanonicalEmailConflict(email)) {
    return NextResponse.json({ error: '该邮箱已被注册' }, { status: 409 });
  }

  // 手机号：站点开启「注册需手机验证」或用户主动填写时，必须完成短信验证码校验
  // 通道不可用时失败关闭 不静默跳过验证
  const smsEnabled = isSmsChannelEnabled(site);
  const phoneRequired = Boolean(site.registerRequirePhone);
  const rawPhone = (parsed.data.phone || '').trim();
  let phone: string | null = null;
  if (rawPhone || phoneRequired) {
    if (!smsEnabled) {
      return NextResponse.json({ error: '站点暂未开启短信通道 无法完成手机验证' }, { status: 503 });
    }
    phone = normalizePhone(rawPhone);
    if (!phone) {
      return NextResponse.json({ error: '请填写正确的手机号' }, { status: 400 });
    }
    const phoneTaken = await db.user.findFirst({ where: { phone }, select: { id: true } });
    if (phoneTaken) {
      return NextResponse.json({ error: '该手机号已被注册' }, { status: 409 });
    }
    const code = (parsed.data.phoneCode || '').trim();
    if (!code) {
      return NextResponse.json({ error: '请填写短信验证码' }, { status: 400 });
    }
    const valid = await verifyCode({
      target: phone,
      code,
      channel: 'PHONE',
      purpose: 'REGISTER',
    });
    if (!valid) {
      return NextResponse.json({ error: '短信验证码不正确或已过期' }, { status: 400 });
    }
  }

  // 邮箱：站点开启「注册需验证邮箱」时必须完成邮箱验证码校验 通道不可用时失败关闭
  const mailEnabled = isMailChannelEnabled(site);
  const emailRequired = Boolean(site.registerRequireEmail);
  let emailVerifiedAt: Date | null = null;
  if (emailRequired) {
    if (!mailEnabled) {
      return NextResponse.json({ error: '站点暂未开启邮件通知 无法完成邮箱验证' }, { status: 503 });
    }
    const code = (parsed.data.emailCode || '').trim();
    if (!code) {
      return NextResponse.json({ error: '请填写邮箱验证码' }, { status: 400 });
    }
    const valid = await verifyCode({
      target: email,
      code,
      channel: 'EMAIL',
      purpose: 'REGISTER',
    });
    if (!valid) {
      return NextResponse.json({ error: '邮箱验证码不正确或已过期' }, { status: 400 });
    }
    emailVerifiedAt = new Date();
  }

  // 默认角色：读取后台配置；超级管理员 / 不存在的角色一律回退访客
  const configuredRole = (site.defaultRegisterRole || 'viewer').trim();
  const roleName = configuredRole && configuredRole !== 'administrator' ? configuredRole : 'viewer';
  let registerRole = await db.role.findUnique({ where: { name: roleName } });
  if (!registerRole && roleName !== 'viewer') {
    registerRole = await db.role.findUnique({ where: { name: 'viewer' } });
  }
  if (!registerRole) {
    return NextResponse.json({ error: '系统未初始化 请联系管理员' }, { status: 500 });
  }

  let user: { id: string; username: string };
  try {
    user = await db.user.create({
      data: {
        username,
        email,
        displayName,
        phone,
        phoneVerified: phone ? new Date() : null,
        emailVerified: emailVerifiedAt,
        passwordHash: await bcrypt.hash(password, 10),
        status: 'ENABLED',
        roles: { create: [{ roleId: registerRole.id }] },
      },
      select: { id: true, username: true },
    });
  } catch (err) {
    // 并发注册触发唯一约束时返回明确冲突
    if ((err as { code?: string } | null)?.code === 'P2002') {
      return NextResponse.json({ error: '用户名或邮箱已被注册' }, { status: 409 });
    }
    throw err;
  }

  const res = NextResponse.json({ ok: true, id: user.id, username: user.username }, { status: 201 });
  res.cookies.delete(CAPTCHA_COOKIE);
  return res;
}
