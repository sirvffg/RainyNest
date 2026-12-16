// app/api/console/comments/stream/route.ts — 后台评论列表实时事件流（SSE）
// 需要登录且具备任一评论管理权限；事件不含正文，客户端收到后自行按当前筛选重新拉列表
import type { NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { subscribeAdminCommentEvents, type CommentEvent } from '@/lib/comment/events';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const HEARTBEAT_MS = 25_000;
// 后台同一账号/IP 最多保留 4 条连接
const MAX_PER_KEY = 4;

const GLOBAL_KEY = Symbol.for('rainynest.adminCommentSseConnections');
type ConnStore = Map<string, number>;

function connStore(): ConnStore {
  const g = globalThis as unknown as { [GLOBAL_KEY]?: ConnStore };
  if (!g[GLOBAL_KEY]) g[GLOBAL_KEY] = new Map();
  return g[GLOBAL_KEY]!;
}

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return new Response('未登录', { status: 401 });
  }
  const allowed =
    hasPermission(session, 'comment:approve') ||
    hasPermission(session, 'comment:reject') ||
    hasPermission(session, 'comment:delete');
  if (!allowed) {
    return new Response('没有评论管理权限', { status: 403 });
  }

  const key = session.user.id;
  const conns = connStore();
  const current = conns.get(key) ?? 0;
  if (current >= MAX_PER_KEY) {
    return new Response('实时连接数过多 请关闭部分页面后重试', { status: 429 });
  }
  conns.set(key, current + 1);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const left = (conns.get(key) ?? 1) - 1;
    if (left <= 0) conns.delete(key);
    else conns.set(key, left);
  };

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const write = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };
      const send = (event: CommentEvent) => {
        write(`data: ${JSON.stringify(event)}\n\n`);
      };

      write('retry: 3000\n\n');
      // 首帧：让前端确认连接成功
      write(`event: ready\ndata: ${JSON.stringify({ at: Date.now() })}\n\n`);

      const unsubscribe = subscribeAdminCommentEvents(send);
      const heartbeat = setInterval(() => write(': ping\n\n'), HEARTBEAT_MS);

      cleanup = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        clearInterval(heartbeat);
        release();
        try {
          controller.close();
        } catch { /* 已关闭 */ }
      };

      req.signal.addEventListener('abort', cleanup);
    },
    cancel() {
      cleanup();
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
