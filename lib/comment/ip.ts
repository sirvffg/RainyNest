// lib/comment/ip.ts — 按站点设置解析访客真实 IP（评论、限流、属地共用）
import type { SiteSetting } from '@prisma/client';

type IpSite = Pick<SiteSetting, 'ipSource' | 'ipCustomHeader'>;

export function resolveClientIp(headers: Headers, site: IpSite): string {
  const source = site.ipSource || 'auto';
  if (source === 'direct') return '';

  if (source === 'custom') {
    const name = (site.ipCustomHeader || '').trim().toLowerCase();
    const value = name ? headers.get(name) : null;
    return value?.split(',')[0]?.trim() || '';
  }
  if (source === 'x-forwarded-for') {
    return headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '';
  }
  if (source === 'x-real-ip') {
    return headers.get('x-real-ip')?.trim() || '';
  }
  if (source === 'cf-connecting-ip') {
    return headers.get('cf-connecting-ip')?.trim() || '';
  }

  // auto：按可信度从高到低
  return (
    headers.get('cf-connecting-ip')?.trim() ||
    headers.get('x-real-ip')?.trim() ||
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    ''
  );
}
