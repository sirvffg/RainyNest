// lib/analytics/online-overview.ts — 在线访客快照（JSON 接口与 SSE 推送共用同一份实现）
// 只读统计库：最近 24 小时的前台访客，5 分钟内活跃标记为在线；归属地走 lib/geo 缓存
import 'server-only';
import { analytics } from '@/lib/analytics';
import { db } from '@/lib/prisma';
import { isBotUserAgent } from '@/lib/analytics/ua';
import { lookupIp } from '@/lib/geo/ip';

/** 在线窗口：与概览卡片、SSE 推送保持一致 */
export const ONLINE_WINDOW_MS = 5 * 60 * 1000;
/** 列表保留最近 24 小时内的访客，超出在线窗口的显示为离线 */
const KEEP_MS = 24 * 60 * 60 * 1000;
const MAX_ROWS = 24;

export interface OnlineVisitorItem {
  id: string;
  ip: string | null;
  location: string | null;
  country: string | null;
  path: string | null;
  userAgent: string | null;
  lastSeen: string;
  online: boolean;
  /** UA 命中所属机器人/脚本特征 */
  isBot: boolean;
  /** 访客是否已登录 */
  isLoggedIn: boolean;
  /** 登录账号用户名与昵称（匿名访客为 null） */
  username: string | null;
  displayName: string | null;
}

export interface OnlineOverview {
  list: OnlineVisitorItem[];
  online: number;
  todayPv: number;
  windowMinutes: number;
}

export async function getOnlineOverview(): Promise<OnlineOverview> {
  const now = Date.now();
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);

  const [rows, todayPv] = await Promise.all([
    analytics.onlineVisitor.findMany({
      where: { lastSeen: { gte: new Date(now - KEEP_MS) } },
      orderBy: { lastSeen: 'desc' },
      take: MAX_ROWS,
      select: { id: true, ip: true, path: true, userAgent: true, lastSeen: true, userId: true },
    }),
    analytics.pageView.count({ where: { createdAt: { gte: todayStart } } }),
  ]);

  // 登录访客一次批量补账号信息（统计库只存 User.id，昵称走主库）
  const userIds = [...new Set(rows.map((row) => row.userId).filter((v): v is string => Boolean(v)))];
  const users = userIds.length
    ? await db.user
        .findMany({
          where: { id: { in: userIds } },
          select: { id: true, username: true, displayName: true },
        })
        .catch(() => [])
    : [];
  const userMap = new Map(users.map((u) => [u.id, u]));

  const list = await Promise.all(
    rows.map(async (row) => {
      let location: string | null = null;
      let country: string | null = null;
      if (row.ip) {
        try {
          const geo = await lookupIp(row.ip);
          location = geo.internal ? '内网' : geo.location;
          country = geo.country;
        } catch { /* 归属地解析失败不影响列表 */ }
      }
      const account = row.userId ? userMap.get(row.userId) : undefined;
      return {
        id: row.id,
        ip: row.ip,
        location,
        country,
        path: row.path,
        userAgent: row.userAgent,
        lastSeen: row.lastSeen.toISOString(),
        online: now - row.lastSeen.getTime() <= ONLINE_WINDOW_MS,
        isBot: isBotUserAgent(row.userAgent),
        isLoggedIn: Boolean(account),
        username: account?.username ?? null,
        displayName: account?.displayName ?? null,
      };
    })
  );

  return {
    list,
    online: list.filter((item) => item.online).length,
    todayPv,
    windowMinutes: ONLINE_WINDOW_MS / 60_000,
  };
}
