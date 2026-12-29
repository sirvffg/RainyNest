// lib/analytics/aggregator.ts — 定时聚合逻辑（cron 触发，纯函数）
// ① 增量回填主库 Post.views ② 增量累加全站路径统计 ③ 更新 HourlyStat
// ④ 每天首次执行时补跑缺失的日聚合，并清理 30 天前的原始明细
// ⭐ 游标增量聚合：处理到的时间点存在库里，重启后接着上次位置跑，不重不漏
// ⭐ 统计口径：一律只算前台（scope=frontend）且非机器人（isBot=false）的访问
import { db } from '../prisma';
import { analytics } from '../analytics';
import { deviceKind, isBotUserAgent } from './ua';
import { refererHost } from './referer';
import { getSiteSetting } from '../site';
import { taskDetail } from '@/lib/scheduler/log';

const g = globalThis as unknown as {
  __rnDailyDayKey?: string;
};

/** 原始访问明细保留天数（累计值落在 DailyStat / PathStat，不受清理影响） */
const PAGEVIEW_KEEP_DAYS = 30;
/** 后台访问明细保留天数：体量小，按审计需要多留 */
const CONSOLEVIEW_KEEP_DAYS = 90;
/** 进程重启 / 长时间停机后最多补跑多少天的日聚合 */
const BACKFILL_DAYS = 7;
/** 聚合滞后窗口：队列最长 100ms 才落库，右界留 5 秒安全边界，避免节拍边界上的行被永久跳过 */
const AGG_SAFETY_MS = 5000;
/** 增量聚合游标在 AggregateCursor 表里的固定主键 */
const CURSOR_ID = 'pageview';

/** 统计口径：前台 + 非机器人 */
const COUNTED = { scope: 'frontend', isBot: false } as const;

/** 读取上次聚合到的位置；首次运行以当前最新明细为起点 */
async function loadCursor(): Promise<Date> {
  const row = await analytics.aggregateCursor.findUnique({ where: { id: CURSOR_ID } });
  if (row) return row.value;
  const last = await analytics.pageView.findFirst({
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return last?.createdAt ?? new Date();
}

async function saveCursor(value: Date) {
  await analytics.aggregateCursor.upsert({
    where: { id: CURSOR_ID },
    update: { value },
    create: { id: CURSOR_ID, value },
  });
}

function shanghaiDayKey(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function startOfDay(base: Date): Date {
  const d = new Date(base);
  d.setHours(0, 0, 0, 0);
  return d;
}

export async function runMinuteAggregation() {
  const now = new Date();

  // 从库里读上次聚合到的位置（重启不会退回最新一条明细，避免漏计重启后的第一条访问）
  const since = await loadCursor();

  // 队列是异步批量落库的，右界必须留出滞后窗口，否则落在节拍边界上的行会被跳过
  const cutoff = new Date(now.getTime() - AGG_SAFETY_MS);

  if (since < cutoff) {
    const window = { ...COUNTED, createdAt: { gt: since, lte: cutoff } };

    // ① 增量回填主库 Post.views（只算新增窗口内的前台非机器人访问）
    const postStats = await analytics.pageView.groupBy({
      by: ['postId'],
      where: { ...window, postId: { not: null } },
      _count: { postId: true },
    });
    for (const stat of postStats) {
      if (!stat.postId) continue;
      try {
        await db.post.update({
          where: { id: stat.postId },
          data: { views: { increment: stat._count.postId } },
        });
      } catch { /* 文章已删除，跳过 */ }
    }
    taskDetail(
      `① 回填文章浏览量：${postStats.length} 篇，共 +${postStats.reduce((sum, s) => sum + s._count.postId, 0)} 次`
    );

    // ② 增量累加全站路径统计（明细 30 天后会被清理，累计值留在 PathStat）
    const pathStats = await analytics.pageView.groupBy({
      by: ['path'],
      where: window,
      _count: { path: true },
      _max: { createdAt: true },
    });
    for (const stat of pathStats) {
      const path = (stat.path.split('?')[0] || '/').slice(0, 500);
      const pv = stat._count.path;
      const lastViewedAt = stat._max.createdAt ?? now;
      await analytics.pathStat.upsert({
        where: { path },
        update: { pv: { increment: pv }, lastViewedAt },
        create: { path, pv, lastViewedAt },
      });
    }

    // ③ 更新当前小时的 HourlyStat：pv 增量累加，uv 每次重算当小时去重数（避免 UV 越滚越大）
    const hourKey = new Date(now);
    hourKey.setMinutes(0, 0, 0);
    const hourEnd = new Date(hourKey.getTime() + 60 * 60 * 1000);
    const [minutePv, hourSessions] = await Promise.all([
      analytics.pageView.count({ where: window }),
      analytics.pageView.groupBy({
        by: ['sessionId'],
        where: {
          ...COUNTED,
          createdAt: { gte: hourKey, lt: hourEnd },
          sessionId: { not: null },
        },
        _count: { sessionId: true },
      }),
    ]);
    await analytics.hourlyStat.upsert({
      where: { hour: hourKey },
      update: { pv: { increment: minutePv }, uv: hourSessions.length },
      create: { hour: hourKey, pv: minutePv, uv: hourSessions.length },
    });
    taskDetail(`② 累计 ${pathStats.length} 条路径统计；③ ${hourKey.toLocaleString('zh-CN')} 时段 PV +${minutePv}、UV ${hourSessions.length}`);
  }

  // 推进游标：只推进到安全边界，窗口无重叠也就不会重复计入
  if (cutoff > since) await saveCursor(cutoff);

  // ④ 每天首次执行（不依赖 0:00 整分钟，进程重启/休眠错过也能补上）
  const dayKey = shanghaiDayKey(now);
  if (g.__rnDailyDayKey !== dayKey) {
    g.__rnDailyDayKey = dayKey;
    try {
      await backfillDailyStats();
      await runDailyAggregation();
      const removed = await cleanupOldPageViews();
      taskDetail(`④ 当天首次执行：补跑日聚合完成，清理 ${removed} 条 ${PAGEVIEW_KEEP_DAYS} 天前访问明细`);
      if (removed > 0) console.log(`[Analytics] 已清理 ${removed} 条 ${PAGEVIEW_KEEP_DAYS} 天前的访问明细`);
    } catch (err) {
      g.__rnDailyDayKey = undefined; // 失败下次节拍重试
      console.error('[Analytics] 每日聚合失败:', err);
    }
  }
}

/**
 * 聚合指定日期（默认昨天）的日统计
 * @param dayStart 该日 00:00（本地时区），默认昨天 00:00
 */
export async function runDailyAggregation(dayStartInput?: Date) {
  const dayStart = dayStartInput
    ? startOfDay(dayStartInput)
    : startOfDay(new Date(Date.now() - 24 * 60 * 60 * 1000));
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  const where = { ...COUNTED, createdAt: { gte: dayStart, lt: dayEnd } };

  const [pv, sessions, loginUsers, topPaths, topPosts, uas, postViews, referers] = await Promise.all([
    analytics.pageView.count({ where }),
    analytics.pageView.groupBy({
      by: ['sessionId'],
      where: { ...where, sessionId: { not: null } },
      _count: { sessionId: true },
    }),
    analytics.pageView.groupBy({
      by: ['userId'],
      where: { ...where, userId: { not: null } },
      _count: { userId: true },
    }),
    analytics.pageView.groupBy({
      by: ['path'],
      where,
      _count: { path: true },
      orderBy: { _count: { path: 'desc' } },
      take: 1,
    }),
    analytics.pageView.groupBy({
      by: ['postId'],
      where: { ...where, postId: { not: null } },
      _count: { postId: true },
      orderBy: { _count: { postId: 'desc' } },
      take: 1,
    }),
    analytics.pageView.groupBy({
      by: ['userAgent'],
      where,
      _count: { userAgent: true },
    }),
    analytics.pageView.groupBy({
      by: ['postId'],
      where: { ...where, postId: { not: null } },
      _count: { postId: true },
    }),
    analytics.pageView.groupBy({
      by: ['referer'],
      where: { ...where, referer: { not: null, notIn: [''] } },
      _count: { referer: true },
    }),
  ]);

  // 设备分布（UA 判断；机器人已在 where 里排除）
  const devices = { mobile: 0, desktop: 0, tablet: 0 };
  for (const ua of uas) {
    devices[deviceKind(ua.userAgent)] += ua._count.userAgent;
  }

  // 来源分布：只按域名归并，站内跳转不计
  const selfHost = refererHost((await getSiteSetting()).url);
  const hostCount = new Map<string, number>();
  for (const item of referers) {
    const host = refererHost(item.referer);
    if (!host || host === selfHost) continue;
    hostCount.set(host, (hostCount.get(host) || 0) + item._count.referer);
  }
  const topReferers = [...hostCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([host, count]) => ({ host, count }));

  // 文章日访问明细（主页 Post.views 的回填依据）
  for (const item of postViews) {
    if (!item.postId) continue;
    await analytics.postDailyView.upsert({
      where: { postId_date: { postId: item.postId, date: dayStart } },
      update: { pv: item._count.postId },
      create: { postId: item.postId, date: dayStart, pv: item._count.postId },
    });
  }

  const data = {
    pv,
    uv: sessions.length,
    loginUv: loginUsers.length,
    topPath: topPaths[0] ? topPaths[0].path.split('?')[0].slice(0, 500) : null,
    topPathPv: topPaths[0]?._count.path ?? 0,
    topPostId: topPosts[0]?.postId ?? null,
    topPostPv: topPosts[0]?._count.postId ?? 0,
    devices: JSON.stringify(devices),
    referers: topReferers.length > 0 ? JSON.stringify(topReferers) : null,
  };

  await analytics.dailyStat.upsert({
    where: { date: dayStart },
    update: data,
    create: { date: dayStart, ...data },
  });

  console.log(
    `[Analytics] Daily aggregation done: ${pv} PV, ${sessions.length} UV, ${loginUsers.length} 登录访客 (${dayStart.toISOString().slice(0, 10)})`
  );
}

/** 清理超过保留期的原始明细（累计值已在 DailyStat / PathStat） */
export async function cleanupOldPageViews(): Promise<number> {
  const cutoff = new Date(Date.now() - PAGEVIEW_KEEP_DAYS * 24 * 60 * 60 * 1000);
  const res = await analytics.pageView.deleteMany({ where: { createdAt: { lt: cutoff } } });
  // 后台访问明细体量小，按审计需要多留一段时间
  const consoleCutoff = new Date(Date.now() - CONSOLEVIEW_KEEP_DAYS * 24 * 60 * 60 * 1000);
  await analytics.consoleView.deleteMany({ where: { createdAt: { lt: consoleCutoff } } });
  return res.count;
}

/** 补跑最近几天缺失的日聚合（停机 / 刚上线 / 日期跨过时兜底） */
export async function backfillDailyStats(days = BACKFILL_DAYS) {
  const today = startOfDay(new Date());
  for (let i = 1; i <= days; i++) {
    const day = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
    const exists = await analytics.dailyStat.findUnique({
      where: { date: day },
      select: { id: true },
    });
    if (exists) continue;
    try {
      await runDailyAggregation(day);
    } catch (err) {
      console.error(`[Analytics] 补跑日聚合失败 ${day.toISOString().slice(0, 10)}:`, err);
    }
  }
}

/** 按 UA 回填机器人标记（新增列的历史数据修补用，幂等） */
export async function backfillBotFlags(): Promise<number> {
  const rows = await analytics.pageView.findMany({ select: { id: true, userAgent: true } });
  const botIds = rows.filter((row) => isBotUserAgent(row.userAgent)).map((row) => row.id);
  for (let i = 0; i < botIds.length; i += 500) {
    await analytics.pageView.updateMany({
      where: { id: { in: botIds.slice(i, i + 500) } },
      data: { isBot: true },
    });
  }
  return botIds.length;
}
