// app/console/posts/page.tsx — 文章管理列表：搜索/筛选/分页/置顶/删除

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Check,
  Inbox,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Puzzle,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import Select from '@/components/admin/Select';
import ConfirmDialog from '@/components/admin/ConfirmDialog';
import Modal from '@/components/admin/Modal';
import AuthorAvatars from '@/components/admin/AuthorAvatars';
import { api, formatDate } from '@/components/admin/utils';

interface PostItem {
  id: string;
  title: string;
  slug: string;
  status: string;
  hasPendingChanges?: boolean;
  isTop: boolean;
  views: number;
  coverImage?: string | null;
  createdAt: string;
  publishedAt: string | null;
  category: { name: string; slug: string } | null;
  tags: { name: string }[];
  author?: { id: string; username: string; displayName: string | null; avatar: string | null } | null;
  _count?: { comments: number };
  /** 插件 postListItemField 渲染结果 */
  _fields?: Record<string, string>;
}

// 插件扩展点：postListItemOperation（链接型操作按钮，onClick 字段为 href 模板）
interface PluginOperation {
  slug: string;
  label: string;
  icon?: string;
  variant: 'default' | 'ghost' | 'outline';
  hrefTemplate: string;
}

function opHref(tpl: string, post: PostItem): string {
  return tpl.replace('{id}', post.id).replace('{slug}', post.slug);
}

type PostFull = Partial<PostItem> & {
  content?: string;
  summary?: string | null;
  coverImage?: string | null;
  allowComment?: boolean;
  categoryId?: string | null;
  tags?: { name?: string }[];
};

const PAGE_SIZE = 10;

const ICON_BTN =
  'inline-flex h-8 w-8 items-center justify-center rounded text-fg-muted transition-all duration-200 hover:bg-bg-secondary active:scale-90 disabled:cursor-not-allowed disabled:opacity-60';
const ICON_BTN_PRIMARY = `${ICON_BTN} hover:text-primary`;
const ICON_BTN_DANGER = `${ICON_BTN} hover:bg-red-50 hover:text-red-500`;

const STATUS_OPTIONS = [
  { value: '', label: '全部状态' },
  { value: 'PUBLISHED', label: '已发布' },
  { value: 'DRAFT', label: '草稿' },
  { value: 'PENDING_REVIEW', label: '待审核' },
  { value: 'SCHEDULED', label: '定时发布' },
];

// 状态颜色图例：与标题前圆点一致
const STATUS_DOT: Record<string, string> = {
  DRAFT: 'bg-slate-400',
  PENDING_REVIEW: 'bg-amber-500',
  PUBLISHED: 'bg-blue-500',
  SCHEDULED: 'bg-amber-500',
};
const STATUS_TEXT: Record<string, string> = {
  DRAFT: '草稿',
  PENDING_REVIEW: '待审核',
  PUBLISHED: '已发布',
  SCHEDULED: '定时发布',
};

function statusDotClass(status: string) {
  return STATUS_DOT[status] ?? 'bg-slate-300';
}

function statusTitle(status: string, hasPendingChanges?: boolean) {
  if (status === 'PUBLISHED' && hasPendingChanges) return '已发布，发布后又有新的保存';
  return STATUS_TEXT[status] ?? status;
}

// 草稿未发布的标题标红
function statusTitleClass(status: string) {
  return status === 'DRAFT' ? ' text-red-500' : '';
}

export default function PostsPage() {
  const [input, setInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<PostItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<PostItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [operations, setOperations] = useState<PluginOperation[]>([]);
  const [fields, setFields] = useState<{ key: string; label: string; width?: number }[]>([]);
  const [error, setError] = useState('');
  // 多选与批量操作
  const [selected, setSelected] = useState<string[]>([]);
  const [batching, setBatching] = useState(false);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [notice, setNotice] = useState('');
  // 投稿审核：通过 / 驳回
  const [canReview, setCanReview] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<PostItem | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [approving, setApproving] = useState<string | null>(null);

  // 当前账号是否有审核权限（post:review 或超管 *）
  useEffect(() => {
    fetch('/api/auth/session')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const perms: string[] = data?.user?.permissions || [];
        setCanReview(perms.includes('*') || perms.includes('post:review'));
      })
      .catch(() => {});
  }, []);

  // 切换筛选/分页时清空选择，避免跨页误操作
  useEffect(() => {
    setSelected([]);
  }, [keyword, status, page]);

  // 操作结果提示 3 秒后自动消失
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 3200);
    return () => clearTimeout(t);
  }, [notice]);

  // 搜索防抖
  useEffect(() => {
    const t = setTimeout(() => {
      setKeyword(input);
      setPage(1);
    }, 400);
    return () => clearTimeout(t);
  }, [input]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), size: String(PAGE_SIZE) });
      if (keyword) params.set('keyword', keyword);
      if (status) params.set('status', status);
      const data = await api<{
        list?: PostItem[];
        total?: number;
        operations?: PluginOperation[];
        fields?: { key: string; label: string; width?: number }[];
      }>(`/api/posts?${params}`);
      setList(Array.isArray(data?.list) ? data.list : []);
      setTotal(typeof data?.total === 'number' ? data.total : 0);
      setOperations(Array.isArray(data?.operations) ? data.operations : []);
      setFields(Array.isArray(data?.fields) ? data.fields : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
      setList([]);
    }
    setLoading(false);
  }, [keyword, status, page]);

  useEffect(() => {
    load();
  }, [load]);

  async function toggleTop(post: PostItem) {
    if (toggling) return;
    setToggling(post.id);
    setError('');
    try {
      // 拉取完整数据后合并置顶状态 保证 PUT 契约字段完整
      let full: PostFull | null = null;
      try {
        full = await api<PostFull>(`/api/posts/${post.id}`);
      } catch {
        full = null;
      }
      const body = full
        ? {
            title: full.title,
            slug: full.slug,
            summary: full.summary ?? '',
            content: full.content ?? '',
            coverImage: full.coverImage ?? '',
            status: full.status,
            isTop: !post.isTop,
            allowComment: full.allowComment ?? true,
            categoryId: full.categoryId ?? null,
            tags: Array.isArray(full.tags)
              ? full.tags.map((t) => t?.name ?? '').filter(Boolean)
              : [],
          }
        : { isTop: !post.isTop };
      await api(`/api/posts/${post.id}`, { method: 'PUT', body: JSON.stringify(body) });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    }
    setToggling(null);
  }

  async function handleDelete() {
    if (!confirmTarget || deleting) return;
    setDeleting(true);
    setError('');
    try {
      await api(`/api/posts/${confirmTarget.id}`, { method: 'DELETE' });
      setConfirmTarget(null);
      if (list.length === 1 && page > 1) setPage(page - 1);
      else await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败');
    }
    setDeleting(false);
  }

  // 多选：全选当前页 / 单个切换
  const allChecked = list.length > 0 && list.every((p) => selected.includes(p.id));
  const toggleAll = () => setSelected(allChecked ? [] : list.map((p) => p.id));
  const toggleOne = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  async function runBatch(action: 'publish' | 'draft' | 'delete') {
    if (batching || selected.length === 0) return;
    const count = selected.length;
    setBatching(true);
    setError('');
    try {
      const data = await api<{ affected?: number; skipped?: number }>('/api/posts/batch', {
        method: 'POST',
        body: JSON.stringify({ action, ids: selected }),
      });
      const affected = Number(data?.affected ?? 0);
      const skipped = Number(data?.skipped ?? 0);
      if (action === 'delete') {
        setNotice(`已删除 ${affected} 篇文章`);
      } else if (affected === 0 && skipped > 0) {
        setNotice(
          action === 'publish' ? `所选的 ${skipped} 篇文章已是发布状态或没有标题` : `所选的 ${skipped} 篇文章已是草稿`
        );
      } else if (skipped > 0) {
        setNotice(
          action === 'publish'
            ? `已发布 ${affected} 篇文章 ${skipped} 篇无需变更`
            : `已转为草稿 ${affected} 篇文章 ${skipped} 篇无需变更`
        );
      } else {
        setNotice(action === 'publish' ? `已发布 ${affected} 篇文章` : `已转为草稿 ${affected} 篇文章`);
      }
      setSelected([]);
      setBatchDeleteOpen(false);
      // 删除后当前页可能被删空 回退一页
      if (action === 'delete' && count >= list.length && page > 1) setPage(page - 1);
      else await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '批量操作失败');
    }
    setBatching(false);
  }

  const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  // 审核通过：直接发布并站内通知作者
  async function approvePost(post: PostItem) {
    if (approving) return;
    setApproving(post.id);
    setError('');
    try {
      await api(`/api/console/posts/${post.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ action: 'approve' }),
      });
      setNotice(`已通过「${post.title || '未命名文章'}」并发布`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '审核失败');
    }
    setApproving(null);
  }

  // 驳回：退回草稿并附审核意见
  async function submitReject() {
    if (!reviewTarget || reviewing) return;
    setReviewing(true);
    setError('');
    try {
      await api(`/api/console/posts/${reviewTarget.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ action: 'reject', note: reviewNote.trim() || undefined }),
      });
      setNotice(`已驳回「${reviewTarget.title || '未命名文章'}」`);
      setReviewTarget(null);
      setReviewNote('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '驳回失败');
    }
    setReviewing(false);
  }

  return (
    <div className="flex min-h-[calc(100dvh-10.5rem)] flex-col gap-3 md:h-[calc(100dvh-10.5rem)]">
      {/* 筛选栏（Select 面板渲染到 body 无需抬高层级，z-20 会盖住 sticky z-20 的页头） */}
      <div className="anim-fade-in-up flex flex-col gap-3 sm:flex-row sm:items-center" style={{ animationDelay: '0.05s' }}>
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="搜索标题或别名"
            className="w-full rounded border border-line bg-bg py-2 pl-9 pr-3 text-sm outline-none transition-all duration-200 placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-blue-500/20"
          />
        </div>
        <div className="flex flex-1 items-center justify-between gap-3">
          <Select
            value={status}
            onChange={(next) => {
              setStatus(next);
              setPage(1);
            }}
            options={STATUS_OPTIONS}
            ariaLabel="按状态筛选"
            className="w-[118px] shrink-0"
          />
        {/* 状态颜色图例 */}
        <div className="flex flex-wrap items-center justify-end gap-x-1.5 gap-y-1 sm:gap-x-2">
          {(['DRAFT', 'PUBLISHED', 'SCHEDULED'] as const).map((key, index) => (
            <span
              key={key}
              style={{ animationDelay: `${0.12 + index * 0.06}s` }}
              className="anim-fade-in inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-line/70 bg-bg-secondary px-1.5 py-0.5 text-[11px] leading-4 text-fg-muted transition-all duration-200 hover:border-line hover:text-fg"
            >
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_DOT[key]}`} />
              {STATUS_TEXT[key]}
            </span>
          ))}
        </div>
        </div>
      </div>

      {error && (
        <div className="anim-fade-in rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-600">{error}</div>
      )}

      {notice && (
        <div className="anim-fade-in rounded-lg border border-primary/30 bg-primary/5 px-4 py-2.5 text-sm text-primary">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="skeleton h-16 w-full" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <div className="anim-fade-in-up rounded-lg border border-dashed border-line bg-bg p-12 text-center">
          <Inbox className="mx-auto h-10 w-10 text-slate-300" strokeWidth={1.5} />
          <p className="mt-3 text-sm text-fg-muted">
            {keyword || status ? '没有符合条件的文章' : '还没有文章 点击下方开始创作'}
          </p>
          <Link
            href="/console/posts/new"
            className="liquid-btn liquid-btn-sm mt-4 inline-flex items-center gap-1.5"
          >
            <Plus className="h-4 w-4" />
            新建文章
          </Link>
        </div>
      ) : (
        <>
          {/* 批量操作条 */}
          {selected.length > 0 && (
            <div className="anim-fade-in flex flex-col gap-2 rounded-lg border border-line bg-bg-secondary/60 px-4 py-2.5 text-sm sm:flex-row sm:flex-wrap sm:items-center">
              <span className="text-fg-muted">已选 {selected.length} 篇文章</span>
              <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
                <button
                  type="button"
                  disabled={batching}
                  onClick={() => runBatch('publish')}
                  className="rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-60"
                >
                  批量发布
                </button>
                <button
                  type="button"
                  disabled={batching}
                  onClick={() => runBatch('draft')}
                  className="rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-60"
                >
                  批量转草稿
                </button>
                <button
                  type="button"
                  disabled={batching}
                  onClick={() => setBatchDeleteOpen(true)}
                  className="rounded border border-red-200 px-3 py-1.5 text-xs text-red-500 transition-all duration-200 hover:bg-red-50 active:scale-95 disabled:opacity-60"
                >
                  批量删除
                </button>
                <button
                  type="button"
                  onClick={() => setSelected([])}
                  className="rounded px-3 py-1.5 text-xs text-fg-muted transition-colors duration-200 hover:text-fg"
                >
                  取消选择
                </button>
              </div>
            </div>
          )}

          {/* 桌面端表格 */}
          <div
            className="anim-fade-in-up hidden overflow-y-auto rounded-lg border border-line bg-bg md:block md:min-h-0 md:flex-1"
            style={{ animationDelay: '0.1s' }}
          >
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-bg-secondary shadow-[0_1px_0_var(--color-border)]">
                <tr className="border-b border-line bg-bg-secondary text-left text-xs text-fg-muted">
                  <th className="w-12 px-4 py-3 align-middle">
                    <span className="flex h-full items-center justify-center">
                      <input
                        type="checkbox"
                        checked={allChecked}
                        onChange={toggleAll}
                        aria-label="全选文章"
                        className="h-3.5 w-3.5 cursor-pointer accent-primary"
                      />
                    </span>
                  </th>
                  <th className="px-4 py-3 font-medium">标题</th>
                  <th className="px-4 py-3 font-medium">发布时间</th>
                  <th className="px-4 py-3 font-medium">作者</th>
                  {fields.map((f) => (
                    <th key={f.key} className="px-4 py-3 font-medium" style={f.width ? { width: f.width } : undefined}>
                      {f.label}
                    </th>
                  ))}
                  <th className="px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="stagger divide-y divide-line">
                {list.map((post) => (
                  <tr
                    key={post.id}
                    className={`transition-colors duration-200 hover:bg-bg-secondary/70 ${selected.includes(post.id) ? 'bg-primary/[0.04]' : ''}`}
                  >
                    <td className="px-4 py-3 align-middle">
                      <span className="flex h-full items-center justify-center">
                        <input
                          type="checkbox"
                          checked={selected.includes(post.id)}
                          onChange={() => toggleOne(post.id)}
                          aria-label={`选择 ${post.title || '未命名文章'}`}
                          className="h-3.5 w-3.5 cursor-pointer accent-primary"
                        />
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex max-w-[360px] items-center gap-3">
                        {post.coverImage && (
                          <img
                            src={post.coverImage}
                            alt=""
                            loading="lazy"
                            className="h-11 w-16 shrink-0 rounded-md border border-line object-cover transition-transform duration-300 hover:scale-105"
                          />
                        )}
                        <div className="min-w-0">
                          <Link
                            href={`/console/posts/${post.id}/edit`}
                            className={`flex items-center gap-1.5 font-medium transition-colors duration-200 hover:text-primary${statusTitleClass(
                              post.status
                            )}`}
                          >
                            {post.isTop && <Pin className="h-3.5 w-3.5 shrink-0 text-primary" />}
                            <span
                              title={statusTitle(post.status, post.hasPendingChanges)}
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass(post.status)}`}
                            />
                            <span className="group relative flex min-w-0 items-center">
                              <span className="truncate">{post.title || '未命名文章'}</span>
                              <span className="pointer-events-none absolute left-full top-1/2 z-30 ml-2 -translate-x-1 -translate-y-1/2 whitespace-nowrap rounded-md bg-fg px-2 py-1 font-mono text-[11px] font-normal text-bg opacity-0 shadow-[0_6px_20px_rgba(15,23,42,0.18)] transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100">
                                /{post.slug}
                              </span>
                            </span>
                          </Link>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-muted">
                            <span>分类：{post.category?.name ?? '未分类'}</span>
                            <span>访问量 {post.views.toLocaleString('zh-CN')}</span>
                            <span>评论 {post._count?.comments ?? 0}</span>
                            {post.isTop && <span>已置顶</span>}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-fg-muted">
                      {post.publishedAt && post.status === 'PUBLISHED' ? (
                        formatDate(post.publishedAt)
                      ) : post.publishedAt && post.status === 'SCHEDULED' ? (
                        <span className="text-amber-600" title="定时发布">
                          {formatDate(post.publishedAt)}
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <AuthorAvatars users={[post.author]} />
                    </td>
                    {fields.map((f) => (
                      <td key={f.key} className="px-4 py-3 text-xs text-fg-muted">
                        {post._fields?.[f.key] || '-'}
                      </td>
                    ))}
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        {canReview && post.status === 'PENDING_REVIEW' && (
                          <>
                            <button
                              onClick={() => approvePost(post)}
                              disabled={approving === post.id}
                              title="审核通过并发布"
                              className={`${ICON_BTN_PRIMARY} hover:text-emerald-600`}
                            >
                              {approving === post.id ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Check className="h-4 w-4" />
                              )}
                            </button>
                            <button
                              onClick={() => {
                                setReviewTarget(post);
                                setReviewNote('');
                              }}
                              title="驳回投稿"
                              className={ICON_BTN_DANGER}
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </>
                        )}
                        <Link href={`/console/posts/${post.id}/edit`} title="编辑" className={ICON_BTN_PRIMARY}>
                          <Pencil className="h-4 w-4" />
                        </Link>
                        <button
                          onClick={() => toggleTop(post)}
                          disabled={toggling === post.id}
                          title={post.isTop ? '取消置顶' : '设为置顶'}
                          className={ICON_BTN_PRIMARY}
                        >
                          {toggling === post.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : post.isTop ? (
                            <PinOff className="h-4 w-4" />
                          ) : (
                            <Pin className="h-4 w-4" />
                          )}
                        </button>
                        <button
                          onClick={() => setConfirmTarget(post)}
                          title="删除"
                          className={ICON_BTN_DANGER}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                        {operations.map((op) => (
                          <Link
                            key={op.slug + op.label}
                            href={opHref(op.hrefTemplate, post)}
                            title={`${op.label}（插件 ${op.slug}）`}
                            className={ICON_BTN_PRIMARY}
                          >
                            <Puzzle className="h-4 w-4" />
                          </Link>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 移动端卡片 */}
          <div className="stagger space-y-3 md:hidden">
            {list.map((post) => (
              <div
                key={post.id}
                className={`rounded-lg border bg-bg p-4 transition-shadow duration-200 hover:shadow-sm ${
                  selected.includes(post.id) ? 'border-primary/40 bg-primary/[0.03]' : 'border-line'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={selected.includes(post.id)}
                      onChange={() => toggleOne(post.id)}
                      aria-label={`选择 ${post.title || '未命名文章'}`}
                      className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
                    />
                    <Link
                      href={`/console/posts/${post.id}/edit`}
                      className={`flex min-w-0 items-center gap-1.5 font-medium transition-colors duration-200 hover:text-primary${statusTitleClass(
                        post.status
                      )}`}
                    >
                      {post.isTop && <Pin className="h-3.5 w-3.5 shrink-0 text-primary" />}
                      <span
                        title={statusTitle(post.status, post.hasPendingChanges)}
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass(post.status)}`}
                      />
                      <span className="truncate">{post.title || '未命名文章'}</span>
                    </Link>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-muted">
                  <span>分类：{post.category?.name ?? '未分类'}</span>
                  <span className="inline-flex items-center gap-1">
                    作者：
                    {post.author?.avatar && (
                      <img src={post.author.avatar} alt="" className="h-4 w-4 rounded-full border border-line object-cover" />
                    )}
                    {post.author?.displayName || post.author?.username || '-'}
                  </span>
                  <span>访问量 {post.views.toLocaleString('zh-CN')}</span>
                  <span>评论 {post._count?.comments ?? 0}</span>
                  <span
                    className={post.status === 'SCHEDULED' && post.publishedAt ? 'text-amber-600' : undefined}
                    title={post.status === 'SCHEDULED' ? '定时发布' : undefined}
                  >
                    {post.publishedAt && (post.status === 'PUBLISHED' || post.status === 'SCHEDULED')
                      ? formatDate(post.publishedAt)
                      : '-'}
                  </span>
                  {post.isTop && <span>已置顶</span>}
                </div>
                {fields.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-muted">
                    {fields.map((f) => (
                      <span key={f.key}>
                        {f.label}：{post._fields?.[f.key] || '-'}
                      </span>
                    ))}
                  </div>
                )}
                <div className="mt-3 flex items-center gap-2 border-t border-line pt-3">
                  {canReview && post.status === 'PENDING_REVIEW' && (
                    <>
                      <button
                        onClick={() => approvePost(post)}
                        disabled={approving === post.id}
                        className="inline-flex items-center gap-1 rounded border border-emerald-200 px-3 py-1.5 text-xs text-emerald-600 transition-all duration-200 hover:bg-emerald-50 active:scale-95 disabled:opacity-60"
                      >
                        {approving === post.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                        通过
                      </button>
                      <button
                        onClick={() => {
                          setReviewTarget(post);
                          setReviewNote('');
                        }}
                        className="inline-flex items-center gap-1 rounded border border-red-200 px-3 py-1.5 text-xs text-red-500 transition-all duration-200 hover:bg-red-50 active:scale-95"
                      >
                        <X className="h-3.5 w-3.5" />
                        驳回
                      </button>
                    </>
                  )}
                  <Link
                    href={`/console/posts/${post.id}/edit`}
                    className="inline-flex items-center gap-1 rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    编辑
                  </Link>
                  {operations.map((op) => (
                    <Link
                      key={op.slug + op.label}
                      href={opHref(op.hrefTemplate, post)}
                      className="inline-flex items-center gap-1 rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
                    >
                      <Puzzle className="h-3.5 w-3.5" />
                      {op.label}
                    </Link>
                  ))}
                  <button
                    onClick={() => toggleTop(post)}
                    disabled={toggling === post.id}
                    className="inline-flex items-center gap-1 rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-60"
                  >
                    {toggling === post.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Pin className="h-3.5 w-3.5" />
                    )}
                    {post.isTop ? '取消置顶' : '置顶'}
                  </button>
                  <button
                    onClick={() => setConfirmTarget(post)}
                    className="ml-auto inline-flex items-center gap-1 rounded border border-red-200 px-3 py-1.5 text-xs text-red-500 transition-all duration-200 hover:bg-red-50 active:scale-95"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    删除
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* 分页 */}
          <div className="anim-fade-in mt-auto flex items-center justify-between text-sm text-fg-muted md:-mb-5">
            <span>
              第 {page} / {maxPage} 页
            </span>
            <div className="flex gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="rounded border border-line px-3 py-1.5 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              >
                上一页
              </button>
              <button
                onClick={() => setPage((p) => Math.min(maxPage, p + 1))}
                disabled={page >= maxPage || list.length < PAGE_SIZE}
                className="rounded border border-line px-3 py-1.5 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              >
                下一页
              </button>
            </div>
          </div>
        </>
      )}

      <ConfirmDialog
        open={!!confirmTarget}
        title="删除文章"
        message={confirmTarget ? `确定删除文章「${confirmTarget.title}」吗 删除后无法恢复` : ''}
        confirmText="删除"
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => setConfirmTarget(null)}
      />

      <ConfirmDialog
        open={batchDeleteOpen}
        title="批量删除文章"
        message={`确定删除所选的 ${selected.length} 篇文章吗 删除后无法恢复`}
        confirmText="删除"
        loading={batching}
        onConfirm={() => runBatch('delete')}
        onCancel={() => setBatchDeleteOpen(false)}
      />

      <Modal
        open={!!reviewTarget}
        onClose={() => {
          if (reviewing) return;
          setReviewTarget(null);
        }}
        title="驳回投稿"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setReviewTarget(null)}
              disabled={reviewing}
              className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-60"
            >
              取消
            </button>
            <button
              type="button"
              onClick={submitReject}
              disabled={reviewing}
              className="inline-flex items-center gap-2 rounded bg-red-500 px-4 py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-red-600 active:scale-95 disabled:opacity-60"
            >
              {reviewing && <Loader2 className="h-4 w-4 animate-spin" />}
              确认驳回
            </button>
          </div>
        }
      >
        <p className="text-sm text-fg-muted">
          驳回后「{reviewTarget?.title || '未命名文章'}」会退回作者的草稿箱，并附带审核意见。
        </p>
        <textarea
          value={reviewNote}
          onChange={(e) => setReviewNote(e.target.value)}
          rows={4}
          maxLength={300}
          placeholder="审核意见（选填 作者会在个人中心看到）"
          className="mt-3 w-full resize-none rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-primary/20"
        />
      </Modal>
    </div>
  );
}
