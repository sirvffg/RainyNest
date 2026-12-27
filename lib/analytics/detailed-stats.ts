// lib/analytics/detailed-stats.ts — 后台「访问统计」详细数据
// 读写策略：
// ① 趋势图优先读日聚合表 DailyStat（每天一行），今天与日表缺失的日期才回落到明细
// ② 全时段累计 PV 读日聚合累加；路径排行读 PathStat（明细只留 30 天，累计值不会丢）
// ③ 整体结果进 5 分钟进程内缓存，凌晨低峰由定时任务强制刷新一次（见 lib/analytics/scheduler.ts）
// 统计口径：一律只算前台（scope=frontend）且非机器人（isBot=false）的访问
import 'server-only';
import { db } from '@/lib/prisma';
import { analytics } from '@/lib/analytics';
import { getDeviceStats, type DeviceStats } from './device-stats';
import { refererHost } from './referer';
import { getSiteSetting } from '@/lib/site';

const CACHE_TTL_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 统计口径：前台 + 非机器人 */
const COUNTED = { scope: 'frontend', isBot: false } as const;

export interface TrendPoint {
  date: string;
  pv: number;
  uv: number;
  /** 去重登录用户数（uv 是会话数，含匿名访客） */
  loginUv: number;
}

export interface TopPost {
  title: string;
  slug: string;
  views: number;
}

export interface SourceItem {
  referer: string;
  count: number;
}

export interface TopPathItem {
  path: string;
  count: number;
  lastViewedAt: string | null;
}

export interface DetailedStats {
  pvTrend: TrendPoint[];
  topPosts: TopPost[];
  sources: SourceItem[];
  topPaths: TopPathItem[];
  totalPvAllTime: number;
  /** 全时段设备分布（来自日聚合累加，凌晨任务刷新） */
  devices: DeviceStats;
}

const g = globalThis as unknown as { __rnDetailedStats?: { data: DetailedStats; at: number; days: number } };

function fmtDate(d: Date): string {
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dayStart(base: Date): Date {
  const d = new Date(base);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** 近 30 天趋势：日聚合表打底，缺失日期（含今天）用明细补算 */
async function buildTrend(since: Date, dayCount: number): Promise<TrendPoint[]> {
  const buckets = new Map<string, { pv: number; uv: number; loginUv: number; sessions: Set<string>; users: Set<string> }>();
  const days: Date[] = [];
  for (let i = 0; i < dayCount; i++) {
    const d = dayStart(new Date(since.getTime() + i * DAY_MS));
    days.push(d);
    buckets.set(fmtDate(d), { pv: 0, uv: 0, loginUv: 0, sessions: new Set(), users: new Set() });
  }

  // ① 日聚合表：每天一行，直接取现成的 pv / uv / loginUv
  const covered = new Set<string>();
  const daily = await analytics.dailyStat.findMany({
    where: { date: { gte: since } },
    select: { date: true, pv: true, uv: true, loginUv: true },
  });
  for (const row of daily) {
    const key = fmtDate(row.date);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    bucket.pv = row.pv;
    bucket.uv = row.uv;
    bucket.loginUv = row.loginUv;
    covered.add(key);
  }

  // ② 未覆盖的日期（今天、日表缺失的日期）从明细补算
  const missing = days.filter((d) => !covered.has(fmtDate(d)));
  if (missing.length > 0) {
    const missingKeys = new Set(missing.map(fmtDate));
    const from = missing[0];
    const to = new Date(missing[missing.length - 1].getTime() + DAY_MS);
    const rows = await analytics.pageView.findMany({
      where: { ...COUNTED, createdAt: { gte: from, lt: to } },
      select: { createdAt: true, sessionId: true, userId: true },
    });
    for (const row of rows) {
      const key = fmtDate(row.createdAt);
      if (!missingKeys.has(key)) continue;
      const bucket = buckets.get(key);
      if (!bucket) continue;
      bucket.pv += 1;
      if (row.sessionId) bucket.sessions.add(row.sessionId);
      if (row.userId) bucket.users.add(row.userId);
    }
    for (const d of missing) {
      const bucket = buckets.get(fmtDate(d));
      if (!bucket) continue;
      bucket.uv = bucket.sessions.size;
      bucket.loginUv = bucket.users.size;
    }
  }

  return days.map((d) => {
    const bucket = buckets.get(fmtDate(d))!;
    return { date: fmtDate(d), pv: bucket.pv, uv: bucket.uv, loginUv: bucket.loginUv };
  });
}

async function build(days: number): Promise<DetailedStats> {
  const since = dayStart(new Date(Date.now() - (days - 1) * DAY_MS));

  let pvTrend: TrendPoint[] = [];
  try {
    pvTrend = await buildTrend(since, days);
  } catch (err) {
    console.error('[analytics/detailed-stats] pvTrend failed:', err);
  }

  // 热门文章：近 30 天前台非机器人访问量（不受主库 Post.views 全时段累计影响）
  let topPosts: TopPost[] = [];
  try {
    const grouped = await analytics.pageView.groupBy({
      by: ['postId'],
      where: { ...COUNTED, postId: { not: null }, createdAt: { gte: since } },
      _count: { postId: true },
      orderBy: { _count: { postId: 'desc' } },
      take: 10,
    });
    const rows = grouped.filter((item) => item.postId);
    const posts = rows.length
      ? await db.post.findMany({
          where: { id: { in: rows.map((item) => item.postId!) }, status: 'PUBLISHED' },
          select: { id: true, title: true, slug: true },
        })
      : [];
    const postMap = new Map(posts.map((post) => [post.id, post]));
    topPosts = rows
      .map((item) => {
        const post = postMap.get(item.postId!);
        return post ? { title: post.title, slug: post.slug, views: item._count.postId } : null;
      })
      .filter((item): item is TopPost => item !== null);
  } catch (err) {
    console.error('[analytics/detailed-stats] topPosts failed:', err);
  }

  // 来源分布：近 30 天，按域名归并，站内跳转不计
  let sources: SourceItem[] = [];
  try {
    const [grouped, site] = await Promise.all([
      analytics.pageView.groupBy({
        by: ['referer'],
        where: { ...COUNTED, createdAt: { gte: since }, referer: { not: null, notIn: [''] } },
        _count: { referer: true },
      }),
      getSiteSetting(),
    ]);
    const selfHost = refererHost(site.url);
    const hostCount = new Map<string, number>();
    for (const item of grouped) {
      const host = refererHost(item.referer);
      if (!host || host === selfHost) continue;
      hostCount.set(host, (hostCount.get(host) || 0) + item._count.referer);
    }
    sources = [...hostCount.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([host, count]) => ({ referer: host, count }));
  } catch (err) {
    console.error('[analytics/detailed-stats] sources failed:', err);
  }

  // 路径排行：全站累计（PathStat 不受 30 天明细清理影响）
  let topPaths: TopPathItem[] = [];
  try {
    const rows = await analytics.pathStat.findMany({
      orderBy: { pv: 'desc' },
      take: 20,
    });
    topPaths = rows.map((row) => ({
      path: row.path,
      count: row.pv,
      lastViewedAt: row.lastViewedAt ? row.lastViewedAt.toISOString() : null,
    }));
  } catch (err) {
    console.error('[analytics/detailed-stats] topPaths failed:', err);
  }

  // 全站累计 PV：日聚合累加 + 今天尚未入日表的实时数据
  let totalPvAllTime = 0;
  try {
    const todayStart = dayStart(new Date());
    const [sum, todayPv] = await Promise.all([
      analytics.dailyStat.aggregate({ _sum: { pv: true } }),
      analytics.pageView.count({ where: { ...COUNTED, createdAt: { gte: todayStart } } }),
    ]);
    totalPvAllTime = (sum._sum.pv || 0) + todayPv;
  } catch (err) {
    console.error('[analytics/detailed-stats] totalPvAllTime failed:', err);
  }

  let devices: DeviceStats = { mobile: 0, desktop: 0, tablet: 0, total: 0, days: 0 };
  try {
    devices = await getDeviceStats();
  } catch (err) {
    console.error('[analytics/detailed-stats] devices failed:', err);
  }

  return { pvTrend, topPosts, sources, topPaths, totalPvAllTime, devices };
}

/** 读取详细统计：5 分钟内复用缓存；force 为 true 时强制重算（定时任务预热用） */
export async function getDetailedStats(force = false, requestedDays = 30): Promise<DetailedStats> {
  const days = Math.min(365, Math.max(7, Math.floor(requestedDays) || 30));
  const cached = g.__rnDetailedStats;
  if (!force && cached && cached.days === days && Date.now() - cached.at < CACHE_TTL_MS) return cached.data;
  const data = await build(days);
  g.__rnDetailedStats = { data, at: Date.now(), days };
  return data;
}
