// app/api/links/applications/captcha/route.ts — 友链申请验证码
// 匿名开放的原因：访客在未登录状态下填写申请表单，必须先拿到验证码图片；
// 该接口只返回图片和签名 Cookie，不落库、不暴露任何站点数据。
import { NextResponse, NextRequest } from 'next/server';
import { issueLinkCaptcha, LINK_CAPTCHA_COOKIE, LINK_CAPTCHA_TTL_SECONDS } from '@/lib/link/captcha';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { getSiteSetting } from '@/lib/site';

export async function GET(req: NextRequest) {
  const site = await getSiteSetting();
  if (!site.linkApplicationEnabled || !site.linkSelfSubmissionEnabled) {
    return NextResponse.json({ error: '友链申请暂未开放' }, { status: 404 });
  }

  const ip = resolveClientIp(req.headers, site) || 'unknown';
  if (isRateLimited(`link-captcha:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: '请求过于频繁，请稍后再试' }, { status: 429 });
  }

  const { svg, token } = issueLinkCaptcha();
  const res = NextResponse.json({
    svg: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
  });
  res.cookies.set(LINK_CAPTCHA_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: LINK_CAPTCHA_TTL_SECONDS,
    secure: process.env.NODE_ENV === 'production',
  });
  return res;
}
