'use client';

import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { isFrontendPath } from '@/lib/analytics/scope';

// 访问统计上报组件：放在 app/layout.tsx 全站自动挂载
// 前台与后台页面都会上报一次页面访问（后台记录但不在实时在线显示）；
// 只有前台页面发心跳，让「在线」反映真实停留而不是只算点击（判定见 lib/analytics/scope.ts）
/** 心跳间隔：小于服务端 5 分钟在线窗口，页面隐藏时停止，5 分钟后自动离线 */
const HEARTBEAT_MS = 45 * 1000;

/**
 * 本次文档的 HTTP 状态码：取 Navigation Timing 的 responseStatus
 * 注意：SPA 内部跳转沿用首次文档的状态码，只有硬刷新才是当前页真实状态
 */
function readDocStatus(): number | null {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as
      | (PerformanceNavigationTiming & { responseStatus?: number })
      | undefined;
    const status = nav?.responseStatus;
    return typeof status === 'number' && status >= 100 && status < 600 ? status : null;
  } catch {
    return null;
  }
}

function readSessionId(): string {
  let sid = sessionStorage.getItem('rn-sid');
  if (!sid) {
    // HTTP 部署属于非安全上下文，crypto.randomUUID 不存在，必须降级生成
    sid =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    sessionStorage.setItem('rn-sid', sid);
  }
  return sid;
}

function report(payload: Record<string, unknown>) {
  const body = JSON.stringify(payload);
  try {
    navigator.sendBeacon('/api/analytics/pv', new Blob([body], { type: 'application/json' }));
  } catch {
    // sendBeacon 不可用时的兜底（用 fetch keepalive）
    void fetch('/api/analytics/pv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {});
  }
}

export default function AnalyticsBeacon() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (!pathname) return;

    let sessionId: string;
    try {
      sessionId = readSessionId();
    } catch {
      return; // 隐私模式等禁用 storage 的场景直接放弃上报
    }

    const frontend = isFrontendPath(pathname);
    const ua = navigator.userAgent;
    const heartbeat = () => {
      if (!frontend || document.visibilityState !== 'visible') return;
      report({ type: 'heartbeat', sessionId, path: pathname, ua });
    };

    // 页面访问：每篇文章的 slug 用于回填 Post.views（/blog/tag/xxx 这类子路由不算文章）
    const match = pathname.match(/^\/blog\/([^/]+)\/?$/);
    const postSlug = match && match[1] !== 'tag' ? match[1] : null;
    const query = searchParams?.toString();
    report({
      type: 'page',
      path: pathname + (query ? `?${query}` : ''),
      postSlug,
      sessionId,
      ua,
      referer: document.referrer || '',
      status: readDocStatus(),
    });
    // 首帧同时刷新一次在线状态，避免等待第一个心跳间隔
    heartbeat();

    const timer = frontend ? window.setInterval(heartbeat, HEARTBEAT_MS) : null;
    const onVisibilityChange = () => heartbeat();
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      if (timer) window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [pathname, searchParams]);

  return null; // 纯副作用组件
}
