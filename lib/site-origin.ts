// lib/site-origin.ts — 站点对外 Origin 解析（第三方登录回调、绝对链接统一走这里）
// 优先级：后台「站点地址」→ AUTH_URL / NEXTAUTH_URL → 请求头（反代 X-Forwarded-* / Host）
// 后台填了域名就以它为准，避免用户在 localhost 或反代后面访问时回调地址跟着请求变化。
import fs from 'node:fs';
import path from 'node:path';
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

const NEXT_AUTH_URL_LINE = /^[ \t]*NEXTAUTH_URL[ \t]*=(.*)$/m;

/**
 * 后台改了站点地址后，把 .env 里固定的 NEXTAUTH_URL 同步过去。
 * 只有安装时关掉「自动识别访问地址」（.env 里存在启用的 NEXTAUTH_URL 行）才会生效，
 * 自动识别模式下该行不存在，这里什么都不做。
 * 返回值表示是否真的改动了文件 —— 改了就必须重启进程才生效。
 */
export function syncFixedOriginEnv(siteUrl: string): boolean {
  const next = trimOrigin(siteUrl);
  if (!/^https?:\/\//i.test(next)) return false;

  const envPath = path.join(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return false;

  const text = fs.readFileSync(envPath, 'utf8');
  const match = text.match(NEXT_AUTH_URL_LINE);
  if (!match) return false;

  const current = trimOrigin(match[1].replace(/^["']|["']$/g, ''));
  if (current === next) return false;

  fs.writeFileSync(envPath, text.replace(NEXT_AUTH_URL_LINE, `NEXTAUTH_URL="${next}"`));
  return true;
}
