'use client';

import { useRef, useState } from 'react';
import { ImagePlus, Loader2, Trash2 } from 'lucide-react';
import UploadDialog from '@/components/shared/UploadDialog';
import { uploadFile } from '@/lib/upload/client';

const MAX_AVATAR_BYTES = 10 * 1024 * 1024;

function formatSize(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

// 统一图片输入框：既能手填 URL，也能打开全站统一上传弹窗（可选存储库 / 从附件库插入）
export default function ImageInput({
  value,
  onChange,
  placeholder = '输入图片 URL 或点击上传',
  preview = true,
  scene,
  folder,
  uploadOnly = false,
  uploadText = '上传图片',
  simpleUpload = false,
  directUpload,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  preview?: boolean;
  /** 上传场景：相册 / 友链 / 说说 / 文章，决定本地根目录库的归档子目录 */
  scene?: 'attachment' | 'gallery' | 'friend_link' | 'moment' | 'post' | 'login' | 'logo';
  /** 相册名称（scene=gallery 时用于生成 gallery/<相册名称>） */
  folder?: string;
  /** 只显示上传框与预览 不提供手填链接输入框（头像等只需要上传的场景） */
  uploadOnly?: boolean;
  /** 上传按钮文案 */
  uploadText?: string;
  /** 普通上传：直接弹出系统文件选择框并上传 不打开统一上传窗口 */
  simpleUpload?: boolean;
  /** 直传指定接口：浏览器原生选择框上传 不进附件库（如站点 logo / favicon 固定文件名落盘） */
  directUpload?: { url: string; fields?: Record<string, string> };
}) {
  const [open, setOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const nativePicker = simpleUpload || Boolean(directUpload);

  function openPicker() {
    if (uploading) return;
    if (nativePicker) {
      setError('');
      fileRef.current?.click();
      return;
    }
    setOpen(true);
  }

  async function handlePick(file: File) {
    setError('');
    if (file.type && !file.type.startsWith('image/')) {
      setError('仅支持图片格式（JPEG / PNG / GIF / WebP / AVIF）');
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setError(`图片文件不能超过 ${formatSize(MAX_AVATAR_BYTES)}`);
      return;
    }
    setUploading(true);
    setPercent(0);
    try {
      if (directUpload) {
        const form = new FormData();
        form.append('file', file);
        for (const [key, value] of Object.entries(directUpload.fields ?? {})) form.append(key, value);
        const res = await fetch(directUpload.url, { method: 'POST', body: form });
        const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
        if (!res.ok || !data.url) throw new Error(data.error || '上传失败 请稍后重试');
        onChange(data.url);
        return;
      }
      const data = await uploadFile(file, {
        scene: scene ?? 'logo',
        disableChunk: true,
        onProgress: setPercent,
      });
      onChange(data.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败 请稍后重试');
    } finally {
      setUploading(false);
      setPercent(0);
    }
  }

  if (uploadOnly) {
    return (
      <div className="space-y-1.5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={openPicker}
            disabled={uploading}
            title={uploadText}
            aria-label={uploadText}
            className="relative shrink-0 overflow-hidden rounded-full transition-transform duration-200 hover:scale-[1.03] active:scale-95 disabled:cursor-wait disabled:opacity-70"
          >
            {value ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={value}
                alt="预览"
                className="anim-scale-in h-14 w-14 rounded-full border border-line object-cover"
              />
            ) : (
              <span className="flex h-14 w-14 items-center justify-center rounded-full border border-dashed border-line bg-bg-secondary text-fg-muted">
                <ImagePlus className="h-5 w-5" />
              </span>
            )}
            {uploading && (
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-[10px] font-medium text-white">
                {percent}%
              </span>
            )}
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openPicker}
              disabled={uploading}
              className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-2 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
              {uploading ? `上传中 ${percent}%` : value ? '更换头像' : uploadText}
            </button>
            {value && !uploading ? (
              <button
                type="button"
                onClick={() => onChange('')}
                className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-2 text-xs text-fg-muted transition-all duration-200 hover:border-red-400 hover:text-red-500 active:scale-95"
              >
                <Trash2 className="h-4 w-4" />
                移除
              </button>
            ) : null}
          </div>
        </div>
        {uploading && (
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-bg-secondary">
            <div
              className="h-full rounded-full bg-primary transition-all duration-200"
              style={{ width: `${percent}%` }}
            />
          </div>
        )}
        {error && <p className="anim-fade-in text-xs text-red-500">{error}</p>}
        {nativePicker ? (
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handlePick(file);
            }}
          />
        ) : (
          <UploadDialog
            open={open}
            onClose={() => setOpen(false)}
            onSelect={onChange}
            title={uploadText}
            accept="image/*"
            scene={scene}
            folder={folder}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="min-w-0 flex-1 rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
      />
      <button
        type="button"
        title="上传图片"
        onClick={openPicker}
        className="flex shrink-0 items-center gap-1.5 rounded border border-line px-2.5 py-2 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
      >
        <ImagePlus className="h-4 w-4" />
        <span className="hidden sm:inline">上传</span>
      </button>
      {nativePicker ? (
        <>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handlePick(file);
            }}
          />
          {uploading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" /> : null}
        </>
      ) : (
        <UploadDialog
          open={open}
          onClose={() => setOpen(false)}
          onSelect={onChange}
          title={uploadText}
          accept="image/*"
          scene={scene}
          folder={folder}
        />
      )}
      {preview && value ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={value}
          alt="预览"
          className="anim-scale-in h-9 w-9 shrink-0 rounded border border-line object-cover"
        />
      ) : null}
    </div>
  );
}
