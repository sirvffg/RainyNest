// lib/analytics/device-stats.ts — 全时段设备分布
// 数据来源：日聚合表 DailyStat.devices（每天一行，前台访问的手机 / 电脑 / 平板数）
// 读法：累加日表即可，不扫 PageView 明细；结果缓存 24 小时，由凌晨 3 点的任务强制刷新
// 页面查看时直接读缓存，不会每次重新统计
import 'server-only';
import { analytics } from '@/lib/analytics';

export interface DeviceStats {
  mobile: number;
  desktop: number;
  tablet: number;
  total: number;
  /** 参与累加的天数 */
  days: number;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const g = globalThis as unknown as { __rnDeviceStats?: { data: DeviceStats; at: number } };

export async function getDeviceStats(force = false): Promise<DeviceStats> {
  const cached = g.__rnDeviceStats;
  if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.data;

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
  g.__rnDeviceStats = { data, at: Date.now() };
  return data;
}
