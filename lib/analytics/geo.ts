// lib/analytics/geo.ts — 访客国家/地区解析（统一走系统本地 geo 服务）
// 优先使用 CDN / 反向代理注入的国家码请求头；没有时用 /lib/geo/ip 的离线库解析
import { lookupIp } from '@/lib/geo/ip';

// 从请求头解析国家码（ISO 3166-1 alpha-2，大写）
export function countryFromHeaders(headers: Headers): string | null {
  const raw =
    headers.get('cf-ipcountry') ||
    headers.get('x-vercel-ip-country') ||
    headers.get('x-country-code');
  const code = raw?.trim().toUpperCase();
  if (!code || code.length !== 2 || code === 'XX' || code === 'T1') return null;
  return code;
}

// 解析国家/地区：请求头优先，其次本地离线库（内网地址自动跳过）
export async function resolveCountry(ip: string, headers: Headers): Promise<string | null> {
  const fromHeader = countryFromHeaders(headers);
  if (fromHeader) return fromHeader;
  const result = await lookupIp(ip);
  return result.country;
}
