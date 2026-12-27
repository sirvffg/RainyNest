// app/api/analytics/online/route.ts — 实时在线访客（SSE）
// 每 5 秒推送一次在线快照（在线数 + 最近访客列表），与 /api/console/analytics/online 同源；
// 单连接最长 30 分钟，客户端 EventSource 会自动重连
import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/api-auth';
import { getOnlineOverview } from '@/lib/analytics/online-overview';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const INTERVAL_MS = 5 * 1000;
const MAX_DURATION_MS = 30 * 60 * 1000;

export async function GET(req: Request) {
  const session = await requireSession();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const encoder = new TextEncoder();
  // 由 start 内部赋值，cancel 时调用以释放定时器
  let dispose: () => void = () => {};
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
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

      const tick = async () => {
        try {
          const snapshot = await getOnlineOverview();
          send(`data: ${JSON.stringify(snapshot)}\n\n`);
        } catch {
          // 统计库异常时发送注释心跳，保持连接不中断
          send(': heartbeat\n\n');
        }
      };

      req.signal?.addEventListener('abort', cleanup);

      // 首帧先推一次，避免客户端等待 5 秒
      send('retry: 5000\n\n');
      await tick();

      if (closed) return;
      timer = setInterval(() => {
        void tick();
      }, INTERVAL_MS);

      // 30 分钟后主动关闭，客户端会自动重连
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
