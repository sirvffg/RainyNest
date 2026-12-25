// components/shared/UploadDialog.tsx — 全站统一的「上传」弹窗
// 结构：顶部选择目标存储库 → 两个页签「上传文件 / 从附件库选择」。
// 上传仍走 lib/upload/client.ts 的统一入口，只是额外带上 policyId，
// 服务端按弹窗所选存储库落盘；没选时用该场景配置的存储库，再按优先级（0 最高）自动选。
'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Database,
  FileQuestion,
  FolderOpen,
  Loader2,
  Link2,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react';
import Modal from '@/components/admin/Modal';
import { AttachmentPickerBody } from '@/components/shared/AttachmentPicker';
import { api } from '@/components/admin/utils';
import { uploadFile } from '@/lib/upload/client';

interface PolicyItem {
  id: string;
  name: string;
  displayName: string;
  provider: string;
  maxSize: number;
  isDefault: boolean;
}

interface QueueItem {
  key: string;
  name: string;
  size: number;
  percent: number;
  status: 'uploading' | 'done' | 'error';
  error?: string;
}

type TabKey = 'upload' | 'library' | 'url';

const TABS: { key: TabKey; label: string; icon: typeof Upload }[] = [
  { key: 'upload', label: '本地上传', icon: Upload },
  { key: 'url', label: 'URL 下载', icon: Link2 },
  { key: 'library', label: '从附件库选择', icon: FolderOpen },
];

function formatSize(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export interface UploadSelectMeta {
  /** 原始文件名（本地文件 / 附件库条目 / URL 末段） */
  name?: string;
  mimeType?: string | null;
}

export default function UploadDialog({
  open,
  onClose,
  onSelect,
  title = '上传文件',
  accept,
  multiple = false,
  showLibrary = true,
  showUrlImport = true,
  initialFile,
  initialTab,
  scene,
  folder,
}: {
  open: boolean;
  onClose: () => void;
  /** 上传成功 / 从附件库选中后回调 URL；source 区分是新上传还是选了已有附件 */
  onSelect: (url: string, source: 'upload' | 'library', meta?: UploadSelectMeta) => void;
  title?: string;
  /** input 的 accept，例如 image/* */
  accept?: string;
  /** 允许一次选多个文件（附件管理页用），默认单选，成功后自动关闭 */
  multiple?: boolean;
  /** 上传场景：内置场景或插件页面场景（plugin:admin|uc|frontend:<slug>:<path>） */
  scene?: string;
  /** 场景目录名，相册上传时传相册名称 */
  folder?: string;
  /** 是否显示「从附件库选择」页签 */
  showLibrary?: boolean;
  /** 是否显示「URL 下载」页签（服务端抓取远端文件，附件页使用） */
  showUrlImport?: boolean;
  /** 打开时预先放好的文件（编辑器粘贴 / 拖拽进来的图片），确认存储库后再上传 */
  initialFile?: File | null;
  /** 打开时默认停留的页签 */
  initialTab?: TabKey;
}) {
  const [tab, setTab] = useState<TabKey>('upload');
  const [staged, setStaged] = useState<File | null>(null);
  const [policies, setPolicies] = useState<PolicyItem[]>([]);
  const [policyId, setPolicyId] = useState('');
  const [policyLoading, setPolicyLoading] = useState(false);
  const [policyError, setPolicyError] = useState('');
  /** 全局单文件上限（MB）：选文件时先校验，不用等传完再被拒 */
  const [maxMb, setMaxMb] = useState(0);
  /** 允许的扩展名（服务端白名单）：不支持的格式直接跳过 */
  const [allowedExts, setAllowedExts] = useState<string[]>([]);
  const [fileError, setFileError] = useState('');
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [urlValue, setUrlValue] = useState('');
  const [urlBusy, setUrlBusy] = useState(false);
  const [urlError, setUrlError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  // 每次打开都重新拉一次策略：后台刚改完默认库马上就能生效
  useEffect(() => {
    if (!open) return;
    setTab(initialTab ?? 'upload');
    setStaged(initialFile ?? null);
    let alive = true;
    setPolicyLoading(true);
    setPolicyError('');
    api<{
      list: PolicyItem[];
      maxMb?: number;
      allowedExts?: string[];
      defaults: { scene?: string | null };
    }>(`/api/upload/policies${scene ? `?scene=${encodeURIComponent(scene)}` : ''}`)
      .then((data) => {
        if (!alive) return;
        const list = Array.isArray(data.list) ? data.list : [];
        setPolicies(list);
        setMaxMb(Number(data.maxMb) || 0);
        setAllowedExts(Array.isArray(data.allowedExts) ? data.allowedExts : []);
        // 优先用该场景在设置里指定的库，否则用列表首项（优先级 0 最高）
        const preferred = data.defaults?.scene || list[0]?.id || '';
        setPolicyId(preferred && list.some((item) => item.id === preferred) ? preferred : '');
      })
      .catch((err) => {
        if (alive) setPolicyError(err instanceof Error ? err.message : '读取存储库失败');
      })
      .finally(() => {
        if (alive) setPolicyLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, scene, initialFile, initialTab]);

  // 关闭后清空上传队列与页签，下次打开是干净状态
  useEffect(() => {
    if (open) return;
    setTab('upload');
    setStaged(null);
    setQueue([]);
    setDragging(false);
    setUrlValue('');
    setUrlError('');
    setFileError('');
    if (fileRef.current) fileRef.current.value = '';
  }, [open]);

  async function startUploads(files: File[]) {
    if (files.length === 0) return;
    const selected = multiple ? files : files.slice(0, 1);
    // 先在本地过滤：超大小 / 扩展名不支持的直接提示，不发起上传
    const compactScene = scene === 'login' || scene === 'logo';
    const globalBytes = maxMb > 0 ? maxMb * 1024 * 1024 : 0;
    const policyBytes = policies.find((item) => item.id === policyId)?.maxSize ?? 0;
    // 登录图标 / 头像会由服务端自动缩小并压缩到 1MB 内 原始图片统一放宽到 10MB
    const limitBytes = compactScene
      ? 10 * 1024 * 1024
      : globalBytes > 0 && policyBytes > 0
        ? Math.min(globalBytes, policyBytes)
        : globalBytes || policyBytes;
    const extOf = (file: File) => {
      const name = file.name.toLowerCase();
      const index = name.lastIndexOf('.');
      return index >= 0 ? name.slice(index + 1) : '';
    };
    const acceptParts = (accept ?? '')
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean);
    /** 扩展名白名单 + accept 声明双重校验 */
    const typeAllowed = (file: File) => {
      const ext = extOf(file);
      if (allowedExts.length > 0 && !allowedExts.includes(ext)) return false;
      if (acceptParts.length === 0 || !file.type) return true;
      const mime = file.type.toLowerCase();
      return acceptParts.some((part) => {
        if (part.startsWith('.')) return `.${ext}` === part;
        if (part.endsWith('/*')) return mime.startsWith(part.slice(0, -1));
        return mime === part;
      });
    };
    const oversize: File[] = [];
    const badType: File[] = [];
    const picked = selected.filter((file) => {
      if (compactScene && file.type && !file.type.startsWith('image/')) {
        badType.push(file);
        return false;
      }
      if (limitBytes > 0 && file.size > limitBytes) {
        oversize.push(file);
        return false;
      }
      if (!typeAllowed(file)) {
        badType.push(file);
        return false;
      }
      return true;
    });
    const messages: string[] = [];
    if (oversize.length > 0) {
      messages.push(
        compactScene
          ? `图片文件不能超过 ${formatSize(limitBytes)} 已跳过：${oversize.map((file) => file.name).join('、')}`
          : `超过单文件上限 ${formatSize(limitBytes)} 已跳过：${oversize.map((file) => file.name).join('、')}`
      );
    }
    if (badType.length > 0) {
      messages.push(
        compactScene
          ? `仅支持图片格式 已跳过：${badType.map((file) => file.name).join('、')}`
          : `不支持的文件类型 已跳过：${badType.map((file) => file.name).join('、')}`
      );
    }

    setFileError(messages.join('；'));
    if (picked.length === 0) return;

    const items: QueueItem[] = picked.map((file, index) => ({
      key: `${Date.now().toString(36)}-${index}-${file.name}`,
      name: file.name,
      size: file.size,
      percent: 0,
      status: 'uploading',
    }));
    setQueue((prev) => [...prev, ...items]);

    for (let index = 0; index < picked.length; index++) {
      const item = items[index];
      const file = picked[index];
      try {
        const data = await uploadFile(file, {
          policyId: policyId || null,
          scene,
          folder,
          onProgress: (percent) =>
            setQueue((prev) => prev.map((row) => (row.key === item.key ? { ...row, percent } : row))),
        });
        setQueue((prev) =>
          prev.map((row) =>
            row.key === item.key ? { ...row, percent: 100, status: 'done' as const } : row
          )
        );
        onSelect(data.url, 'upload', { name: file.name, mimeType: file.type || null });
        // 单文件模式：直接把结果交回调用方并关闭，保持原来的使用手感
        if (!multiple) {
          onClose();
          break;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : '上传失败 请重试';
        setQueue((prev) =>
          prev.map((row) =>
            row.key === item.key ? { ...row, status: 'error' as const, error: message } : row
          )
        );
        if (!multiple) break;
      }
    }
    if (fileRef.current) fileRef.current.value = '';
  }

  async function handleUrlImport() {
    const target = urlValue.trim();
    if (!target || urlBusy) return;
    setUrlBusy(true);
    setUrlError('');
    try {
      const data = await api<{ url: string }>('/api/upload/from-url', {
        method: 'POST',
        body: JSON.stringify({
          url: target,
          policyId: policyId || null,
          scene,
          folder,
        }),
      });
      let remoteName: string | undefined;
      try {
        const pathname = new URL(target).pathname;
        const base = decodeURIComponent(pathname.split('/').pop() || '');
        if (base) remoteName = base;
      } catch {
        /* 非标准地址时由调用方按 URL 末段兜底 */
      }
      onSelect(data.url, 'upload', remoteName ? { name: remoteName } : undefined);
      setUrlValue('');
      if (!multiple) onClose();
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : '下载失败 请检查地址');
    }
    setUrlBusy(false);
  }

  function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    void startUploads(Array.from(fileList));
  }

  const uploading = queue.some((item) => item.status === 'uploading');
  // 当前场景可用的上传方式：本地上传常驻，附件库与 URL 下载按需开启
  const visibleTabs = TABS.filter((item) =>
    item.key === 'library' ? showLibrary : item.key === 'url' ? showUrlImport : true
  );

  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-4xl">
      <div className="space-y-3">
        {/* 存储库选择：平铺徽章，选中打勾；从附件库选择时不需要选落点，隐藏 */}
        {tab !== 'library' && (
          <div className="anim-fade-in space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs text-fg-muted">
            <Database className="h-3.5 w-3.5" />
            存储库
            <span className="text-fg-muted/70">（默认选中「设置 → 附件 → 存储」里为该场景指定的库）</span>
          </div>
          {policyLoading ? (
            <div className="flex items-center gap-2 py-1 text-xs text-fg-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              读取存储库
            </div>
          ) : policies.length === 0 ? (
            <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-600">
              {policyError || '没有可用的存储库 将写入本地存储'}
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {policies.map((policy) => {
                const active = policy.id === policyId;
                return (
                  <button
                    key={policy.id}
                    type="button"
                    onClick={() => setPolicyId(policy.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition-all duration-200 active:scale-95 ${
                      active
                        ? 'border-primary bg-primary/10 font-medium text-primary'
                        : 'border-line text-fg-muted hover:border-primary/50 hover:text-fg'
                    }`}
                  >
                    <Database className="h-3.5 w-3.5" />
                    {policy.displayName}
                    {active && <Check className="h-3.5 w-3.5" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        )}

        {/* 页签：与设置页同一套分段按钮，只渲染当前场景可用的方式 */}
        {visibleTabs.length > 1 && (
          <div className="flex gap-1 rounded-lg border border-line bg-bg-secondary p-1">
            {visibleTabs.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`flex flex-1 items-center justify-center gap-2 rounded px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] ${
                  tab === key ? 'bg-bg text-primary shadow-sm' : 'text-fg-muted hover:text-fg'
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
          </div>
        )}

        {tab === 'library' && showLibrary ? (
          <AttachmentPickerBody
            onPick={(item) => {
              onSelect(item.url, 'library', { name: item.name, mimeType: item.mimeType });
              if (!multiple) onClose();
            }}
          />
        ) : tab === 'url' && showUrlImport ? (
          <div className="space-y-2">
            <label className="text-xs text-fg-muted">远程文件地址</label>
            <div className="flex items-center gap-2">
              <input
                autoFocus
                value={urlValue}
                onChange={(e) => setUrlValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleUrlImport();
                  }
                }}
                placeholder="https://example.com/image.png"
                className="min-w-0 flex-1 rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 placeholder:text-fg-muted/60 focus:border-primary focus:ring-2 focus:ring-primary/20"
              />
              <button
                type="button"
                onClick={() => void handleUrlImport()}
                disabled={urlBusy || !urlValue.trim()}
                className="liquid-btn liquid-btn-sm inline-flex shrink-0 items-center gap-1.5 disabled:cursor-not-allowed"
              >
                {urlBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {urlBusy ? '下载中' : '下载'}
              </button>
            </div>
            {urlError && (
              <div className="anim-fade-in rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">
                {urlError}
              </div>
            )}
            <p className="text-xs leading-relaxed text-fg-muted">
              服务端会安全抓取该地址 拒绝内网地址与超大文件 下载后按附件规则校验类型并入库 落点用上方选择的存储库
            </p>
          </div>
        ) : (
          <>
            {staged && (
              <div className="anim-fade-in flex items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2.5">
                <span className="min-w-0 flex-1 truncate text-sm" title={staged.name}>
                  {staged.name}
                  <span className="ml-2 text-xs text-fg-muted">{formatSize(staged.size)}</span>
                </span>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStaged(null)}
                    className="rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:bg-bg-secondary active:scale-95"
                  >
                    移除
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const file = staged;
                      setStaged(null);
                      void startUploads([file]);
                    }}
                    className="liquid-btn liquid-btn-sm"
                  >
                    开始上传
                  </button>
                </div>
              </div>
            )}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                handleFiles(e.dataTransfer.files);
              }}
              onClick={() => fileRef.current?.click()}
              className={`flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center transition-all duration-300 active:scale-[0.99] ${
                dragging ? 'border-primary bg-primary/5' : 'border-line hover:border-primary/60 hover:bg-bg-secondary/50'
              }`}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary transition-transform duration-300">
                <UploadCloud className="h-5 w-5" />
              </span>
              <p className="text-sm">
                拖拽文件到这里 或 <span className="text-primary">点击选择</span>
              </p>
              <p className="text-xs text-fg-muted">
                单文件上限 {maxMb > 0 ? `${maxMb}MB` : '按后台设置'} 超过 8MB 自动分片上传 不会因为网关超时中断
              </p>
              <input
                ref={fileRef}
                type="file"
                accept={accept}
                multiple={multiple}
                className="hidden"
                onChange={(e) => handleFiles(e.target.files)}
              />
            </div>

            {fileError && (
              <div className="anim-fade-in rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">
                {fileError}
              </div>
            )}

            {queue.length > 0 && (
              <div className="space-y-2">
                {queue.map((item) => (
                  <div
                    key={item.key}
                    className="anim-fade-in rounded-lg border border-line bg-bg px-3 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="min-w-0 flex-1 truncate text-sm" title={item.name}>
                        {item.name}
                      </span>
                      <span className="shrink-0 text-xs text-fg-muted">
                        {item.status === 'uploading' && `${item.percent}%`}
                        {item.status === 'done' && (
                          <span className="inline-flex items-center gap-1 text-primary">
                            <Check className="h-3.5 w-3.5" />
                            完成
                          </span>
                        )}
                        {item.status === 'error' && (
                          <span className="inline-flex items-center gap-1 text-red-500">
                            <X className="h-3.5 w-3.5" />
                            {item.error ?? '失败'}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-bg-secondary">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          item.status === 'error' ? 'bg-red-400' : 'bg-primary'
                        }`}
                        style={{ width: `${item.status === 'error' ? 100 : item.percent}%` }}
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-fg-muted">{formatSize(item.size)}</p>
                  </div>
                ))}
                {uploading && (
                  <p className="flex items-center gap-1.5 text-xs text-fg-muted">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在上传 请勿关闭
                  </p>
                )}
              </div>
            )}

            {queue.length === 0 && (
              <div className="flex items-center gap-2 rounded border border-line bg-bg-secondary px-3.5 py-2.5 text-xs text-fg-muted">
                <FileQuestion className="h-3.5 w-3.5 shrink-0" />
                上传完成后会自动填入当前字段，也可以切到「从附件库选择」直接用已有文件
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
