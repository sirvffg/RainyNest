// lib/analytics/scheduler.ts — 自托管模式：访问统计聚合与 WAL 合并（注册到系统级调度器）
import path from 'node:path';
import Database from 'better-sqlite3';
import { dbDir } from '@/lib/paths';
import { registerTask } from '../scheduler';
import { taskDetail } from '@/lib/scheduler/log';
import { analytics } from '../analytics';
import { db } from '../prisma';
import { runMinuteAggregation } from './aggregator';
import { backfillIpLocations } from './ip-backfill';
import { getSiteSetting } from '../site';
import { getDetailedStats } from './detailed-stats';
import { getDeviceStats } from './device-stats';

const g = globalThis as unknown as {
  __rnSchedulerStarted?: boolean;
  __rnIpRefreshDay?: string;
  __rnDeviceStatsDay?: string;
  __rnStatsWarmDay?: string;
};

/** 访问库登录失败记录只保留 10 天（成功记录永久保留） */
const LOGIN_FAIL_RETENTION_MS = 10 * 24 * 3600 * 1000;

// 凌晨低峰维护：三个任务错开到不同整点，保证不会并行执行
const IP_REFRESH_HOUR = 2; // 02:00 IP 归属地缓存刷新
const DEVICE_STATS_HOUR = 3; // 03:00 全时段设备分布统计
const STATS_WARM_HOUR = 4; // 04:00 详细统计缓存预热

/** 最近 15 分钟前台 PV 超过后台设置值即视为访问高峰，夜间维护任务跳过本轮 */
const BUSY_WINDOW_MS = 15 * 60 * 1000;
const BUSY_PV_DEFAULT = 50;

async function isBusyNow(): Promise<boolean> {
  try {
    const [setting, pv] = await Promise.all([
      getSiteSetting(),
      analytics.pageView.count({
        where: { scope: 'frontend', isBot: false, createdAt: { gte: new Date(Date.now() - BUSY_WINDOW_MS) } },
      }),
    ]);
    const threshold = Number(setting.analyticsBusyPvThreshold) || BUSY_PV_DEFAULT;
    return pv > threshold;
  } catch {
    // 查询失败按空闲处理，不影响任务执行
    return false;
  }
}

function shanghaiDayHour(): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { day: `${pick('year')}-${pick('month')}-${pick('day')}`, hour: Number(pick('hour')) };
}

/** 凌晨 4 点预计算详细统计（趋势 / 排行 / 全时段总量 / 设备分布），写入缓存 */
async function warmDetailedStats() {
  const { day, hour } = shanghaiDayHour();
  if (hour !== STATS_WARM_HOUR) {
    taskDetail(`未到执行时间（每天 ${STATS_WARM_HOUR} 点），本轮跳过`);
    return;
  }
  if (g.__rnStatsWarmDay === day) {
    taskDetail(`${day} 已预热过，本轮跳过`);
    return;
  }
  if (await isBusyNow()) {
    taskDetail('当前为访问高峰，本轮跳过，等下一轮');
    return;
  }
  g.__rnStatsWarmDay = day;
  try {
    await getDetailedStats(true);
    taskDetail('已预计算趋势 / 排行 / 全时段总量 / 设备分布并写入缓存');
  } catch (err) {
    console.error('[Analytics] 统计缓存预热失败:', err);
  }
}

/** 凌晨 3 点累加日聚合表，统计全时段设备分布（页面读取缓存，不重复计算） */
async function refreshDeviceStats() {
  const { day, hour } = shanghaiDayHour();
  if (hour !== DEVICE_STATS_HOUR) {
    taskDetail(`未到执行时间（每天 ${DEVICE_STATS_HOUR} 点），本轮跳过`);
    return;
  }
  if (g.__rnDeviceStatsDay === day) {
    taskDetail(`${day} 已统计过，本轮跳过`);
    return;
  }
  if (await isBusyNow()) {
    taskDetail('当前为访问高峰，本轮跳过，等下一轮');
    return;
  }
  g.__rnDeviceStatsDay = day;
  try {
    const stats = await getDeviceStats(true);
    taskDetail(
      `全时段设备分布：手机 ${stats.mobile} / 电脑 ${stats.desktop} / 平板 ${stats.tablet}，累计 ${stats.days} 天 ${stats.total} 次`
    );
    console.log('[Analytics] 全时段设备分布已统计');
  } catch (err) {
    console.error('[Analytics] 设备分布统计失败:', err);
  }
}

async function refreshIpLocations() {
  const { day, hour } = shanghaiDayHour();
  if (hour !== IP_REFRESH_HOUR) {
    taskDetail(`未到执行时间（每天 ${IP_REFRESH_HOUR} 点），本轮跳过`);
    return;
  }
  if (g.__rnIpRefreshDay === day) {
    taskDetail(`${day} 已刷新过，本轮跳过`);
    return;
  }
  if (await isBusyNow()) {
    taskDetail('当前为访问高峰，本轮跳过，等下一轮');
    return;
  }
  g.__rnIpRefreshDay = day;
  try {
    const res = await analytics.ipLocation.deleteMany({
      where: { updatedAt: { lt: new Date(Date.now() - 24 * 3600 * 1000) } },
    });
    taskDetail(`清理 ${res.count} 条 24 小时前的 IP 归属地缓存（下次访问重新解析）`);
    if (res.count > 0) console.log(`[Analytics] 凌晨刷新 IP 归属地缓存：${res.count} 个`);
  } catch (err) {
    console.error('[Analytics] IP 归属地缓存刷新失败:', err);
  }
}

/** 主库登录记录只保留会话仍有效的记录：会话下线 / 过期后随即清理；访问库失败记录保留 10 天 */
async function cleanupUserLoginLogs() {
  try {
    const res = await db.$executeRawUnsafe(
      'DELETE FROM "LoginLog" WHERE "sessionToken" NOT IN (SELECT "token" FROM "Session" WHERE "expiresAt" > ?)',
      Date.now()
    );
    taskDetail(`主库删除 ${res} 条失效会话的登录记录`);
    if (res > 0) console.log(`[Auth] 已清理 ${res} 条失效会话的登录记录`);
  } catch (err) {
    console.error('[Auth] 登录记录清理失败:', err);
  }
  try {
    const failRes = await analytics.loginLog.deleteMany({
      where: { success: false, createdAt: { lt: new Date(Date.now() - LOGIN_FAIL_RETENTION_MS) } },
    });
    taskDetail(`访问库删除 ${failRes.count} 条 10 天前的登录失败记录`);
    if (failRes.count > 0) console.log(`[Auth] 已清理 ${failRes.count} 条 10 天前的登录失败记录`);
  } catch (err) {
    console.error('[Auth] 登录失败记录清理失败:', err);
  }
}

// 定期把 WAL 日志合并回主库并截断（防止 -wal / -shm 文件无限增长）
// TRUNCATE 模式：合并成功后 -wal 文件清零，主库文件保持自包含，便于备份
function checkpointWal() {
  for (const name of ['blog.db', 'analytics.db']) {
    let conn: Database.Database | null = null;
    try {
      conn = new Database(path.join(dbDir(), name), { timeout: 5000 });
      const rows = conn.pragma('wal_checkpoint(TRUNCATE)') as {
        busy: number;
        log: number;
        checkpointed: number;
      }[];
      const r = rows[0];
      if (r) {
        if (r.busy !== 0) taskDetail(`${name} WAL 合并被其它连接占用，本轮跳过`);
        else if (r.log <= 0) taskDetail(`${name} WAL 合并：没有待写回的页`);
        else taskDetail(`${name} WAL 合并：${r.checkpointed}/${r.log} 页写回主库`);
      }
      if (r && r.log > 0) {
        console.log(`[DB] ${name} WAL 合并：${r.checkpointed}/${r.log} 页写回主库`);
      }
    } catch (err) {
      console.error(`[DB] ${name} WAL checkpoint failed:`, err);
    } finally {
      conn?.close();
    }
  }
}

// 进程退出前最后合并一次（'exit' 回调只能同步操作，better-sqlite3 恰好是同步 API）
let exitHookInstalled = false;
function installExitHook() {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.on('exit', () => {
    try {
      checkpointWal();
      console.log('[DB] 退出前 WAL 已合并');
    } catch { /* 退出阶段不再抛错 */ }
  });
}

export function startAnalyticsScheduler() {
  if (g.__rnSchedulerStarted) return;

  // 每分钟跑一次增量聚合（水位线保证不重复计数）
  registerTask({
    id: 'system:analytics-aggregate',
    name: '访问统计聚合',
    description: '增量聚合访问日志到分钟级统计（水位线保证不重复计数）',
    intervalSeconds: 60,
    source: 'system',
    handler: runMinuteAggregation,
  });

  // 每 10 分钟清理已下线 / 过期会话对应的主库登录记录
  registerTask({
    id: 'system:login-log-cleanup',
    name: '登录记录清理',
    description:
      '主库：删除已下线 / 过期会话的登录记录（只保留有效会话）；访问库：删除 10 天前的登录失败记录（成功记录永久保留）',
    intervalSeconds: 600,
    source: 'system',
    handler: cleanupUserLoginLogs,
  });

  // 每 30 分钟补全访问日志里缺失的 IP 归属地（结果落库到访问库 IpLocation）
  registerTask({
    id: 'system:ip-location-backfill',
    name: 'IP 归属地补全',
    description: '为访问日志中出现过的 IP 查询归属地并缓存到数据库',
    intervalSeconds: 1800,
    source: 'system',
    handler: backfillIpLocations,
  });

  // 每 30 分钟检查：凌晨 2 点清理一天前的归属地缓存，访问时自动重新解析
  registerTask({
    id: 'system:ip-location-refresh',
    name: 'IP 归属地每日刷新',
    description: '每天凌晨 2 点清理一天前的归属地缓存，这些 IP 下次访问时用离线库重新解析并落库',
    intervalSeconds: 1800,
    source: 'system',
    handler: refreshIpLocations,
  });

  // 每 30 分钟检查：凌晨 3 点统计全时段设备分布，页面读取缓存
  registerTask({
    id: 'system:device-stats-refresh',
    name: '设备分布统计',
    description: '每天凌晨 3 点累加日聚合表，统计全时段手机 / 电脑 / 平板的访问占比',
    intervalSeconds: 1800,
    source: 'system',
    handler: refreshDeviceStats,
  });

  // 每 30 分钟检查：凌晨 4 点预计算详细统计缓存
  registerTask({
    id: 'system:analytics-stats-warm',
    name: '统计缓存预热',
    description: '每天凌晨 4 点预计算访问统计（趋势 / 排行 / 全时段总量 / 设备分布），写入缓存',
    intervalSeconds: 1800,
    source: 'system',
    handler: warmDetailedStats,
  });

  // 每 30 分钟合并一次 WAL（两个库）
  registerTask({
    id: 'system:wal-checkpoint',
    name: '数据库 WAL 合并',
    description: 'blog.db / analytics.db 的 WAL 日志写回主库并截断，防止文件无限增长',
    intervalSeconds: 1800,
    source: 'system',
    handler: checkpointWal,
  });

  // 进程退出前最后合并一次
  installExitHook();

  // 启动时先合并一次
  checkpointWal();

  // 任务全部注册成功后才落标记：注册过程中抛错时下次调用仍能重新注册
  g.__rnSchedulerStarted = true;

  console.log(
    '[Analytics] Scheduler started (aggregate 60s, login-log cleanup 10min, ip backfill 30min, nightly: ip refresh 2:00 / device stats 3:00 / stats warm 4:00, WAL checkpoint 30min)'
  );
}
