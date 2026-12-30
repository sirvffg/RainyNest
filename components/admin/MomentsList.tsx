// components/admin/MomentsList.tsx — 说说管理：发布卡（正文 + 配图 + 草稿）+ 可筛选列表（编辑 / 状态切换 / 删除）
// canCreate 为 false 时（只能查看 / 编辑自己的角色）不显示发布卡
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpToLine,
  ChevronDown,
  Copy,
  Check,
  Eye,
  EyeOff,
  ImagePlus,
  Images,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import ConfirmDialog from '@/components/admin/ConfirmDialog';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import UploadDialog from '@/components/shared/UploadDialog';
import { api, formatDate, timeAgo } from '@/components/admin/utils';

const MAX_CONTENT = 5000;
const MAX_IMAGES = 9;
const PAGE_SIZE = 10;

type MomentStatus = 'PUBLISHED' | 'DRAFT';
type FilterKey = 'ALL' | MomentStatus;

interface MomentItem {
  id: string;
  content: string;
  images: string[] | string | null;
  status: MomentStatus;
  createdAt: string;
  updatedAt?: string;
  /** 登录接口返回的 Markdown 渲染结果（后台列表直接展示效果） */
  html?: string;
}

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'ALL', label: '全部' },
  { key: 'PUBLISHED', label: '已发布' },
  { key: 'DRAFT', label: '草稿' },
];

const inputClass =
  'rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-blue-500/20';
const toolBtn =
  'inline-flex items-center gap-1.5 rounded border border-line px-3 py-2 text-sm text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-line disabled:hover:text-fg-muted';
const iconBtn =
  'inline-flex h-6 w-6 items-center justify-center rounded bg-black/45 text-white transition-all duration-200 hover:bg-white hover:text-fg active:scale-90';

function parseImages(raw: MomentItem['images']): string[] {
  if (Array.isArray(raw)) return raw.filter(Boolean);
  if (typeof raw === 'string' && raw) {
    try {
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter((v) => typeof v === 'string' && v) : [];
    } catch {
      return [raw];
    }
  }
  return [];
}

/** 状态筛选：选中项下方滑块随切换平滑滑动 */
function FilterTabs({ value, onChange }: { value: FilterKey; onChange: (key: FilterKey) => void }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const sync = () => {
      const active = wrap.querySelector<HTMLButtonElement>(`[data-key="${value}"]`);
      if (active) setIndicator({ left: active.offsetLeft, width: active.offsetWidth });
    };
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, [value]);

  return (
    <div ref={wrapRef} className="relative inline-flex rounded-lg border border-line bg-bg-secondary p-1">
      <span
        className="absolute bottom-1 top-1 rounded-md bg-bg shadow-sm transition-all duration-300"
        style={{ left: `${indicator.left}px`, width: `${indicator.width}px` }}
      />
      {FILTERS.map((item) => (
        <button
          key={item.key}
          type="button"
          data-key={item.key}
          onClick={() => onChange(item.key)}
          className={`relative z-10 rounded-md px-3 py-1.5 text-xs font-medium transition-colors duration-200 active:scale-95 ${
            value === item.key ? 'text-primary' : 'text-fg-muted hover:text-fg'
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/** 配图暂存区：首图即封面，悬停可设为封面或移除 */
function ImageStrip({
  images,
  onChange,
  onAdd,
}: {
  images: string[];
  onChange: (next: string[]) => void;
  onAdd: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {images.map((url, i) => (
        <div
          key={`${url}-${i}`}
          className="anim-scale-in group/img relative h-20 w-20 overflow-hidden rounded-lg border border-line bg-bg-secondary"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt="说说配图"
            className="h-full w-full object-cover transition-transform duration-500 group-hover/img:scale-110"
          />
          {i === 0 && (
            <span className="pointer-events-none absolute left-1 top-1 rounded bg-black/55 px-1.5 py-0.5 text-[10px] leading-none text-white">
              封面
            </span>
          )}
          <div className="absolute inset-0 flex items-center justify-center gap-1.5 bg-black/45 opacity-0 transition-opacity duration-200 group-hover/img:opacity-100">
            {i > 0 && (
              <button
                type="button"
                title="设为封面"
                onClick={() => onChange([url, ...images.filter((item) => item !== url)])}
                className={iconBtn}
              >
                <ArrowUpToLine className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              title="移除"
              onClick={() => onChange(images.filter((item) => item !== url))}
              className={iconBtn}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ))}
      {images.length < MAX_IMAGES && (
        <button
          type="button"
          onClick={onAdd}
          className="group/add flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
        >
          <ImagePlus className="h-4 w-4 transition-transform duration-200 group-hover/add:scale-110" />
          <span className="text-[11px]">添加图片</span>
        </button>
      )}
    </div>
  );
}

export default function MomentsConsolePage({ canCreate = true }: { canCreate?: boolean }) {
  return (
    <ToastProvider>
      <MomentsConsole canCreate={canCreate} />
    </ToastProvider>
  );
}

function MomentsConsole({ canCreate }: { canCreate: boolean }) {
  const toast = useToast();

  const [list, setList] = useState<MomentItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);

  // 筛选 + 搜索（输入防抖成 query）
  const [filter, setFilter] = useState<FilterKey>('ALL');
  const [keyword, setKeyword] = useState('');
  const [query, setQuery] = useState('');

  // 发布框
  const [content, setContent] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [imageInput, setImageInput] = useState('');
  const [publishing, setPublishing] = useState<'' | MomentStatus>('');

  // 行内编辑
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [draftImages, setDraftImages] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);

  // 上传弹窗目标：发布框 / 行内编辑
  const [uploadTarget, setUploadTarget] = useState<'composer' | 'editor' | null>(null);

  const [confirmTarget, setConfirmTarget] = useState<MomentItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [leavingId, setLeavingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // Markdown 预览：发布框与行内编辑共用一个槽位
  const [preview, setPreview] = useState<{ target: 'composer' | 'editor'; html: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(keyword.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [keyword]);

  const load = useCallback(
    async (targetPage: number, append: boolean) => {
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setPage(1);
      }
      try {
        const params = new URLSearchParams({ page: String(targetPage), size: String(PAGE_SIZE) });
        if (filter !== 'ALL') params.set('status', filter);
        if (query) params.set('q', query);
        const data = await api<{ list?: MomentItem[]; total?: number }>(`/api/moments?${params.toString()}`);
        const rows = Array.isArray(data.list) ? data.list : [];
        setList((prev) => (append ? [...prev, ...rows] : rows));
        setTotal(typeof data.total === 'number' ? data.total : rows.length);
      } catch (err) {
        toast(err instanceof Error ? err.message : '加载说说失败', 'error');
      }
      if (append) setLoadingMore(false);
      else setLoading(false);
    },
    [filter, query, toast]
  );

  // 筛选 / 搜索变化时回到第一页
  useEffect(() => {
    void load(1, false);
  }, [load]);

  function loadMore() {
    if (loadingMore) return;
    const next = page + 1;
    setPage(next);
    void load(next, true);
  }

  function addImageUrl() {
    const url = imageInput.trim();
    if (!url) return;
    if (images.includes(url)) {
      toast('这张图片已经在列表里了', 'info');
      setImageInput('');
      return;
    }
    if (images.length >= MAX_IMAGES) {
      toast(`最多 ${MAX_IMAGES} 张配图`, 'error');
      return;
    }
    setImages((prev) => [...prev, url]);
    setImageInput('');
  }

  async function publish(status: MomentStatus) {
    if (publishing) return;
    const text = content.trim();
    if (!text) {
      toast('说点什么再发布吧', 'info');
      return;
    }
    setPublishing(status);
    try {
      await api('/api/moments', {
        method: 'POST',
        body: JSON.stringify({ content: text, images, status }),
      });
      setContent('');
      setImages([]);
      setPreview(null);
      toast(status === 'DRAFT' ? '已存为草稿' : '说说已发布');
      if (filter !== 'ALL' && filter !== status) {
        // 新内容不在当前筛选里，切过去让它可见
        setFilter(status);
      } else {
        void load(1, false);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : '发布失败 请重试', 'error');
    }
    setPublishing('');
  }

  function startEdit(m: MomentItem) {
    setEditingId(m.id);
    setDraft(m.content);
    setDraftImages(parseImages(m.images));
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft('');
    setDraftImages([]);
    setPreview((cur) => (cur?.target === 'editor' ? null : cur));
  }

  async function saveEdit(m: MomentItem) {
    if (saving) return;
    const text = draft.trim();
    if (!text) {
      toast('正文不能为空', 'info');
      return;
    }
    setSaving(true);
    try {
      const data = await api<MomentItem>(`/api/moments/${m.id}`, {
        method: 'PUT',
        body: JSON.stringify({ content: text, images: draftImages }),
      });
      setList((prev) =>
        prev.map((item) =>
          item.id === m.id
            ? { ...item, content: text, images: draftImages, html: data.html, updatedAt: new Date().toISOString() }
            : item
        )
      );
      cancelEdit();
      toast('已保存');
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败 请重试', 'error');
    }
    setSaving(false);
  }

  async function toggleStatus(m: MomentItem) {
    if (statusBusyId) return;
    const next: MomentStatus = m.status === 'PUBLISHED' ? 'DRAFT' : 'PUBLISHED';
    setStatusBusyId(m.id);
    try {
      await api(`/api/moments/${m.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: next }),
      });
      toast(next === 'PUBLISHED' ? '已发布' : '已转为草稿');
      // 当前筛选下该条可能不再属于列表，重载保持一致
      void load(1, false);
    } catch (err) {
      toast(err instanceof Error ? err.message : '状态更新失败', 'error');
    }
    setStatusBusyId(null);
  }

  async function togglePreview(target: 'composer' | 'editor') {
    if (preview?.target === target) {
      setPreview(null);
      return;
    }
    if (previewLoading) return;
    const text = (target === 'composer' ? content : draft).trim();
    if (!text) {
      toast('还没有内容可以预览', 'info');
      return;
    }
    setPreviewLoading(true);
    try {
      const data = await api<{ html?: string }>('/api/markdown/preview', {
        method: 'POST',
        body: JSON.stringify({ content: text }),
      });
      setPreview({ target, html: data.html ?? '' });
    } catch (err) {
      toast(err instanceof Error ? err.message : '预览生成失败', 'error');
    }
    setPreviewLoading(false);
  }

  async function copyLink(m: MomentItem) {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/moments/${m.id}`);
      setCopiedId(m.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === m.id ? null : cur)), 1600);
      toast('链接已复制');
    } catch {
      toast('复制失败 请手动复制', 'error');
    }
  }

  async function handleDelete() {
    if (!confirmTarget || deleting) return;
    const id = confirmTarget.id;
    setDeleting(true);
    try {
      await api(`/api/moments/${id}`, { method: 'DELETE' });
      setConfirmTarget(null);
      if (editingId === id) cancelEdit();
      // 先播退场动画再移除，避免列表突然跳
      setLeavingId(id);
      window.setTimeout(() => {
        setList((prev) => prev.filter((item) => item.id !== id));
        setTotal((n) => Math.max(0, n - 1));
        setLeavingId(null);
      }, 280);
      toast('说说已删除');
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败', 'error');
    }
    setDeleting(false);
  }

  const remaining = Math.max(0, total - list.length);

  return (
    <div className="space-y-5">
      {/* 发布卡：没有发布权限的角色（只能查看 / 编辑自己的内容）不显示 */}
      {canCreate && (
      <section className="anim-fade-in-up overflow-hidden rounded-lg border border-line bg-bg">
        <div className="flex items-center gap-2.5 border-b border-line px-5 py-3">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary">
            <Sparkles className="h-4 w-4" />
          </span>
          <h2 className="text-sm font-semibold">发布说说</h2>
          <span className="ml-auto hidden text-xs text-fg-muted sm:inline">
            Ctrl / ⌘ + Enter 直接发布
          </span>
        </div>

        <div className="px-5 py-4">
          <textarea
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              if (preview?.target === 'composer') setPreview(null);
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                void publish('PUBLISHED');
              }
            }}
            rows={4}
            maxLength={MAX_CONTENT}
            placeholder="此刻的想法 支持 Markdown"
            className="w-full resize-y rounded border border-line bg-bg px-3 py-2.5 text-sm leading-relaxed outline-none transition-all duration-200 placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-blue-500/20"
          />

          <div className="mt-1.5 flex items-center justify-between text-[11px] text-fg-muted">
            <span>{images.length > 0 ? `已选 ${images.length} 张配图 首图为封面` : '支持 Markdown 语法 配图最多 9 张'}</span>
            <span className={content.length > MAX_CONTENT - 200 ? 'text-red-500' : ''}>
              {content.length} / {MAX_CONTENT}
            </span>
          </div>

          {preview?.target === 'composer' && (
            <div className="anim-fade-in mt-3 max-h-[420px] overflow-auto rounded border border-line bg-bg-secondary/50 px-4 py-3">
              <div
                className="markdown-body momark-prose [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
                dangerouslySetInnerHTML={{ __html: preview.html }}
              />
            </div>
          )}

          <div className="mt-3">
            <ImageStrip images={images} onChange={setImages} onAdd={() => setUploadTarget('composer')} />
          </div>

          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <input
                value={imageInput}
                onChange={(e) => setImageInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addImageUrl();
                  }
                }}
                placeholder="图片 URL 回车添加"
                className={`min-w-0 flex-1 ${inputClass}`}
              />
              <button type="button" onClick={addImageUrl} className={toolBtn}>
                <Plus className="h-4 w-4" />
                添加
              </button>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void togglePreview('composer')}
                disabled={!content.trim() || previewLoading}
                className={toolBtn}
              >
                {previewLoading && preview?.target !== 'composer' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : preview?.target === 'composer' ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
                预览
              </button>
              <button
                type="button"
                onClick={() => publish('DRAFT')}
                disabled={!content.trim() || publishing !== ''}
                className={toolBtn}
              >
                {publishing === 'DRAFT' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                存草稿
              </button>
              <button
                type="button"
                onClick={() => publish('PUBLISHED')}
                disabled={!content.trim() || publishing !== ''}
                className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5 disabled:cursor-not-allowed"
              >
                {publishing === 'PUBLISHED' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                发布
              </button>
            </div>
          </div>
        </div>
      </section>
      )}

      {/* 筛选 + 搜索 */}
      <div className="anim-fade-in-up flex flex-wrap items-center gap-2" style={{ animationDelay: '0.08s' }}>
        <FilterTabs value={filter} onChange={setFilter} />

        <div className="relative min-w-[160px] flex-1 sm:max-w-[280px]">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索说说内容"
            className="w-full rounded border border-line bg-bg py-2 pl-8 pr-8 text-sm outline-none transition-all duration-200 placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-blue-500/20"
          />
          {keyword && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setKeyword('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-fg-muted transition-all duration-200 hover:text-fg active:scale-90"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <span className="text-xs text-fg-muted">共 {total} 条</span>

        <button
          type="button"
          title="刷新"
          onClick={() => void load(1, false)}
          className="ml-auto inline-flex h-8 w-8 items-center justify-center rounded border border-line text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* 列表 */}
      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-32 w-full" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <div className="anim-fade-in-up flex flex-col items-center rounded-lg border border-dashed border-line bg-bg py-16 text-fg-muted">
          <Images className="h-10 w-10 text-slate-300" strokeWidth={1.5} />
          <p className="mt-3 text-sm">
            {query ? '没有匹配的说说' : filter === 'DRAFT' ? '还没有草稿' : '还没有说说 在上方发布第一条吧'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {list.map((m, index) => {
            const imgs = parseImages(m.images);
            const editing = editingId === m.id;
            return (
              <article
                key={m.id}
                style={{ animationDelay: leavingId === m.id ? '0s' : `${Math.min(index, 8) * 0.05}s` }}
                className={`anim-fade-in-up overflow-hidden rounded-lg border border-line bg-bg transition-all duration-300 hover:border-primary/40 hover:shadow-md ${
                  leavingId === m.id ? 'anim-fade-out pointer-events-none' : ''
                }`}
              >
                <header className="flex items-center gap-2 px-4 pt-3 text-xs text-fg-muted">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${
                      m.status === 'DRAFT'
                        ? 'border-dashed border-line text-fg-muted'
                        : 'border-primary/30 bg-primary/5 text-primary'
                    }`}
                  >
                    {m.status === 'DRAFT' ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                    {m.status === 'DRAFT' ? '草稿' : '已发布'}
                  </span>
                  <span title={formatDate(m.createdAt)}>{timeAgo(m.createdAt)}</span>
                  {!editing && imgs.length > 0 && <span className="ml-auto">{imgs.length} 图</span>}
                </header>

                {editing ? (
                  <div className="anim-fade-in px-4 pb-2 pt-3">
                    <textarea
                      value={draft}
                      onChange={(e) => {
                        setDraft(e.target.value);
                        if (preview?.target === 'editor') setPreview(null);
                      }}
                      rows={4}
                      maxLength={MAX_CONTENT}
                      className="w-full resize-y rounded border border-line bg-bg px-3 py-2.5 text-sm leading-relaxed outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-blue-500/20"
                    />
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-fg-muted">
                      <span>编辑中 支持 Markdown</span>
                      <span>
                        {draft.length} / {MAX_CONTENT}
                      </span>
                    </div>
                    {preview?.target === 'editor' && (
                      <div className="anim-fade-in mt-3 max-h-[420px] overflow-auto rounded border border-line bg-bg-secondary/50 px-4 py-3">
                        <div
                          className="markdown-body momark-prose [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
                          dangerouslySetInnerHTML={{ __html: preview.html }}
                        />
                      </div>
                    )}
                    <div className="mt-3">
                      <ImageStrip
                        images={draftImages}
                        onChange={setDraftImages}
                        onAdd={() => setUploadTarget('editor')}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="px-4 pb-3 pt-2.5">
                    {m.html ? (
                      <div
                        className="markdown-body momark-prose [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
                        dangerouslySetInnerHTML={{ __html: m.html }}
                      />
                    ) : (
                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{m.content}</p>
                    )}
                    {imgs.length > 0 && (
                      <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5">
                        {imgs.map((url) => (
                          <a
                            key={url}
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            className="group/img block aspect-square overflow-hidden rounded border border-line bg-bg-secondary"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={url}
                              alt="说说配图"
                              loading="lazy"
                              className="h-full w-full object-cover transition-transform duration-500 group-hover/img:scale-105"
                            />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <footer className="flex flex-wrap items-center gap-1 border-t border-line px-4 py-2">
                  {editing ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void togglePreview('editor')}
                        disabled={!draft.trim()}
                        className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-95 disabled:opacity-50"
                      >
                        {previewLoading && preview?.target !== 'editor' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : preview?.target === 'editor' ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                        预览
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveEdit(m)}
                        disabled={saving}
                        className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5"
                      >
                        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                        保存
                      </button>
                      <button
                        type="button"
                        onClick={cancelEdit}
                        disabled={saving}
                        className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-fg active:scale-95"
                      >
                        <X className="h-3.5 w-3.5" />
                        取消
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => startEdit(m)}
                        className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-95"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        编辑
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleStatus(m)}
                        disabled={statusBusyId === m.id}
                        className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-95 disabled:opacity-50"
                      >
                        {statusBusyId === m.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : m.status === 'DRAFT' ? (
                          <Eye className="h-3.5 w-3.5" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5" />
                        )}
                        {m.status === 'DRAFT' ? '发布' : '撤回草稿'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyLink(m)}
                        className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-95"
                      >
                        {copiedId === m.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedId === m.id ? '已复制' : '链接'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmTarget(m)}
                        className="ml-auto inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs text-red-500 transition-all duration-200 hover:bg-red-50 active:scale-95"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        删除
                      </button>
                    </>
                  )}
                </footer>
              </article>
            );
          })}

          {remaining > 0 && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={loadMore}
                disabled={loadingMore}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line px-4 py-2 text-sm text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-60"
              >
                {loadingMore ? <Loader2 className="h-4 w-4 animate-spin" /> : <ChevronDown className="h-4 w-4" />}
                {loadingMore ? '加载中' : `加载更多 还剩 ${remaining} 条`}
              </button>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={!!confirmTarget}
        title="删除说说"
        message="确定删除这条说说吗 删除后无法恢复"
        confirmText="删除"
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => setConfirmTarget(null)}
      />

      <UploadDialog
        open={uploadTarget !== null}
        onClose={() => setUploadTarget(null)}
        title="上传说说配图"
        accept="image/*"
        scene="moment"
        onSelect={(url) => {
          const setter = uploadTarget === 'editor' ? setDraftImages : setImages;
          setter((prev) => (prev.includes(url) || prev.length >= MAX_IMAGES ? prev : [...prev, url]));
        }}
      />
    </div>
  );
}
