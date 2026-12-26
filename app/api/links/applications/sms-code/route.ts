// app/api/links/applications/sms-code/route.ts — 友链申请：发送联系方式短信验证码
// 匿名开放的原因：访客在未登录状态下申请友链，需先验证自己填写的手机号；
// 该接口只发一条含 6 位验证码的短信，并返回签名 Cookie，不暴露任何站点数据。
// 三道限制：开关校验、IP 限流、同一手机号 60 秒冷却；短信通道未配置时直接报错不发。
import { NextResponse, NextRequest } from 'next/server';
import { getSiteSetting } from '@/lib/site';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { normalizePhone, sendSms } from '@/lib/sms';
import { issueSmsCode, LINK_SMS_COOKIE, LINK_SMS_TTL_SECONDS } from '@/lib/link/sms-code';
import { resolveContactVerify } from '@/lib/link/application';

export async function POST(req: NextRequest) {
  const site = await getSiteSetting();
  if (!site.linkApplicationEnabled || !site.linkSelfSubmissionEnabled) {
    return NextResponse.json({ error: '友链申请暂未开放' }, { status: 403 });
  }
  if (resolveContactVerify(site) !== 'sms') {
    return NextResponse.json({ error: '未开启联系方式短信验证' }, { status: 403 });
  }
  if (!site.smsEnabled || site.smsProvider === 'none') {
    return NextResponse.json({ error: '站点暂未开启短信通道' }, { status: 403 });
  }

  const ip = resolveClientIp(req.headers, site) || 'unknown';
  if (isRateLimited(`link-sms-code:${ip}`, 5, 10 * 60_000)) {
    return NextResponse.json({ error: '发送过于频繁，请稍后再试' }, { status: 429 });
  }

  let body: { phone?: string };
  try {
    body = (await req.json()) as { phone?: string };
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const phone = normalizePhone(body.phone);
  if (!phone) return NextResponse.json({ error: '请输入正确的手机号' }, { status: 400 });
  if (isRateLimited(`link-sms-code:${phone}`, 1, 60_000)) {
    return NextResponse.json({ error: '验证码已发送，请 60 秒后再试' }, { status: 429 });
  }

  const { code, token } = issueSmsCode(phone);
  const sent = await sendSms({
    phone,
    template: 'verify',
    vars: { code },
    scene: 'link-application-code',
  });
  if (!sent.ok) {
    return NextResponse.json({ error: `验证码发送失败 ${sent.error}` }, { status: 502 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(LINK_SMS_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: LINK_SMS_TTL_SECONDS,
    secure: process.env.NODE_ENV === 'production',
  });
  return res;
}
