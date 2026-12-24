// components/shared/AttachmentPicker.tsx — 附件选择器（弹窗 + 可内嵌列表体）
// 复用 /api/console/attachments（仅 status=active），支持搜索 / 分页 / 网格预览，
// 点击卡片即回调选中项。文章封面、说说配图、统一上传弹窗共用这一份实现。
'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, FileQuestion, Image as ImageIcon, Loader2, Search } from 'lucide-react';
import Modal from '@/components/admin/Modal';
import { api, formatDate } from '@/components/admin/utils';

export interface AttachmentPickerItem {
  id: string;
  name: string;
  url: string;
  mimeType: string | null;
  size: number;
  createdAt: string;
  uploader?: { displayName: string; username: string } | null;
}

const PAGE_SIZE = 24;

function formatSize(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function isImage(mime: string | null): boolean {
  return !!mime && mime.startsWith('image/');
}

/**
 * 附件库列表体：搜索 / 分页 / 网格。
 * 单独抽出来是为了能内嵌进统一上传弹窗，弹窗关闭时随父组件卸载，不需要额外重置状态。
 */
export function AttachmentPickerBody({
  onPick,
}: {
  /** 点击卡片：返回完整附件信息（调用方决定取 URL 还是其它字段） */
  onPick: (item: AttachmentPickerItem) => void;
}) {
  const [list, setList] = useState<AttachmentPickerItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [keyword, setKeyword] = useState('');
  const [error, setError] = useState('');
  /** 存储库筛选：空表示全部，其余按存储库（策略 ID / none）过滤 */
  const [storage, setStorage] = useState('');
  const [storages, setStorages] = useState<
    { policyId: string; storage: string; displayName: string; count: number }[]
  >([]);

  const load = useCallback(async (targetPage: number, search: string, targetStorage: string) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        page: String(targetPage),
        size: String(PAGE_SIZE),
        status: 'active',
      });
      if (search) params.set('q', search);
      if (targetStorage) params.set('policy', targetStorage);
      const data = await api<{
        list: AttachmentPickerItem[];
        total: number;
        pages: number;
        storages?: { policyId: string; storage: string; displayName: string; count: number }[];
      }>(`/api/console/attachments?${params.toString()}`);
      setList(Array.isArray(data.list) ? data.list : []);
      setTotal(data.total ?? 0);
      setPages(data.pages || 1);
      setStorages(Array.isArray(data.storages) ? data.storages : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载附件失败');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load(page, keyword, storage);
  }, [page, keyword, storage, load]);

  return (
    <div className="space-y-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setKeyword(q.trim());
        }}
        className="flex items-center gap-2"
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索文件名 / URL"
            className="w-full rounded border border-line bg-bg py-2 pl-8 pr-3 text-sm outline-none transition-all duration-200 placeholder:text-fg-muted/60 focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
        </div>
        <button type="submit" className="liquid-btn liquid-btn-sm shrink-0">
          搜索
        </button>
      </form>

      {/* 存储库筛选：全部 + 每个已用到的存储 */}
      {storages.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setStorage('');
              setPage(1);
            }}
            className={`rounded-full border px-2.5 py-1 text-[11px] transition-all duration-200 active:scale-95 ${
              storage === ''
                ? 'border-primary bg-primary/10 font-medium text-primary'
                : 'border-line text-fg-muted hover:border-primary/50 hover:text-fg'
            }`}
          >
            全部
          </button>
          {storages.map((item) => {
            const key = item.policyId || 'none';
            const active = storage === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setStorage(key);
                  setPage(1);
                }}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition-all duration-200 active:scale-95 ${
                  active
                    ? 'border-primary bg-primary/10 font-medium text-primary'
                    : 'border-line text-fg-muted hover:border-primary/50 hover:text-fg'
                }`}
              >
                {item.displayName}
                <span className="text-fg-muted/70">{item.count}</span>
              </button>
            );
          })}
        </div>
      )}

      {error && (
        <div className="anim-fade-in rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16 text-fg-muted">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          加载中
        </div>
      ) : list.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-line py-16 text-fg-muted">
          <ImageIcon className="h-8 w-8 opacity-50" />
          <span className="text-sm">没有可用的附件</span>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
          {list.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onPick(item)}
              title={`${item.name} · 点击选用`}
              className="anim-fade-in group overflow-hidden rounded-lg border border-line bg-bg text-left transition-all duration-300 hover:border-primary/60 hover:shadow-md active:scale-[0.98]"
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
                    <FileQuestion className="h-6 w-6" />
                  </div>
                )}
                <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-primary/0 text-white opacity-0 transition-all duration-200 group-hover:bg-primary/20 group-hover:opacity-100">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-white shadow">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                </span>
              </div>
              <div className="space-y-0.5 p-1.5">
                <p className="truncate text-[11px] font-medium" title={item.name}>
                  {item.name}
                </p>
                <p className="truncate text-[10px] text-fg-muted">
                  {formatSize(item.size)} · {formatDate(item.createdAt)}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between gap-3 pt-1">
        <span className="text-xs text-fg-muted">共 {total} 个可用附件</span>
        {pages > 1 && (
          <div className="flex items-center gap-3">
            <button
              type="button"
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
              type="button"
              disabled={page >= pages || loading}
              onClick={() => setPage((p) => Math.min(pages, p + 1))}
              className="rounded border border-line px-3 py-1.5 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
            >
              下一页
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AttachmentPicker({
  open,
  onClose,
  onSelect,
  title = '从附件库选择',
}: {
  open: boolean;
  onClose: () => void;
  /** 选中回调：返回附件 URL（组件内部已自动关闭弹窗） */
  onSelect: (url: string) => void;
  title?: string;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      maxWidth="max-w-4xl"
      footer={
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
          >
            关闭
          </button>
        </div>
      }
    >
      <AttachmentPickerBody
        onPick={(item) => {
          onSelect(item.url);
          onClose();
        }}
      />
    </Modal>
  );
}
