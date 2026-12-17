// app/api/comments/stream/route.ts — 评论实时事件流（SSE）
// 匿名可访问：只推送评论 id 与点赞数，不包含任何评论内容；可见性仍由列表接口校验
import type { NextRequest } from 'next/server';
import { commentTargetKey, subscribeCommentEvents, type CommentEvent } from '@/lib/comment/events';
import { isCommentTargetKey } from '@/lib/comment/targets';
import { getSiteSetting } from '@/lib/site';
import { resolveClientIp } from '@/lib/comment/ip';
import { getCommentConfig } from '@/lib/comment/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const HEARTBEAT_MS = 25_000;
// 同一 IP 最多同时保持 6 条 SSE（对应浏览器同域并发习惯，防止恶意占满连接）
const MAX_PER_IP = 6;

const GLOBAL_KEY = Symbol.for('rainynest.commentSseConnections');
type ConnStore = Map<string, number>;

function connStore(): ConnStore {
  const g = globalThis as unknown as { [GLOBAL_KEY]?: ConnStore };
  if (!g[GLOBAL_KEY]) g[GLOBAL_KEY] = new Map();
  return g[GLOBAL_KEY]!;
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const postId = sp.get('postId');
  const pageId = sp.get('pageId');
  const rawTargetKey = sp.get('targetKey');
  const targetKey = isCommentTargetKey(rawTargetKey) ? rawTargetKey : null;
  const key = commentTargetKey({ postId, pageId, targetKey });
  if (!key) {
    return new Response('缺少 postId、pageId 或 targetKey', { status: 400 });
  }

  const config = await getCommentConfig();
  if (!config.enableSse) {
    return new Response('实时推送已关闭', { status: 403 });
  }

  const ip = resolveClientIp(req.headers, await getSiteSetting()) || 'unknown';
  const conns = connStore();
  const current = conns.get(ip) ?? 0;
  if (current >= MAX_PER_IP) {
    return new Response('实时连接数过多 请关闭部分页面后重试', { status: 429 });
  }
  conns.set(ip, current + 1);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const left = (conns.get(ip) ?? 1) - 1;
    if (left <= 0) conns.delete(ip);
    else conns.set(ip, left);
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
      send({ type: 'updated', commentId: '', at: Date.now() });

      const unsubscribe = subscribeCommentEvents(key, send);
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
      // 关闭 Nginx 等反代的缓冲，保证事件即时到达
      'X-Accel-Buffering': 'no',
    },
  });
}
