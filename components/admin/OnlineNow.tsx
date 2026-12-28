'use client';

// components/admin/OnlineNow.tsx — 仪表盘「实时在线」访客列表
// 通过 SSE /api/analytics/online 每 5 秒接收一次快照；手动刷新则调用 JSON 接口（两个接口同源）
import { useEffect, useState } from 'react';
import { Globe2, Laptop, MapPin, RefreshCw, UserRound, Users } from 'lucide-react';
import { decodeRouteSlug } from '@/lib/slug';

interface Visitor {
  id: string;
  ip: string | null;
  location: string | null;
  path: string | null;
  userAgent: string | null;
  /** 最近一次页面访问的 HTTP 状态码（浏览器上报，未知为 null） */
  status: number | null;
  lastSeen: string;
  online: boolean;
  isBot: boolean;
  isLoggedIn: boolean;
  username: string | null;
  displayName: string | null;
}

interface OnlinePayload {
  list: Visitor[];
  online: number;
  todayPv: number;
}

/** 相对时间：刚刚 / N 分钟前 / N 小时前 */
function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff) || diff < 60_000) return '刚刚';
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

/** 状态码配色：2xx 绿 / 3xx 蓝 / 4xx 橙 / 5xx 红 */
function statusTone(status: number): string {
  if (status >= 500) return 'border-red-200/70 bg-red-50 text-red-600';
  if (status >= 400) return 'border-amber-200/70 bg-amber-50 text-amber-600';
  if (status >= 300) return 'border-sky-200/70 bg-sky-50 text-sky-600';
  return 'border-emerald-200/70 bg-emerald-50 text-emerald-600';
}

export default function OnlineNow() {
  const [data, setData] = useState<OnlinePayload | null>(null);
  const [connected, setConnected] = useState(false);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // SSE：服务端每 5 秒推一次快照，断线由浏览器自动重连
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;

    const es = new EventSource('/api/analytics/online');
    es.onopen = () => {
      setConnected(true);
      setFailed(false);
    };
    es.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as OnlinePayload;
        if (Array.isArray(payload?.list)) {
          setData(payload);
          setFailed(false);
        }
      } catch {
        /* 忽略注释心跳等非 JSON 消息 */
      }
    };
    es.onerror = () => setConnected(false);

    return () => es.close();
  }, []);

  // 手动刷新：走 JSON 接口拿一次快照，SSE 断线时也能更新
  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const res = await fetch('/api/console/analytics/online', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as OnlinePayload);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setRefreshing(false);
    }
  };

  const visitors = data?.list ?? [];
  const statusText = failed ? '刷新失败' : connected ? '实时推送' : '连接中';

  return (
    <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-5 transition-all duration-300 hover:shadow-md">
      {/* 头部：标题 + 在线 / 今日访问 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Users className="h-4 w-4 text-primary" strokeWidth={1.5} />
          实时在线
          <span
            className={`inline-flex items-center gap-1 text-[11px] font-normal ${
              failed ? 'text-fg-muted' : connected ? 'text-emerald-500' : 'text-fg-muted'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                connected && !failed ? 'animate-pulse bg-emerald-500' : 'bg-slate-300'
              }`}
            />
            {statusText}
          </span>
        </div>
        <div className="flex items-center gap-4 sm:gap-6">
          <div>
            <div className="text-[10px] text-fg-muted sm:text-[11px]">当前在线</div>
            <div className="text-xl font-bold tracking-tight text-emerald-600 sm:text-2xl">
              {data ? data.online.toLocaleString('zh-CN') : '--'}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-fg-muted sm:text-[11px]">今日访问</div>
            <div className="text-xl font-bold tracking-tight text-primary sm:text-2xl">
              {data ? data.todayPv.toLocaleString('zh-CN') : '--'}
            </div>
          </div>
          <button
            type="button"
            onClick={refresh}
            disabled={refreshing}
            title="立即刷新"
            className="hidden rounded border border-line p-1.5 text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-60 sm:inline-flex"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 访客卡片 */}
      {visitors.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-line py-10 text-center text-xs text-fg-muted">
          {data ? '最近 24 小时没有前台访客' : '正在加载在线访客...'}
        </div>
      ) : (
        <div className="mt-3 grid max-h-[26rem] grid-cols-2 gap-2 overflow-y-auto pr-1 [scrollbar-width:thin] sm:mt-4 sm:max-h-[32rem] sm:grid-cols-3 xl:grid-cols-4">
          {visitors.map((visitor, i) => (
            <div
              key={visitor.id}
              className="anim-fade-in-up group relative overflow-hidden rounded-xl border border-line bg-bg py-2 pl-3 pr-2 transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md sm:py-2.5 sm:pl-3.5 sm:pr-2.5"
              style={{ animationDelay: `${0.02 + i * 0.02}s` }}
            >
              {/* 左侧状态色条：在线绿 / 离线灰，便于快速扫视 */}
              <span
                className={`absolute inset-y-0 left-0 w-[3px] transition-colors duration-300 ${
                  visitor.online ? 'bg-emerald-500/80' : 'bg-slate-200'
                }`}
              />

              <div className="flex items-center justify-between gap-1">
                <span className="flex min-w-0 items-center gap-1">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${
                      visitor.online
                        ? 'border-emerald-200/70 bg-emerald-50 text-emerald-600'
                        : 'border-line bg-bg-secondary text-fg-muted'
                    }`}
                  >
                    <span
                      className={`h-1 w-1 rounded-full ${
                        visitor.online ? 'animate-pulse bg-emerald-500' : 'bg-slate-300'
                      }`}
                    />
                    {visitor.online ? '在线' : '离线'}
                  </span>
                  {visitor.status != null && (
                    <span
                      className={`shrink-0 rounded-full border px-1 font-mono text-[10px] font-medium leading-4 ${statusTone(visitor.status)}`}
                      title="最近一次页面访问的 HTTP 状态码"
                    >
                      {visitor.status}
                    </span>
                  )}
                  {visitor.isBot && (
                    <span className="shrink-0 rounded-full border border-primary/20 bg-primary/10 px-1 text-[10px] font-medium leading-4 text-primary">
                      BOT
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-[10px] tabular-nums text-fg-muted">
                  {relativeTime(visitor.lastSeen)}
                </span>
              </div>

              {/* 身份行常驻：未登录显示「访客」，避免卡片高度参差 */}
              <div
                className={`mt-1.5 flex items-center gap-1 text-[11px] ${
                  visitor.isLoggedIn ? 'text-emerald-600' : 'text-fg-muted'
                }`}
              >
                <UserRound className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                <span
                  className={`truncate ${visitor.isLoggedIn ? 'font-medium' : ''}`}
                  title={visitor.isLoggedIn ? visitor.displayName || visitor.username || '' : '未登录访客'}
                >
                  {visitor.isLoggedIn ? visitor.username : '访客'}
                </span>
              </div>

              <div className="mt-1.5 flex items-center gap-1 font-mono text-[11px] font-semibold tracking-tight text-primary sm:mt-2 sm:text-xs">
                <Globe2 className="h-3 w-3 shrink-0 text-primary/70" strokeWidth={1.5} />
                <span className="truncate" title={visitor.ip ?? '未知 IP'}>
                  {visitor.ip || '未知 IP'}
                </span>
              </div>

              {visitor.location && (
                <div className="mt-1 flex items-center gap-1 text-[11px] text-fg-muted">
                  <MapPin className="h-3 w-3 shrink-0 text-red-400/80" strokeWidth={1.5} />
                  <span className="truncate" title={visitor.location}>
                    {visitor.location}
                  </span>
                </div>
              )}

              {visitor.path && (
                <div className="mt-1 flex items-center gap-1 text-[11px]">
                  <Globe2 className="h-3 w-3 shrink-0 text-sky-400" strokeWidth={1.5} />
                  <a
                    href={visitor.path}
                    target="_blank"
                    rel="noreferrer"
                    className="truncate rounded bg-bg-secondary/70 px-1 py-0.5 text-fg-muted transition-all duration-200 hover:bg-primary/10 hover:text-primary"
                    title={decodeRouteSlug(visitor.path)}
                  >
                    {decodeRouteSlug(visitor.path.split('?')[0])}
                  </a>
                </div>
              )}

              <div className="mt-1.5 hidden items-center gap-1 border-t border-line pt-1.5 text-[10px] text-fg-muted transition-colors duration-300 group-hover:border-primary/20 sm:flex">
                <Laptop className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                <span className="truncate" title={visitor.userAgent ?? ''}>
                  {visitor.userAgent || '未知设备'}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
