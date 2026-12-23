// components/admin/ConfirmDialog.tsx — 确认弹窗（遮罩 + scale-in 入场 + fade-out 退场）

'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Warning, CircleNotch } from '@phosphor-icons/react';

interface ConfirmDialogProps {
  open: boolean;
  title?: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  loading?: boolean;
  /** 附加内容（如引用列表、勾选项），渲染在提示文案下方 */
  children?: React.ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmDialog({
  open,
  title = '确认操作',
  message = '',
  confirmText = '确定',
  cancelText = '取消',
  loading = false,
  children,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [phase, setPhase] = useState<'closed' | 'in' | 'out'>('closed');

  useEffect(() => {
    if (open) setPhase('in');
    else setPhase((prev) => (prev === 'closed' ? 'closed' : 'out'));
  }, [open]);

  useEffect(() => {
    if (phase !== 'out') return;
    const t = setTimeout(() => setPhase('closed'), 200);
    return () => clearTimeout(t);
  }, [phase]);

  useEffect(() => {
    if (phase !== 'in') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [phase, onCancel]);

  // 挂载后 portal 到 body：父级动画的 transform 会让 fixed 相对内容区定位 遮罩会盖不到顶栏
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  if (phase === 'closed' || !mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div
        className={`absolute inset-0 bg-black/30 backdrop-blur-md ${phase === 'out' ? 'anim-fade-out [animation-duration:180ms]' : 'anim-fade-in [animation-duration:250ms]'}`}
        onClick={onCancel}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        className={`relative w-full max-w-[320px] overflow-hidden rounded-2xl border border-line/70 bg-bg/85 shadow-[0_24px_64px_-16px_rgba(0,0,0,0.45)] backdrop-blur-2xl ${phase === 'out' ? 'anim-dialog-out' : 'anim-dialog-in'}`}
      >
        {/* 内容区：macOS 居中排版 */}
        <div className="flex flex-col items-center px-6 pb-5 pt-6 text-center">
          <span
            className={`flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-500 ${phase === 'out' ? '' : 'anim-dialog-in [animation-delay:60ms] [animation-duration:300ms]'}`}
          >
            <Warning className="h-6 w-6" weight="fill" />
          </span>
          <h3 className="mt-4 text-[15px] font-semibold tracking-tight">{title}</h3>
          {message && (
            <p className="mt-1.5 break-words text-[13px] leading-relaxed text-fg-muted">{message}</p>
          )}
          {children}
        </div>

        {/* 发丝分割线 + 双等宽按钮 */}
        <div className="grid grid-cols-2 divide-x divide-line border-t border-line">
          <button
            onClick={onCancel}
            disabled={loading}
            className="py-3 text-[13px] font-normal text-fg transition-colors duration-150 hover:bg-bg-secondary active:bg-bg-secondary/80 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {cancelText}
          </button>
          <button
            onClick={onConfirm}
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 py-3 text-[13px] font-semibold text-red-500 transition-colors duration-150 hover:bg-red-50 active:bg-red-50/80 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading && <CircleNotch className="h-4 w-4 animate-spin" weight="bold" />}
            {confirmText}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
