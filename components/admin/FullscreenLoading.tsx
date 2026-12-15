'use client';

// components/admin/FullscreenLoading.tsx — 全屏等待遮罩（改名等耗时操作期间挡住交互）
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';

export default function FullscreenLoading({ show, text = '正在处理…' }: { show: boolean; text?: string }) {
  if (!show) return null;
  return createPortal(
    <div className="anim-fade-in fixed inset-0 z-[120] flex flex-col items-center justify-center gap-3 bg-bg/75 backdrop-blur-md">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
      <p className="m-0 text-sm text-fg-muted">{text}</p>
    </div>,
    document.body
  );
}
