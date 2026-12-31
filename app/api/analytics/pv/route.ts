// app/api/analytics/pv/route.ts — 访问上报入口（页面访问 PV + 在线心跳）
// 允许匿名：访客统计必须能收集未登录访问，否则 PV/在线数没有意义；
// 前台与后台页面统一走这一个接口上报，服务端按路径标记 scope：
//   frontend = 前台页面（含登录 / 注册 / 找回密码 / 个人中心，计入 PV / 实时在线）；console = 后台与邮箱验证（只记录不统计）
// 已登录访客额外带上 User.id，用于区分「访客 / 登录用户」。
// 立即响应，不碰 SQLite：入队后由 lib/analytics/queue.ts 异步批量落库。
import { auth } from '@/lib/auth';
import { enqueueHeartbeat, enqueuePageView } from '@/lib/analytics/queue';
import { isFrontendPath } from '@/lib/analytics/scope';
import { lookupIp } from '@/lib/geo/ip';
import { fireExtensionPoint } from '@/lib/plugin/engine';
import { getSiteSetting } from '@/lib/site';

export const runtime = 'nodejs'; // 必须 Node Runtime（进程内队列需要常驻）

// 简易防刷：单 IP 每分钟最多 300 次上报（心跳 45 秒一次，正常浏览远低于该值）
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX = 300;
const g = globalThis as unknown as {
  __rnPvRate?: Map<string, { count: number; resetAt: number }>;
};
const rateMap: Map<string, { count: number; resetAt: number }> = (g.__rnPvRate ??= new Map());

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = rateMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    if (rateMap.size > 10000) rateMap.clear();
    rateMap.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_MAX;
}

export async function POST(req: Request) {
  try {
    const data = await req.json();
    const kind = data?.type === 'heartbeat' ? 'heartbeat' : 'page';

    // 页面访问必须有合法 path；心跳只依赖 sessionId
    if (kind === 'page' && (!data?.path || typeof data.path !== 'string' || data.path.length > 500)) {
      return Response.json({ ok: false }, { status: 400 });
    }
    const sessionId = typeof data?.sessionId === 'string' ? data.sessionId.slice(0, 100) : '';
    if (!sessionId) {
      return Response.json({ ok: false }, { status: 400 });
    }

    // 前台与后台统一记录，只有前台计入 PV 与实时在线
    const path = typeof data.path === 'string' ? data.path : '';
    const scope: 'frontend' | 'console' = isFrontendPath(path.split('?')[0]) ? 'frontend' : 'console';
    // 后台页面不发心跳，避免后台停留被算成在前台在线
    if (kind === 'heartbeat' && scope !== 'frontend') {
      return Response.json({ ok: true, skipped: 'console-heartbeat' });
    }

    const userAgent = req.headers.get('user-agent') || (typeof data.ua === 'string' ? data.ua : '');

    // 访问文档的 HTTP 状态码（浏览器上报，非合法范围一律记空）
    const rawStatus = Number(data?.status);
    const status = Number.isFinite(rawStatus) && rawStatus >= 100 && rawStatus < 600 ? Math.trunc(rawStatus) : null;

    // 按「系统设置 → 访客 IP 获取方式」决定从哪个头取 IP（后台可配，避免代码硬判断）
    const site = await getSiteSetting();
    const mode = site.ipSource || 'auto';
    const header = (name: string) => req.headers.get(name);
    const ip = (() => {
      switch (mode) {
        case 'x-forwarded-for':
          return header('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
        case 'x-real-ip':
          return header('x-real-ip') || '127.0.0.1';
        case 'cf-connecting-ip':
          return header('cf-connecting-ip') || '127.0.0.1';
        case 'custom': {
          // 自定义代理头（后台「自定义头名称」指定，大小写不敏感）
          const custom = site.ipCustomHeader?.trim();
          if (!custom) return '127.0.0.1';
          const v = header(custom) ?? header(custom.toLowerCase());
          return v?.split(',')[0].trim() || '127.0.0.1';
        }
        case 'direct':
          return '127.0.0.1'; // 不读任何头（直连部署）
        default: // auto：按代理优先级自动判断
          return (
            header('cf-connecting-ip') ||
            header('x-client-ip') ||
            header('x-forwarded-for')?.split(',')[0].trim() ||
            header('x-real-ip') ||
            '127.0.0.1'
          );
      }
    })();

    if (isRateLimited(ip)) {
      return Response.json({ ok: false, skipped: 'rate-limit' }, { status: 429 });
    }

    // IP 归属地：本地 ip2region 解析，结果随访问日志一起入库（不建缓存表）
    let country: string | null = null;
    let location: string | null = null;
    try {
      const geo = await lookupIp(ip);
      country = geo.country;
      location = geo.internal ? '内网' : geo.location;
    } catch { /* 解析失败不影响上报 */ }

    // 当前登录用户：匿名访客为空，登录访客用来在后台「实时在线」显示身份
    let userId: string | null = null;
    try {
      const session = await auth();
      userId = typeof session?.user?.id === 'string' ? session.user.id : null;
    } catch { /* 匿名访客不返回会话即可 */ }

    const visit = {
      path,
      scope,
      postSlug: typeof data.postSlug === 'string' ? data.postSlug : null,
      sessionId,
      userId,
      ip,
      country,
      location,
      userAgent,
      referer: typeof data.referer === 'string' ? data.referer : '',
      status,
      createdAt: new Date(),
    };

    // 入队 → 立即返回（不 await 任何 DB 操作）
    if (kind === 'heartbeat') {
      enqueueHeartbeat(visit);
    } else {
      enqueuePageView(visit);
      // 插件扩展点：onPageView（只对真实页面访问触发，心跳不触发）
      void fireExtensionPoint('onPageView', { path, ip, sessionId }).catch(() => {});
    }

    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 400 });
  }
}
