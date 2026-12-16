// app/api/console/system/scheduler/stream/route.ts — 定时任务实时快照（SSE）
// 每 2 秒推送一次调度器任务列表与心跳状态；单连接最长 30 分钟，客户端自动重连。
// 鉴权与 /console 页面网关一致：管理员或持有 console:login 权限的用户才可读取。
import { NextResponse } from 'next/server';
import { hasPermission, requireSession } from '@/lib/api-auth';
import { getSchedulerStatus, listTasks } from '@/lib/scheduler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 推送间隔：比 20 秒节拍更密，保证「执行中」等瞬时状态也能被看到 */
const INTERVAL_MS = 2 * 1000;
/** 单连接最长存活时间，到点主动断开让客户端重连，避免长连接无限堆积 */
const MAX_DURATION_MS = 30 * 60 * 1000;

export async function GET(req: Request) {
  const session = await requireSession();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  const allowed =
    (session.user.roles || []).includes('administrator') || hasPermission(session, 'console:login');
  if (!allowed) {
    return NextResponse.json({ error: '没有访问后台的权限' }, { status: 403 });
  }

  const encoder = new TextEncoder();
  // 由 start 内部赋值，cancel 时调用以释放定时器
  let dispose: () => void = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let timer: ReturnType<typeof setInterval> | null = null;
      let endTimer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (timer) clearInterval(timer);
        if (endTimer) clearTimeout(endTimer);
        try {
          controller.close();
        } catch { /* 已关闭 */ }
      };
      dispose = cleanup;

      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };

      const tick = () => {
        send(
          `data: ${JSON.stringify({
            tasks: listTasks(),
            status: getSchedulerStatus(),
            now: new Date().toISOString(),
          })}\n\n`
        );
      };

      req.signal?.addEventListener('abort', cleanup);

      // 首帧立即推送，避免客户端等待一个间隔
      send('retry: 3000\n\n');
      tick();

      if (closed) return;
      timer = setInterval(tick, INTERVAL_MS);

      endTimer = setTimeout(() => {
        send(': timeout\n\n');
        cleanup();
      }, MAX_DURATION_MS);
    },
    cancel() {
      dispose();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
