// app/console/posts/page.tsx — 文章管理列表：搜索/筛选/分页/置顶/删除

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Check,
  ChevronDown,
  Inbox,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Puzzle,
  Search,
  Trash2,
} from 'lucide-react';
import ConfirmDialog from '@/components/admin/ConfirmDialog';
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
  { value: 'SCHEDULED', label: '定时发布' },
];

// 状态颜色图例：与标题前圆点一致
const STATUS_DOT: Record<string, string> = {
  DRAFT: 'bg-slate-400',
  PUBLISHED: 'bg-blue-500',
  SCHEDULED: 'bg-amber-500',
};
const STATUS_TEXT: Record<string, string> = {
  DRAFT: '草稿',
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

  // 状态筛选下拉
  const [statusOpen, setStatusOpen] = useState(false);
  const statusRef = useRef<HTMLDivElement>(null);

  // 搜索防抖
  useEffect(() => {
    const t = setTimeout(() => {
      setKeyword(input);
      setPage(1);
    }, 400);
    return () => clearTimeout(t);
  }, [input]);

  // 点击外部或 Esc 关闭状态下拉
  useEffect(() => {
    if (!statusOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!statusRef.current?.contains(event.target as Node)) setStatusOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setStatusOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [statusOpen]);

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

  const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="flex min-h-[calc(100dvh-10.5rem)] flex-col gap-3 md:h-[calc(100dvh-10.5rem)]">
      {/* 筛选栏 */}
      <div className="anim-fade-in-up relative z-20 flex flex-col gap-3 sm:flex-row sm:items-center" style={{ animationDelay: '0.05s' }}>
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
        <div ref={statusRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setStatusOpen((open) => !open)}
            aria-haspopup="listbox"
            aria-expanded={statusOpen}
            aria-label="按状态筛选"
            className="flex h-[38px] min-w-[118px] cursor-pointer items-center justify-between gap-2 rounded border border-line bg-bg pl-3 pr-2.5 text-sm outline-none transition-all duration-200 hover:border-primary/50 hover:bg-bg-secondary/40 focus:border-primary focus:ring-2 focus:ring-blue-500/20 active:scale-[0.99]"
          >
            <span>{STATUS_OPTIONS.find((option) => option.value === status)?.label ?? '全部状态'}</span>
            <ChevronDown
              className={`h-4 w-4 text-fg-muted transition-transform duration-300 ${statusOpen ? 'rotate-180' : ''}`}
            />
          </button>
          {statusOpen && (
            <div
              role="listbox"
              aria-label="按状态筛选"
              className="anim-dropdown absolute left-0 z-50 mt-2 w-40 overflow-hidden rounded-xl border border-line bg-bg p-1.5 shadow-[0_12px_30px_rgba(15,23,42,0.12)]"
            >
              {STATUS_OPTIONS.map((option, index) => {
                const active = option.value === status;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => {
                      setStatus(option.value);
                      setPage(1);
                      setStatusOpen(false);
                    }}
                    style={{ animationDelay: `${index * 25}ms` }}
                    className={`anim-dropdown-item flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors duration-150 ${
                      active
                        ? 'bg-primary/10 font-medium text-primary'
                        : 'text-fg hover:bg-bg-secondary'
                    }`}
                  >
                    {option.label}
                    {active && <Check className="h-3.5 w-3.5" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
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
          {/* 桌面端表格 */}
          <div
            className="anim-fade-in-up hidden overflow-y-auto rounded-lg border border-line bg-bg md:block md:min-h-0 md:flex-1"
            style={{ animationDelay: '0.1s' }}
          >
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-bg-secondary shadow-[0_1px_0_var(--color-border)]">
                <tr className="border-b border-line bg-bg-secondary text-left text-xs text-fg-muted">
                  <th className="px-4 py-3 font-medium">标题</th>
                  <th className="px-4 py-3 font-medium">发布时间</th>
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
                  <tr key={post.id} className="transition-colors duration-200 hover:bg-bg-secondary/70">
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
                            className="flex items-center gap-1.5 font-medium transition-colors duration-200 hover:text-primary"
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
                      {post.status === 'PUBLISHED' && post.publishedAt ? formatDate(post.publishedAt) : '-'}
                    </td>
                    {fields.map((f) => (
                      <td key={f.key} className="px-4 py-3 text-xs text-fg-muted">
                        {post._fields?.[f.key] || '-'}
                      </td>
                    ))}
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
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
              <div key={post.id} className="rounded-lg border border-line bg-bg p-4 transition-shadow duration-200 hover:shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <Link
                    href={`/console/posts/${post.id}/edit`}
                    className="flex min-w-0 items-center gap-1.5 font-medium transition-colors duration-200 hover:text-primary"
                  >
                    {post.isTop && <Pin className="h-3.5 w-3.5 shrink-0 text-primary" />}
                    <span
                      title={statusTitle(post.status, post.hasPendingChanges)}
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass(post.status)}`}
                    />
                    <span className="truncate">{post.title || '未命名文章'}</span>
                  </Link>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-muted">
                  <span>分类：{post.category?.name ?? '未分类'}</span>
                  <span>访问量 {post.views.toLocaleString('zh-CN')}</span>
                  <span>评论 {post._count?.comments ?? 0}</span>
                  <span>{post.status === 'PUBLISHED' && post.publishedAt ? formatDate(post.publishedAt) : '-'}</span>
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
    </div>
  );
}
