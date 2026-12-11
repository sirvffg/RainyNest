// components/admin/Select.tsx — 统一自定义下拉（白底面板 + 选中勾选 + 动画）
// 面板渲染到 body 并用 fixed 定位，避免被 Modal / 抽屉的 overflow 裁剪，空间不足时自动向上展开

'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
}

interface PanelPos {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
}

const PANEL_MAX_HEIGHT = 240;

export default function Select({
  value,
  onChange,
  options,
  placeholder = '请选择',
  ariaLabel,
  className = '',
  disabled = false,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [pos, setPos] = useState<PanelPos | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const current = options.find((option) => option.value === value);

  useEffect(() => setMounted(true), []);

  const updatePos = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const panelHeight = Math.min(PANEL_MAX_HEIGHT, options.length * 38 + 12);
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < panelHeight + 16 && rect.top > panelHeight + 16;
    setPos({
      left: rect.left,
      width: rect.width,
      ...(openUp
        ? { bottom: window.innerHeight - rect.top + 8 }
        : { top: rect.bottom + 8 }),
    });
  };

  useEffect(() => {
    if (!open) return;
    updatePos();

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onReflow = () => updatePos();

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onReflow);
      window.removeEventListener('scroll', onReflow, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, options.length]);

  return (
    <div className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        className="flex h-[38px] w-full cursor-pointer items-center justify-between gap-2 rounded border border-line bg-bg pl-3 pr-2.5 text-sm outline-none transition-all duration-200 hover:border-primary/50 hover:bg-bg-secondary/40 focus:border-primary focus:ring-2 focus:ring-blue-500/20 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span className={`truncate ${current ? '' : 'text-slate-400'}`}>
          {current?.label ?? placeholder}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-fg-muted transition-transform duration-300 ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open &&
        mounted &&
        pos &&
        createPortal(
          <div
            ref={panelRef}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              left: pos.left,
              width: pos.width,
              top: pos.top,
              bottom: pos.bottom,
              maxHeight: PANEL_MAX_HEIGHT,
            }}
            className="anim-dropdown z-[80] overflow-y-auto rounded-xl border border-line bg-bg p-1.5 shadow-[0_12px_30px_rgba(15,23,42,0.12)]"
          >
            {options.map((option, index) => {
              const active = option.value === value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                  style={{ animationDelay: `${index * 25}ms` }}
                  className={`anim-dropdown-item flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors duration-150 ${
                    active
                      ? 'bg-primary/10 font-medium text-primary'
                      : 'text-fg hover:bg-bg-secondary'
                  }`}
                >
                  <span className="truncate">{option.label}</span>
                  {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}
