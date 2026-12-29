'use client';

// app/console/feeds/page.tsx — 订阅动态（Halo 式：左侧订阅源 + 状态 tabs + 收藏/稍后读/隐藏）
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bookmark,
  CheckCheck,
  ExternalLink,
  EyeOff,
  Loader2,
  RefreshCw,
  Rss,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import Modal, { ConfirmDialog } from '@/components/admin/Modal';

interface FeedItem {
  id: string;
  title: string;
  url: string;
  publishedAt: string | null;
  createdAt: string;
  read: boolean;
  favorite: boolean;
  readLater: boolean;
  hidden: boolean;
  link: { id: string; name: string; logo: string | null };
}

interface FeedSource {
  id: string;
  name: string;
  logo: string | null;
  total: number;
  unread: number;
}

type Filter = 'all' | 'unread' | 'favorite' | 'readLater';

interface Counts {
  total: number;
  unread: number;
  favorite: number;
  readLater: number;
  hidden: number;
}

export default function LinkFeedsPage() {
  return (
    <ToastProvider>
      <FeedsContent />
    </ToastProvider>
  );
}

function formatTime(value: string | null): string {
  if (!value) return '时间未知';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '时间未知';
  const diff = Date.now() - date.getTime();
  if (diff < 60 * 60 * 1000) return `${Math.max(1, Math.round(diff / 60000))} 分钟前`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.round(diff / 3600000)} 小时前`;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function FeedsContent() {
  const toast = useToast();
  const [items, setItems] = useState<FeedItem[]>([]);
  const [sources, setSources] = useState<FeedSource[]>([]);
  const [counts, setCounts] = useState<Counts>({ total: 0, unread: 0, favorite: 0, readLater: 0, hidden: 0 });
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'refresh' | 'readAll' | null>(null);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  // 顶部操作按钮渲染到控制台 header 右侧（标题与页面标题重复，不再单独占一行）
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHeaderSlot(document.getElementById('console-header-actions'));
  }, []);
  // 防止先发出的旧请求覆盖后一次刷新结果
  const reqSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++reqSeq.current;
    const query = new URLSearchParams({ limit: '200', filter });
    if (sourceId) query.set('linkId', sourceId);
    try {
      const res = await fetch(`/api/links/feeds?${query.toString()}`);
      const data = await res.json();
      if (seq !== reqSeq.current) return;
      if (!res.ok) throw new Error(data.error || '读取失败');
      setItems(data.list ?? []);
      setSources(data.sources ?? []);
      setCounts({
        total: data.total ?? 0,
        unread: data.unread ?? 0,
        favorite: data.favorite ?? 0,
        readLater: data.readLater ?? 0,
        hidden: data.hidden ?? 0,
      });
    } catch (err) {
      toast((err as Error).message, 'error');
    }
    setLoading(false);
  }, [filter, sourceId, toast]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  async function refreshFeeds() {
    setBusy('refresh');
    try {
      const res = await fetch('/api/links/feeds/refresh', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '抓取失败');
      toast(`已抓取 ${data.fetched ?? 0} 个站点 新增 ${data.items ?? 0} 条`);
      await load();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
    setBusy(null);
  }

  async function markAllRead() {
    setBusy('readAll');
    try {
      const res = await fetch('/api/links/feeds/read-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sourceId ? { linkId: sourceId } : {}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '操作失败');
      toast(`已标记 ${data.updated ?? 0} 条为已读`);
      await load();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
    setBusy(null);
  }

  async function patchItem(item: FeedItem, patch: Partial<Pick<FeedItem, 'read' | 'favorite' | 'readLater' | 'hidden'>>) {
    // 先本地乐观更新，再以服务端结果为准刷新
    const next = { ...item, ...patch };
    // 当前 tab 已不再匹配时立刻移出列表（如「未读」里点标题标记已读）
    const dropNow =
      next.hidden ||
      (filter === 'unread' && next.read) ||
      (filter === 'favorite' && !next.favorite) ||
      (filter === 'readLater' && !next.readLater);
    setItems((prev) => {
      const rows = prev.map((row) => (row.id === item.id ? { ...row, ...patch } : row));
      return dropNow ? rows.filter((row) => row.id !== item.id) : rows;
    });
    // 计数同步乐观增减，未读数在接口返回前就先变化
    setCounts((prev) => {
      // patchItem 只作用于主时间线条目，所以原状态一定不计入隐藏
      const staysVisible = !next.hidden && patch.hidden !== true;
      const becameRead = !item.read && next.read;
      const wasUnreadRemoved = !staysVisible && !next.read;
      return {
        total: prev.total + (staysVisible ? 0 : -1),
        unread: Math.max(0, prev.unread - (becameRead ? 1 : 0) - (wasUnreadRemoved ? 1 : 0)),
        favorite:
          patch.favorite === undefined
            ? prev.favorite
            : Math.max(0, prev.favorite + (patch.favorite ? 1 : -1)),
        readLater:
          patch.readLater === undefined
            ? prev.readLater
            : Math.max(0, prev.readLater + (patch.readLater ? 1 : -1)),
        hidden: Math.max(0, prev.hidden + (staysVisible ? 0 : 1)),
      };
    });
    try {
      const res = await fetch(`/api/links/feeds/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error('操作失败');
      await load();
    } catch (err) {
      toast((err as Error).message, 'error');
      await load();
    }
  }

  const activeSource = useMemo(() => sources.find((source) => source.id === sourceId) ?? null, [sourceId, sources]);

  // 「全部订阅」始终显示所有来源合计（sources 不随选中来源收缩），counts.total 只代表当前来源
  const allTotal = useMemo(() => sources.reduce((sum, source) => sum + source.total, 0), [sources]);

  const tabs: { key: Filter; label: string; count: number }[] = [
    { key: 'all', label: '全部', count: counts.total },
    { key: 'unread', label: '未读', count: counts.unread },
    { key: 'favorite', label: '收藏', count: counts.favorite },
    { key: 'readLater', label: '稍后读', count: counts.readLater },
  ];

  return (
    <div className="space-y-4">
      {headerSlot &&
        createPortal(
          <>
            <span className="hidden rounded-full bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted sm:inline-flex">
              {counts.total} 条 · 未读 {counts.unread}
            </span>
            <button
              type="button"
              onClick={() => setHiddenOpen(true)}
              className="inline-flex items-center gap-1.5 rounded border border-line px-2.5 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
            >
              <EyeOff className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">隐藏条目 {counts.hidden > 0 ? `(${counts.hidden})` : ''}</span>
            </button>
            <button
              type="button"
              onClick={markAllRead}
              disabled={busy !== null || counts.unread === 0}
              className="inline-flex items-center gap-1.5 rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95 disabled:opacity-50"
            >
              {busy === 'readAll' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCheck className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">全部已读</span>
            </button>
            <button
              type="button"
              onClick={refreshFeeds}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95 disabled:opacity-50"
            >
              {busy === 'refresh' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">抓取全部</span>
            </button>
          </>,
          headerSlot
        )}

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[212px_minmax(0,1fr)]">
        {/* 订阅源侧栏 */}
        <aside className="min-w-0 rounded-xl border border-line bg-bg p-2 anim-fade-in-up">
          <p className="px-2 pb-1.5 pt-1 text-[11px] font-medium uppercase tracking-wide text-fg-muted">订阅源</p>
          <div className="flex max-w-full gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
            <button
              type="button"
              onClick={() => setSourceId(null)}
              className={`flex shrink-0 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-all duration-200 active:scale-[0.98] ${
                sourceId === null ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary hover:text-fg'
              }`}
            >
              <span className="truncate">全部订阅</span>
              <span className="text-[11px] tabular-nums">{allTotal}</span>
            </button>
            {sources.map((source) => (
              <button
                key={source.id}
                type="button"
                onClick={() => setSourceId(source.id)}
                className={`flex shrink-0 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-all duration-200 active:scale-[0.98] ${
                  sourceId === source.id ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary hover:text-fg'
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  {source.logo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={source.logo} alt="" className="h-4 w-4 shrink-0 rounded" />
                  ) : (
                    <Rss className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="truncate">{source.name}</span>
                </span>
                <span className="text-[11px] tabular-nums">{source.total}</span>
              </button>
            ))}
          </div>
        </aside>

        {/* 条目区 */}
        <section className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-1 border-b border-line pb-1.5">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className={`relative shrink-0 rounded-md px-2 py-1.5 text-xs transition-all duration-200 active:scale-95 sm:px-2.5 ${
                  filter === tab.key ? 'text-primary' : 'text-fg-muted hover:text-fg'
                }`}
              >
                {tab.label} {tab.count}
                {filter === tab.key && (
                  <span className="absolute inset-x-2 -bottom-[7px] h-0.5 rounded-full bg-primary anim-fade-in" />
                )}
              </button>
            ))}
            {activeSource && (
              <span className="ml-auto hidden min-w-0 truncate text-[11px] text-fg-muted sm:inline">
                仅看「{activeSource.name}」
              </span>
            )}
          </div>

          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, index) => (
                <div key={index} className="h-16 animate-pulse rounded-lg border border-line bg-bg-secondary/50" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-lg border border-dashed border-line p-12 text-center text-sm text-fg-muted anim-fade-in">
              {filter === 'unread'
                ? '没有未读条目'
                : filter === 'favorite'
                  ? '还没有收藏条目'
                  : filter === 'readLater'
                    ? '还没有稍后读条目'
                    : '还没有订阅条目 点右上角「抓取全部」或等待定时任务'}
            </div>
          ) : (
            <ul className="space-y-2 stagger">
              {items.map((item) => (
                <li
                  key={item.id}
                  className={`group relative rounded-lg border bg-bg px-3 py-3 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-sm sm:px-4 ${
                    item.read ? 'border-line/70' : 'border-line'
                  }`}
                >
                  <span
                    className={`absolute left-1.5 top-4 h-1.5 w-1.5 rounded-full transition-opacity duration-200 ${
                      item.read ? 'opacity-0' : 'bg-primary opacity-100'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="flex items-start justify-between gap-3 pl-1">
                    <div className="min-w-0">
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() => {
                          if (!item.read) void patchItem(item, { read: true });
                        }}
                        className={`block truncate text-sm transition-colors duration-200 group-hover:text-primary ${
                          item.read ? 'text-fg-muted' : 'font-medium text-fg'
                        }`}
                      >
                        {item.title}
                      </a>
                      <p className="mt-1 text-[11px] text-fg-muted">
                        {item.link.name} · {formatTime(item.publishedAt ?? item.createdAt)}
                        {item.readLater && <span className="ml-1.5 text-primary/80">· 稍后读</span>}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity duration-200 sm:opacity-0 sm:group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => patchItem(item, { favorite: !item.favorite })}
                        className={`rounded p-1 transition-all duration-200 hover:bg-bg-secondary active:scale-90 ${
                          item.favorite ? 'text-amber-500' : 'text-fg-muted hover:text-amber-500'
                        }`}
                        title={item.favorite ? '取消收藏' : '收藏'}
                        aria-label={item.favorite ? '取消收藏' : '收藏'}
                      >
                        <Star className={`h-3.5 w-3.5 ${item.favorite ? 'fill-current' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => patchItem(item, { readLater: !item.readLater })}
                        className={`rounded p-1 transition-all duration-200 hover:bg-bg-secondary active:scale-90 ${
                          item.readLater ? 'text-primary' : 'text-fg-muted hover:text-primary'
                        }`}
                        title={item.readLater ? '移出稍后读' : '稍后读'}
                        aria-label={item.readLater ? '移出稍后读' : '稍后读'}
                      >
                        <Bookmark className={`h-3.5 w-3.5 ${item.readLater ? 'fill-current' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => patchItem(item, { read: !item.read })}
                        className="rounded p-1 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90"
                        title={item.read ? '标为未读' : '标为已读'}
                        aria-label={item.read ? '标为未读' : '标为已读'}
                      >
                        {item.read ? <RotateCcw className="h-3.5 w-3.5" /> : <CheckCheck className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => patchItem(item, { hidden: true })}
                        className="rounded p-1 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-red-500 active:scale-90"
                        title="隐藏条目"
                        aria-label="隐藏条目"
                      >
                        <EyeOff className="h-3.5 w-3.5" />
                      </button>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() => {
                          if (!item.read) void patchItem(item, { read: true });
                        }}
                        className="rounded p-1 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90"
                        aria-label="打开原文"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <HiddenItemsModal
        open={hiddenOpen}
        onClose={() => setHiddenOpen(false)}
        onChanged={load}
      />
    </div>
  );
}

/** 隐藏条目管理：恢复或永久删除 */
function HiddenItemsModal({ open, onClose, onChanged }: { open: boolean; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [items, setItems] = useState<FeedItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<FeedItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/links/feeds?filter=hidden&limit=200');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '读取失败');
      setItems(data.list ?? []);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
    setLoading(false);
  }, [toast]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  async function restore(item: FeedItem) {
    try {
      const res = await fetch(`/api/links/feeds/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hidden: false }),
      });
      if (!res.ok) throw new Error('恢复失败');
      setItems((prev) => prev.filter((row) => row.id !== item.id));
      onChanged();
      toast('已恢复');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function remove() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/links/feeds/${pendingDelete.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('删除失败');
      setItems((prev) => prev.filter((row) => row.id !== pendingDelete.id));
      onChanged();
      toast('已永久删除');
      setPendingDelete(null);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
    setDeleting(false);
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="隐藏条目"
        maxWidth="max-w-2xl"
        footer={
          <div className="flex items-center justify-between text-xs text-fg-muted">
            <span>共 {items.length} 条</span>
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-line px-3 py-1.5 transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              关闭
            </button>
          </div>
        }
      >
        {loading ? (
          <div className="space-y-2 py-1">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-12 animate-pulse rounded border border-line bg-bg-secondary/50" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="py-10 text-center text-sm text-fg-muted">没有隐藏条目</div>
        ) : (
          <ul className="max-h-[52vh] space-y-2 overflow-y-auto pr-1">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex items-center justify-between gap-3 rounded border border-line px-3 py-2 transition-colors duration-200 hover:border-primary/40"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm">{item.title}</p>
                  <p className="mt-0.5 text-[11px] text-fg-muted">
                    {item.link.name} · {formatTime(item.publishedAt ?? item.createdAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => restore(item)}
                    className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
                  >
                    <RotateCcw className="h-3 w-3" />
                    恢复
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDelete(item)}
                    className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] text-red-500 transition-all duration-200 hover:border-red-300 active:scale-95"
                  >
                    <Trash2 className="h-3 w-3" />
                    删除
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Modal>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="永久删除条目"
        message={`确定删除「${pendingDelete?.title ?? ''}」吗？此操作不可恢复`}
        confirmText="删除"
        loading={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={remove}
      />
    </>
  );
}
