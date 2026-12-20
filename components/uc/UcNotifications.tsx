'use client';

// components/uc/UcNotifications.tsx — 个人中心「消息」：未读 / 已读收件箱
import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  CheckCheck,
  FileText,
  Inbox,
  Link2,
  Loader2,
  MessageSquare,
  Trash2,
} from 'lucide-react';

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  content: string | null;
  url: string | null;
  readAt: string | null;
  createdAt: string;
}

const TYPE_ICON: Record<string, typeof Bell> = {
  'comment-reply': MessageSquare,
  'comment-approved': MessageSquare,
  'post-comment': MessageSquare,
  'site-new-comment': BellRing,
  'new-comment': MessageSquare, // 兼容历史站内消息
  'post-review': FileText,
  'link-application': Link2,
  'link-result': Link2,
  system: BellRing,
};

const PAGE_SIZE = 20;

function timeAgo(value: string) {
  const diff = Date.now() - new Date(value).getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour} 小时前`;
  const day = Math.floor(hour / 24);
  if (day < 30) return `${day} 天前`;
  return new Date(value).toLocaleDateString('zh-CN');
}

export default function UcNotifications() {
  const [tab, setTab] = useState<'unread' | 'read'>('unread');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<NotificationItem[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({ unread: 0, read: 0 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/uc/notifications?tab=${tab}&page=${page}&size=${PAGE_SIZE}`);
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '加载失败');
      setList(Array.isArray(data?.list) ? data.list : []);
      setTotal(typeof data?.total === 'number' ? data.total : 0);
      setCounts({
        unread: Number(data?.unread) || 0,
        read: Number(data?.read) || 0,
      });
    } catch {
      setList([]);
      setTotal(0);
    }
    setLoading(false);
    setSelected([]);
  }, [tab, page]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!msg) return;
    const timer = setTimeout(() => setMsg(''), 3000);
    return () => clearTimeout(timer);
  }, [msg]);

  function notifyShell() {
    window.dispatchEvent(new Event('uc-notifications-updated'));
  }

  async function patchRead(ids: string[] | null, all: boolean) {
    if (busy) return;
    setBusy(all ? 'all' : ids?.[0] || 'batch');
    try {
      const res = await fetch('/api/uc/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(all ? { all: true, read: true } : { ids, read: true }),
      });
      if (!res.ok) throw new Error();
      setMsg('已标为已读');
      await load();
      notifyShell();
    } catch {
      setMsg('操作失败 请重试');
    }
    setBusy(null);
  }

  async function remove(ids: string[] | null, scope?: 'read' | 'all') {
    if (busy) return;
    setBusy(scope || ids?.[0] || 'batch');
    try {
      const res = await fetch('/api/uc/notifications', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ids?.length ? { ids } : { scope }),
      });
      if (!res.ok) throw new Error();
      setMsg('已删除');
      // 当前页可能被删空，回退一页
      if (ids && ids.length >= list.length && page > 1) setPage(page - 1);
      else await load();
      notifyShell();
    } catch {
      setMsg('删除失败 请重试');
    }
    setBusy(null);
  }

  async function openItem(item: NotificationItem) {
    if (!item.readAt) {
      // 点开即已读，不阻塞跳转
      void fetch('/api/uc/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [item.id], read: true }),
      }).then(() => notifyShell());
      setList((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n))
      );
      setCounts((c) => ({ ...c, unread: Math.max(0, c.unread - 1), read: c.read + 1 }));
    }
    if (item.url) {
      window.location.href = item.url;
    }
  }

  const allChecked = list.length > 0 && list.every((item) => selected.includes(item.id));
  const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-4">
      <div className="anim-fade-in-up flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">消息</h1>
          <p className="mt-1 text-sm text-fg-muted">评论回复、审核结果与友链通知都会汇总到这里</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {tab === 'unread' && counts.unread > 0 && (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => patchRead(null, true)}
              className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-60"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              全部已读
            </button>
          )}
          {tab === 'read' && counts.read > 0 && (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => remove(null, 'read')}
              className="inline-flex items-center gap-1.5 rounded border border-red-200 px-3 py-1.5 text-xs text-red-500 transition-all duration-200 hover:bg-red-50 active:scale-95 disabled:opacity-60"
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空已读
            </button>
          )}
        </div>
      </div>

      {/* 标签页 */}
      <div className="anim-fade-in-up flex gap-1 border-b border-line">
        {(
          [
            { key: 'unread', label: '未读', badge: counts.unread },
            { key: 'read', label: '已读', badge: counts.read },
          ] as const
        ).map((item) => {
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setTab(item.key);
                setPage(1);
              }}
              className={`relative inline-flex items-center gap-1.5 px-3.5 py-2.5 text-sm transition-colors duration-200 active:scale-95 ${
                active ? 'font-medium text-primary' : 'text-fg-muted hover:text-fg'
              }`}
            >
              {item.label}
              {item.badge > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                    active ? 'bg-primary/10 text-primary' : 'bg-bg-secondary text-fg-muted'
                  }`}
                >
                  {item.badge > 99 ? '99+' : item.badge}
                </span>
              )}
              {active && (
                <span className="anim-fade-in absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />
              )}
            </button>
          );
        })}
      </div>

      {msg && (
        <p className="anim-fade-in rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-primary">
          {msg}
        </p>
      )}

      {/* 多选操作条 */}
      {selected.length > 0 && (
        <div className="anim-fade-in flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg-secondary/60 px-3 py-2 text-xs">
          <span className="text-fg-muted">已选 {selected.length} 条</span>
          <div className="ml-auto flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={!!busy}
              onClick={() => patchRead(selected, false)}
              className="rounded border border-line px-2.5 py-1.5 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-60"
            >
              标为已读
            </button>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => remove(selected)}
              className="rounded border border-red-200 px-2.5 py-1.5 text-red-500 transition-all duration-200 hover:bg-red-50 active:scale-95 disabled:opacity-60"
            >
              删除
            </button>
            <button
              type="button"
              onClick={() => setSelected([])}
              className="rounded px-2 py-1.5 text-fg-muted transition-colors duration-200 hover:text-fg"
            >
              取消选择
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-20" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <div className="anim-fade-in-up rounded-xl border border-dashed border-line bg-bg p-12 text-center">
          <Inbox className="mx-auto h-10 w-10 text-slate-300" strokeWidth={1.5} />
          <p className="mt-3 text-sm text-fg-muted">
            {tab === 'unread' ? '没有未读消息' : '还没有已读消息'}
          </p>
        </div>
      ) : (
        <div className="stagger space-y-2">
          <label className="anim-fade-in flex cursor-pointer items-center gap-2 px-1 text-xs text-fg-muted">
            <input
              type="checkbox"
              checked={allChecked}
              onChange={() => setSelected(allChecked ? [] : list.map((item) => item.id))}
              className="h-3.5 w-3.5 cursor-pointer accent-primary"
            />
            全选本页
          </label>

          {list.map((item) => {
            const Icon = TYPE_ICON[item.type] || Bell;
            const unread = !item.readAt;
            return (
              <div
                key={item.id}
                className={`group flex items-start gap-3 rounded-xl border bg-bg p-4 transition-all duration-200 hover:shadow-sm ${
                  unread ? 'border-primary/30' : 'border-line'
                } ${selected.includes(item.id) ? 'border-primary/50 bg-primary/[0.03]' : ''}`}
              >
                <input
                  type="checkbox"
                  checked={selected.includes(item.id)}
                  onChange={() =>
                    setSelected((prev) =>
                      prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [...prev, item.id]
                    )
                  }
                  aria-label="选择消息"
                  className="mt-1 h-3.5 w-3.5 shrink-0 cursor-pointer accent-primary"
                />
                <span
                  className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                    unread ? 'bg-primary/10 text-primary' : 'bg-bg-secondary text-fg-muted'
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.8} />
                </span>

                <button
                  type="button"
                  onClick={() => openItem(item)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-sm ${unread ? 'font-medium' : ''}`}>{item.title}</span>
                    {unread && <span className="h-1.5 w-1.5 rounded-full bg-primary" />}
                  </div>
                  {item.content && (
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-fg-muted">
                      {item.content}
                    </p>
                  )}
                  <p className="mt-1.5 text-[11px] text-fg-muted/80">{timeAgo(item.createdAt)}</p>
                </button>

                <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                  {unread && (
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => patchRead([item.id], false)}
                      title="标为已读"
                      className="rounded p-1.5 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90 disabled:opacity-50"
                    >
                      {busy === item.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCheck className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => remove([item.id])}
                    title="删除"
                    className="rounded p-1.5 text-fg-muted transition-all duration-200 hover:bg-red-50 hover:text-red-500 active:scale-90 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}

          <div className="flex items-center justify-between pt-2 text-xs text-fg-muted">
            <span>
              第 {page} / {maxPage} 页 · 共 {total} 条
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="rounded border border-line px-3 py-1.5 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              >
                上一页
              </button>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(maxPage, p + 1))}
                disabled={page >= maxPage}
                className="rounded border border-line px-3 py-1.5 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              >
                下一页
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
