// lib/analytics/location-refresh.ts — 手动补全访问明细里缺失的 IP 归属地
// 与定时任务 lib/analytics/ip-backfill.ts 的区别：那里只补 IpLocation 缓存，
// 这里把解析结果回写到明细行，让「实时在线 / 访客明细 / 所有访问记录 / 登录记录」立刻显示归属地
import 'server-only';
import { analytics } from '@/lib/analytics';
import { lookupIp } from '@/lib/geo/ip';

/** 单次最多重新解析的 IP 数量，避免接口长时间不返回 */
const MAX_IPS = 200;
/** 各类明细各取最近多少行 */
const RECENT_ROWS = 2000;

export interface LocationRefreshResult {
  /** 本次检查的唯一 IP 数 */
  ips: number;
  /** 实际回写的明细行数 */
  updated: number;
}

export async function refreshVisitLocations(): Promise<LocationRefreshResult> {
  const [pageRows, consoleRows, onlineRows, loginRows] = await Promise.all([
    analytics.pageView.findMany({
      where: { OR: [{ location: null }, { location: '' }] },
      orderBy: { createdAt: 'desc' },
      take: RECENT_ROWS,
      select: { ip: true },
    }),
    analytics.consoleView.findMany({
      where: { OR: [{ location: null }, { location: '' }] },
      orderBy: { createdAt: 'desc' },
      take: RECENT_ROWS,
      select: { ip: true },
    }),
    analytics.onlineVisitor.findMany({
      where: { OR: [{ location: null }, { location: '' }] },
      select: { ip: true },
    }),
    analytics.loginLog.findMany({
      where: { OR: [{ ipLocation: null }, { ipLocation: '' }] },
      orderBy: { createdAt: 'desc' },
      take: RECENT_ROWS,
      select: { ip: true },
    }),
  ]);

  const ips = [
    ...new Set(
      [...pageRows, ...consoleRows, ...onlineRows, ...loginRows]
        .map((row) => row.ip)
        .filter((ip): ip is string => Boolean(ip))
    ),
  ].slice(0, MAX_IPS);
  if (ips.length === 0) return { ips: 0, updated: 0 };

  // 逐个解析：内网 / 回环地址由 lookupIp 直接判定，沿用写入时的「内网」口径
  const resolved = new Map<string, string>();
  for (const ip of ips) {
    try {
      const geo = await lookupIp(ip);
      const location = geo.internal ? '内网' : geo.location;
      if (location) resolved.set(ip, location);
    } catch {
      /* 单个 IP 失败不影响其它 */
    }
  }

  let updated = 0;
  for (const [ip, location] of resolved) {
    const [page, console, online, login] = await Promise.all([
      analytics.pageView.updateMany({
        where: { ip, OR: [{ location: null }, { location: '' }] },
        data: { location },
      }),
      analytics.consoleView.updateMany({
        where: { ip, OR: [{ location: null }, { location: '' }] },
        data: { location },
      }),
      analytics.onlineVisitor.updateMany({
        where: { ip, OR: [{ location: null }, { location: '' }] },
        data: { location },
      }),
      analytics.loginLog.updateMany({
        where: { ip, OR: [{ ipLocation: null }, { ipLocation: '' }] },
        data: { ipLocation: location },
      }),
    ]);
    updated += page.count + console.count + online.count + login.count;
  }

  return { ips: ips.length, updated };
}
