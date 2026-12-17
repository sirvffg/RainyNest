'use client';

// components/admin/DropdownMenu.tsx — 通用下拉菜单
// 面板 portal 到 body 并用 fixed 定位，避免被卡片 / Modal 的 overflow 裁剪，空间不足时自动向上展开
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';

export interface DropdownItem {
  key: string;
  label: string;
  icon?: LucideIcon;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

interface Props {
  items: DropdownItem[];
  trigger?: React.ReactNode;
  triggerClassName?: string;
  ariaLabel?: string;
  align?: 'left' | 'right';
  disabled?: boolean;
}

const PANEL_WIDTH = 176;
const MAX_PANEL_HEIGHT = 260;

export default function DropdownMenu({
  items,
  trigger,
  triggerClassName = 'rounded p-1 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-fg',
  ariaLabel = '更多操作',
  align = 'left',
  disabled = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    const triggerEl = triggerRef.current;
    if (!triggerEl) return;
    const rect = triggerEl.getBoundingClientRect();
    const panelHeight = Math.min(MAX_PANEL_HEIGHT, items.length * 36 + 12);
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < panelHeight + 12 && rect.top > panelHeight + 12;
    const left = Math.max(
      8,
      Math.min(
        align === 'right' ? rect.right - PANEL_WIDTH : rect.left,
        window.innerWidth - PANEL_WIDTH - 8
      )
    );
    setPos({
      left,
      ...(openUp ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
    });

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const close = () => setOpen(false);

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open, items.length, align]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        className={`${triggerClassName} active:scale-95 disabled:cursor-not-allowed disabled:opacity-50`}
      >
        {trigger}
      </button>
      {open &&
        mounted &&
        pos &&
        createPortal(
          <div
            ref={panelRef}
            role="menu"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              left: pos.left,
              width: PANEL_WIDTH,
              top: pos.top,
              bottom: pos.bottom,
              maxHeight: MAX_PANEL_HEIGHT,
              zIndex: 70,
            }}
            className="anim-dropdown overflow-y-auto rounded-xl border border-line bg-bg p-1.5 shadow-[0_12px_30px_rgba(15,23,42,0.12)]"
          >
            {items.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => {
                    setOpen(false);
                    item.onSelect();
                  }}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40 ${
                    item.danger
                      ? 'text-red-500 hover:bg-red-50'
                      : 'text-fg hover:bg-bg-secondary'
                  }`}
                >
                  {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
