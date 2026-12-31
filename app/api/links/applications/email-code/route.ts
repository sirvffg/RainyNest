// app/api/links/applications/email-code/route.ts — 友链申请：发送联系方式邮箱验证码
// 匿名开放的原因：访客在未登录状态下申请友链，需先验证自己填写的邮箱；
// 该接口只发一封含 6 位验证码的邮件，并返回签名 Cookie，不暴露任何站点数据。
// 三道限制：开关校验、IP 限流、同一邮箱 60 秒冷却；SMTP 未配置时直接报错不发信。
import { NextResponse, NextRequest } from 'next/server';
import { getSiteSetting } from '@/lib/site';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { sendCode } from '@/lib/notify';
import { issueEmailCode, LINK_EMAIL_COOKIE, LINK_EMAIL_TTL_SECONDS } from '@/lib/link/email-code';
import { isMailChannelEnabled } from '@/lib/notify/inbox';
import { resolveContactVerify } from '@/lib/link/application';
import { validateEmailPolicy } from '@/lib/email-policy';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: NextRequest) {
  const site = await getSiteSetting();
  if (!site.linkApplicationEnabled || !site.linkSelfSubmissionEnabled) {
    return NextResponse.json({ error: '友链申请暂未开放' }, { status: 403 });
  }
  if (resolveContactVerify(site) !== 'email') {
    return NextResponse.json({ error: '未开启联系方式邮箱验证' }, { status: 403 });
  }
  if (!isMailChannelEnabled(site)) {
    return NextResponse.json({ error: '站点暂未开启邮件通道' }, { status: 503 });
  }

  const ip = resolveClientIp(req.headers, site) || 'unknown';
  if (isRateLimited(`link-email-code:${ip}`, 5, 10 * 60_000)) {
    return NextResponse.json({ error: '发送过于频繁，请稍后再试' }, { status: 429 });
  }

  let body: { email?: string };
  try {
    body = (await req.json()) as { email?: string };
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const email = (body.email ?? '').trim();
  if (!EMAIL_RE.test(email) || email.length > 200) {
    return NextResponse.json({ error: '邮箱格式不正确' }, { status: 400 });
  }
  // 友链申请同样遵守注册邮箱策略（QQ 纯数字 / 禁止 + 别名 / 禁止 Gmail 点号变体）
  if (site.linkApplyEmailPolicy !== false) {
    const policyError = validateEmailPolicy(email, site);
    if (policyError) return NextResponse.json({ error: policyError }, { status: 400 });
  }
  if (isRateLimited(`link-email-code:${email.toLowerCase()}`, 1, 60_000)) {
    return NextResponse.json({ error: '验证码已发送，请 60 秒后再试' }, { status: 429 });
  }

  const { code, token } = issueEmailCode(email);
  const sent = await sendCode('mail', email, code);
  if (!sent.mail?.ok) {
    return NextResponse.json({ error: '验证码发送失败 请稍后再试或联系站长' }, { status: 502 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(LINK_EMAIL_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: LINK_EMAIL_TTL_SECONDS,
    secure: process.env.NODE_ENV === 'production',
  });
  return res;
}
