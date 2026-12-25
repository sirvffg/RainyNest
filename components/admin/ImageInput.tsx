'use client';

import { useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import UploadDialog from '@/components/shared/UploadDialog';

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
}) {
  const [open, setOpen] = useState(false);

  const dialog = (
    <UploadDialog
      open={open}
      onClose={() => setOpen(false)}
      onSelect={onChange}
      title={uploadText}
      accept="image/*"
      scene={scene}
      folder={folder}
    />
  );

  if (uploadOnly) {
    return (
      <div className="flex items-center gap-3">
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={value}
            alt="预览"
            className="anim-scale-in h-14 w-14 shrink-0 rounded-full border border-line object-cover"
          />
        ) : (
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-dashed border-line bg-bg-secondary text-fg-muted">
            <ImagePlus className="h-5 w-5" />
          </span>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-2 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
          >
            <ImagePlus className="h-4 w-4" />
            {value ? '更换头像' : uploadText}
          </button>
          {value ? (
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
        {dialog}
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
        onClick={() => setOpen(true)}
        className="flex shrink-0 items-center gap-1.5 rounded border border-line px-2.5 py-2 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
      >
        <ImagePlus className="h-4 w-4" />
        <span className="hidden sm:inline">上传</span>
      </button>
      {dialog}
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
