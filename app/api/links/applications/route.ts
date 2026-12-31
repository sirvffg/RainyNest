// app/api/links/applications/route.ts — 友链申请列表（后台）/ 提交申请（匿名）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/api-auth';
import { pluginApiGate } from '@/lib/plugin/api-gate';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { CAPTCHA_COOKIE, verifyCaptcha } from '@/lib/captcha';
import { LINK_EMAIL_COOKIE, verifyEmailCode } from '@/lib/link/email-code';
import { LINK_SMS_COOKIE, verifySmsCode } from '@/lib/link/sms-code';
import { createLinkApplication, resolveContactVerify, requiresContactVerification } from '@/lib/link/application';
import { validateEmailPolicy } from '@/lib/email-policy';
import { auth } from '@/lib/auth';

// 后台列表：只给拥有审核权限的管理员
export async function GET(req: NextRequest) {
  const check = await requirePermission('link:application:review');
  if (check) return check;

  const sp = req.nextUrl.searchParams;
  const status = sp.get('status') || 'PENDING';
  const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
  const size = Math.min(100, Math.max(1, parseInt(sp.get('size') || '20', 10) || 20));

  const where = status && status !== 'ALL' ? { status } : {};
  const [total, list, groups] = await Promise.all([
    db.linkApplication.count({ where }),
    db.linkApplication.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * size,
      take: size,
    }),
    db.linkApplication.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);

  const counts = groups.reduce<Record<string, number>>((acc, row) => {
    acc[row.status] = row._count._all;
    acc.ALL = (acc.ALL ?? 0) + row._count._all;
    return acc;
  }, { ALL: 0 });

  return NextResponse.json({ list, total, page, size, counts });
}

const submitSchema = z.object({
  name: z.string().min(1, '请填写站点名称').max(100),
  url: z.string().max(300).optional().nullable(),
  // 友链页面（对方放置本站链接的页面），审核通过后写入反链检测页
  backlinkUrl: z.string().max(300).optional().nullable(),
  logo: z.string().max(2048).optional().nullable(),
  description: z.string().max(500).optional().nullable(),
  email: z.string().email('邮箱格式不正确').max(200).optional().nullable().or(z.literal('')),
  emailCode: z.string().max(10).optional().nullable(),
  phone: z.string().max(20).optional().nullable(),
  smsCode: z.string().max(10).optional().nullable(),
  feedUrls: z.array(z.string().max(2048)).max(5).optional(),
  // 通用人机验证：图形验证码填 captcha，Turnstile 填 turnstileToken
  captcha: z.string().max(20).optional().nullable(),
  turnstileToken: z.string().max(4096).optional().nullable(),
});

// 访客提交申请：匿名开放，因为友链申请本身就是未登录访客发起的；
// 通过验证码 + IP 限流 + URL 去重 + 待审核容量四道闸门限制滥用，写入的记录不影响正式友链。
export async function POST(req: NextRequest) {
  const blocked = await pluginApiGate(req);
  if (blocked) return blocked;

  const site = await getSiteSetting();
  if (!site.linkApplicationEnabled) {
    return NextResponse.json({ error: '友链申请暂未开放' }, { status: 403 });
  }

  const ip = resolveClientIp(req.headers, site) || 'unknown';
  if (isRateLimited(`link-application:${ip}`, 5, 10 * 60_000)) {
    return NextResponse.json({ error: '提交过于频繁，请稍后再试' }, { status: 429 });
  }

  // 登录态：开启「需要登录申请」时未登录直接拒绝；登录用户身份可信，免联系方式验证码
  const session = await auth();
  const viewerId = session?.user?.id ?? null;
  if (site.linkApplyRequireLogin && !viewerId) {
    return NextResponse.json({ error: '请先登录后再提交友链申请' }, { status: 401 });
  }
  const viewer = viewerId
    ? await db.user.findUnique({
        where: { id: viewerId },
        select: { email: true, phone: true, emailVerified: true, phoneVerified: true },
      })
    : null;
  const contactVerify = resolveContactVerify(site);
  const requireContact = requiresContactVerification(site);
  // 「申请需要验证联系方式」开启时，只有账号里该联系方式尚未验证（后台显示未验证）才需要验证码；
  // 没配置验证通道时只要求填写联系方式，登录用户的账号邮箱 / 手机号即可满足
  const contactTrusted =
    !requireContact ||
    contactVerify === 'none' ||
    (contactVerify === 'sms' ? Boolean(viewer?.phoneVerified) : Boolean(viewer?.emailVerified));
  const identityVerified = Boolean(viewerId) && contactTrusted;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = submitSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  const captchaError = await verifyCaptcha({
    scene: 'link-apply',
    token: req.cookies.get(CAPTCHA_COOKIE)?.value,
    input: parsed.data.captcha ?? '',
    turnstileToken: parsed.data.turnstileToken ?? '',
    ip,
  });
  if (captchaError) {
    return NextResponse.json({ error: captchaError }, { status: 400 });
  }

  // 登录用户的邮箱 / 手机号可直接从账号带出
  const contactEmail = (parsed.data.email || viewer?.email || '').trim();
  const contactPhone = (parsed.data.phone || viewer?.phone || '').trim();

  // 联系方式验证：邮箱验证码 / 短信验证码，由后台设置决定，未通过不允许提交
  // 登录用户该联系方式已验证过（身份可信）时免验证码，只有账号里未验证的才需要补验证
  let emailVerified = false;
  let phoneVerified = false;

  // 需要验证联系方式但未配置验证通道时，至少要求填写一种可见的联系方式
  const contactFieldVisible =
    site.linkApplyEmailField !== 'hidden' || site.linkApplyPhoneField !== 'hidden';
  if (requireContact && contactVerify === 'none' && contactFieldVisible && !contactEmail && !contactPhone) {
    return NextResponse.json({ error: '请填写联系邮箱或手机号' }, { status: 400 });
  }

  if (!identityVerified && contactVerify === 'email') {
    const email = contactEmail;
    if (!email) {
      return NextResponse.json({ error: '请填写联系邮箱并获取验证码' }, { status: 400 });
    }
    // 与注册共用同一套邮箱策略（QQ 纯数字 / 禁止 + 别名 / 禁止 Gmail 点号变体）
    if (site.linkApplyEmailPolicy !== false) {
      const policyError = validateEmailPolicy(email, site);
      if (policyError) return NextResponse.json({ error: policyError }, { status: 400 });
    }
    const emailError = verifyEmailCode(
      req.cookies.get(LINK_EMAIL_COOKIE)?.value,
      email,
      parsed.data.emailCode ?? ''
    );
    if (emailError) return NextResponse.json({ error: emailError }, { status: 400 });
    emailVerified = true;
    // 登录用户验证的就是账号自己的邮箱：验证通过后同步为已验证，下次申请不再要验证码
    if (viewerId && viewer?.email && email.toLowerCase() === viewer.email.toLowerCase()) {
      await db.user
        .update({ where: { id: viewerId }, data: { emailVerified: new Date() } })
        .catch(() => undefined);
    }
  }

  if (!identityVerified && contactVerify === 'sms') {
    const phone = contactPhone;
    if (!phone) {
      return NextResponse.json({ error: '请填写手机号并获取验证码' }, { status: 400 });
    }
    const smsError = verifySmsCode(
      req.cookies.get(LINK_SMS_COOKIE)?.value,
      phone,
      parsed.data.smsCode ?? ''
    );
    if (smsError) return NextResponse.json({ error: smsError }, { status: 400 });
    phoneVerified = true;
    // 短信验证通过后同步账号手机号验证状态
    if (viewerId && viewer?.phone && phone === viewer.phone) {
      await db.user
        .update({ where: { id: viewerId }, data: { phoneVerified: new Date() } })
        .catch(() => undefined);
    }
  }

  const result = await createLinkApplication({
    name: parsed.data.name,
    url: parsed.data.url,
    backlinkUrl: parsed.data.backlinkUrl,
    logo: parsed.data.logo,
    description: parsed.data.description,
    email: contactEmail || null,
    emailVerified,
    phone: contactPhone || null,
    phoneVerified,
    identityVerified,
    requireContact,
    applicantUserId: viewerId,
    feedUrls: parsed.data.feedUrls,
    source: 'FORM',
    ip,
    userAgent: req.headers.get('user-agent'),
  });

  switch (result.status) {
    case 'CREATED':
      return NextResponse.json({ ok: true, id: result.id }, { status: 201 });
    case 'DISABLED':
      return NextResponse.json({ error: '友链申请暂未开放' }, { status: 403 });
    case 'DUPLICATE':
      return NextResponse.json({ error: '这个站点已经在友链里或正在审核中' }, { status: 409 });
    case 'FULL':
      return NextResponse.json({ error: '待审核申请已达上限，请稍后再试' }, { status: 429 });
    default:
      return NextResponse.json({ error: result.message }, { status: 400 });
  }
}
