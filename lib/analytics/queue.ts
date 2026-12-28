// lib/analytics/queue.ts — 进程内访问队列 + 批量写入 Worker
// page：正常页面访问，写 PageView；heartbeat：页面可见时的定时心跳，只刷新在线状态，不产生 PV
// 访问统计完全不阻塞前台：API route 入队后立即 return，SQLite 写入由本模块异步批量完成
import { analytics } from '../analytics';
import { db } from '../prisma';
import { isBotUserAgent } from './ua';
import { decodeRouteSlug } from '../slug';

/** page = 页面访问（计入 PV）；heartbeat = 在线心跳（只刷新 OnlineVisitor） */
export type VisitKind = 'page' | 'heartbeat';

/** frontend = 前台页面（计入 PV / 在线）；console = 后台等其它页面（只记录） */
export type VisitScope = 'frontend' | 'console';

export interface PendingVisit {
  kind: VisitKind;
  path: string;
  scope: VisitScope;
  postSlug: string | null;
  sessionId: string;
  /** 已登录访客的主库 User.id，匿名访客为 null */
  userId: string | null;
  ip: string;
  country: string | null;
  /** IP 归属地，上报时解析一次随记录入库 */
  location: string | null;
  userAgent: string;
  referer: string;
  /** 访问文档的 HTTP 状态码（浏览器上报，未知为 null） */
  status: number | null;
  createdAt: Date;
}

// ⭐ 进程级单例队列
const g = globalThis as unknown as {
  __rnPvQueue?: PendingVisit[];
  __rnPvFlushTimer?: ReturnType<typeof setTimeout> | null;
  __rnPvDedupe?: Map<string, number>;
  __rnOnlineCleanAt?: number;
};

const queue = g.__rnPvQueue ?? (g.__rnPvQueue = []);
let flushTimer = g.__rnPvFlushTimer ?? (g.__rnPvFlushTimer = null);

const FLUSH_INTERVAL_MS = 100;
const FLUSH_BATCH_SIZE = 50;
const MAX_QUEUE_SIZE = 10000;
/** 同一会话对同一路径的 PV 去重窗口：刷新页面不重复计数 */
const DEDUPE_WINDOW_MS = 60 * 1000;
/** 在线访客记录保留时长与清理间隔 */
const ONLINE_TTL_MS = 24 * 60 * 60 * 1000;
const ONLINE_CLEAN_INTERVAL_MS = 5 * 60 * 1000;

const dedupe: Map<string, number> = g.__rnPvDedupe ?? (g.__rnPvDedupe = new Map());
let lastOnlineCleanAt = g.__rnOnlineCleanAt ?? 0;

function enqueue(visit: PendingVisit) {
  if (queue.length >= MAX_QUEUE_SIZE) {
    queue.splice(0, queue.length - MAX_QUEUE_SIZE);
  }
  queue.push(visit);

  if (queue.length >= FLUSH_BATCH_SIZE) {
    scheduleFlush(0);
  } else if (!flushTimer) {
    scheduleFlush(FLUSH_INTERVAL_MS);
  }
}

/** 页面访问入队（PV） */
export function enqueuePageView(visit: Omit<PendingVisit, 'kind'>) {
  enqueue({ ...visit, kind: 'page' });
}

/** 在线心跳入队：只刷新 OnlineVisitor.lastSeen */
export function enqueueHeartbeat(visit: Omit<PendingVisit, 'kind'>) {
  enqueue({ ...visit, kind: 'heartbeat' });
}

function scheduleFlush(delay: number) {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, delay);
}

// slug → postId 映射（主库读取，内存缓存）
// usePathname 给的是百分号编码的 pathname，中文 / 带空格 slug 必须先解码再查库
const slugCache = new Map<string, string>();
async function getPostIdBySlug(slug: string): Promise<string | null> {
  const key = decodeRouteSlug(slug);
  if (slugCache.has(key)) return slugCache.get(key)!;
  try {
    const post = await db.post.findUnique({ where: { slug: key }, select: { id: true } });
    if (post) {
      slugCache.set(key, post.id);
      return post.id;
    }
  } catch { /* 主库不可用 */ }
  return null;
}

/** 同一会话 60 秒内重复访问同一路径只计一次 */
function shouldCountPv(visit: PendingVisit, now: number): boolean {
  const key = `${visit.sessionId}|${visit.path}`;
  const last = dedupe.get(key);
  if (last && now - last < DEDUPE_WINDOW_MS) return false;
  if (dedupe.size > 5000) {
    for (const [k, ts] of dedupe) {
      if (now - ts >= DEDUPE_WINDOW_MS) dedupe.delete(k);
    }
  }
  dedupe.set(key, now);
  return true;
}

/** 低频清理过期的在线访客记录，避免 OnlineVisitor 无限增长 */
async function cleanOnlineVisitors(now: number) {
  if (now - lastOnlineCleanAt < ONLINE_CLEAN_INTERVAL_MS) return;
  lastOnlineCleanAt = now;
  g.__rnOnlineCleanAt = now;
  try {
    await analytics.onlineVisitor.deleteMany({
      where: { lastSeen: { lt: new Date(now - ONLINE_TTL_MS) } },
    });
  } catch { /* 清理失败不影响写入 */ }
}

async function flush() {
  flushTimer = null;
  const batch = queue.splice(0, queue.length);
  if (batch.length === 0) return;

  const startedAt = Date.now();
  const now = Date.now();

  try {
    // ① 页面访问落库（同会话同路径 60 秒去重）
    // 前台写 PageView，后台 / 个人中心 / 登录注册等写 ConsoleView，两张表互不掺杂
    const pageCount = batch.filter((v) => v.kind === 'page').length;
    const heartbeatCount = batch.length - pageCount;
    const pageBatch = batch.filter((v) => v.kind === 'page' && shouldCountPv(v, now));
    const frontBatch = pageBatch.filter((v) => v.scope === 'frontend');
    const consoleBatch = pageBatch.filter((v) => v.scope !== 'frontend');
    const dupDropped = pageCount - pageBatch.length;
    const botCount = pageBatch.filter((v) => isBotUserAgent(v.userAgent)).length;
    if (frontBatch.length > 0) {
      const rows = await Promise.all(
        frontBatch.map(async (pv) => ({
          path: pv.path.slice(0, 500),
          userId: pv.userId,
          postId: pv.postSlug ? await getPostIdBySlug(pv.postSlug) : null,
          sessionId: pv.sessionId || null,
          ip: pv.ip,
          country: pv.country,
          location: pv.location,
          userAgent: (pv.userAgent || '').slice(0, 500),
          // 机器人标记落库：明细保留，统计时按 isBot 过滤
          isBot: isBotUserAgent(pv.userAgent),
          referer: (pv.referer || '').slice(0, 500),
          status: pv.status,
          createdAt: pv.createdAt,
        }))
      );
      await analytics.pageView.createMany({ data: rows });
    }
    if (consoleBatch.length > 0) {
      await analytics.consoleView.createMany({
        data: consoleBatch.map((pv) => ({
          path: pv.path.slice(0, 500),
          userId: pv.userId,
          sessionId: pv.sessionId || null,
          referer: (pv.referer || '').slice(0, 500),
          userAgent: (pv.userAgent || '').slice(0, 500),
          ip: pv.ip,
          location: pv.location,
          status: pv.status,
          createdAt: pv.createdAt,
        })),
      });
    }

    // ② 页面访问与心跳都刷新在线状态（按 sessionId 去重，取批内最后一条）
    // 只有前台页面进入在线访客，后台访问只留在 ConsoleView 明细里
    const lastBySession = new Map<string, PendingVisit>();
    for (const visit of batch) {
      if (visit.sessionId && visit.scope === 'frontend') lastBySession.set(visit.sessionId, visit);
    }
    if (lastBySession.size > 0) {
      await analytics.$transaction(
        [...lastBySession.values()].map((visit) =>
          analytics.onlineVisitor.upsert({
            where: { sessionId: visit.sessionId },
            update: {
              lastSeen: visit.createdAt,
              path: visit.path,
              // 登录状态下刷新身份，退出登录后保留最后一次已知身份
              ...(visit.userId ? { userId: visit.userId } : {}),
              ...(visit.location ? { location: visit.location } : {}),
              // 心跳不带状态码，只在页面访问时刷新
              ...(visit.status != null ? { status: visit.status } : {}),
            },
            create: {
              sessionId: visit.sessionId,
              userId: visit.userId,
              ip: visit.ip,
              location: visit.location,
              path: visit.path,
              userAgent: (visit.userAgent || '').slice(0, 500),
              status: visit.status,
              lastSeen: visit.createdAt,
            },
          })
        )
      );
    }

    // ③ 低频清理过期在线记录
    await cleanOnlineVisitors(now);

    // 4 条样本：路径 + IP，超长截断，避免日志被刷爆
    const sampleTraces = batch
      .slice(0, 4)
      .map((v) => {
        const path = `${v.path.slice(0, 40)}${v.path.length > 40 ? '…' : ''}`;
        return `${path} <${v.ip}>`;
      });
    console.log(
      `[Analytics] ✓ Flushed ${batch.length} items: ` +
        `${frontBatch.length} front PV (${botCount} bot, ${dupDropped} dup-dropped) / ` +
        `${consoleBatch.length} console / ${heartbeatCount} heartbeat / ` +
        `${lastBySession.size} sessions / queue ${queue.length} (${Date.now() - startedAt}ms) ` +
        `[${sampleTraces.join(', ')}]`
    );
  } catch (err) {
    console.error(`[Analytics] ✗ Flush failed (${batch.length} items):`, err);
    // 失败批次放回队列头部，给下一次 flush 机会
    queue.unshift(...batch);
  }
}

// 立即 flush（测试/退出时用）
export async function flushNow() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  await flush();
}

// ⭐ 进程退出前 flush 一次（防止丢数据）
if (process.env.NODE_ENV === 'production') {
  const shutdown = async () => {
    if (queue.length > 0) {
      console.log(`[Analytics] Shutdown: flushing ${queue.length} remaining items...`);
      try { await flushNow(); } catch { /* ignore */ }
    }
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
