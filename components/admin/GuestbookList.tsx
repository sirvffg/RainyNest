// components/admin/GuestbookList.tsx — 留言管理：审核 / 置顶 / 回复 / 删除
// canModerate 为 false 时（只能编辑自己的账号）只保留删除自己留言的按钮
'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Inbox,
  Loader2,
  MessageCircleReply,
  Pin,
  PinOff,
  RefreshCw,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import ConfirmDialog from '@/components/admin/ConfirmDialog';
import StatusBadge from '@/components/admin/StatusBadge';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import { api, timeAgo } from '@/components/admin/utils';

type GuestbookStatus = 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED';

interface GuestbookEntry {
  id: string;
  userId: string | null;
  nickname: string;
  email: string | null;
  website: string | null;
  content: string;
  status: string;
  pinned: boolean;
  reply: string | null;
  repliedAt: string | null;
  createdAt: string;
  ip: string | null;
  ipLocation: string | null;
  userAgent: string | null;
}

const TABS: { key: GuestbookStatus; label: string; icon: typeof Clock }[] = [
  { key: 'ALL', label: '全部', icon: Inbox },
  { key: 'PENDING', label: '待审核', icon: Clock },
  { key: 'APPROVED', label: '已通过', icon: CheckCircle2 },
  { key: 'REJECTED', label: '已拒绝', icon: XCircle },
];

const PAGE_SIZE = 10;

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 placeholder:text-fg-muted/60 focus:border-primary focus:ring-2 focus:ring-primary/20';

const toolBtn =
  'inline-flex items-center gap-1 rounded border border-line px-2.5 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50';

export default function GuestbookAdminPage({ canModerate = true }: { canModerate?: boolean }) {
  return (
    <ToastProvider>
      <GuestbookAdmin canModerate={canModerate} />
    </ToastProvider>
  );
}

function GuestbookAdmin({ canModerate }: { canModerate: boolean }) {
  const toast = useToast();
  const [status, setStatus] = useState<GuestbookStatus>('ALL');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<GuestbookEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<GuestbookEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  // 回复编辑器：当前展开的留言 id 与草稿
  const [replyId, setReplyId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');

  const load = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!options?.silent) setLoading(true);
      setError('');
      try {
        const data = await api<{
          list?: GuestbookEntry[];
          total?: number;
          counts?: Record<string, number>;
        }>(`/api/console/guestbook?status=${status}&page=${page}&size=${PAGE_SIZE}`);
        setList(Array.isArray(data?.list) ? data.list : []);
        setTotal(typeof data?.total === 'number' ? data.total : 0);
        setCounts(data?.counts && typeof data.counts === 'object' ? data.counts : {});
      } catch (err) {
        setError(err instanceof Error ? err.message : '加载失败');
        setList([]);
      }
      if (!options?.silent) setLoading(false);
    },
    [status, page]
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function act(entry: GuestbookEntry, action: 'approve' | 'reject' | 'pin' | 'unpin') {
    if (busyId) return;
    setBusyId(entry.id);
    try {
      await api(`/api/console/guestbook/${entry.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action }),
      });
      toast(action === 'approve' ? '已通过' : action === 'reject' ? '已拒绝' : action === 'pin' ? '已置顶' : '已取消置顶');
      await load({ silent: true });
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败', 'error');
    }
    setBusyId(null);
  }

  async function submitReply(entry: GuestbookEntry) {
    if (busyId) return;
    setBusyId(entry.id);
    try {
      await api(`/api/console/guestbook/${entry.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'reply', reply: replyDraft }),
      });
      toast(replyDraft.trim() ? '回复已保存' : '回复已清空');
      setReplyId(null);
      setReplyDraft('');
      await load({ silent: true });
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    }
    setBusyId(null);
  }

  async function confirmDelete() {
    if (!confirmTarget || deleting) return;
    setDeleting(true);
    try {
      await api(`/api/console/guestbook/${confirmTarget.id}`, { method: 'DELETE' });
      toast('留言已删除');
      setConfirmTarget(null);
      await load({ silent: true });
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败', 'error');
    }
    setDeleting(false);
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-4">
      {/* 状态筛选 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-line bg-bg-secondary p-1">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setStatus(item.key);
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all duration-200 active:scale-95 ${
                status === item.key ? 'bg-bg text-primary shadow-sm' : 'text-fg-muted hover:text-fg'
              }`}
            >
              <item.icon className="h-3.5 w-3.5" />
              {item.label}
              <span className="tabular-nums text-[10px] opacity-70">{counts[item.key] ?? 0}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="ml-auto inline-flex items-center gap-1.5 rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          刷新
        </button>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-28 w-full rounded-xl" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl border border-dashed border-line p-10 text-center text-sm text-fg-muted">
          {error}
        </div>
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line p-12 text-center text-sm text-fg-muted anim-fade-in">
          还没有留言
        </div>
      ) : (
        <div className="stagger space-y-3">
          {list.map((entry) => (
            <article
              key={entry.id}
              className="anim-fade-in-up rounded-xl border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/35"
            >
              <div className="flex flex-wrap items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-bg-secondary text-sm font-semibold text-primary">
                  {entry.nickname.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-sm font-medium">{entry.nickname}</span>
                    <StatusBadge status={entry.status} />
                    {entry.pinned && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] leading-none text-primary">
                        <Pin className="h-3 w-3" />
                        置顶
                      </span>
                    )}
                    <span className="text-[11px] text-fg-muted">{timeAgo(entry.createdAt)}</span>
                    {entry.userId && (
                      <span className="rounded bg-bg-secondary px-1.5 py-0.5 text-[10px] text-fg-muted">账号留言</span>
                    )}
                  </div>

                  <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">{entry.content}</p>

                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-muted">
                    {entry.email && <span>{entry.email}</span>}
                    {entry.website && (
                      <a
                        href={entry.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary transition-opacity hover:opacity-70"
                      >
                        {entry.website}
                      </a>
                    )}
                    {(entry.ipLocation || entry.ip) && (
                      <span>
                        {entry.ipLocation || '未知属地'}
                        {entry.ip ? ` · ${entry.ip}` : ''}
                      </span>
                    )}
                  </div>

                  {entry.reply && replyId !== entry.id && (
                    <div className="mt-3 rounded-lg border-l-2 border-primary/50 bg-bg-secondary/60 px-3 py-2">
                      <p className="flex items-center gap-1 text-[11px] font-medium text-primary">
                        <MessageCircleReply className="h-3.5 w-3.5" />
                        站长回复
                        {entry.repliedAt && <span className="font-normal text-fg-muted">{timeAgo(entry.repliedAt)}</span>}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-fg-muted">
                        {entry.reply}
                      </p>
                    </div>
                  )}

                  {replyId === entry.id && (
                    <div className="mt-3 space-y-2 anim-fade-in">
                      <textarea
                        value={replyDraft}
                        onChange={(e) => setReplyDraft(e.target.value.slice(0, 2000))}
                        rows={3}
                        placeholder="写下站长回复 留空保存可清空回复"
                        className={`${inputClass} resize-none`}
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void submitReply(entry)}
                          disabled={busyId === entry.id}
                          className="liquid-btn liquid-btn-sm inline-flex items-center gap-1 disabled:cursor-not-allowed"
                        >
                          {busyId === entry.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Check className="h-3.5 w-3.5" />
                          )}
                          保存回复
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReplyId(null);
                            setReplyDraft('');
                          }}
                          className={toolBtn}
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {/* 审核 / 置顶 / 回复属于「编辑留言（全部）」，只编辑自己的账号不显示 */}
                  {canModerate && (
                    <>
                  {entry.status !== 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() => void act(entry, 'approve')}
                      disabled={busyId === entry.id}
                      className={toolBtn}
                      title="通过"
                    >
                      <Check className="h-3.5 w-3.5" />
                      通过
                    </button>
                  )}
                  {entry.status !== 'REJECTED' && (
                    <button
                      type="button"
                      onClick={() => void act(entry, 'reject')}
                      disabled={busyId === entry.id}
                      className={toolBtn}
                      title="拒绝"
                    >
                      <X className="h-3.5 w-3.5" />
                      拒绝
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void act(entry, entry.pinned ? 'unpin' : 'pin')}
                    disabled={busyId === entry.id}
                    className={toolBtn}
                    title={entry.pinned ? '取消置顶' : '置顶'}
                  >
                    {entry.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                    {entry.pinned ? '取消置顶' : '置顶'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReplyId(entry.id);
                      setReplyDraft(entry.reply || '');
                    }}
                    className={toolBtn}
                    title="回复"
                  >
                    <MessageCircleReply className="h-3.5 w-3.5" />
                    回复
                  </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setConfirmTarget(entry)}
                    className={`${toolBtn} hover:border-red-300 hover:text-red-500`}
                    title="删除"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 text-xs text-fg-muted">
          <button
            type="button"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1}
            className="rounded border border-line px-3 py-1.5 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            上一页
          </button>
          <span className="tabular-nums">
            {page} / {totalPages}
          </span>
          <button
            type="button"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={page >= totalPages}
            className="rounded border border-line px-3 py-1.5 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            下一页
          </button>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        title="删除留言"
        message={confirmTarget ? `确定删除「${confirmTarget.nickname}」的留言吗 删除后无法恢复` : ''}
        confirmText="删除"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setConfirmTarget(null)}
      />
    </div>
  );
}
