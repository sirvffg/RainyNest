// app/api/comments/captcha/route.ts — 生成评论验证码（匿名可访问，5 分钟有效）
import { NextResponse, NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { getCommentConfig, isCaptchaRequired } from '@/lib/comment/config';
import { createCaptcha, signCaptchaToken, CAPTCHA_COOKIE, CAPTCHA_TTL_MS } from '@/lib/comment/captcha';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { getSiteSetting } from '@/lib/site';

export async function GET(req: NextRequest) {
  const site = await getSiteSetting();
  // 全站评论总开关关闭时不再签发评论验证码
  if (site.commentsEnabled === false) {
    return NextResponse.json({ error: '评论功能已关闭' }, { status: 403 });
  }
  const ip = resolveClientIp(req.headers, site) || 'unknown';
  if (isRateLimited(`captcha:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: '请求过于频繁' }, { status: 429 });
  }

  const session = await auth();
  const config = await getCommentConfig();
  if (!isCaptchaRequired(config, session?.user)) {
    return NextResponse.json({ required: false });
  }
  if (config.captcha.type === 'TURNSTILE') {
    return NextResponse.json({ required: true, type: 'TURNSTILE', siteKey: config.captcha.turnstileSiteKey });
  }

  const { svg, answer } = createCaptcha(
    config.captcha.type,
    config.captcha.length,
    config.captcha.arithmeticRange
  );
  const res = NextResponse.json({
    required: true,
    type: config.captcha.type,
    length: config.captcha.length,
    svg: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
  });
  res.cookies.set(CAPTCHA_COOKIE, signCaptchaToken(config.captcha.type, answer, 'comment'), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: Math.floor(CAPTCHA_TTL_MS / 1000),
    secure: process.env.NODE_ENV === 'production',
  });
  return res;
}
