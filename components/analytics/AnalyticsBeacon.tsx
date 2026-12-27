'use client';

import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { isFrontendPath } from '@/lib/analytics/scope';

// 访问统计上报组件：放在 app/layout.tsx 全站自动挂载
// 页面访问上报一次 PV；页面可见时每 45 秒发一次心跳，让「在线」反映真实停留而不是只算点击
// 后台、个人中心、预览与登录注册类页面不计入前台统计（范围清单见 lib/analytics/scope.ts）
/** 心跳间隔：小于服务端 5 分钟在线窗口，页面隐藏时停止，5 分钟后自动离线 */
const HEARTBEAT_MS = 45 * 1000;

function readSessionId(): string {
  let sid = sessionStorage.getItem('rn-sid');
  if (!sid) {
    sid = crypto.randomUUID();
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
    if (!pathname || !isFrontendPath(pathname)) return;

    let sessionId: string;
    try {
      sessionId = readSessionId();
    } catch {
      return; // 隐私模式等禁用 storage 的场景直接放弃上报
    }

    const ua = navigator.userAgent;
    const heartbeat = () => {
      if (document.visibilityState !== 'visible') return;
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
    });
    // 首帧同时刷新一次在线状态，避免等待第一个心跳间隔
    heartbeat();

    const timer = window.setInterval(heartbeat, HEARTBEAT_MS);
    const onVisibilityChange = () => heartbeat();
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [pathname, searchParams]);

  return null; // 纯副作用组件
}
