// app/console/comments/page.tsx — 评论管理：三态 Tab 切换 + 通过/拒绝/删除

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FileText,
  Globe,
  Inbox,
  Loader2,
  Lock,
  Mail,
  Monitor,
  Pin,
  PinOff,
  RefreshCw,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import StatusBadge from '@/components/admin/StatusBadge';
import ConfirmDialog from '@/components/admin/ConfirmDialog';
import { LottieEmojiHtml } from '@/components/comment/LottieEmoji';
import { escapeHtml } from '@/lib/comment/text';
import { describeUserAgent } from '@/lib/comment/ua';
import { commentTargetLabel } from '@/lib/comment/targets';
import { api, timeAgo } from '@/components/admin/utils';

type CommentStatus = 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED';

interface CommentItem {
  id: string;
  content: string;
  /** 服务端白名单渲染后的正文（富文本与历史 Markdown 通用） */
  contentHtml?: string;
  status: string;
  createdAt: string;
  /** 审核留痕：最近一次人工审核的时间、操作者与拒绝原因 */
  reviewedAt?: string | null;
  reviewedBy?: string | null;
  reviewerName?: string | null;
  rejectReason?: string | null;
  hidden?: boolean;
  pinned?: boolean;
  guestName?: string | null;
  guestEmail?: string | null;
  ip?: string | null;
  ipLocation?: string | null;
  userAgent?: string | null;
  post?: { title?: string; slug?: string };
  page?: { title?: string; slug?: string };
  /** 非文章/页面的评论挂载点（见 lib/comment/targets.ts） */
  targetKey?: string | null;
  user?: { displayName?: string; email?: string | null };
  /** commentSubjectRef 扩展点渲染结果 */
  _subject?: { key: string; label: string; href: string };
}

const TABS: { key: CommentStatus; label: string; icon: typeof Clock }[] = [
  { key: 'ALL', label: '全部', icon: Inbox },
  { key: 'PENDING', label: '待审核', icon: Clock },
  { key: 'APPROVED', label: '已通过', icon: CheckCircle2 },
  { key: 'REJECTED', label: '已拒绝', icon: XCircle },
];

const PAGE_SIZE = 10;

/** 优先账号邮箱，其次访客邮箱 */
function emailOf(c: CommentItem): string {
  return c.user?.email || c.guestEmail || '';
}

export default function CommentsPage() {
  const [status, setStatus] = useState<CommentStatus>('ALL');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<CommentItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<CommentItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [operations, setOperations] = useState<{ slug: string; label: string; hrefTemplate: string }[]>([]);
  // 批量选择
  const [selected, setSelected] = useState<string[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  // 拒绝原因：单个拒绝与批量拒绝共用一个输入弹窗
  const [rejectTarget, setRejectTarget] = useState<CommentItem | null>(null);
  const [batchRejectOpen, setBatchRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  // 各状态数量（全部 / 待审核 / 已通过 / 已拒绝）
  const [counts, setCounts] = useState<Record<string, number>>({});

  const load = useCallback(
    async (options?: { silent?: boolean; keepSelection?: boolean }) => {
      if (!options?.silent) setLoading(true);
      setError('');
      try {
        const data = await api<{
          list?: CommentItem[];
          total?: number;
          operations?: { slug: string; label: string; hrefTemplate: string }[];
          counts?: Record<string, number>;
        }>(`/api/comments?status=${status}&page=${page}&size=${PAGE_SIZE}`);
        setList(Array.isArray(data?.list) ? data.list : []);
        setTotal(typeof data?.total === 'number' ? data.total : 0);
        setOperations(Array.isArray(data?.operations) ? data.operations : []);
        setCounts(data?.counts && typeof data.counts === 'object' ? data.counts : {});
        if (!options?.keepSelection) setSelected([]);
      } catch (e) {
        setError(e instanceof Error ? e.message : '加载失败');
        setList([]);
        if (!options?.keepSelection) setSelected([]);
      }
      if (!options?.silent) setLoading(false);
    },
    [status, page]
  );

  useEffect(() => {
    load();
  }, [load]);

  // SSE：其他会话发表/审核/删除评论后，当前页自动刷新（保留已勾选的行）
  const loadRef = useRef(load);
  loadRef.current = load;
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/console/comments/stream');
    let timer: ReturnType<typeof setTimeout> | null = null;
    es.addEventListener('ready', () => setLive(true));
    es.onopen = () => setLive(true);
    es.onmessage = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void loadRef.current({ silent: true, keepSelection: true });
      }, 500);
    };
    es.onerror = () => setLive(false);
    return () => {
      if (timer) clearTimeout(timer);
      es.close();
      setLive(false);
    };
  }, []);

  async function changeStatus(c: CommentItem, next: 'APPROVED' | 'REJECTED', reason?: string) {
    setActing(c.id);
    setError('');
    try {
      await api(`/api/comments/${c.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: next, ...(reason ? { rejectReason: reason } : {}) }),
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    }
    setActing(null);
  }

  // 单个拒绝：先收拒绝原因（可留空）再提交
  async function handleReject() {
    if (!rejectTarget) return;
    await changeStatus(rejectTarget, 'REJECTED', rejectReason.trim());
    setRejectTarget(null);
    setRejectReason('');
  }

  // 置顶 / 私密切换
  async function patchComment(c: CommentItem, patch: Record<string, unknown>) {
    setActing(c.id);
    setError('');
    try {
      await api(`/api/comments/${c.id}`, { method: 'PUT', body: JSON.stringify(patch) });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    }
    setActing(null);
  }

  async function handleDelete() {
    if (!confirmTarget) return;
    setDeleting(true);
    setError('');
    try {
      await api(`/api/comments/${confirmTarget.id}`, { method: 'DELETE' });
      setConfirmTarget(null);
      if (list.length === 1 && page > 1) setPage(page - 1);
      else await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败');
    }
    setDeleting(false);
  }

  const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const allSelected = list.length > 0 && selected.length === list.length;

  function toggleSelect(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleSelectAll() {
    setSelected(allSelected ? [] : list.map((c) => c.id));
  }

  // 批量通过 / 拒绝 / 删除：服务端按动作校验 comment:* 权限
  async function runBatch(action: 'approve' | 'reject' | 'delete', reason?: string) {
    if (!selected.length) return;
    setBatchBusy(true);
    setError('');
    try {
      await api('/api/comments/batch', {
        method: 'POST',
        body: JSON.stringify({
          ids: selected,
          action,
          ...(reason ? { rejectReason: reason } : {}),
        }),
      });
      setBatchDeleteOpen(false);
      setBatchRejectOpen(false);
      setRejectReason('');
      setSelected([]);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '批量操作失败');
    }
    setBatchBusy(false);
  }

  const ACTION_BTN =
    'inline-flex items-center gap-1 rounded border px-3 py-1.5 text-xs transition-all duration-200 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60';

  // 卡片操作行：移动端按钮平分整行高度加大（避免「删除」被挤到第二行右侧留白），sm 起恢复紧凑尺寸
  const CARD_ACTION_BTN =
    'inline-flex h-9 min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded border px-2 text-xs transition-all duration-200 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60 sm:h-auto sm:flex-none sm:px-3';

  return (
    <div className="space-y-5">
      {/* Tab 切换：窄屏下 Tab 区横向滚动，右侧实时状态与刷新固定不动 */}
      <div className="anim-fade-in-down flex items-center gap-1 border-b border-line">
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto md:overflow-visible [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => {
                setStatus(t.key);
                setPage(1);
              }}
              className={`-mb-px inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition-all duration-200 active:scale-95 sm:px-4 ${
                status === t.key
                  ? 'border-primary font-medium text-primary'
                  : 'border-transparent text-fg-muted hover:text-fg'
              }`}
            >
              <t.icon className="h-4 w-4" />
              {t.label}
              {typeof counts[t.key] === 'number' && (
                <span
                  className={`rounded-full px-1.5 text-[11px] transition-colors duration-200 ${
                    status === t.key ? 'bg-primary/10 text-primary' : 'bg-bg-secondary text-fg-muted'
                  }`}
                >
                  {counts[t.key]}
                </span>
              )}
            </button>
          ))}
        </div>
        <span
          className="ml-auto inline-flex shrink-0 items-center gap-1.5 text-[11px] text-fg-muted"
          title={live ? '已连接实时推送 新评论会自动出现' : '实时推送未连接 可能正在重连'}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full transition-colors duration-300 ${
              live ? 'animate-pulse bg-emerald-500' : 'bg-slate-300'
            }`}
          />
          <span className="hidden sm:inline">{live ? '实时' : '未连接'}</span>
        </span>
        <button
          onClick={() => load()}
          title="刷新"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>

      {error && (
        <div className="anim-fade-in rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-600">{error}</div>
      )}

      {/* 批量操作栏 */}
      {!loading && list.length > 0 && (
        <div className="anim-fade-in-down flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg px-3 py-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-fg-muted">
            <input
              type="checkbox"
              checked={allSelected}
              ref={(el) => {
                if (el) el.indeterminate = selected.length > 0 && !allSelected;
              }}
              onChange={toggleSelectAll}
              className="h-4 w-4 cursor-pointer accent-primary"
            />
            全选本页
          </label>
          <span className="text-xs text-fg-muted">已选 {selected.length} 条</span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              onClick={() => runBatch('approve')}
              disabled={!selected.length || batchBusy}
              className={`${ACTION_BTN} border-blue-200 text-blue-600 hover:bg-blue-50`}
            >
              {batchBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              批量通过
            </button>
            <button
              onClick={() => {
                setRejectReason('');
                setBatchRejectOpen(true);
              }}
              disabled={!selected.length || batchBusy}
              className={`${ACTION_BTN} border-amber-200 text-amber-600 hover:bg-amber-50`}
            >
              <X className="h-3.5 w-3.5" />
              批量拒绝
            </button>
            <button
              onClick={() => setBatchDeleteOpen(true)}
              disabled={!selected.length || batchBusy}
              className={`${ACTION_BTN} border-red-200 text-red-500 hover:bg-red-50`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              批量删除
            </button>
            {selected.length > 0 && (
              <button
                onClick={() => setSelected([])}
                className={`${ACTION_BTN} border-line text-fg-muted hover:border-primary hover:text-primary`}
              >
                取消选择
              </button>
            )}
          </div>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-28 w-full" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <div className="anim-fade-in flex flex-col items-center rounded-lg border border-dashed border-line bg-bg py-16 text-fg-muted">
          <Inbox className="h-10 w-10 text-slate-300" strokeWidth={1.5} />
          <p className="mt-3 text-sm">这里暂时没有评论</p>
        </div>
      ) : (
        <>
          {/* key 切换触发 Tab 过渡动画 */}
          <div key={status} className="stagger space-y-3">
            {list.map((c) => (
              <div
                key={c.id}
                className={`rounded-lg border bg-bg p-4 transition-all duration-200 hover:shadow-sm ${
                  selected.includes(c.id) ? 'border-primary/60 ring-1 ring-primary/20' : 'border-line'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={selected.includes(c.id)}
                    onChange={() => toggleSelect(c.id)}
                    aria-label={`选择 ${c.user?.displayName ?? c.guestName ?? '匿名访客'} 的评论`}
                    className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
                  />
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-50 text-sm font-medium text-blue-600">
                    {(c.user?.displayName ?? c.guestName ?? '匿').slice(0, 1)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                      {c.user?.displayName ?? c.guestName ?? '匿名访客'}
                      {c.hidden && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-normal text-amber-600">
                          <Lock className="h-3 w-3" /> 私密
                        </span>
                      )}
                      {c.pinned && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-normal text-blue-600">
                          <Pin className="h-3 w-3" /> 置顶
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-xs text-fg-muted">
                      <FileText className="h-3 w-3 shrink-0" />
                      {c._subject ? (
                        <a href={c._subject.href} className="truncate hover:text-primary" title={`${c._subject.label}：${c.post?.title ?? c.page?.title ?? ''}`}>
                          {c._subject.label} · {c.post?.title ?? c.page?.title ?? '未知来源'}
                        </a>
                      ) : c.targetKey ? (
                        <a
                          href={`/links?comment=${c.id}#comment-${c.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="在友链页打开这条评论"
                          className="truncate transition-colors hover:text-primary hover:underline"
                        >
                          {commentTargetLabel(c.targetKey)}
                        </a>
                      ) : c.post?.slug || c.page?.slug ? (
                        <a
                          href={`${c.post?.slug ? `/blog/${c.post.slug}` : `/pages/${c.page?.slug}`}?comment=${c.id}#comment-${c.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="在站内打开这条评论"
                          className="truncate transition-colors hover:text-primary hover:underline"
                        >
                          {c.post?.title ?? c.page?.title ?? '未知来源'}
                        </a>
                      ) : (
                        <span className="truncate">{c.post?.title ?? c.page?.title ?? '未知来源'}</span>
                      )}
                    </div>
                    {(emailOf(c) || c.ip || c.userAgent) && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-muted">
                        {emailOf(c) && (
                          <span className="inline-flex min-w-0 items-center gap-1" title={c.user?.email ? '账号邮箱' : '访客邮箱'}>
                            <Mail className="h-3 w-3 shrink-0" />
                            <span className="truncate">{emailOf(c)}</span>
                          </span>
                        )}
                        {c.ip && (
                          <span className="inline-flex items-center gap-1" title="访客 IP 与归属地">
                            <Globe className="h-3 w-3 shrink-0" />
                            <span>
                              {c.ip}
                              {c.ipLocation ? ` · ${c.ipLocation}` : ''}
                            </span>
                          </span>
                        )}
                        {c.userAgent && (
                          <span className="group/ua relative inline-flex items-center gap-1">
                            <Monitor className="h-3 w-3 shrink-0" />
                            <span className="cursor-help underline decoration-dotted decoration-fg-muted/40 underline-offset-2">
                              {describeUserAgent(c.userAgent).label}
                            </span>
                            {/* 悬停显示完整 UA：纯 CSS 过渡，不影响布局 */}
                            <span className="pointer-events-none absolute left-0 top-full z-40 mt-1.5 w-72 max-w-[70vw] translate-y-1 whitespace-normal break-all rounded-lg border border-line bg-bg p-2 text-[11px] leading-relaxed text-fg-muted opacity-0 shadow-lg transition-all duration-200 ease-smooth group-hover/ua:translate-y-0 group-hover/ua:opacity-100">
                              {c.userAgent}
                            </span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="ml-auto flex min-w-0 shrink-0 items-center gap-2">
                    <span className="hidden text-xs text-fg-muted sm:block">{timeAgo(c.createdAt)}</span>
                    <StatusBadge status={c.status} />
                  </div>
                </div>

                <LottieEmojiHtml
                  className="comment-content mt-2.5 break-words text-sm leading-relaxed"
                  html={c.contentHtml || escapeHtml(c.content)}
                />

                {(c.reviewedAt || c.rejectReason) && (
                  <div className="anim-fade-in mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-muted">
                    {c.reviewedAt && (
                      <span className="inline-flex items-center gap-1">
                        <CheckCircle2 className="h-3 w-3 shrink-0" />
                        由 {c.reviewerName ?? '已删除账号'} 审核 · {timeAgo(c.reviewedAt)}
                      </span>
                    )}
                    {c.status === 'REJECTED' && c.rejectReason && (
                      <span className="text-amber-600">拒绝原因：{c.rejectReason}</span>
                    )}
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  {c.status !== 'APPROVED' && (
                    <button
                      onClick={() => changeStatus(c, 'APPROVED')}
                      disabled={acting === c.id}
                      className={`${CARD_ACTION_BTN} border-blue-200 text-blue-600 hover:bg-blue-50`}
                    >
                      {acting === c.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                      通过
                    </button>
                  )}
                  {c.status !== 'REJECTED' && (
                    <button
                      onClick={() => {
                        setRejectReason('');
                        setRejectTarget(c);
                      }}
                      disabled={acting === c.id}
                      className={`${CARD_ACTION_BTN} border-amber-200 text-amber-600 hover:bg-amber-50`}
                    >
                      <X className="h-3.5 w-3.5" />
                      拒绝
                    </button>
                  )}
                  <button
                    onClick={() => patchComment(c, { pinned: !c.pinned })}
                    disabled={acting === c.id}
                    className={`${CARD_ACTION_BTN} border-line text-fg-muted hover:border-primary hover:text-primary`}
                  >
                    {c.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                    {c.pinned ? '取消置顶' : '置顶'}
                  </button>
                  <button
                    onClick={() => patchComment(c, { hidden: !c.hidden })}
                    disabled={acting === c.id}
                    className={`${CARD_ACTION_BTN} border-line text-fg-muted hover:border-primary hover:text-primary`}
                  >
                    {c.hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    {c.hidden ? '设为公开' : '设为私密'}
                  </button>
                  <button
                    onClick={() => setConfirmTarget(c)}
                    className={`${CARD_ACTION_BTN} border-red-200 text-red-500 hover:bg-red-50 sm:ml-auto`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    删除
                  </button>
                  {operations.map((op) => (
                    <a
                      key={op.slug + op.label}
                      href={op.hrefTemplate
                        .replace('{id}', c.id)
                        .replace('{postSlug}', (c as { post?: { slug?: string } }).post?.slug ?? '')
                        .replace('{userId}', (c as { userId?: string }).userId ?? '')}
                      className={CARD_ACTION_BTN + ' border-line hover:border-primary hover:text-primary'}
                    >
                      {op.label}
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* 分页 */}
          <div className="anim-fade-in flex flex-col gap-3 text-sm text-fg-muted sm:flex-row sm:items-center sm:justify-between">
            <span>
              共 {total.toLocaleString('zh-CN')} 条 · 第 {page} / {maxPage} 页
            </span>
            <div className="flex gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="inline-flex h-10 flex-1 items-center justify-center rounded border border-line px-3.5 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 sm:h-auto sm:flex-none"
              >
                上一页
              </button>
              <button
                onClick={() => setPage((p) => Math.min(maxPage, p + 1))}
                disabled={page >= maxPage || list.length < PAGE_SIZE}
                className="inline-flex h-10 flex-1 items-center justify-center rounded border border-line px-3.5 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 sm:h-auto sm:flex-none"
              >
                下一页
              </button>
            </div>
          </div>
        </>
      )}

      <ConfirmDialog
        open={!!confirmTarget}
        title="删除评论"
        message={confirmTarget ? '确定删除这条评论吗 删除后无法恢复' : ''}
        confirmText="删除"
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => setConfirmTarget(null)}
      />

      <ConfirmDialog
        open={batchDeleteOpen}
        title="批量删除评论"
        message={`确定删除选中的 ${selected.length} 条评论吗 其回复会一并删除 且无法恢复`}
        confirmText="删除"
        loading={batchBusy}
        onConfirm={() => runBatch('delete')}
        onCancel={() => setBatchDeleteOpen(false)}
      />

      <ConfirmDialog
        open={!!rejectTarget}
        title="拒绝评论"
        message="拒绝后这条评论不会在前台展示 原因可留空 仅用于后台备查"
        confirmText="拒绝"
        loading={acting === rejectTarget?.id}
        onConfirm={handleReject}
        onCancel={() => {
          setRejectTarget(null);
          setRejectReason('');
        }}
      >
        <input
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value.slice(0, 200))}
          placeholder="拒绝原因（可选）"
          maxLength={200}
          className="anim-fade-in mt-4 w-full rounded-lg border border-line bg-bg px-3 py-2 text-left text-[13px] outline-none transition-colors duration-200 focus:border-primary"
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={batchRejectOpen}
        title="批量拒绝评论"
        message={`将拒绝选中的 ${selected.length} 条评论 原因会写到每条评论上`}
        confirmText="拒绝"
        loading={batchBusy}
        onConfirm={() => runBatch('reject', rejectReason.trim())}
        onCancel={() => {
          setBatchRejectOpen(false);
          setRejectReason('');
        }}
      >
        <input
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value.slice(0, 200))}
          placeholder="拒绝原因（可选）"
          maxLength={200}
          className="anim-fade-in mt-4 w-full rounded-lg border border-line bg-bg px-3 py-2 text-left text-[13px] outline-none transition-colors duration-200 focus:border-primary"
        />
      </ConfirmDialog>
    </div>
  );
}
