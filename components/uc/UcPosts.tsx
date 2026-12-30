'use client';

// components/uc/UcPosts.tsx — 个人中心「文章」：我的草稿 / 待审核 / 已发布
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Eye,
  Inbox,
  Loader2,
  Pencil,
  Plus,
  Search,
  Send,
  Trash2,
  Undo2,
} from 'lucide-react';
import { ConfirmDialog } from '@/components/admin/Modal';
import { api, formatDate } from '@/components/admin/utils';

interface PostItem {
  id: string;
  title: string;
  slug: string;
  status: string;
  coverImage: string | null;
  reviewNote: string | null;
  createdAt: string;
  publishedAt: string | null;
  category: { name: string } | null;
  _count?: { comments: number };
}

const PAGE_SIZE = 10;

const STATUS_META: Record<string, { label: string; badge: string; dot: string }> = {
  DRAFT: { label: '草稿', badge: 'bg-slate-100 text-slate-600', dot: 'bg-slate-400' },
  PENDING_REVIEW: { label: '待审核', badge: 'bg-amber-50 text-amber-600', dot: 'bg-amber-500' },
  PUBLISHED: { label: '已发布', badge: 'bg-primary/10 text-primary', dot: 'bg-blue-500' },
  SCHEDULED: { label: '定时发布', badge: 'bg-amber-50 text-amber-600', dot: 'bg-amber-500' },
};

const TABS = [
  { key: '', label: '全部' },
  { key: 'DRAFT', label: '草稿' },
  { key: 'PENDING_REVIEW', label: '待审核' },
  { key: 'PUBLISHED', label: '已发布' },
] as const;

const BTN =
  'inline-flex items-center gap-1 rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-60';

export default function UcPosts({
  canPublish,
  canCreate = true,
  canViewAll = false,
}: {
  canPublish: boolean;
  /** 没有创建权限时不展示新建入口 */
  canCreate?: boolean;
  /** 拥有「查看文章（全部）」时列表不再只包含自己 */
  canViewAll?: boolean;
}) {
  const [tab, setTab] = useState('');
  const [input, setInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<PostItem[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<PostItem | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setKeyword(input.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [input]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), size: String(PAGE_SIZE) });
      if (tab) params.set('status', tab);
      if (keyword) params.set('keyword', keyword);
      const data = await api<{
        list?: PostItem[];
        total?: number;
        counts?: Record<string, number>;
      }>(`/api/uc/posts?${params}`);
      setList(Array.isArray(data?.list) ? data.list : []);
      setTotal(typeof data?.total === 'number' ? data.total : 0);
      setCounts(data?.counts ?? {});
    } catch {
      setList([]);
      setTotal(0);
    }
    setLoading(false);
  }, [tab, keyword, page]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!msg) return;
    const timer = setTimeout(() => setMsg(''), 3200);
    return () => clearTimeout(timer);
  }, [msg]);

  async function runAction(post: PostItem, action: 'submit' | 'publish' | 'unpublish') {
    if (busy) return;
    setBusy(`${post.id}:${action}`);
    setMsg('');
    try {
      await api(`/api/uc/posts/${post.id}/actions`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setMsg(
        action === 'submit' ? '已提交审核' : action === 'publish' ? '文章已发布' : '已撤回为草稿'
      );
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '操作失败 请重试');
    }
    setBusy(null);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setBusy(`${deleteTarget.id}:delete`);
    try {
      await api(`/api/uc/posts/${deleteTarget.id}`, { method: 'DELETE' });
      setMsg('文章已删除');
      setDeleteTarget(null);
      if (list.length === 1 && page > 1) setPage(page - 1);
      else await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '删除失败 请重试');
    }
    setBusy(null);
  }

  const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-4">
      <div className="anim-fade-in-up flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">{canViewAll ? '内容管理' : '我的文章'}</h1>
          <p className="mt-1 text-sm text-fg-muted">
            {canViewAll
              ? '当前角色可查看全部文章'
              : canPublish
                ? '当前角色可直接发布文章'
                : '保存草稿后提交审核 审核通过后自动发布'}
          </p>
        </div>
        {canCreate && (
          <Link
            href="/uc/posts/new"
            className="inline-flex items-center gap-1.5 rounded bg-primary px-3.5 py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-primary-hover active:scale-95"
          >
            <Plus className="h-4 w-4" />
            新建文章
          </Link>
        )}
      </div>

      {/* 筛选 */}
      <div className="anim-fade-in-up flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="搜索标题或别名"
            className="w-full rounded border border-line bg-bg py-2 pl-9 pr-3 text-sm outline-none transition-all duration-200 placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {TABS.map((item) => {
            const active = tab === item.key;
            const count = item.key ? counts[item.key] ?? 0 : counts.ALL ?? 0;
            return (
              <button
                key={item.key || 'all'}
                type="button"
                onClick={() => {
                  setTab(item.key);
                  setPage(1);
                }}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs transition-all duration-200 active:scale-95 ${
                  active
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-line text-fg-muted hover:border-primary/40 hover:text-primary'
                }`}
              >
                {item.label}
                {count > 0 && <span className="text-[10px] opacity-70">{count}</span>}
              </button>
            );
          })}
        </div>
      </div>

      {msg && (
        <p className="anim-fade-in rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-primary">
          {msg}
        </p>
      )}

      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-24" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <div className="anim-fade-in-up rounded-xl border border-dashed border-line bg-bg p-12 text-center">
          <Inbox className="mx-auto h-10 w-10 text-slate-300" strokeWidth={1.5} />
          <p className="mt-3 text-sm text-fg-muted">
            {keyword || tab ? '没有符合条件的文章' : canCreate ? '还没有文章 开始你的第一篇创作' : '还没有文章'}
          </p>
          {canCreate && (
            <Link
              href="/uc/posts/new"
              className="mt-4 inline-flex items-center gap-1.5 rounded bg-primary px-3.5 py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-primary-hover active:scale-95"
            >
              <Plus className="h-4 w-4" />
              新建文章
            </Link>
          )}
        </div>
      ) : (
        <>
          <div className="stagger space-y-3">
            {list.map((post) => {
              const meta = STATUS_META[post.status] ?? {
                label: post.status,
                badge: 'bg-bg-secondary text-fg-muted',
                dot: 'bg-slate-300',
              };
              const editable = canPublish || post.status !== 'PUBLISHED';
              return (
                <article
                  key={post.id}
                  className="rounded-xl border border-line bg-bg p-4 transition-all duration-200 hover:shadow-sm"
                >
                  <div className="flex gap-3">
                    {post.coverImage && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={post.coverImage}
                        alt=""
                        className="h-16 w-24 shrink-0 rounded-lg border border-line object-cover transition-transform duration-300 hover:scale-[1.03]"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] ${meta.badge}`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                          {meta.label}
                        </span>
                        <Link
                          href={`/uc/posts/${post.id}/edit`}
                          className="min-w-0 truncate text-sm font-medium transition-colors duration-200 hover:text-primary"
                        >
                          {post.title || '未命名文章'}
                        </Link>
                      </div>
                      <p className="mt-1 truncate text-xs text-fg-muted">
                        {post.category?.name || '未分类'} · 评论 {post._count?.comments ?? 0} · 创建于{' '}
                        {formatDate(post.createdAt)}
                        {post.status === 'PUBLISHED' && post.publishedAt
                          ? ` · 发布于 ${formatDate(post.publishedAt)}`
                          : ''}
                      </p>
                      {post.reviewNote && (
                        <p className="mt-1.5 rounded-md bg-amber-50 px-2 py-1 text-[11px] text-amber-700">
                          审核意见：{post.reviewNote}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
                    {editable ? (
                      <Link href={`/uc/posts/${post.id}/edit`} className={BTN}>
                        <Pencil className="h-3.5 w-3.5" />
                        编辑
                      </Link>
                    ) : (
                      <span className="text-[11px] text-fg-muted">已发布文章需发布权限才能修改</span>
                    )}

                    {post.status === 'DRAFT' && (
                      <>
                        <button
                          type="button"
                          disabled={!!busy}
                          onClick={() => runAction(post, 'submit')}
                          className={BTN}
                        >
                          {busy === `${post.id}:submit` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          提交审核
                        </button>
                        {canPublish && (
                          <button
                            type="button"
                            disabled={!!busy}
                            onClick={() => runAction(post, 'publish')}
                            className={BTN}
                          >
                            {busy === `${post.id}:publish` ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            发布
                          </button>
                        )}
                      </>
                    )}

                    {post.status === 'PENDING_REVIEW' && (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-600">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        等待管理员审核
                      </span>
                    )}

                    {post.status === 'PUBLISHED' && (
                      <>
                        <Link href={`/blog/${post.slug}`} className={BTN} target="_blank">
                          <Eye className="h-3.5 w-3.5" />
                          查看
                        </Link>
                        {canPublish && (
                          <button
                            type="button"
                            disabled={!!busy}
                            onClick={() => runAction(post, 'unpublish')}
                            className={BTN}
                          >
                            {busy === `${post.id}:unpublish` ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Undo2 className="h-3.5 w-3.5" />
                            )}
                            撤回为草稿
                          </button>
                        )}
                      </>
                    )}

                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => setDeleteTarget(post)}
                      className="ml-auto inline-flex items-center gap-1 rounded border border-red-200 px-2.5 py-1.5 text-xs text-red-500 transition-all duration-200 hover:bg-red-50 active:scale-95 disabled:opacity-60"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      删除
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="flex items-center justify-between pt-1 text-xs text-fg-muted">
            <span>
              第 {page} / {maxPage} 页 · 共 {total} 篇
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
        </>
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        title="删除文章"
        message={deleteTarget ? `确定删除文章「${deleteTarget.title || '未命名文章'}」吗 删除后无法恢复` : ''}
        confirmText="删除"
        loading={busy === `${deleteTarget?.id}:delete`}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
