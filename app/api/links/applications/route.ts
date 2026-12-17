// app/api/links/applications/route.ts — 友链申请列表（后台）/ 提交申请（匿名）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/api-auth';
import { pluginApiGate } from '@/lib/plugin/api-gate';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { LINK_CAPTCHA_COOKIE, verifyLinkCaptcha } from '@/lib/link/captcha';
import { LINK_EMAIL_COOKIE, verifyEmailCode } from '@/lib/link/email-code';
import { LINK_SMS_COOKIE, verifySmsCode } from '@/lib/link/sms-code';
import { createLinkApplication } from '@/lib/link/application';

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
  url: z.string().min(1, '请填写链接地址'),
  logo: z.string().max(2048).optional().nullable(),
  description: z.string().max(500).optional().nullable(),
  email: z.string().email('邮箱格式不正确').max(200).optional().nullable().or(z.literal('')),
  emailCode: z.string().max(10).optional().nullable(),
  phone: z.string().max(20).optional().nullable(),
  smsCode: z.string().max(10).optional().nullable(),
  feedUrls: z.array(z.string().max(2048)).max(5).optional(),
  captcha: z.string().min(1, '请填写验证码').max(20),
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

  const captchaError = verifyLinkCaptcha(
    req.cookies.get(LINK_CAPTCHA_COOKIE)?.value,
    parsed.data.captcha
  );
  if (captchaError) {
    return NextResponse.json({ error: captchaError }, { status: 400 });
  }

  // 联系方式验证：邮箱验证码 / 短信验证码，由后台设置决定，未通过不允许提交
  const contactVerify =
    site.linkApplyContactVerify === 'sms'
      ? 'sms'
      : site.linkApplyContactVerify === 'email'
        ? 'email'
        : 'none';
  let emailVerified = false;
  let phoneVerified = false;

  if (contactVerify === 'email') {
    const email = (parsed.data.email ?? '').trim();
    if (!email) {
      return NextResponse.json({ error: '请填写联系邮箱并获取验证码' }, { status: 400 });
    }
    const emailError = verifyEmailCode(
      req.cookies.get(LINK_EMAIL_COOKIE)?.value,
      email,
      parsed.data.emailCode ?? ''
    );
    if (emailError) return NextResponse.json({ error: emailError }, { status: 400 });
    emailVerified = true;
  }

  if (contactVerify === 'sms') {
    const phone = (parsed.data.phone ?? '').trim();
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
  }

  const result = await createLinkApplication({
    name: parsed.data.name,
    url: parsed.data.url,
    logo: parsed.data.logo,
    description: parsed.data.description,
    email: parsed.data.email || null,
    emailVerified,
    phone: parsed.data.phone || null,
    phoneVerified,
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
