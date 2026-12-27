// lib/analytics/device-stats.ts — 全时段设备分布
// 数据来源：日聚合表 DailyStat.devices（每天一行，前台访问的手机 / 电脑 / 平板数）
// 读法：累加日表即可，不扫 PageView 明细；结果缓存 24 小时，由凌晨 3 点的任务强制刷新
// 日表还没有数据时（刚上线 / 刚清库）回落到明细现场统计，缓存 5 分钟
import 'server-only';
import { analytics } from '@/lib/analytics';
import { deviceKind } from './ua';

export interface DeviceStats {
  mobile: number;
  desktop: number;
  tablet: number;
  total: number;
  /** 参与累加的天数 */
  days: number;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
/** 现场统计结果的缓存时长：明细会随访问变化，不宜缓存太久 */
const FALLBACK_TTL_MS = 5 * 60 * 1000;
const g = globalThis as unknown as { __rnDeviceStats?: { data: DeviceStats; at: number; ttl: number } };

/** 用前台明细现场统计设备分布（日聚合表为空时兜底） */
async function computeFromDetails(): Promise<DeviceStats> {
  const groups = await analytics.pageView.groupBy({
    by: ['userAgent'],
    where: { isBot: false },
    _count: { _all: true },
  });
  const sum = { mobile: 0, desktop: 0, tablet: 0 };
  for (const row of groups) {
    sum[deviceKind(row.userAgent)] += row._count._all;
  }
  return {
    ...sum,
    total: sum.mobile + sum.desktop + sum.tablet,
    days: 0,
  };
}

export async function getDeviceStats(force = false): Promise<DeviceStats> {
  const cached = g.__rnDeviceStats;
  if (!force && cached && Date.now() - cached.at < cached.ttl) return cached.data;

  const rows = await analytics.dailyStat.findMany({ select: { devices: true } });
  const sum = { mobile: 0, desktop: 0, tablet: 0 };
  for (const row of rows) {
    if (!row.devices) continue;
    try {
      const parsed = JSON.parse(row.devices) as Partial<typeof sum>;
      sum.mobile += Number(parsed.mobile) || 0;
      sum.desktop += Number(parsed.desktop) || 0;
      sum.tablet += Number(parsed.tablet) || 0;
    } catch {
      /* 跳过损坏的 JSON */
    }
  }

  const data: DeviceStats = {
    ...sum,
    total: sum.mobile + sum.desktop + sum.tablet,
    days: rows.length,
  };

  // 日表没有设备数据：现场扫明细，避免页面一直显示「暂无」
  if (data.total === 0) {
    const fallback = await computeFromDetails();
    g.__rnDeviceStats = { data: fallback, at: Date.now(), ttl: FALLBACK_TTL_MS };
    return fallback;
  }

  g.__rnDeviceStats = { data, at: Date.now(), ttl: CACHE_TTL_MS };
  return data;
}
