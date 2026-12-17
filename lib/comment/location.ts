// lib/comment/location.ts — 评论 IP 属地：复用系统统一的 /lib/geo/ip 本地库
// 展示规则：中国大陆显示省份，其他地区显示国家或地区（是否展示由站点开关决定，入库始终解析）
import 'server-only';
import { lookupIp } from '@/lib/geo/ip';

export async function resolveIpLocation(ip: string | null | undefined): Promise<string | null> {
  if (!ip) return null;
  const result = await lookupIp(ip);
  if (result.internal) return null;
  if (result.country === '中国' && result.region) return result.region;
  return result.country;
}
