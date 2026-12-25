// app/api/captcha/route.ts — 通用人机验证签发（公开匿名）
// 匿名开放原因：未登录访客提交友链申请等表单时需要先拿到验证码，
// 接口只返回图片或 Site Key，不落库、不暴露站点数据，并按 IP 限流。
import { NextResponse, NextRequest } from 'next/server';
import { issueCaptcha, isSceneCaptchaEnabled, CAPTCHA_COOKIE, CAPTCHA_TTL_SECONDS } from '@/lib/captcha';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { getSiteSetting } from '@/lib/site';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const site = await getSiteSetting();
  const ip = resolveClientIp(req.headers, site) || 'unknown';
  if (isRateLimited(`captcha:${ip}`, 40, 60_000)) {
    return NextResponse.json({ error: '请求过于频繁，请稍后再试' }, { status: 429 });
  }

  // 场景 ID 来自内置注册表或插件登记（ctx.captcha.registerScene），只做字符白名单
  const scene = (req.nextUrl.searchParams.get('scene') || 'link-apply').replace(/[^a-zA-Z0-9_.-]/g, '');

  // probe=1 仅探测场景是否启用 不签发验证码也不写 Cookie
  if (req.nextUrl.searchParams.get('probe') === '1') {
    return NextResponse.json({ enabled: await isSceneCaptchaEnabled(scene) });
  }

  const issued = await issueCaptcha(scene);
  if (!issued.enabled) {
    if (issued.reason === 'unregistered') {
      return NextResponse.json({ error: '验证码场景未登记' }, { status: 400 });
    }
    return NextResponse.json({ enabled: false });
  }
  if (issued.type === 'TURNSTILE') {
    return NextResponse.json({ enabled: true, type: 'TURNSTILE', siteKey: issued.siteKey });
  }

  const res = NextResponse.json({
    enabled: true,
    type: issued.type,
    svg: `data:image/svg+xml;base64,${Buffer.from(issued.svg).toString('base64')}`,
  });
  res.cookies.set(CAPTCHA_COOKIE, issued.token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: CAPTCHA_TTL_SECONDS,
    secure: process.env.NODE_ENV === 'production',
  });
  return res;
}
