// app/console/attachments/page.tsx — 附件库：全部 / 回收站 / 上传 / 筛选 / 批量操作 / 预览 / 私有附件
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Database,
  FileQuestion,
  Image as ImageIcon,
  Link2,
  Loader2,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Undo2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import ConfirmDialog from '@/components/admin/ConfirmDialog';
import Modal from '@/components/admin/Modal';
import Select from '@/components/admin/Select';
import StoragePolicyWizard, { type StoragePolicySeed } from '@/components/admin/StoragePolicyWizard';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import CopyButton from '@/components/markdown/CopyButton';
import { api, formatDate } from '@/components/admin/utils';
import UploadDialog from '@/components/shared/UploadDialog';
import { VARIANT_WIDTHS, canVariant, isNativeVariantStorage, variantUrl } from '@/lib/upload/variant-url';

interface AttachmentItem {
  id: string;
  name: string;
  url: string;
  mimeType: string | null;
  size: number;
  storage: string;
  /** 所属存储库（策略），历史附件可能为空 */
  policy?: { displayName: string } | null;
  scene?: string;
  visibility?: string;
  /** 豁免自动清理：不再被孤儿清理与回收站过期清理处理 */
  cleanupExempt?: boolean;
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

/** 表格视图的「类型」列：大类 + 简短后缀，例如 图片 · PNG */
function mimeLabel(mime: string | null): string {
  if (!mime) return '未知';
  const [major, rawSub = ''] = mime.split('/');
  const sub = rawSub.toLowerCase();
  const kind =
    major === 'image'
      ? '图片'
      : major === 'video'
        ? '视频'
        : major === 'audio'
          ? '音频'
          : /zip|rar|7z|tar|gzip/.test(sub)
            ? '压缩包'
            : /pdf|word|excel|presentation|spreadsheet|msword|ms-|officedocument|^text$/.test(sub) || major === 'text'
              ? '文档'
              : '其他';
  const ext = sub.split(/[+.]/)[0].toUpperCase();
  return ext ? `${kind} · ${ext}` : kind;
}

/** 内置云端后端的展示名（策略行与附件存储列共用） */
const PROVIDER_LABELS: Record<string, string> = {
  local: '本地存储',
  s3: 'S3 兼容存储',
  'aliyun-oss': '阿里云 OSS',
  'tencent-cos': '腾讯云 COS',
  'huawei-obs': '华为云 OBS',
  'rainyun-oss': '雨云对象存储',
};

/** 附件所属存储库的展示名：优先策略名，历史未关联策略的标注出来 */
function attachmentStorageLabel(item: {
  storage: string;
  policy?: { displayName: string } | null;
}): string {
  if (item.policy?.displayName) return item.policy.displayName;
  // 没有策略的本地附件物理上就在系统保留的本地库（根目录）里
  if (item.storage === 'local') return PROVIDER_LABELS.local;
  return `${PROVIDER_LABELS[item.storage] ?? item.storage}（未关联存储库）`;
}

/** 详情弹窗里的一行信息 */
function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line/60 pb-2 last:border-0 last:pb-0">
      <dt className="shrink-0 text-fg-muted">{label}</dt>
      <dd className="min-w-0 break-all text-right">{value}</dd>
    </div>
  );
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
  const [q, setQ] = useState('');
  const [keyword, setKeyword] = useState('');
  const [view, setView] = useState<AttachmentView>('active');
  const [kind, setKind] = useState<string>('');
  /** 存储库筛选：策略 ID / none（未关联存储库）/ 空（全部） */
  const [storage, setStorage] = useState<string>('');
  // 使用中筛选：空 / used / unused（按当页做引用检查）
  const [usageFilter, setUsageFilter] = useState<'' | 'used' | 'unused'>('');
  const [counts, setCounts] = useState({ active: 0, trashed: 0 });
  const [inUse, setInUse] = useState<string[]>([]);
  /** 点击文件单元格查看详情的附件 */
  const [detail, setDetail] = useState<AttachmentItem | null>(null);
  /** 详情弹窗视图：sizes 尺寸预览 | info 详细信息 */
  const [detailTab, setDetailTab] = useState<'sizes' | 'info'>('sizes');
  /** 尺寸预览里当前选中的宽度：null 表示原图 */
  const [detailSize, setDetailSize] = useState<number | null>(null);
  /** 各尺寸的真实体积（服务端生成后统计，用于直观对比） */
  const [variantMeta, setVariantMeta] = useState<
    Record<number, { width: number; height: number | null; bytes: number }>
  >({});
  const [usage, setUsage] = useState({ usedBytes: 0, quotaMb: 0 });
  const [storages, setStorages] = useState<
    { policyId: string; storage: string; displayName: string; count: number }[]
  >([]);
  const [error, setError] = useState('');
  const [confirmTarget, setConfirmTarget] = useState<AttachmentItem | null>(null);
  const [confirmMode, setConfirmMode] = useState<ConfirmMode>('trash');
  const [references, setReferences] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  // 刷新计数：上传 / 删除 / 恢复后页码不变时也能重新拉取列表
  const [tick, setTick] = useState(0);
  // 上传：统一弹窗里二选一（本地上传 / URL 下载）
  const [uploadOpen, setUploadOpen] = useState(false);
  /** 本次弹窗内成功上传的数量（关闭时提示并刷新一次） */
  const uploadedRef = useRef(0);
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
  // 「使用中」弹窗：查看该附件被哪些内容引用
  const [usageTarget, setUsageTarget] = useState<AttachmentItem | null>(null);
  const [usageRefs, setUsageRefs] = useState<
    { type: string; label: string; id: string; title?: string | null }[] | null
  >(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState('');
  // 存储库弹窗：先列出现有策略，再从这里新建（权限由服务端校验）
  const [policyFormOpen, setPolicyFormOpen] = useState(false);
  /** list 查看现有策略 | create 新建向导 | edit 编辑向导 */
  const [policyMode, setPolicyMode] = useState<'list' | 'create' | 'edit'>('list');
  /** 编辑中的策略，新建时为空 */
  const [editingPolicy, setEditingPolicy] = useState<StoragePolicySeed | null>(null);
  /** 待删除的存储库（带附件数量决定弹窗形态） */
  const [policyDeleteTarget, setPolicyDeleteTarget] = useState<{
    id: string;
    displayName: string;
    provider: string;
    attachmentCount: number;
  } | null>(null);
  /** 有附件时的删除方式：迁移 / 仅删库 / 连文件一起删 */
  const [policyDeleteMode, setPolicyDeleteMode] = useState<'migrate' | 'keep' | 'purge'>('migrate');
  /** 迁移目标存储库 */
  const [policyDeleteTargetId, setPolicyDeleteTargetId] = useState('');
  const [policyDeleting, setPolicyDeleting] = useState(false);
  const [policyList, setPolicyList] = useState<
    {
      id: string;
      displayName: string;
      provider: string;
      config?: Record<string, string>;
      maxSize: number;
      isDefault: boolean;
      enabled: boolean;
      available: boolean;
      priority: number;
      attachmentCount?: number;
      systemReserved?: boolean;
    }[]
  >([]);
  const [policyLoading, setPolicyLoading] = useState(false);
  /** 正在测试连接的策略 ID */
  const [testingPolicyId, setTestingPolicyId] = useState<string | null>(null);

  const inUseSet = useMemo(() => new Set(inUse), [inUse]);
  // 请求序号：快速切筛选时丢弃过期响应，避免旧列表覆盖新结果
  const loadSeq = useRef(0);

  const load = useCallback(
    async (
      targetPage: number,
      search: string,
      targetView: AttachmentView,
      targetKind: string,
      targetStorage: string,
      targetUsage: string
    ) => {
      const seq = ++loadSeq.current;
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
        if (targetStorage) params.set('policy', targetStorage);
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
          storages?: { policyId: string; storage: string; displayName: string; count: number }[];
        }>(`/api/console/attachments?${params.toString()}`);
        if (seq !== loadSeq.current) return;
        setList(data.list ?? []);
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
        if (seq !== loadSeq.current) return;
        setError(e instanceof Error ? e.message : '加载附件失败');
      }
      if (seq === loadSeq.current) setLoading(false);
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
      removeLocal([item.id]);
      if (list.length === 1 && page > 1) setPage((p) => p - 1);
    } catch (e) {
      toast(e instanceof Error ? e.message : '恢复失败', 'error');
    }
    setRestoringId(null);
  }

  async function handleDelete() {
    if (!confirmTarget) return;
    const targetId = confirmTarget.id;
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
      // 本地移除已删条目，不重新拉整页列表
      removeLocal([targetId]);
      // 删除后若当前页已空则回退一页
      if (list.length === 1 && page > 1) setPage((p) => p - 1);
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
        | {
            deleted?: number;
            failed?: number;
            results?: { id: string; ok: boolean; error?: string }[];
          }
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
      // 只摘掉成功的条目，失败项留在列表里
      const doneIds = (data?.results ?? []).filter((item) => item.ok).map((item) => item.id);
      removeLocal(doneIds.length > 0 ? doneIds : failed === 0 ? selected : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : '批量删除失败');
    } finally {
      setBatchBusy(false);
    }
  }

  /** 打开「使用中」弹窗：拉取该附件的引用清单 */
  async function openUsage(item: AttachmentItem) {
    setUsageTarget(item);
    setUsageRefs(null);
    setUsageError('');
    setUsageLoading(true);
    try {
      const data = await api<{
        references?: { type: string; label: string; id: string; title?: string | null }[];
      }>(`/api/console/attachments/references?id=${encodeURIComponent(item.id)}`);
      setUsageRefs(Array.isArray(data.references) ? data.references : []);
    } catch (e) {
      setUsageError(e instanceof Error ? e.message : '读取引用失败');
    }
    setUsageLoading(false);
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
      patchLocalByUrl([item.url], { visibility: next });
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

  /** 切换豁免自动清理：豁免后孤儿清理与回收站过期清理都会跳过，手动删除不受影响 */
  async function handleToggleExempt(item: AttachmentItem) {
    const next = !item.cleanupExempt;
    try {
      const res = await fetch('/api/console/attachments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, cleanupExempt: next }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || `修改失败 (${res.status})`);
      }
      toast(
        next ? '已豁免自动清理 不会被孤儿清理与过期删除' : '已取消豁免 恢复自动清理',
        'success'
      );
      patchLocalByUrl([item.url], { cleanupExempt: next });
    } catch (e) {
      toast(e instanceof Error ? e.message : '修改豁免清理失败', 'error');
    }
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
        | {
            restored?: number;
            failed?: number;
            results?: { id: string; ok: boolean; error?: string }[];
          }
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
      // 恢复成功的从回收站列表里本地摘除
      const doneIds = (data?.results ?? []).filter((item) => item.ok).map((item) => item.id);
      removeLocal(doneIds.length > 0 ? doneIds : failed === 0 ? selected : []);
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
        | {
            updated?: number;
            skipped?: number;
            results?: { id: string; ok: boolean; error?: string }[];
          }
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
      // 只本地改写成功设为私密的记录，跳过的保持原样
      const okIds = new Set(
        (data?.results ?? []).filter((item) => item.ok).map((item) => item.id)
      );
      const urls =
        okIds.size > 0
          ? list.filter((item) => okIds.has(item.id)).map((item) => item.url)
          : skipped === 0
            ? list.filter((item) => selected.includes(item.id)).map((item) => item.url)
            : [];
      patchLocalByUrl(urls, { visibility: 'private' });
    } catch (e) {
      setError(e instanceof Error ? e.message : '批量设为私密失败');
    } finally {
      setBatchBusy(false);
    }
  }

  /** 拉取现有策略（弹窗列表用；新建向导自行拉取后端字段） */
  async function loadPolicyData() {
    setPolicyLoading(true);
    try {
      const data = await api<{
        policies?: {
          id: string;
          displayName: string;
          provider: string;
          config?: Record<string, string>;
          maxSize: number;
          isDefault: boolean;
          enabled: boolean;
          available: boolean;
          priority: number;
          systemReserved?: boolean;
        }[];
      }>('/api/console/storage-policies');
      setPolicyList(Array.isArray(data.policies) ? data.policies : []);
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : '没有管理存储库的权限', 'error');
      return false;
    } finally {
      setPolicyLoading(false);
    }
  }

  async function togglePolicyForm() {
    if (policyFormOpen) {
      setPolicyFormOpen(false);
      return;
    }
    setPolicyMode('list');
    setEditingPolicy(null);
    if (await loadPolicyData()) setPolicyFormOpen(true);
  }

  /** 打开编辑：后端类型不可改，只改名称、上限、优先级与后端配置 */
  function openEditPolicy(policy: {
    id: string;
    displayName: string;
    provider: string;
    config?: Record<string, string>;
    maxSize: number;
    priority: number;
  }) {
    setEditingPolicy({
      id: policy.id,
      provider: policy.provider,
      displayName: policy.displayName,
      maxSize: policy.maxSize,
      priority: policy.priority,
      config: policy.config,
    });
    setPolicyMode('edit');
  }

  /** 新建 / 编辑向导保存成功后：回到列表并刷新 */
  async function handlePolicySaved() {
    toast(editingPolicy ? '存储库已更新' : '存储库已创建', 'success');
    setEditingPolicy(null);
    setPolicyMode('list');
    await loadPolicyData();
  }

  /** 测试已保存策略的连接：真实上传一张小图再删除 */
  async function testPolicy(policy: { id: string; displayName: string }) {
    if (testingPolicyId) return;
    setTestingPolicyId(policy.id);
    try {
      const data = await api<{ ok?: boolean; message?: string }>('/api/console/storage-policies', {
        method: 'PUT',
        body: JSON.stringify({ id: policy.id, action: 'probe' }),
      });
      toast(`${policy.displayName}：${data.message || '连接正常'}`, data.ok === false ? 'error' : 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : '测试连接失败', 'error');
    } finally {
      setTestingPolicyId(null);
    }
  }

  /** 打开删除确认：有附件时提供迁移 / 仅删库 / 连文件删除三种处置 */
  function openDeletePolicy(policy: {
    id: string;
    displayName: string;
    provider: string;
    attachmentCount?: number;
    systemReserved?: boolean;
  }) {
    // 系统保留库不允许删除：它承担本地根目录落盘与其它本地库的迁移兜底
    if (policy.systemReserved) {
      toast('系统保留的本地存储库不能删除', 'error');
      return;
    }
    const others = policyList.filter((item) => item.id !== policy.id);
    setPolicyDeleteTarget({
      id: policy.id,
      displayName: policy.displayName,
      provider: policy.provider,
      attachmentCount: policy.attachmentCount ?? 0,
    });
    setPolicyDeleteMode('migrate');
    const preferred =
      others.find((item) => item.provider === 'local' && item.enabled) ??
      others.find((item) => item.enabled) ??
      others[0];
    setPolicyDeleteTargetId(preferred?.id ?? '');
  }

  /** 删除存储库：无附件直接删；有附件按所选方式迁移或清理后再删 */
  async function handleDeletePolicy() {
    if (!policyDeleteTarget || policyDeleting) return;
    setPolicyDeleting(true);
    try {
      const params = new URLSearchParams({ id: policyDeleteTarget.id });
      if (policyDeleteTarget.attachmentCount > 0) {
        params.set('mode', policyDeleteMode);
        if (policyDeleteMode === 'migrate') {
          if (!policyDeleteTargetId) throw new Error('请选择迁移的目标存储库');
          params.set('targetId', policyDeleteTargetId);
        }
      }
      const data = await api<{
        result?: { handled: number; mode: 'keep' | 'migrate' | 'purge'; targetName?: string };
      }>(`/api/console/storage-policies?${params.toString()}`, { method: 'DELETE' });
      const result = data.result;
      if (result?.mode === 'migrate') {
        toast(`已迁移 ${result.handled} 个附件到 ${result.targetName ?? '目标库'} 存储库已删除`, 'success');
      } else if (result?.mode === 'purge') {
        toast(`已清理 ${result.handled} 个附件 存储库已删除`, 'success');
      } else {
        toast('存储库已删除', 'success');
      }
      setPolicyDeleteTarget(null);
      await loadPolicyData();
    } catch (e) {
      toast(e instanceof Error ? e.message : '删除存储库失败', 'error');
    } finally {
      setPolicyDeleting(false);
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

  // 详情弹窗：Esc 关闭
  useEffect(() => {
    if (!detail) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDetail(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [detail]);

  function toggleSelect(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }

  /** 本地摘除若干条：不再整页重新拉取，避免点击后列表闪一下 */
  function removeLocal(ids: string[]) {
    const idSet = new Set(ids.filter(Boolean));
    if (idSet.size === 0) return;
    const removed = list.filter((item) => idSet.has(item.id)).length;
    if (removed === 0) return;
    setList((prev) => prev.filter((item) => !idSet.has(item.id)));
    setSelected((prev) => prev.filter((id) => !idSet.has(id)));
    setCounts((prev) => ({
      active: view === 'active' ? Math.max(0, prev.active - removed) : prev.active,
      trashed: view === 'trashed' ? Math.max(0, prev.trashed - removed) : prev.trashed,
    }));
  }

  /** 本地改写同地址记录：可见性 / 豁免清理都按 URL 生效 */
  function patchLocalByUrl(urls: string[], patch: Partial<AttachmentItem>) {
    const urlSet = new Set(urls.filter(Boolean));
    if (urlSet.size === 0) return;
    setList((prev) => prev.map((item) => (urlSet.has(item.url) ? { ...item, ...patch } : item)));
  }

  const allSelected = list.length > 0 && selected.length === list.length;

  // 私有附件与回收站文件直链不可读，详情里只显示占位
  const detailPreviewable =
    !!detail && isImage(detail.mimeType) && detail.visibility !== 'private' && !detail.deletedAt;

  // 可在详情里直接复制的尺寸档位：只保留小于原图宽度的档位
  // 本地库由服务端 sharp 生成，OSS / COS / OBS 由对象存储原生图片处理生成
  const detailVariantWidths =
    detail && detailPreviewable && canVariant(detail.url)
      ? VARIANT_WIDTHS.filter((width) => !detail.width || width < detail.width)
      : [];

  // 各尺寸体积：打开详情后按需生成一次，和 ?w= 共用同一份缓存
  const detailWidthKey = detailVariantWidths.join(',');
  useEffect(() => {
    if (!detail || detailVariantWidths.length === 0) {
      setVariantMeta({});
      return;
    }
    let cancelled = false;
    const params = new URLSearchParams({
      url: detail.url,
      widths: detailWidthKey,
      storage: detail.storage ?? '',
    });
    fetch(`/api/console/attachments/variant-meta?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data:
            | { items?: Array<{ width: number; height: number | null; bytes: number }> }
            | null
        ) => {
          if (cancelled || !data?.items) return;
          setVariantMeta(
            Object.fromEntries(data.items.map((item) => [item.width, item])) as Record<
              number,
              { width: number; height: number | null; bytes: number }
            >
          );
        }
      )
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // detailVariantWidths 由 detail 推导，用拼接后的字符串做依赖避免每次渲染重跑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.url, detailWidthKey]);

  // 尺寸预览当前选中的地址与说明（null 表示原图）
  const detailVariantActive =
    detail && detailSize ? variantUrl(detail.url, detailSize, detail.storage) : null;
  const detailActiveUrl = detailVariantActive ?? detail?.url ?? '';
  // 详情里展示 / 复制的变体地址：站内代理是相对路径，补上当前站点域名
  const detailActiveDisplayUrl = /^https?:\/\//i.test(detailActiveUrl)
    ? detailActiveUrl
    : typeof window !== 'undefined'
      ? `${window.location.origin}${detailActiveUrl}`
      : detailActiveUrl;
  const detailActiveHeight =
    detail && detailSize && detail.width && detail.height
      ? Math.round((detail.height * detailSize) / detail.width)
      : null;
  const detailActiveBytes = detail
    ? detailSize
      ? (variantMeta[detailSize]?.bytes ?? null)
      : detail.size
    : null;
  const detailActiveLabel = detail
    ? detailSize
      ? `${detailSize}${detailActiveHeight ? ` × ${detailActiveHeight}` : ''} · ${
          detailActiveBytes ? formatSize(detailActiveBytes) : 'WebP'
        }`
      : `原图${detail.width && detail.height ? ` ${detail.width}×${detail.height}` : ''} · ${formatSize(detail.size)}`
    : '';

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
      {/* 视图切换 / 搜索 / 上传 */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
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
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void togglePolicyForm()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded border border-line px-3 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
          >
            <Database className="h-4 w-4" />
            新建存储库
          </button>
          <button
            type="button"
            onClick={() => setUploadOpen(true)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded border border-line px-3 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
          >
            <Upload className="h-4 w-4" />
            上传附件
          </button>
        </div>
      </div>

      {/* 存储库弹窗：先列出现有策略，点新建先选后端类型再进入对应表单 */}
      <Modal
        open={policyFormOpen}
        onClose={() => setPolicyFormOpen(false)}
        title={policyMode === 'list' ? '存储库' : policyMode === 'edit' ? '编辑存储库' : '新建存储库'}
        maxWidth="max-w-xl"
        footer={
          policyMode === 'list' ? (
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-xs text-fg-muted">
                优先级在编辑存储库里改 默认库与场景存储在 设置 → 附件 → 存储 调整
              </span>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={() => setPolicyFormOpen(false)}
                  className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
                >
                  关闭
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingPolicy(null);
                    setPolicyMode('create');
                  }}
                  className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建存储库
                </button>
              </div>
            </div>
          ) : undefined
        }
      >
        {policyMode !== 'list' ? (
          <StoragePolicyWizard
            policy={editingPolicy}
            onCancel={() => {
              setEditingPolicy(null);
              setPolicyMode('list');
            }}
            onSaved={handlePolicySaved}
          />
        ) : policyLoading ? (
          <div className="flex items-center justify-center py-12 text-sm text-fg-muted">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            加载存储库
          </div>
        ) : policyList.length === 0 ? (
          <div className="flex flex-col items-center gap-1 rounded-lg border border-dashed border-line py-12 text-fg-muted">
            <Database className="h-8 w-8 opacity-50" />
            <span className="text-sm">还没有存储库 新建一条后上传按它落盘</span>
          </div>
        ) : (
          <div className="divide-y divide-line overflow-hidden rounded-lg border border-line">
            {policyList.map((policy) => (
              <div key={policy.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <span className="truncate">{policy.displayName}</span>
                    {policy.systemReserved && (
                      <span
                        title="系统保留库：本地根目录按场景自动分目录 删除其它本地库时可把文件迁到这里"
                        className="inline-flex shrink-0 items-center gap-0.5 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary"
                      >
                        <ShieldCheck className="h-2.5 w-2.5" />
                        系统保留
                      </span>
                    )}
                    {policy.isDefault && (
                      <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                        默认
                      </span>
                    )}
                    {!policy.enabled && (
                      <span className="shrink-0 rounded bg-bg-secondary px-1.5 py-0.5 text-[10px] text-fg-muted">
                        已停用
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-fg-muted">
                    {PROVIDER_LABELS[policy.provider] ?? policy.provider}
                    {policy.maxSize > 0
                      ? ` · 单文件上限 ${Math.round(policy.maxSize / 1024 / 1024)}MB`
                      : ''}
                    {!policy.available ? ' · 后端不可用' : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs text-fg-muted">优先级 {policy.priority}</span>
                  <button
                    type="button"
                    onClick={() => void testPolicy(policy)}
                    disabled={testingPolicyId === policy.id}
                    title="测试连接"
                    aria-label={`测试连接 ${policy.displayName}`}
                    className="rounded border border-line p-1.5 text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-90 disabled:opacity-50"
                  >
                    {testingPolicyId === policy.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Zap className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditPolicy(policy)}
                    title="编辑存储库"
                    aria-label={`编辑存储库 ${policy.displayName}`}
                    className="rounded border border-line p-1.5 text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-90"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openDeletePolicy(policy)}
                    disabled={policyList.length <= 1 || policy.systemReserved}
                    title={
                      policy.systemReserved
                        ? '系统保留的本地存储库不能删除'
                        : policyList.length <= 1
                          ? '至少保留一条存储库'
                          : '删除存储库'
                    }
                    aria-label={`删除存储库 ${policy.displayName}`}
                    className="rounded border border-line p-1.5 text-fg-muted transition-all duration-200 hover:border-red-300 hover:text-red-500 active:scale-90 disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>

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

      {/* 搜索 / 分类 / 使用中 / 存储 筛选 */}
      <div className="flex flex-wrap items-center gap-3">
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

        {/* 状态筛选：按当页候选做引用检查，total 为近似值 */}
        <Select
          value={usageFilter}
          onChange={(next) => {
            setUsageFilter(next as '' | 'used' | 'unused');
            setPage(1);
          }}
          ariaLabel="使用状态"
          className="w-32"
          options={[
            { value: '', label: '全部状态' },
            { value: 'used', label: '使用中' },
            { value: 'unused', label: '未使用' },
          ]}
        />

        {/* 存储库筛选：按具体存储库列出（同一个后端下的多个库分开显示） */}
        <Select
          value={storage}
          onChange={(next) => {
            setStorage(next);
            setPage(1);
          }}
          ariaLabel="存储后端"
          className="w-36"
          options={[
            { value: '', label: '全部存储' },
            ...storages.map((item) => ({
              value: item.policyId || 'none',
              label: `${item.displayName}（${item.count}）`,
            })),
          ]}
        />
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

      {/* 列表：首次加载才占位转圈，切换筛选时保持已有列表并淡化，避免整页闪一下 */}
      {loading && list.length === 0 ? (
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
        <div
          aria-busy={loading}
          className={`anim-fade-in overflow-hidden rounded-lg border border-line bg-bg transition-opacity duration-200 ${
            loading ? 'pointer-events-none opacity-60' : 'opacity-100'
          }`}
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-line bg-bg-secondary/60 text-left text-xs text-fg-muted">
                  <th className="w-10 px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={() => setSelected(allSelected ? [] : list.map((item) => item.id))}
                      aria-label="全选本页"
                      className="h-3.5 w-3.5 cursor-pointer accent-[var(--primary,#3b82f6)]"
                    />
                  </th>
                  <th className="px-3 py-2.5 font-medium">文件</th>
                  <th className="hidden px-3 py-2.5 font-medium md:table-cell">类型</th>
                  <th className="px-3 py-2.5 font-medium">大小</th>
                  <th className="hidden px-3 py-2.5 font-medium xl:table-cell">尺寸</th>
                  <th className="hidden px-3 py-2.5 font-medium xl:table-cell">存储</th>
                  <th className="hidden px-3 py-2.5 font-medium md:table-cell">上传者</th>
                  <th className="px-3 py-2.5 font-medium">状态</th>
                  <th className="hidden px-3 py-2.5 font-medium xl:table-cell">
                    {view === 'trashed' ? '删除时间' : '上传时间'}
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {list.map((item) => {
                  const picked = selected.includes(item.id);
                  const used = inUseSet.has(item.url);
                  const isPrivate = item.visibility === 'private';
                  return (
                    <tr
                      key={item.id}
                      className={`anim-fade-in border-b border-line/60 transition-colors duration-200 last:border-0 ${
                        picked ? 'bg-bg-secondary' : 'hover:bg-bg-secondary'
                      }`}
                    >
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          checked={picked}
                          onChange={() => toggleSelect(item.id)}
                          aria-label={`选择 ${item.name}`}
                          className="h-3.5 w-3.5 cursor-pointer accent-[var(--primary,#3b82f6)]"
                        />
                      </td>
                      <td className="max-w-[280px] px-3 py-2">
                        <button
                          type="button"
                          onClick={() => {
                            setDetailTab('sizes');
                            setDetailSize(null);
                            setDetail(item);
                          }}
                          title="查看附件详情"
                          className="group flex w-full items-center gap-2.5 rounded text-left"
                        >
                          <div className="h-9 w-9 shrink-0 overflow-hidden rounded border border-line bg-bg-secondary transition-colors duration-200 group-hover:border-primary/40">
                            {isImage(item.mimeType) ? (
                              <img
                                src={item.url}
                                alt={item.name}
                                loading="lazy"
                                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                              />
                            ) : (
                              <span className="flex h-full items-center justify-center text-fg-muted/50 transition-colors duration-200 group-hover:text-primary">
                                <FileQuestion className="h-4 w-4" />
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p
                              className="truncate text-xs font-medium transition-colors duration-200 group-hover:text-primary"
                              title={item.name}
                            >
                              {item.name}
                            </p>
                            <p className="truncate text-[11px] text-fg-muted" title={item.url}>
                              {item.url}
                            </p>
                          </div>
                        </button>
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2 text-xs text-fg-muted md:table-cell">
                        {mimeLabel(item.mimeType)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs text-fg-muted">
                        {formatSize(item.size)}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2 text-xs text-fg-muted xl:table-cell">
                        {item.width && item.height ? `${item.width}×${item.height}` : '—'}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2 text-xs text-fg-muted xl:table-cell">
                        {attachmentStorageLabel(item)}
                      </td>
                      <td className="hidden max-w-[120px] truncate px-3 py-2 text-xs text-fg-muted md:table-cell">
                        {item.uploader?.displayName || item.uploader?.username || '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <div className="flex flex-nowrap items-center gap-1 whitespace-nowrap">
                          {used && (
                            <button
                              type="button"
                              onClick={() => void openUsage(item)}
                              title="查看使用位置"
                              className="shrink-0 whitespace-nowrap rounded bg-primary px-1.5 py-0.5 text-[10px] font-medium text-white transition-transform duration-200 hover:scale-105 active:scale-95"
                            >
                              使用中
                            </button>
                          )}
                          {isPrivate && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded bg-slate-900 px-1.5 py-0.5 text-[10px] text-white">
                              <Lock className="h-2.5 w-2.5" />
                              私密
                            </span>
                          )}
                          {!used && !isPrivate && (
                            <span className="shrink-0 whitespace-nowrap rounded border border-line px-1.5 py-0.5 text-[10px] text-fg-muted">
                              公开
                            </span>
                          )}
                          {item.cleanupExempt && (
                            <span
                              className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-700"
                              title="已豁免自动清理 不会被孤儿清理与回收站过期删除"
                            >
                              <ShieldCheck className="h-2.5 w-2.5" />
                              豁免
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2 text-xs text-fg-muted xl:table-cell">
                        {formatDate(view === 'trashed' ? item.deletedAt ?? item.createdAt : item.createdAt)}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center justify-end gap-0.5">
                          {view === 'active' ? (
                            <>
                              <CopyButton
                                text={item.url}
                                label="URL"
                                className="text-fg-muted hover:bg-bg-secondary hover:text-primary"
                              />
                              {pluginOps.map((op) => (
                                <a
                                  key={op.label}
                                  href={op.hrefTemplate
                                    .replace('{id}', item.id)
                                    .replace('{url}', encodeURIComponent(item.url))}
                                  className="rounded px-1.5 py-0.5 text-[11px] text-fg-muted transition-colors hover:bg-bg-secondary hover:text-primary"
                                >
                                  {op.label}
                                </a>
                              ))}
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
                                onClick={() => void handleToggleExempt(item)}
                                title={
                                  item.cleanupExempt
                                    ? '取消豁免自动清理'
                                    : '豁免自动清理（不会被孤儿清理与回收站过期删除）'
                                }
                                className={`inline-flex h-7 w-7 items-center justify-center rounded transition-all duration-200 hover:bg-bg-secondary active:scale-90 ${
                                  item.cleanupExempt ? 'text-amber-600' : 'text-fg-muted hover:text-primary'
                                }`}
                              >
                                {item.cleanupExempt ? (
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                ) : (
                                  <ShieldOff className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleVisibility(item)}
                                title={isPrivate ? '改为公开' : '改为私有（需签名地址）'}
                                className="inline-flex h-7 w-7 items-center justify-center rounded text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90"
                              >
                                {isPrivate ? <LockOpen className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                              </button>
                              <button
                                type="button"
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
                            </>
                          ) : (
                            <>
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
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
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

      {/* 附件详情：点击文件单元格打开 */}
      {detail && (
        <div
          className="anim-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setDetail(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="附件详情"
            className="anim-dialog-in flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-line bg-bg shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium" title={detail.name}>
                  {detail.name}
                </p>
                <p className="mt-0.5 truncate text-xs text-fg-muted">
                  {mimeLabel(detail.mimeType)} · {formatSize(detail.size)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                aria-label="关闭"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-fg active:scale-90"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-y-auto">
              {detailVariantWidths.length > 0 && (
                <div className="flex items-center gap-1.5 border-b border-line px-5 py-2">
                  <button
                    type="button"
                    onClick={() => setDetailTab('sizes')}
                    className={`rounded px-2.5 py-1 text-xs transition-all duration-200 active:scale-95 ${
                      detailTab === 'sizes'
                        ? 'bg-primary text-white'
                        : 'text-fg-muted hover:bg-bg-secondary hover:text-fg'
                    }`}
                  >
                    尺寸预览
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab('info')}
                    className={`rounded px-2.5 py-1 text-xs transition-all duration-200 active:scale-95 ${
                      detailTab === 'info'
                        ? 'bg-primary text-white'
                        : 'text-fg-muted hover:bg-bg-secondary hover:text-fg'
                    }`}
                  >
                    详情
                  </button>
                </div>
              )}
              <div
                className={`gap-5 p-5 sm:grid-cols-[220px_minmax(0,1fr)] ${
                  detailVariantWidths.length > 0 && detailTab === 'sizes'
                    ? 'hidden'
                    : 'anim-fade-in grid'
                }`}
              >
              <div className="flex h-40 items-center justify-center overflow-hidden rounded-lg border border-line bg-bg-secondary">
                {detailPreviewable ? (
                  <img src={detail.url} alt={detail.name} className="h-full w-full object-contain" />
                ) : (
                  <span className="flex flex-col items-center gap-2 px-3 text-center text-xs text-fg-muted">
                    {detail.visibility === 'private' ? (
                      <Lock className="h-5 w-5" />
                    ) : (
                      <FileQuestion className="h-5 w-5" />
                    )}
                    {detail.visibility === 'private'
                      ? '私有附件 需签名地址预览'
                      : detail.deletedAt
                        ? '回收站中的文件不提供预览'
                        : '该类型不支持预览'}
                  </span>
                )}
              </div>

              <dl className="space-y-2 text-xs">
                <DetailRow label="类型" value={`${mimeLabel(detail.mimeType)}${detail.mimeType ? ` · ${detail.mimeType}` : ''}`} />
                <DetailRow label="大小" value={formatSize(detail.size)} />
                <DetailRow
                  label="尺寸"
                  value={detail.width && detail.height ? `${detail.width}×${detail.height}` : '—'}
                />
                <DetailRow label="存储" value={attachmentStorageLabel(detail)} />
                <DetailRow
                  label="上传者"
                  value={detail.uploader?.displayName || detail.uploader?.username || '—'}
                />
                <DetailRow
                  label="可见性"
                  value={detail.visibility === 'private' ? '私密 需签名地址访问' : '公开'}
                />
                <DetailRow label="引用" value={inUseSet.has(detail.url) ? '已被内容引用' : '未被引用'} />
                <DetailRow label="自动清理" value={detail.cleanupExempt ? '已豁免' : '正常'} />
                <DetailRow label="状态" value={detail.deletedAt ? '回收站' : '正常'} />
                {detail.scene && <DetailRow label="场景" value={detail.scene} />}
                <DetailRow label="上传时间" value={formatDate(detail.createdAt)} />
                {detail.deletedAt && <DetailRow label="删除时间" value={formatDate(detail.deletedAt)} />}
                <DetailRow label="ID" value={<span className="font-mono text-[11px]">{detail.id}</span>} />
              </dl>
              </div>

              {detailVariantWidths.length > 0 && (
                <div className={`${detailTab === 'sizes' ? 'anim-fade-in block' : 'hidden'}`}>
                  <div className="p-5">
                    <div className="flex h-80 items-center justify-center overflow-hidden rounded-lg border border-line bg-bg-secondary">
                      <img
                        key={detailActiveUrl}
                        src={detailActiveUrl}
                        alt={detailActiveLabel}
                        style={{ maxWidth: detailSize ? `${detailSize}px` : '100%' }}
                        className="anim-fade-in max-h-full w-auto object-contain transition-[max-width] duration-300"
                      />
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDetailSize(null)}
                        className={`flex flex-col items-center rounded px-2.5 py-1 text-xs leading-tight transition-all duration-200 active:scale-95 ${
                          detailSize === null
                            ? 'bg-primary text-white'
                            : 'border border-line text-fg-muted hover:bg-bg-secondary hover:text-fg'
                        }`}
                      >
                        <span>原图</span>
                        <span className="text-[10px] opacity-70">{formatSize(detail.size)}</span>
                      </button>
                      {detailVariantWidths.map((width) => (
                        <button
                          key={width}
                          type="button"
                          onClick={() => setDetailSize(width)}
                          className={`flex flex-col items-center rounded px-2.5 py-1 text-xs leading-tight transition-all duration-200 active:scale-95 ${
                            detailSize === width
                              ? 'bg-primary text-white'
                              : 'border border-line text-fg-muted hover:bg-bg-secondary hover:text-fg'
                          }`}
                        >
                          <span>{width}</span>
                          <span className="text-[10px] opacity-70">
                            {variantMeta[width] ? formatSize(variantMeta[width].bytes) : '—'}
                          </span>
                        </button>
                      ))}
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-line bg-bg px-3 py-2">
                      <div className="min-w-0">
                        <p className="text-xs font-medium">
                          {detailActiveLabel}
                          {detailSize && detailActiveBytes && detail.size > 0 && (
                            <span className="ml-1 text-[11px] font-normal text-fg-muted">
                              原图的{' '}
                              {Math.max(0.1, (detailActiveBytes / detail.size) * 100).toFixed(1)}%
                            </span>
                          )}
                        </p>
                        <p
                          className="truncate font-mono text-[10px] text-fg-muted"
                          title={detailActiveDisplayUrl}
                        >
                          {detailActiveDisplayUrl}
                        </p>
                      </div>
                      <CopyButton
                        text={detailActiveDisplayUrl}
                        label="URL"
                        className="shrink-0 text-fg-muted transition-colors hover:bg-bg-secondary hover:text-primary"
                      />
                    </div>

                    <p className="mt-2 text-[11px] text-fg-muted">
                      {detail && /^https?:\/\//i.test(detail.url)
                        ? isNativeVariantStorage(detail.storage)
                          ? '预览按实际像素比例展示 小尺寸会明显更小 变体由对象存储原生处理生成 WebP'
                          : '预览按实际像素比例展示 小尺寸会明显更小 该存储无原生图片处理 变体由站内代理生成 WebP'
                        : '预览按实际像素比例展示 小尺寸会明显更小 变体为 WebP 首次访问自动生成并缓存'}
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3 sm:flex-nowrap">
              <div className="flex min-w-0 flex-1 items-center gap-2 text-xs text-fg-muted">
                {/* 跟随尺寸切换：显示当前档位的地址（含域名与尺寸参数），未选档位时是原图地址 */}
                <span className="min-w-0 flex-1 truncate font-mono" title={detailActiveDisplayUrl}>
                  {detailActiveDisplayUrl}
                </span>
                <CopyButton
                  text={detailActiveDisplayUrl}
                  label="URL"
                  className="shrink-0 text-fg-muted transition-colors hover:bg-bg-secondary hover:text-primary"
                />
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="shrink-0 rounded border border-line px-3 py-1.5 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
              >
                关闭
              </button>
            </div>
          </div>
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

      {/* 「使用中」弹窗：列出引用该附件的内容 */}
      <Modal
        open={!!usageTarget}
        onClose={() => setUsageTarget(null)}
        title="使用位置"
        maxWidth="max-w-md"
        footer={
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setUsageTarget(null)}
              className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              关闭
            </button>
          </div>
        }
      >
        {usageTarget && (
          <div className="space-y-3">
            <p className="truncate text-xs text-fg-muted" title={usageTarget.name}>
              {usageTarget.name}
            </p>
            {usageLoading ? (
              <div className="flex items-center gap-2 py-6 text-sm text-fg-muted">
                <Loader2 className="h-4 w-4 animate-spin" />
                正在检查引用
              </div>
            ) : usageError ? (
              <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">
                {usageError}
              </p>
            ) : usageRefs && usageRefs.length > 0 ? (
              <ul className="anim-fade-in space-y-1.5">
                {usageRefs.map((ref, index) => (
                  <li
                    key={`${ref.type}-${ref.id}-${index}`}
                    className="anim-fade-in flex items-center gap-2 rounded border border-line bg-bg-secondary/50 px-3 py-2 text-sm transition-colors duration-200 hover:border-primary/40"
                  >
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                    <span className="min-w-0 flex-1 truncate" title={ref.label}>
                      {ref.label}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-6 text-center text-sm text-fg-muted">暂未找到引用该附件的内容</p>
            )}
          </div>
        )}
      </Modal>

      {/* 上传：一个入口，弹窗里选本地上传或 URL 下载 */}
      <UploadDialog
        open={uploadOpen}
        multiple
        title="上传附件"
        scene="attachment"
        showLibrary={false}
        showUrlImport
        onSelect={(_url, source) => {
          if (source === 'upload') uploadedRef.current += 1;
        }}
        onClose={() => {
          setUploadOpen(false);
          const count = uploadedRef.current;
          uploadedRef.current = 0;
          if (count === 0) return;
          toast(`已上传 ${count} 个附件`, 'success');
          // 回到「全部」第一页，保证新附件立即可见
          setView('active');
          setKind('');
          setPage(1);
          setPluginTab('');
          setTick((n) => n + 1);
        }}
      />

      {/* 删除存储库：没有附件时直接确认 */}
      <ConfirmDialog
        open={!!policyDeleteTarget && policyDeleteTarget.attachmentCount === 0}
        title="删除存储库"
        message={
          policyDeleteTarget
            ? `确定删除「${policyDeleteTarget.displayName}」吗 该库下没有附件 删除后不可恢复`
            : ''
        }
        confirmText="删除"
        loading={policyDeleting}
        onConfirm={() => void handleDeletePolicy()}
        onCancel={() => setPolicyDeleteTarget(null)}
      />

      {/* 删除存储库：有附件时先选择迁移或清理方式 */}
      <Modal
        open={!!policyDeleteTarget && policyDeleteTarget.attachmentCount > 0}
        onClose={policyDeleting ? () => {} : () => setPolicyDeleteTarget(null)}
        title="删除存储库"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPolicyDeleteTarget(null)}
              disabled={policyDeleting}
              className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95 disabled:opacity-60"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleDeletePolicy()}
              disabled={
                policyDeleting || (policyDeleteMode === 'migrate' && !policyDeleteTargetId)
              }
              className="rounded bg-red-500 px-4 py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-red-600 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {policyDeleting ? '处理中' : '确认删除'}
            </button>
          </div>
        }
      >
        {policyDeleteTarget && (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-fg-muted">
              「{policyDeleteTarget.displayName}」下还有 {policyDeleteTarget.attachmentCount} 个附件
              请选择删除前的处置方式
            </p>
            <div className="space-y-2">
              {[
                {
                  value: 'migrate' as const,
                  title: '迁移附件到其它存储库',
                  desc: '逐个复制到目标库并更新附件地址 成功后清理源文件',
                  disabled: policyList.filter((item) => item.id !== policyDeleteTarget.id).length === 0,
                },
                {
                  value: 'keep' as const,
                  title: '仅删除存储库 保留文件与记录',
                  desc: '附件链接继续可用 但之后彻底删除时可能找不到原后端配置',
                  disabled: false,
                },
                {
                  value: 'purge' as const,
                  title: '删除存储库并删除文件',
                  desc: '该库附件记录与物理文件一并删除 历史内容里的链接会失效',
                  disabled: false,
                },
              ].map((option) => (
                <button
                  key={option.value}
                  type="button"
                  disabled={option.disabled}
                  onClick={() => setPolicyDeleteMode(option.value)}
                  className={`w-full rounded border px-3.5 py-2.5 text-left transition-all duration-200 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 ${
                    policyDeleteMode === option.value
                      ? 'border-primary bg-primary/5'
                      : 'border-line hover:border-primary/50'
                  }`}
                >
                  <span className="block text-sm font-medium">{option.title}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-fg-muted">
                    {option.desc}
                  </span>
                </button>
              ))}
            </div>
            {policyDeleteMode === 'migrate' && (
              <div className="space-y-1.5">
                <label className="text-sm text-fg-muted">迁移到</label>
                <Select
                  value={policyDeleteTargetId}
                  onChange={setPolicyDeleteTargetId}
                  options={policyList
                    .filter((item) => item.id !== policyDeleteTarget.id)
                    .map((item) => ({
                      value: item.id,
                      label: `${item.displayName}${item.provider === 'local' ? '（本地）' : ''}`,
                    }))}
                  ariaLabel="迁移目标存储库"
                  className="w-full"
                />
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}