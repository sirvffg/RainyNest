'use client';
// app/console/emojis/page.tsx — 后台表情库管理
// 内置库（Noto / QQ）：开关 + 排序；自建库：新建、单张上传、zip / 多文件批量导入、条目增删
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  FileJson,
  FolderPlus,
  Image as ImageIcon,
  Loader2,
  PackageOpen,
  Pencil,
  Plus,
  RefreshCw,
  Smile,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import ConfirmDialog from '@/components/admin/ConfirmDialog';
import { api } from '@/components/admin/utils';
import { LottieEmojiScope } from '@/components/comment/LottieEmoji';

interface AdminItem {
  id?: string;
  name: string;
  label: string;
  char: string;
  thumb?: string;
  src?: string;
  /** lottie=动画 JSON，image=GIF / WebP 动图 */
  kind?: 'lottie' | 'image';
  enabled: boolean;
}

interface AdminLibrary {
  slug: string;
  name: string;
  license?: string;
  homepage?: string;
  source: 'builtin' | 'custom';
  enabled: boolean;
  sortOrder: number;
  emojis: AdminItem[];
}

const BTN =
  'inline-flex items-center gap-1 rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50';

const INPUT =
  'w-full rounded border border-line bg-bg px-2.5 py-1.5 text-sm outline-none transition-colors duration-200 focus:border-primary';

/** 开关（纯 CSS 过渡） */
function Toggle({ on, onClick, title }: { on: boolean; onClick: () => void; title: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      title={title}
      onClick={onClick}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors duration-300 ${on ? 'bg-primary' : 'bg-line'}`}
    >
      <span
        className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-300 ease-smooth ${
          on ? 'translate-x-4' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

async function sendForm(url: string, form: FormData) {
  const res = await fetch(url, { method: 'POST', body: form });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `请求失败 (${res.status})`);
  return data as { imported?: number; skipped?: { name: string; reason: string }[] };
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** 美化文件选择：点击选择、拖拽放入、显示文件名与预览、可移除 */
function FilePick({
  title,
  hint,
  accept,
  file,
  preview,
  kind,
  onSelect,
  onClear,
}: {
  title: string;
  hint: string;
  accept: string;
  file: File | null;
  preview: string | null;
  kind: 'file' | 'image';
  onSelect: (file: File | undefined) => void;
  onClear: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const Icon = kind === 'image' ? ImageIcon : FileJson;

  return (
    <div className="space-y-1 text-xs text-fg-muted">
      <span>{title}</span>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          onSelect(e.dataTransfer.files?.[0]);
        }}
        onClick={() => inputRef.current?.click()}
        className={`group flex cursor-pointer items-center gap-2 rounded border border-dashed px-2.5 py-2 transition-all duration-200 ${
          drag
            ? 'border-primary bg-primary/5 shadow-sm'
            : file
              ? 'border-primary/40 bg-bg'
              : 'border-line bg-bg hover:border-primary/60 hover:bg-bg-secondary/40'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          className="hidden"
          onChange={(e) => {
            onSelect(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded bg-bg-secondary transition-colors">
          {preview ? (
            <img src={preview} alt="" className="h-full w-full object-contain" />
          ) : (
            <Icon className="h-4 w-4 text-fg-muted" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className={`truncate transition-colors ${file ? 'text-fg' : 'text-fg-muted'}`}>
            {file?.name ?? '未选择文件 可点击或拖拽'}
          </p>
          <p className="truncate text-[11px] text-fg-muted">{file ? formatSize(file.size) : hint}</p>
        </div>
        {file && (
          <button
            type="button"
            title="移除文件"
            onClick={(e) => {
              e.stopPropagation();
              onClear();
            }}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-fg-muted transition-all duration-150 hover:bg-bg-secondary hover:text-red-500 active:scale-90"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
        <span className="shrink-0 rounded bg-primary/10 px-2 py-1 text-[11px] text-primary transition-colors group-hover:bg-primary/20">
          选择
        </span>
      </div>
    </div>
  );
}

/** 表情格子：默认显示静态缩略图，悬停时播放动画（Lottie 懒加载，GIF 直接换图） */
function EmojiTile({
  item,
  editable,
  onToggle,
  onDelete,
}: {
  item: AdminItem;
  editable: boolean;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const [hover, setHover] = useState(false);
  const still = item.thumb ?? (item.kind === 'image' ? item.src : undefined);
  const animated = item.kind !== 'image' && Boolean(item.src);
  const picture = hover && item.src ? item.src : still;

  return (
    <div
      title={`${item.label} · :${item.name}:`}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className={`group relative flex h-11 w-11 items-center justify-center rounded border transition-all duration-200 hover:border-primary hover:shadow-sm ${
        item.enabled ? 'border-line/60 bg-bg-secondary/50' : 'border-dashed border-line opacity-40 hover:opacity-100'
      }`}
    >
      {hover && animated ? (
        <span
          className="rn-lottie-emoji"
          data-lottie={item.name}
          data-lottie-src={item.src}
          style={{ width: 32, height: 32 }}
        >
          <span className="rn-lottie-fallback">
            {still ? <img src={still} alt={item.label} className="h-full w-full object-contain" /> : item.char}
          </span>
        </span>
      ) : picture ? (
        <img src={picture} alt={item.label} loading="lazy" decoding="async" className="h-8 w-8 object-contain" />
      ) : (
        <span className="text-xl leading-none">{item.char || item.label.slice(0, 1)}</span>
      )}
      {editable && (
        <div className="absolute inset-0 hidden items-center justify-center gap-1 rounded bg-black/45 group-hover:flex">
          <button
            onClick={onToggle}
            title={item.enabled ? '停用' : '启用'}
            className="inline-flex h-5 w-5 items-center justify-center rounded bg-white/90 text-[10px] text-fg transition-transform active:scale-90"
          >
            {item.enabled ? '关' : '开'}
          </button>
          <button
            onClick={onDelete}
            title="删除"
            className="inline-flex h-5 w-5 items-center justify-center rounded bg-white/90 text-red-500 transition-transform active:scale-90"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function EmojiLibraryPage() {
  const [libraries, setLibraries] = useState<AdminLibrary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  // 新建库表单
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newLicense, setNewLicense] = useState('');
  const [newHomepage, setNewHomepage] = useState('');

  // 单张上传表单：按库分别保存
  const [uploadOpen, setUploadOpen] = useState<Record<string, boolean>>({});
  const [uploadName, setUploadName] = useState('');
  const [uploadLabel, setUploadLabel] = useState('');
  const [uploadChar, setUploadChar] = useState('');
  // 已选择的文件与本地预览地址（预览地址在组件卸载时统一释放）
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadThumb, setUploadThumb] = useState<File | null>(null);
  const [assetPreview, setAssetPreview] = useState<string | null>(null);
  const [thumbPreview, setThumbPreview] = useState<string | null>(null);
  const previewUrls = useRef<string[]>([]);

  useEffect(() => {
    const urls = previewUrls.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  /** 图片类文件生成临时预览地址，Lottie JSON 不预览 */
  const makePreview = useCallback((file: File | null): string | null => {
    if (!file || !file.type.startsWith('image/')) return null;
    const url = URL.createObjectURL(file);
    previewUrls.current.push(url);
    return url;
  }, []);
  const importZipRef = useRef<HTMLInputElement>(null);
  const importFilesRef = useRef<HTMLInputElement>(null);

  // 修改库信息（名称 / 版权 / 来源地址）
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editLicense, setEditLicense] = useState('');
  const [editHomepage, setEditHomepage] = useState('');

  // 防止同一个库被重复触发导入（双击 / 重复选择文件）
  const importingRef = useRef<Set<string>>(new Set());

  const [deleteLibrary, setDeleteLibrary] = useState<AdminLibrary | null>(null);
  const [deleteItem, setDeleteItem] = useState<{ slug: string; item: AdminItem } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api<{ libraries?: AdminLibrary[] }>('/api/console/emojis');
      setLibraries(Array.isArray(data?.libraries) ? data.libraries : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const totalCount = useMemo(
    () => libraries.reduce((sum, lib) => sum + lib.emojis.length, 0),
    [libraries]
  );

  async function run(key: string, fn: () => Promise<void>) {
    setPending(key);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    }
    setPending(null);
  }

  /** 返回是否保存成功（失败时错误已展示，编辑态保持打开） */
  async function patchLibrary(lib: AdminLibrary, patch: Record<string, unknown>): Promise<boolean> {
    let ok = true;
    await run(`lib:${lib.slug}`, async () => {
      try {
        await api(`/api/console/emojis/${lib.slug}`, { method: 'PATCH', body: JSON.stringify(patch) });
        await load();
      } catch (e) {
        ok = false;
        throw e;
      }
    });
    return ok;
  }

  function startEdit(lib: AdminLibrary) {
    setEditingSlug(lib.slug);
    setEditName(lib.name);
    setEditLicense(lib.license ?? '');
    setEditHomepage(lib.homepage ?? '');
    setError('');
  }

  async function saveEdit(lib: AdminLibrary) {
    if (!editName.trim()) {
      setError('库名称不能为空');
      return;
    }
    const ok = await patchLibrary(lib, {
      name: editName,
      license: editLicense,
      homepage: editHomepage,
    });
    if (ok) {
      setEditingSlug(null);
      setNotice('表情库信息已更新');
    }
  }

  async function move(index: number, dir: -1 | 1) {
    const next = [...libraries];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    await run('reorder', async () => {
      await api('/api/console/emojis/reorder', {
        method: 'POST',
        body: JSON.stringify({ slugs: next.map((lib) => lib.slug) }),
      });
      await load();
    });
  }

  async function createLibrary() {
    if (!newName.trim()) {
      setError('请填写库名称');
      return;
    }
    await run('create', async () => {
      await api('/api/console/emojis', {
        method: 'POST',
        body: JSON.stringify({ name: newName, license: newLicense, homepage: newHomepage }),
      });
      setNewName('');
      setNewLicense('');
      setNewHomepage('');
      setCreateOpen(false);
      setNotice('表情库已创建 可以开始上传表情');
      await load();
    });
  }

  async function confirmDeleteLibrary() {
    if (!deleteLibrary) return;
    setDeleting(true);
    try {
      await api(`/api/console/emojis/${deleteLibrary.slug}`, { method: 'DELETE' });
      setDeleteLibrary(null);
      setNotice('表情库已删除');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败');
    }
    setDeleting(false);
  }

  async function confirmDeleteItem() {
    if (!deleteItem?.item.id) return;
    setDeleting(true);
    try {
      await api(`/api/console/emojis/${deleteItem.slug}/items/${deleteItem.item.id}`, { method: 'DELETE' });
      setDeleteItem(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败');
    }
    setDeleting(false);
  }

  async function toggleItem(slug: string, item: AdminItem) {
    if (!item.id) return;
    await run(`item:${item.id}`, async () => {
      await api(`/api/console/emojis/${slug}/items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !item.enabled }),
      });
      await load();
    });
  }

  // 选择表情文件后自动用文件名填充短代码与中文名
  function pickAsset(file: File | undefined) {
    setUploadFile(file ?? null);
    setAssetPreview(makePreview(file ?? null));
    if (!file) return;
    const base = file.name.replace(/\.[^.]+$/, '');
    if (!uploadName) {
      const ascii = base.toLowerCase().replace(/[^a-z0-9_+-]+/g, '-').replace(/^-+|-+$/g, '');
      if (ascii) setUploadName(ascii);
    }
    if (!uploadLabel) setUploadLabel(base.slice(0, 30));
  }

  function pickThumb(file: File | undefined) {
    setUploadThumb(file ?? null);
    setThumbPreview(makePreview(file ?? null));
  }

  async function submitUpload(slug: string) {
    if (!uploadFile) {
      setError('请选择表情文件（Lottie JSON / GIF / WebP / PNG）');
      return;
    }
    const form = new FormData();
    form.append('file', uploadFile);
    form.append('name', uploadName.trim().toLowerCase());
    form.append('label', uploadLabel.trim());
    form.append('char', uploadChar.trim());
    if (uploadThumb) form.append('thumb', uploadThumb);

    await run(`upload:${slug}`, async () => {
      const res = await fetch(`/api/console/emojis/${slug}/items`, { method: 'POST', body: form });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '上传失败');
      setUploadName('');
      setUploadLabel('');
      setUploadChar('');
      pickAsset(undefined);
      pickThumb(undefined);
      setUploadOpen((prev) => ({ ...prev, [slug]: false }));
      setNotice('表情已添加');
      await load();
    });
  }

  async function handleZip(slug: string, file: File | undefined) {
    if (!file || importingRef.current.has(slug)) return;
    importingRef.current.add(slug);
    try {
      await run(`import:${slug}`, async () => {
        const form = new FormData();
        form.append('archive', file);
        const data = await sendForm(`/api/console/emojis/${slug}/import`, form);
        setNotice(formatImportMessage(data));
        await load();
      });
    } finally {
      importingRef.current.delete(slug);
      if (importZipRef.current) importZipRef.current.value = '';
    }
  }

  async function handleFiles(slug: string, files: FileList | null) {
    if (!files?.length || importingRef.current.has(slug)) return;
    importingRef.current.add(slug);
    try {
      await run(`import:${slug}`, async () => {
        const form = new FormData();
        for (const file of Array.from(files)) form.append('files', file);
        const data = await sendForm(`/api/console/emojis/${slug}/import`, form);
        setNotice(formatImportMessage(data));
        await load();
      });
    } finally {
      importingRef.current.delete(slug);
      if (importFilesRef.current) importFilesRef.current.value = '';
    }
  }

  return (
    <div className="space-y-4">
      {/* 顶部说明与操作 */}
      <div className="anim-fade-in-down flex flex-wrap items-center gap-3 rounded-lg border border-line bg-bg px-4 py-3">
        <div className="flex items-center gap-2 text-sm">
          <Smile className="h-4 w-4 text-primary" />
          <span className="font-medium">表情库</span>
          <span className="text-xs text-fg-muted">
            {libraries.length} 个库 · {totalCount} 个表情 · 关闭的库不会出现在评论表情面板
          </span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => setCreateOpen((v) => !v)} className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5">
            <FolderPlus className="h-4 w-4" />
            新建表情库
          </button>
          <button onClick={load} title="刷新" className={BTN}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="anim-fade-in rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-600">{error}</div>
      )}
      {notice && (
        <div className="anim-fade-in rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm text-blue-600">{notice}</div>
      )}

      {/* 新建库表单 */}
      {createOpen && (
        <div className="anim-fade-in-up space-y-3 rounded-lg border border-line bg-bg p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs text-fg-muted">
              <span>库名称</span>
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="例如 我的表情" className={INPUT} />
            </label>
            <label className="space-y-1 text-xs text-fg-muted">
              <span>版权说明</span>
              <input value={newLicense} onChange={(e) => setNewLicense(e.target.value)} placeholder="可留空" className={INPUT} />
            </label>
            <label className="space-y-1 text-xs text-fg-muted">
              <span>来源地址</span>
              <input value={newHomepage} onChange={(e) => setNewHomepage(e.target.value)} placeholder="可留空" className={INPUT} />
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={createLibrary} disabled={pending === 'create'} className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5">
              {pending === 'create' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              创建
            </button>
            <button onClick={() => setCreateOpen(false)} className={BTN}>
              取消
            </button>
            <span className="text-[11px] text-fg-muted">库标识会按名称自动生成，创建后可上传 Lottie 动画</span>
          </div>
        </div>
      )}

      {loading && libraries.length === 0 ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-16 w-full" />
          ))}
        </div>
      ) : (
        <div className="stagger space-y-3">
          {libraries.map((lib, index) => {
            const open = Boolean(expanded[lib.slug]);
            const busy = pending?.endsWith(`:${lib.slug}`) || pending === 'reorder';
            return (
              <div
                key={lib.slug}
                className="overflow-hidden rounded-lg border border-line bg-bg transition-all duration-300 hover:shadow-sm"
              >
                {/* 库头部 */}
                <div className="flex flex-wrap items-center gap-2 px-4 py-3">
                  <button
                    type="button"
                    onClick={() => setExpanded((prev) => ({ ...prev, [lib.slug]: !prev[lib.slug] }))}
                    className="flex min-w-0 items-center gap-2 text-left transition-colors duration-200 hover:text-primary"
                  >
                    <ChevronDown className={`h-4 w-4 shrink-0 transition-transform duration-300 ${open ? '' : '-rotate-90'}`} />
                    <span className="truncate text-sm font-medium">{lib.name}</span>
                    <span className="shrink-0 rounded bg-bg-secondary px-1.5 py-0.5 text-[11px] text-fg-muted">
                      {lib.source === 'builtin' ? '内置' : '自建'}
                    </span>
                    <span className="shrink-0 text-xs text-fg-muted">{lib.emojis.length} 个</span>
                    <span className="shrink-0 font-mono text-[11px] text-fg-muted/70">{lib.slug}</span>
                  </button>

                  <div className="ml-auto flex items-center gap-1.5">
                    <button
                      onClick={() => move(index, -1)}
                      disabled={index === 0 || busy}
                      title="上移"
                      className={BTN}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => move(index, 1)}
                      disabled={index === libraries.length - 1 || busy}
                      title="下移"
                      className={BTN}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => startEdit(lib)}
                      disabled={busy}
                      title="修改库信息"
                      className={BTN}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <Toggle
                      on={lib.enabled}
                      title={lib.enabled ? '已启用 点击关闭' : '已关闭 点击启用'}
                      onClick={() => patchLibrary(lib, { enabled: !lib.enabled })}
                    />
                    <button
                      onClick={() => setDeleteLibrary(lib)}
                      title="删除表情库"
                      className={`${BTN} border-red-200 text-red-500 hover:border-red-300 hover:bg-red-50 hover:text-red-600`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* 修改库信息 */}
                {editingSlug === lib.slug && (
                  <div className="anim-fade-in-up space-y-2 border-t border-line bg-bg-secondary/40 px-4 py-3">
                    <div className="grid gap-2 sm:grid-cols-3">
                      <label className="space-y-1 text-xs text-fg-muted">
                        <span>库名称</span>
                        <input
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className={INPUT}
                          maxLength={40}
                          autoFocus
                        />
                      </label>
                      <label className="space-y-1 text-xs text-fg-muted">
                        <span>版权说明</span>
                        <input
                          value={editLicense}
                          onChange={(e) => setEditLicense(e.target.value)}
                          placeholder="可留空"
                          className={INPUT}
                        />
                      </label>
                      <label className="space-y-1 text-xs text-fg-muted">
                        <span>来源地址</span>
                        <input
                          value={editHomepage}
                          onChange={(e) => setEditHomepage(e.target.value)}
                          placeholder="可留空"
                          className={INPUT}
                        />
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => saveEdit(lib)}
                        disabled={pending === `lib:${lib.slug}`}
                        className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5"
                      >
                        {pending === `lib:${lib.slug}` ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Pencil className="h-4 w-4" />
                        )}
                        保存
                      </button>
                      <button onClick={() => setEditingSlug(null)} className={BTN}>
                        取消
                      </button>
                      <span className="text-[11px] text-fg-muted">库标识不会改变 只更新显示名称与说明</span>
                    </div>
                  </div>
                )}

                {/* 库内容 */}
                <div
                  className={`overflow-hidden border-t border-line transition-[max-height,opacity] duration-300 ease-smooth ${
                    open ? 'max-h-[1400px] opacity-100' : 'max-h-0 border-transparent opacity-0'
                  }`}
                >
                  <div className="space-y-3 p-4">
                    {/* 表情缩略图网格 */}
                    {lib.emojis.length === 0 ? (
                      <div className="flex flex-col items-center rounded-lg border border-dashed border-line py-10 text-xs text-fg-muted">
                        <PackageOpen className="mb-2 h-7 w-7 text-slate-300" strokeWidth={1.5} />
                        还没有表情 可以用下面的表单上传或批量导入
                      </div>
                    ) : (
                      <LottieEmojiScope>
                        <div className="grid max-h-72 grid-cols-6 justify-items-center gap-1.5 overflow-y-auto p-1.5 pr-2 sm:grid-cols-8 md:grid-cols-10">
                          {lib.emojis.map((item) => (
                            <EmojiTile
                              key={item.id ?? item.name}
                              item={item}
                              editable={lib.source === 'custom' && Boolean(item.id)}
                              onToggle={() => toggleItem(lib.slug, item)}
                              onDelete={() => setDeleteItem({ slug: lib.slug, item })}
                            />
                          ))}
                        </div>
                      </LottieEmojiScope>
                    )}

                    {lib.source === 'builtin' ? (
                      <p className="text-[11px] text-fg-muted">
                        内置库内容随程序发布 单张表情不可增删 但可以关闭或删除整个库 也可以调整顺序
                      </p>
                    ) : (
                      <>
                        {/* 单张上传 */}
                        <div className="rounded-lg border border-dashed border-line p-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              onClick={() => setUploadOpen((prev) => ({ [lib.slug]: !prev[lib.slug] }))}
                              className={BTN}
                            >
                              <Upload className="h-3.5 w-3.5" />
                              上传单张表情
                            </button>
                            <button onClick={() => importZipRef.current?.click()} className={BTN} disabled={pending === `import:${lib.slug}`}>
                              <PackageOpen className="h-3.5 w-3.5" />
                              导入 zip 表情包
                            </button>
                            <button onClick={() => importFilesRef.current?.click()} className={BTN} disabled={pending === `import:${lib.slug}`}>
                              <ImageIcon className="h-3.5 w-3.5" />
                              选择多个文件
                            </button>
                            {pending === `import:${lib.slug}` && (
                              <span className="inline-flex items-center gap-1 text-xs text-fg-muted">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" /> 正在导入…
                              </span>
                            )}
                            <span className="text-[11px] text-fg-muted">
                              zip 内可放 .json / .gif / .webp / .png 表情与同名 PNG 缩略图 纯 PNG 包也能直接导入
                              支持 manifest.json 指定短代码与中文名
                            </span>
                          </div>

                          <input
                            ref={importZipRef}
                            type="file"
                            accept=".zip,application/zip"
                            className="hidden"
                            onChange={(e) => handleZip(lib.slug, e.target.files?.[0])}
                          />
                          <input
                            ref={importFilesRef}
                            type="file"
                            multiple
                            accept=".json,.gif,.webp,image/png,image/webp,image/jpeg,image/gif"
                            className="hidden"
                            onChange={(e) => handleFiles(lib.slug, e.target.files)}
                          />

                          {uploadOpen[lib.slug] && (
                            <div className="anim-fade-in-up mt-3 grid gap-2 sm:grid-cols-2">
                              <label className="space-y-1 text-xs text-fg-muted">
                                <span>短代码（评论中显示为 :代码:）</span>
                                <input value={uploadName} onChange={(e) => setUploadName(e.target.value)} placeholder="cat" className={INPUT} />
                              </label>
                              <label className="space-y-1 text-xs text-fg-muted">
                                <span>中文名称</span>
                                <input value={uploadLabel} onChange={(e) => setUploadLabel(e.target.value)} placeholder="猫咪" className={INPUT} />
                              </label>
                              <label className="space-y-1 text-xs text-fg-muted">
                                <span>降级文字（可选）</span>
                                <input value={uploadChar} onChange={(e) => setUploadChar(e.target.value)} placeholder="动画加载失败时显示" className={INPUT} />
                              </label>
                              <FilePick
                                title="表情文件"
                                hint="Lottie JSON / GIF / WebP / PNG · 不超过 4MB"
                                accept=".json,.gif,.webp,.png,.jpg,.jpeg,application/json,image/*"
                                file={uploadFile}
                                preview={assetPreview}
                                kind="file"
                                onSelect={pickAsset}
                                onClear={() => pickAsset(undefined)}
                              />
                              <FilePick
                                title="缩略图（可选）"
                                hint="PNG / WebP / JPG · 不填则直接用表情图"
                                accept="image/png,image/webp,image/jpeg,image/gif"
                                file={uploadThumb}
                                preview={thumbPreview}
                                kind="image"
                                onSelect={pickThumb}
                                onClear={() => pickThumb(undefined)}
                              />
                              <div className="flex items-end gap-2">
                                <button
                                  onClick={() => submitUpload(lib.slug)}
                                  disabled={pending === `upload:${lib.slug}`}
                                  className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5"
                                >
                                  {pending === `upload:${lib.slug}` ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Upload className="h-4 w-4" />
                                  )}
                                  保存表情
                                </button>
                                <button
                                  onClick={() => setUploadOpen((prev) => ({ ...prev, [lib.slug]: false }))}
                                  className={BTN}
                                >
                                  收起
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={!!deleteLibrary}
        title="删除表情库"
        message={
          deleteLibrary
            ? deleteLibrary.source === 'builtin'
              ? `确定删除内置库「${deleteLibrary.name}」吗 删除后评论表情面板不再提供该库 内置素材文件仍保留在程序中`
              : `确定删除「${deleteLibrary.name}」吗 库内 ${deleteLibrary.emojis.length} 个表情与落盘文件会一并删除`
            : ''
        }
        confirmText="删除"
        loading={deleting}
        onConfirm={confirmDeleteLibrary}
        onCancel={() => setDeleteLibrary(null)}
      />

      <ConfirmDialog
        open={!!deleteItem}
        title="删除表情"
        message={deleteItem ? `确定删除「${deleteItem.item.label} · :${deleteItem.item.name}:」吗` : ''}
        confirmText="删除"
        loading={deleting}
        onConfirm={confirmDeleteItem}
        onCancel={() => setDeleteItem(null)}
      />
    </div>
  );
}

function formatImportMessage(data: { imported?: number; skipped?: { name: string; reason: string }[] }): string {
  const imported = data.imported ?? 0;
  const skipped = data.skipped ?? [];
  if (skipped.length === 0) return `已导入 ${imported} 个表情`;
  const detail = skipped
    .slice(0, 3)
    .map((item) => `${item.name}（${item.reason}）`)
    .join('、');
  return `已导入 ${imported} 个 跳过 ${skipped.length} 个：${detail}${skipped.length > 3 ? ' 等' : ''}`;
}
