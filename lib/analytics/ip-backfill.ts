// lib/analytics/ip-backfill.ts — 定时为访问日志中出现过的 IP 补全归属地缓存
// 解析统一走 lib/geo/ip：结果会写入访问库 IpLocation 并进内存缓存，同一个 IP 只解析一次
import 'server-only';
import { analytics } from '@/lib/analytics';
import { isInternalIp, lookupIp } from '@/lib/geo/ip';
import { taskDetail } from '@/lib/scheduler/log';

/** 每轮最多解析的 IP 数量，避免任务单次跑太久 */
const MAX_PER_RUN = 200;
/** 只看最近这段时间内的访问日志（新访客都在这段窗口里） */
const RECENT_ROWS = 2000;
/** 与 lib/geo/ip 的库缓存有效期保持一致：每天凌晨刷新，这里兜底 2 天 */
const DB_TTL_MS = 2 * 24 * 3600 * 1000;

export async function backfillIpLocations(): Promise<void> {
  const rows = await analytics.pageView.findMany({
    where: { ip: { not: null } },
    orderBy: { createdAt: 'desc' },
    take: RECENT_ROWS,
    select: { ip: true },
  });
  const allIps = [...new Set(rows.map((r) => r.ip).filter((ip): ip is string => Boolean(ip)))];
  // 内网 / 回环地址没有归属地，也不会写进 IpLocation 缓存：
  // 不过滤的话每轮都会被当成「待解析」重复解析一遍
  const ips = allIps.filter((ip) => !isInternalIp(ip));
  const internalCount = allIps.length - ips.length;
  if (ips.length === 0) {
    taskDetail(`最近 ${rows.length} 条访问记录的 ${allIps.length} 个 IP 全是内网 / 回环地址，无需补全`);
    return;
  }

  const cached = await analytics.ipLocation.findMany({
    where: { ip: { in: ips } },
    select: { ip: true, updatedAt: true },
  });
  const fresh = new Set(
    cached.filter((c) => Date.now() - c.updatedAt.getTime() < DB_TTL_MS).map((c) => c.ip)
  );

  let filled = 0;
  for (const ip of ips) {
    if (filled >= MAX_PER_RUN) break;
    if (fresh.has(ip)) continue;
    try {
      const info = await lookupIp(ip); // 内部完成内存缓存 + IpLocation 落库
      filled += 1;
      taskDetail(`补全 ${ip} → ${info.location || (info.internal ? '内网 / 保留地址' : '未知')}`);
    } catch {
      /* 单个 IP 失败不影响其它 */
    }
  }
  taskDetail(
    `本轮扫描最近 ${rows.length} 条访问记录：唯一 IP ${allIps.length} 个（内网跳过 ${internalCount} 个），已缓存 ${fresh.size} 个，新解析 ${filled} 个`
  );
  if (filled > 0) console.log(`[Analytics] 已补全 ${filled} 个 IP 归属地`);
}
