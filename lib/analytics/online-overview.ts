// lib/analytics/online-overview.ts — 在线访客快照（JSON 接口与 SSE 推送共用同一份实现）
// 只读统计库：最近 24 小时的前台访客，5 分钟内活跃标记为在线；归属地走 lib/geo 缓存
import 'server-only';
import { analytics } from '@/lib/analytics';
import { db } from '@/lib/prisma';
import { isBotUserAgent } from '@/lib/analytics/ua';

/** 在线窗口：与概览卡片、SSE 推送保持一致 */
export const ONLINE_WINDOW_MS = 5 * 60 * 1000;
/** 列表保留最近 24 小时内的访客，超出在线窗口的显示为离线 */
const KEEP_MS = 24 * 60 * 60 * 1000;
/** 在线访客全部返回（上限仅防御异常数据），离线访客补最近 24 条 */
const ONLINE_MAX_ROWS = 300;
const OFFLINE_MAX_ROWS = 24;

export interface OnlineVisitorItem {
  id: string;
  ip: string | null;
  /** IP 归属地（上报时已解析入库） */
  location: string | null;
  path: string | null;
  userAgent: string | null;
  /** 最近一次页面访问的 HTTP 状态码（浏览器上报，未知为 null） */
  status: number | null;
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

  const onlineSince = new Date(now - ONLINE_WINDOW_MS);
  const keepSince = new Date(now - KEEP_MS);
  const visitorSelect = {
    id: true,
    ip: true,
    location: true,
    path: true,
    userAgent: true,
    status: true,
    lastSeen: true,
    userId: true,
  } as const;
  const [onlineRows, offlineRows, todayPv] = await Promise.all([
    analytics.onlineVisitor.findMany({
      where: { lastSeen: { gte: onlineSince } },
      orderBy: { lastSeen: 'desc' },
      take: ONLINE_MAX_ROWS,
      select: visitorSelect,
    }),
    analytics.onlineVisitor.findMany({
      where: { lastSeen: { gte: keepSince, lt: onlineSince } },
      orderBy: { lastSeen: 'desc' },
      take: OFFLINE_MAX_ROWS,
      select: visitorSelect,
    }),
    analytics.pageView.count({ where: { scope: 'frontend', isBot: false, createdAt: { gte: todayStart } } }),
  ]);
  const rows = [...onlineRows, ...offlineRows];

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

  const list = rows.map((row) => {
    const account = row.userId ? userMap.get(row.userId) : undefined;
    return {
      id: row.id,
      ip: row.ip,
      location: row.location,
      path: row.path,
      userAgent: row.userAgent,
      status: row.status,
      lastSeen: row.lastSeen.toISOString(),
      online: now - row.lastSeen.getTime() <= ONLINE_WINDOW_MS,
      isBot: isBotUserAgent(row.userAgent),
      isLoggedIn: Boolean(account),
      username: account?.username ?? null,
      displayName: account?.displayName ?? null,
    };
  });

  return {
    list,
    online: list.filter((item) => item.online).length,
    todayPv,
    windowMinutes: ONLINE_WINDOW_MS / 60_000,
  };
}
