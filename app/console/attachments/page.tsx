// app/console/attachments/page.tsx — 附件库：全部 / 回收站 / 上传 / 筛选 / 批量操作 / 预览 / 私有附件
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Database,
  FileQuestion,
  Image as ImageIcon,
  Link2,
  Loader2,
  Lock,
  LockOpen,
  Plus,
  Search,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import ConfirmDialog from '@/components/admin/ConfirmDialog';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import CopyButton from '@/components/markdown/CopyButton';
import { api, formatDate } from '@/components/admin/utils';
import { uploadFile } from '@/lib/upload/client';

interface AttachmentItem {
  id: string;
  name: string;
  url: string;
  mimeType: string | null;
  size: number;
  storage: string;
  scene?: string;
  visibility?: string;
  width?: number | null;
  height?: number | null;
  createdAt: string;
  deletedAt?: string | null;
  uploader?: { displayName: string; username: string } | null;
}

type AttachmentView = 'active' | 'trashed';
/** 删除弹窗类型：trash = 移入回收站，purge = 回收站里彻底删除 */
type ConfirmMode = 'trash' | 'purge';

/** 文件大类筛选项 */
const KIND_TABS = [
  { key: '', label: '全部' },
  { key: 'image', label: '图片' },
  { key: 'video', label: '视频' },
  { key: 'audio', label: '音频' },
  { key: 'document', label: '文档' },
  { key: 'archive', label: '压缩包' },
] as const;

function formatSize(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function isImage(mime: string | null): boolean {
  return !!mime && mime.startsWith('image/');
}

export default function AttachmentsPage() {
  return (
    <ToastProvider>
      <AttachmentsPageInner />
    </ToastProvider>
  );
}

function AttachmentsPageInner() {
  const toast = useToast();
  const [list, setList] = useState<AttachmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [keyword, setKeyword] = useState('');
  const [view, setView] = useState<AttachmentView>('active');
  const [kind, setKind] = useState<string>('');
  const [storage, setStorage] = useState<string>('');
  // 使用中筛选：空 / used / unused（按当页做引用检查）
  const [usageFilter, setUsageFilter] = useState<'' | 'used' | 'unused'>('');
  const [counts, setCounts] = useState({ active: 0, trashed: 0 });
  const [inUse, setInUse] = useState<string[]>([]);
  const [usage, setUsage] = useState({ usedBytes: 0, quotaMb: 0 });
  const [storages, setStorages] = useState<{ storage: string; count: number }[]>([]);
  const [error, setError] = useState('');
  const [confirmTarget, setConfirmTarget] = useState<AttachmentItem | null>(null);
  const [confirmMode, setConfirmMode] = useState<ConfirmMode>('trash');
  const [references, setReferences] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  // 刷新计数：上传 / 删除 / 恢复后页码不变时也能重新拉取列表
  const [tick, setTick] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadDone, setUploadDone] = useState(0);
  const [uploadTotal, setUploadTotal] = useState(0);
  const [uploadPercent, setUploadPercent] = useState(0);
  const uploadRef = useRef<HTMLInputElement>(null);
  // 多选批量操作
  const [selected, setSelected] = useState<string[]>([]);
  const [batchConfirm, setBatchConfirm] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [pluginTabs, setPluginTabs] = useState<{ pluginSlug: string; key: string; label: string; html: string }[]>([]);
  const [pluginTab, setPluginTab] = useState('');
  const [pluginOps, setPluginOps] = useState<{ label: string; hrefTemplate: string }[]>([]);
  // 设为私密时被引用拦截：确认后可强制
  const [privateConflict, setPrivateConflict] = useState<{
    item: AttachmentItem;
    references: string[];
  } | null>(null);
  const [privateBusy, setPrivateBusy] = useState(false);
  // 页内新建存储策略：只列已注册后端（local + 插件提供者），权限由服务端校验
  const [policyFormOpen, setPolicyFormOpen] = useState(false);
  const [policyProviders, setPolicyProviders] = useState<{ value: string; label: string }[]>([
    { value: 'local', label: '本地存储' },
  ]);
  const [policyForm, setPolicyForm] = useState({ provider: 'local', displayName: '', maxSize: '' });
  const [policyBusy, setPolicyBusy] = useState(false);

  const inUseSet = useMemo(() => new Set(inUse), [inUse]);

  const load = useCallback(
    async (
      targetPage: number,
      search: string,
      targetView: AttachmentView,
      targetKind: string,
      targetStorage: string,
      targetUsage: string
    ) => {
      setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          size: '24',
          status: targetView,
        });
        if (search) params.set('q', search);
        if (targetKind) params.set('kind', targetKind);
        if (targetStorage) params.set('storage', targetStorage);
        if (targetUsage) params.set('usage', targetUsage);
        const data = await api<{
          list: AttachmentItem[];
          total: number;
          pages: number;
          tabs?: { pluginSlug: string; key: string; label: string; html: string }[];
          operations?: { label: string; hrefTemplate: string }[];
          counts?: { active: number; trashed: number };
          inUse?: string[];
          storageUsage?: { usedBytes: number; quotaMb: number };
          storages?: { storage: string; count: number }[];
        }>(`/api/console/attachments?${params.toString()}`);
        setList(data.list ?? []);
        setTotal(data.total ?? 0);
        setPages(data.pages || 1);
        setCounts({
          active: data.counts?.active ?? 0,
          trashed: data.counts?.trashed ?? 0,
        });
        setInUse(Array.isArray(data.inUse) ? data.inUse : []);
        setUsage(data.storageUsage ?? { usedBytes: 0, quotaMb: 0 });
        setStorages(Array.isArray(data.storages) ? data.storages : []);
        setPluginTabs(Array.isArray(data.tabs) ? data.tabs : []);
        setPluginOps(Array.isArray(data.operations) ? data.operations : []);
      } catch (e) {
        setError(e instanceof Error ? e.message : '加载附件失败');
      }
      setLoading(false);
    },
    []
  );

  useEffect(() => {
    void load(page, keyword, view, kind, storage, usageFilter);
  }, [load, page, keyword, view, kind, storage, usageFilter, tick]);

  // 换页 / 换筛选时清空选择，避免误删到看不见的文件
  useEffect(() => {
    setSelected([]);
  }, [page, view, kind, storage, keyword]);

  /** 切换视图：回到第一页并清掉插件 Tab 选中态 */
  function switchView(next: AttachmentView) {
    if (next === view) return;
    setView(next);
    setPage(1);
    setPluginTab('');
  }

  /** 多选上传：逐个走统一上传接口，进度按当前文件的百分比展示 */
  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0 || uploading) return;
    setUploading(true);
    setError('');
    setUploadTotal(files.length);
    setUploadDone(0);
    setUploadPercent(0);
    let ok = 0;
    let failed = 0;
    let firstError = '';
    for (const file of files) {
      try {
        await uploadFile(file, { onProgress: setUploadPercent });
        ok += 1;
      } catch (err) {
        failed += 1;
        if (!firstError) firstError = err instanceof Error ? err.message : '上传失败';
      }
      setUploadDone((n) => n + 1);
      setUploadPercent(0);
    }
    setUploading(false);
    if (uploadRef.current) uploadRef.current.value = '';
    if (failed === 0) {
      toast(`已上传 ${ok} 个附件`, 'success');
    } else if (ok === 0) {
      toast(firstError || '上传失败 请重试', 'error');
    } else {
      toast(`成功 ${ok} 个 失败 ${failed} 个 ${firstError}`, 'error');
    }
    // 上传完成后回到「全部」第一页，保证新附件立即可见
    setView('active');
    setKind('');
    setPage(1);
    setPluginTab('');
    setTick((n) => n + 1);
  }

  /** 恢复回收站附件 */
  async function handleRestore(item: AttachmentItem) {
    if (restoringId) return;
    setRestoringId(item.id);
    setError('');
    try {
      await api('/api/console/attachments/restore', {
        method: 'POST',
        body: JSON.stringify({ id: item.id }),
      });
      toast('已恢复到附件库', 'success');
      if (list.length === 1 && page > 1) setPage((p) => p - 1);
      else setTick((n) => n + 1);
    } catch (e) {
      toast(e instanceof Error ? e.message : '恢复失败', 'error');
    }
    setRestoringId(null);
  }

  async function handleDelete() {
    if (!confirmTarget) return;
    setDeleting(true);
    setError('');
    try {
      // 彻底删除（回收站清理 / 已确认引用后强制删除）都带 permanent + force
      const permanent = confirmMode === 'purge' || references.length > 0;
      const query = new URLSearchParams({ id: confirmTarget.id });
      if (permanent) {
        query.set('permanent', '1');
        query.set('force', '1');
      }
      const res = await fetch(`/api/console/attachments?${query.toString()}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as
          | { error?: string; references?: { label?: string }[] }
          | null;
        if (
          !permanent &&
          res.status === 409 &&
          Array.isArray(data?.references) &&
          data.references.length > 0
        ) {
          // 一致性检查命中：先展示引用清单，由用户决定是否强制删除
          setReferences(data.references.map((r) => r.label || '未知引用'));
          return;
        }
        throw new Error(data?.error || `删除失败 (${res.status})`);
      }
      setConfirmTarget(null);
      setReferences([]);
      toast(permanent ? '附件已彻底删除' : '已移入回收站', 'success');
      // 删除后若当前页已空则回退一页
      if (list.length === 1 && page > 1) setPage((p) => p - 1);
      else setTick((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败');
    } finally {
      setDeleting(false);
    }
  }

  /** 批量删除：逐条处理，失败条目单独提示 */
  async function handleBatchDelete() {
    if (selected.length === 0 || batchBusy) return;
    setBatchBusy(true);
    setError('');
    try {
      const query = new URLSearchParams({ ids: selected.join(',') });
      if (view === 'trashed') {
        query.set('permanent', '1');
        query.set('force', '1');
      }
      const res = await fetch(`/api/console/attachments?${query.toString()}`, { method: 'DELETE' });
      const data = (await res.json().catch(() => null)) as
        | { deleted?: number; failed?: number; results?: { error?: string }[] }
        | null;
      if (!res.ok) throw new Error(data?.results?.[0]?.error || `批量删除失败 (${res.status})`);
      const failed = data?.failed ?? 0;
      const deleted = data?.deleted ?? 0;
      toast(
        failed === 0 ? `已处理 ${deleted} 个附件` : `成功 ${deleted} 个 失败 ${failed} 个`,
        failed === 0 ? 'success' : 'error'
      );
      setSelected([]);
      setBatchConfirm(false);
      setTick((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : '批量删除失败');
    } finally {
      setBatchBusy(false);
    }
  }

  /** 切换可见性：私有附件需要签名地址访问；仍被引用时先拦下来让用户确认 */
  async function handleToggleVisibility(item: AttachmentItem, force = false) {
    const next = item.visibility === 'private' ? 'public' : 'private';
    try {
      const res = await fetch('/api/console/attachments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, visibility: next, force }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as
          | { error?: string; references?: { label?: string }[] }
          | null;
        // 409：仍被内容引用，展示引用清单由用户决定是否强制
        if (next === 'private' && res.status === 409) {
          setPrivateConflict({
            item,
            references: (data?.references ?? []).map((r) => r.label || '未知引用'),
          });
          return;
        }
        throw new Error(data?.error || `修改失败 (${res.status})`);
      }
      toast(next === 'private' ? '已设为私有 需使用签名地址访问' : '已设为公开', 'success');
      setTick((n) => n + 1);
    } catch (e) {
      toast(e instanceof Error ? e.message : '修改可见性失败', 'error');
    }
  }

  /** 确认强制设为私密 */
  async function handleForcePrivate() {
    if (!privateConflict || privateBusy) return;
    setPrivateBusy(true);
    await handleToggleVisibility(privateConflict.item, true);
    setPrivateBusy(false);
    setPrivateConflict(null);
  }

  /** 批量恢复：回收站里的附件一次恢复 */
  async function handleBatchRestore() {
    if (selected.length === 0 || batchBusy) return;
    setBatchBusy(true);
    setError('');
    try {
      const res = await fetch('/api/console/attachments/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selected }),
      });
      const data = (await res.json().catch(() => null)) as
        | { restored?: number; failed?: number; results?: { error?: string }[] }
        | null;
      if (!res.ok) throw new Error(data?.results?.[0]?.error || `恢复失败 (${res.status})`);
      const failed = data?.failed ?? 0;
      toast(
        failed === 0
          ? `已恢复 ${data?.restored ?? 0} 个附件`
          : `恢复 ${data?.restored ?? 0} 个 失败 ${failed} 个（文件可能已丢失）`,
        failed === 0 ? 'success' : 'error'
      );
      setSelected([]);
      setTick((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : '批量恢复失败');
    } finally {
      setBatchBusy(false);
    }
  }

  /** 批量设为私密：被引用的会被跳过并提示 */
  async function handleBatchPrivate() {
    if (selected.length === 0 || batchBusy) return;
    setBatchBusy(true);
    setError('');
    try {
      const res = await fetch('/api/console/attachments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selected, visibility: 'private' }),
      });
      const data = (await res.json().catch(() => null)) as
        | { updated?: number; skipped?: number }
        | null;
      if (!res.ok) throw new Error('批量设为私密失败');
      const skipped = data?.skipped ?? 0;
      toast(
        skipped === 0
          ? `已设为私有 ${data?.updated ?? 0} 个附件`
          : `已设为私有 ${data?.updated ?? 0} 个 跳过 ${skipped} 个（仍被引用）`,
        skipped === 0 ? 'success' : 'error'
      );
      setSelected([]);
      setTick((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : '批量设为私密失败');
    } finally {
      setBatchBusy(false);
    }
  }

  /** 展开 / 收起新建策略表单：展开时拉一次已注册后端 */
  async function togglePolicyForm() {
    if (policyFormOpen) {
      setPolicyFormOpen(false);
      return;
    }
    try {
      const data = await api<{ providers?: { name: string; pluginSlug: string }[] }>(
        '/api/console/storage-policies'
      );
      const extra = (data.providers ?? []).map((item) => ({
        value: item.name,
        label: `${item.name}（${item.pluginSlug}）`,
      }));
      setPolicyProviders([{ value: 'local', label: '本地存储' }, ...extra]);
      setPolicyFormOpen(true);
    } catch (e) {
      toast(e instanceof Error ? e.message : '没有管理存储策略的权限', 'error');
    }
  }

  /** 新建存储策略：创建后立即参与上传尝试顺序 */
  async function handleCreatePolicy() {
    if (policyBusy) return;
    setPolicyBusy(true);
    try {
      const mb = Number(policyForm.maxSize) || 0;
      await api('/api/console/storage-policies', {
        method: 'POST',
        body: JSON.stringify({
          provider: policyForm.provider,
          displayName: policyForm.displayName.trim() || undefined,
          maxSize: mb > 0 ? Math.round(mb * 1024 * 1024) : 0,
        }),
      });
      toast('存储策略已创建 可在系统设置 附件 里调整优先级', 'success');
      setPolicyFormOpen(false);
      setPolicyForm({ provider: 'local', displayName: '', maxSize: '' });
      setTick((n) => n + 1);
    } catch (e) {
      toast(e instanceof Error ? e.message : '新建存储策略失败', 'error');
    } finally {
      setPolicyBusy(false);
    }
  }

  /** 复制私有附件的临时签名地址 */
  async function handleCopySigned(item: AttachmentItem) {
    try {
      const data = await api<{ url: string }>(
        `/api/console/attachments/sign?url=${encodeURIComponent(item.url)}`
      );
      await navigator.clipboard.writeText(data.url);
      toast('签名地址已复制 有效期 1 小时', 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : '签发失败', 'error');
    }
  }

  function toggleSelect(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }

  const allSelected = list.length > 0 && selected.length === list.length;

  const confirmMessage = !confirmTarget
    ? ''
    : confirmMode === 'purge'
      ? `确定彻底删除「${confirmTarget.name}」吗 文件将从存储中移除 且无法恢复`
      : references.length > 0
        ? `以下内容仍在使用该附件：${references.join('、')}。强制删除后这些位置会显示失效图片，确定继续吗？`
        : `确定将「${confirmTarget.name}」移入回收站吗 文件会保留 可在回收站中恢复`;

  const usagePercent =
    usage.quotaMb > 0 ? Math.min(100, Math.round((usage.usedBytes / (usage.quotaMb * 1024 * 1024)) * 100)) : 0;

  return (
    <div className="space-y-5">
      {/* 标题 / 搜索 / 上传 */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold">附件库</h1>
          <p className="mt-1 text-sm text-fg-muted">
            {view === 'active'
              ? `共 ${total} 个附件 · 已用 ${formatSize(usage.usedBytes)}${
                  usage.quotaMb > 0 ? ` / 配额 ${usage.quotaMb}MB` : ''
                }`
              : `回收站 ${total} 个附件 文件仍保留 可随时恢复或彻底删除`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setKeyword(q.trim());
            }}
            className="flex items-center gap-2"
          >
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="搜索文件名 / URL"
                className="w-56 rounded border border-line bg-bg py-2 pl-8 pr-3 text-sm outline-none transition-all duration-200 placeholder:text-fg-muted/60 focus:border-primary focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <button type="submit" className="liquid-btn liquid-btn-sm">
              搜索
            </button>
          </form>
          <button
            type="button"
            onClick={() => void togglePolicyForm()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded border border-line px-3 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
          >
            <Database className="h-4 w-4" />
            新建策略
          </button>
          <button
            type="button"
            onClick={() => uploadRef.current?.click()}
            disabled={uploading}
            className="inline-flex shrink-0 items-center gap-1.5 rounded border border-line px-3 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {uploading ? `上传中 ${uploadDone}/${uploadTotal} · ${uploadPercent}%` : '上传附件'}
            <input
              ref={uploadRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleUpload}
            />
          </button>
        </div>
      </div>

      {/* 页内新建存储策略 */}
      {policyFormOpen && (
        <div className="anim-fade-in space-y-2 rounded-lg border border-primary/40 bg-primary/5 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={policyForm.provider}
              onChange={(e) => setPolicyForm((form) => ({ ...form, provider: e.target.value }))}
              aria-label="存储后端"
              className="rounded border border-line bg-bg px-2.5 py-1.5 text-xs outline-none transition-colors focus:border-primary"
            >
              {policyProviders.map((provider) => (
                <option key={provider.value} value={provider.value}>
                  {provider.label}
                </option>
              ))}
            </select>
            <input
              value={policyForm.displayName}
              onChange={(e) => setPolicyForm((form) => ({ ...form, displayName: e.target.value }))}
              placeholder="显示名称 可留空"
              className="w-40 rounded border border-line bg-bg px-2.5 py-1.5 text-xs outline-none transition-colors focus:border-primary"
            />
            <input
              value={policyForm.maxSize}
              onChange={(e) => setPolicyForm((form) => ({ ...form, maxSize: e.target.value }))}
              placeholder="单文件上限 MB 0 不限"
              type="number"
              min={0}
              className="w-40 rounded border border-line bg-bg px-2.5 py-1.5 text-xs outline-none transition-colors focus:border-primary"
            />
            <button
              type="button"
              onClick={() => void handleCreatePolicy()}
              disabled={policyBusy}
              className="inline-flex items-center gap-1 rounded bg-primary px-3 py-1.5 text-xs text-white transition-all duration-200 hover:opacity-90 active:scale-95 disabled:opacity-60"
            >
              {policyBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              保存
            </button>
            <button
              type="button"
              onClick={() => setPolicyFormOpen(false)}
              className="rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              取消
            </button>
          </div>
          <p className="text-xs leading-relaxed text-fg-muted">
            只有已注册的后端可以建策略：本地存储和已安装插件提供的后端；同一后端可建多条 上传时按优先级依次尝试
          </p>
        </div>
      )}

      {/* 配额进度：只有设置了上限才展示 */}
      {usage.quotaMb > 0 && (
        <div className="rounded-lg border border-line bg-bg px-4 py-2.5">
          <div className="flex items-center justify-between text-xs text-fg-muted">
            <span>存储配额</span>
            <span>
              {formatSize(usage.usedBytes)} / {usage.quotaMb}MB
            </span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-bg-secondary">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                usagePercent >= 90 ? 'bg-red-500' : 'bg-primary'
              }`}
              style={{ width: `${usagePercent}%` }}
            />
          </div>
        </div>
      )}

      {/* 视图切换：全部 / 回收站 */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-bg p-1">
          <button
            type="button"
            onClick={() => switchView('active')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm transition-all duration-200 active:scale-95 ${
              view === 'active' ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            全部
            <span className="text-[11px] opacity-70">{counts.active}</span>
          </button>
          <button
            type="button"
            onClick={() => switchView('trashed')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm transition-all duration-200 active:scale-95 ${
              view === 'trashed' ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary'
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            回收站
            <span className="text-[11px] opacity-70">{counts.trashed}</span>
          </button>
        </div>

        {/* 分类筛选 */}
        <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-line bg-bg p-1">
          {KIND_TABS.map((tab) => (
            <button
              key={tab.key || 'all'}
              type="button"
              onClick={() => {
                setKind(tab.key);
                setPage(1);
              }}
              className={`rounded px-2.5 py-1.5 text-xs transition-all duration-200 active:scale-95 ${
                kind === tab.key ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* 使用中筛选：按当页候选做引用检查，total 为近似值 */}
        <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-bg p-1">
          {(
            [
              { key: '', label: '全部状态' },
              { key: 'used', label: '使用中' },
              { key: 'unused', label: '未使用' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key || 'any'}
              type="button"
              onClick={() => {
                setUsageFilter(tab.key);
                setPage(1);
              }}
              className={`rounded px-2.5 py-1.5 text-xs transition-all duration-200 active:scale-95 ${
                usageFilter === tab.key ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* 存储后端筛选：只列实际出现过的后端 */}
        {storages.length > 1 && (
          <select
            value={storage}
            onChange={(e) => {
              setStorage(e.target.value);
              setPage(1);
            }}
            className="rounded border border-line bg-bg px-2.5 py-1.5 text-xs outline-none transition-all duration-200 focus:border-primary"
          >
            <option value="">全部存储</option>
            {storages.map((item) => (
              <option key={item.storage} value={item.storage}>
                {item.storage === 'local' ? '本地存储' : item.storage}（{item.count}）
              </option>
            ))}
          </select>
        )}
      </div>

      {error && (
        <div className="anim-fade-in rounded border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-600">
          {error}
        </div>
      )}

      {/* 批量操作条 */}
      {selected.length > 0 && (
        <div className="anim-fade-in flex flex-wrap items-center gap-3 rounded-lg border border-primary/40 bg-primary/5 px-4 py-2.5 text-sm">
          <span className="text-fg-muted">已选 {selected.length} 项</span>
          <button
            type="button"
            onClick={() => setSelected(allSelected ? [] : list.map((item) => item.id))}
            className="text-xs text-primary transition-colors hover:underline"
          >
            {allSelected ? '取消全选' : '全选本页'}
          </button>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelected([])}
              className="rounded border border-line px-2.5 py-1 text-xs transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              取消
            </button>
            {view === 'trashed' && (
              <button
                type="button"
                onClick={() => void handleBatchRestore()}
                disabled={batchBusy}
                className="inline-flex items-center gap-1 rounded border border-primary px-2.5 py-1 text-xs text-primary transition-all duration-200 hover:bg-primary/10 active:scale-95 disabled:opacity-60"
              >
                {batchBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Undo2 className="h-3 w-3" />}
                批量恢复
              </button>
            )}
            {view === 'active' && (
              <button
                type="button"
                onClick={() => void handleBatchPrivate()}
                disabled={batchBusy}
                className="inline-flex items-center gap-1 rounded border border-line px-2.5 py-1 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-60"
              >
                {batchBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Lock className="h-3 w-3" />}
                设为私密
              </button>
            )}
            <button
              type="button"
              onClick={() => setBatchConfirm(true)}
              disabled={batchBusy}
              className="inline-flex items-center gap-1 rounded bg-red-500 px-2.5 py-1 text-xs text-white transition-all duration-200 hover:bg-red-600 active:scale-95 disabled:opacity-60"
            >
              {batchBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
              {view === 'trashed' ? '彻底删除' : '批量删除'}
            </button>
          </div>
        </div>
      )}

      {/* 附件选择器扩展 Tab（attachmentSelectorTab） */}
      {pluginTabs.length > 0 && (
        <div className="rounded-lg border border-line bg-bg p-4 anim-fade-in">
          <div className="mb-2 flex flex-wrap gap-1 border-b border-line pb-2">
            {pluginTabs.map((t) => (
              <button
                key={`${t.pluginSlug}:${t.key}`}
                type="button"
                onClick={() => setPluginTab(t.key)}
                className={`rounded px-3 py-1.5 text-sm transition-colors ${
                  (pluginTab || pluginTabs[0]?.key) === t.key ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="text-sm" dangerouslySetInnerHTML={{ __html: (pluginTabs.find((t) => t.key === pluginTab) ?? pluginTabs[0])?.html ?? '' }} />
        </div>
      )}

      {/* 列表 */}
      {loading ? (
        <div className="flex items-center justify-center py-16 text-fg-muted">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          加载中
        </div>
      ) : list.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-line py-16 text-fg-muted">
          {view === 'active' ? <ImageIcon className="h-8 w-8 opacity-50" /> : <Trash2 className="h-8 w-8 opacity-50" />}
          <span className="text-sm">
            {view === 'active' ? (kind || storage ? '没有符合筛选条件的附件' : '暂无附件') : '回收站为空'}
          </span>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {list.map((item) => {
            const picked = selected.includes(item.id);
            const used = inUseSet.has(item.url);
            const isPrivate = item.visibility === 'private';
            return (
              <div
                key={item.id}
                className={`anim-fade-in group overflow-hidden rounded-lg border bg-bg transition-all duration-300 hover:shadow-md ${
                  picked ? 'border-primary ring-2 ring-primary/20' : 'border-line hover:border-primary/40'
                }`}
              >
                <div className="relative aspect-square overflow-hidden bg-bg-secondary">
                  {isImage(item.mimeType) ? (
                    <img
                      src={item.url}
                      alt={item.name}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-fg-muted/50">
                      <FileQuestion className="h-8 w-8" />
                    </div>
                  )}
                  {/* 多选：常驻低透明度，避免用户找不到批量入口 */}
                  <button
                    type="button"
                    onClick={() => toggleSelect(item.id)}
                    title={picked ? '取消选择' : '选择'}
                    className={`absolute left-2 top-2 inline-flex h-6 w-6 items-center justify-center rounded-md border transition-all duration-200 active:scale-90 ${
                      picked
                        ? 'border-primary bg-primary text-white opacity-100'
                        : 'border-white/70 bg-black/30 text-white/80 opacity-60 group-hover:opacity-100'
                    }`}
                  >
                    {picked && <Check className="h-3.5 w-3.5" />}
                  </button>
                  {/* 状态角标 */}
                  <div className="absolute right-2 top-2 flex flex-col items-end gap-1">
                    {used && (
                      <span className="rounded bg-primary/90 px-1.5 py-0.5 text-[10px] text-white">使用中</span>
                    )}
                    {isPrivate && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-slate-900/80 px-1.5 py-0.5 text-[10px] text-white">
                        <Lock className="h-2.5 w-2.5" />
                        私密
                      </span>
                    )}
                  </div>
                </div>
                <div className="space-y-1 p-3">
                  <p className="truncate text-xs font-medium" title={item.name}>
                    {item.name}
                  </p>
                  <p className="text-[11px] text-fg-muted">
                    {formatSize(item.size)}
                    {item.width && item.height ? ` · ${item.width}×${item.height}` : ''} ·{' '}
                    {view === 'trashed'
                      ? `删除于 ${formatDate(item.deletedAt ?? item.createdAt)}`
                      : formatDate(item.createdAt)}
                  </p>
                  {view === 'active' ? (
                    <div className="flex items-center justify-between pt-0.5">
                      <CopyButton
                        text={item.url}
                        label="URL"
                        className="text-fg-muted hover:bg-bg-secondary hover:text-primary"
                      />
                      {pluginOps.map((op) => (
                        <a
                          key={op.label}
                          href={op.hrefTemplate.replace('{id}', item.id).replace('{url}', encodeURIComponent(item.url))}
                          className="rounded px-1.5 py-0.5 text-[11px] text-fg-muted transition-colors hover:bg-bg-secondary hover:text-primary"
                        >
                          {op.label}
                        </a>
                      ))}
                      {/* 私有附件：复制签名地址 */}
                      {isPrivate && (
                        <button
                          type="button"
                          onClick={() => handleCopySigned(item)}
                          title="复制签名地址（1 小时有效）"
                          className="inline-flex h-7 w-7 items-center justify-center rounded text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleToggleVisibility(item)}
                        title={isPrivate ? '改为公开' : '改为私有（需签名地址）'}
                        className="inline-flex h-7 w-7 items-center justify-center rounded text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90"
                      >
                        {isPrivate ? <LockOpen className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        onClick={() => {
                          setReferences([]);
                          setConfirmMode('trash');
                          setConfirmTarget(item);
                        }}
                        title="移入回收站"
                        className="inline-flex h-7 w-7 items-center justify-center rounded text-fg-muted transition-all duration-200 hover:bg-red-50 hover:text-red-500 active:scale-90"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-1 pt-0.5">
                      <button
                        type="button"
                        onClick={() => handleRestore(item)}
                        disabled={restoringId === item.id}
                        title="恢复到附件库"
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-fg-muted transition-all duration-200 hover:bg-primary/10 hover:text-primary active:scale-90 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {restoringId === item.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Undo2 className="h-3 w-3" />
                        )}
                        恢复
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReferences([]);
                          setConfirmMode('purge');
                          setConfirmTarget(item);
                        }}
                        title="彻底删除"
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-fg-muted transition-all duration-200 hover:bg-red-50 hover:text-red-500 active:scale-90"
                      >
                        <Trash2 className="h-3 w-3" />
                        彻底删除
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 分页 */}
      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 pt-1">
          <button
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded border border-line px-3 py-1.5 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            上一页
          </button>
          <span className="text-sm text-fg-muted">
            {page} / {pages}
          </span>
          <button
            disabled={page >= pages || loading}
            onClick={() => setPage((p) => Math.min(pages, p + 1))}
            className="rounded border border-line px-3 py-1.5 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            下一页
          </button>
        </div>
      )}

      <ConfirmDialog
        open={!!confirmTarget}
        title={
          confirmMode === 'purge'
            ? '彻底删除附件'
            : references.length > 0
              ? '附件仍被引用'
              : '移入回收站'
        }
        message={confirmMessage}
        confirmText={confirmMode === 'purge' ? '彻底删除' : references.length > 0 ? '强制删除' : '移入回收站'}
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => {
          setConfirmTarget(null);
          setReferences([]);
        }}
      />

      <ConfirmDialog
        open={batchConfirm}
        title={view === 'trashed' ? '批量彻底删除' : '批量删除'}
        message={
          view === 'trashed'
            ? `确定彻底删除选中的 ${selected.length} 个附件吗 文件将从存储中移除 且无法恢复`
            : `确定将选中的 ${selected.length} 个附件移入回收站吗 可在回收站中恢复`
        }
        confirmText={view === 'trashed' ? '彻底删除' : '移入回收站'}
        loading={batchBusy}
        onConfirm={handleBatchDelete}
        onCancel={() => setBatchConfirm(false)}
      />

      {/* 设为私密的引用冲突确认：确认后强制生效（正文图片会失效） */}
      <ConfirmDialog
        open={!!privateConflict}
        title="附件仍被内容引用"
        message={
          privateConflict
            ? `以下内容仍在使用该附件：${privateConflict.references.join('、')}。设为私密后这些位置会因缺少签名而显示失效图片，确定继续吗？`
            : ''
        }
        confirmText="强制设为私密"
        loading={privateBusy}
        onConfirm={handleForcePrivate}
        onCancel={() => setPrivateConflict(null)}
      />
    </div>
  );
}
