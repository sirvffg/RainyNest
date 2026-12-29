// lib/site-origin.ts — 站点对外 Origin 解析（第三方登录回调、绝对链接统一走这里）
// 优先级：后台「站点地址」→ AUTH_URL / NEXTAUTH_URL → 请求头（反代 X-Forwarded-* / Host）
// 后台填了域名就以它为准，避免用户在 localhost 或反代后面访问时回调地址跟着请求变化。
import type { NextRequest } from 'next/server';

function trimOrigin(value: string | null | undefined): string {
  return (value || '').trim().replace(/\/+$/, '');
}

export function resolveSiteOrigin(req: NextRequest, configuredUrl?: string | null): string {
  const configured = trimOrigin(configuredUrl);
  if (/^https?:\/\//i.test(configured)) return configured;

  const env = trimOrigin(process.env.AUTH_URL || process.env.NEXTAUTH_URL);
  if (env) return env;

  const proto = req.headers.get('x-forwarded-proto') || req.nextUrl.protocol.replace(':', '');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || req.nextUrl.host;
  return `${proto}://${host}`;
}
