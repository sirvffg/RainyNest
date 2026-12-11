'use client';

import { useEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];
const pad = (n: number) => String(n).padStart(2, '0');
const ITEM_H = 32;

interface Props {
  /** datetime-local 格式值 空串表示未选择 */
  value: string;
  /** 最小可选时间 datetime-local 格式 */
  min: string;
  onChange: (value: string) => void;
  onClear: () => void;
}

/** 苹果风格定时时间选择器 日历 + 时/分滚动列 */
export function ScheduleTimePicker({ value, min, onChange, onClear }: Props) {
  const [open, setOpen] = useState(false);
  // 下方空间不足时向上弹出
  const [openUp, setOpenUp] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const hourRef = useRef<HTMLDivElement>(null);
  const minRef = useRef<HTMLDivElement>(null);

  const cur = value ? new Date(value) : new Date();
  const [viewYear, setViewYear] = useState(cur.getFullYear());
  const [viewMonth, setViewMonth] = useState(cur.getMonth());

  // 无值时激活当前时分
  const hour = cur.getHours();
  const minute = cur.getMinutes();
  const selectedDay = value ? new Date(value).getDate() : null;
  const minDate = min ? new Date(min) : null;
  const today = new Date();

  // 打开时对准当前值月份 并把时/分列滚到选中项居中
  useEffect(() => {
    if (!open) return;
    // 视口下方放不下面板（约 450px）且上方足够时向上弹
    const rect = wrapRef.current?.getBoundingClientRect();
    if (rect) setOpenUp(window.innerHeight - rect.bottom < 450 && rect.top > 450);
    const base = value ? new Date(value) : new Date();
    setViewYear(base.getFullYear());
    setViewMonth(base.getMonth());
    requestAnimationFrame(() => {
      for (const [ref, idx] of [
        [hourRef, base.getHours()],
        [minRef, base.getMinutes()],
      ] as const) {
        const el = ref.current;
        if (el) el.scrollTop = Math.max(0, idx * ITEM_H - (el.clientHeight - ITEM_H) / 2);
      }
    });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // 外部点击 / Escape 关闭
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  /** 组合值并夹到 min 之后 */
  function compose(day: number, h: number, m: number) {
    const composed = `${viewYear}-${pad(viewMonth + 1)}-${pad(day)}T${pad(h)}:${pad(m)}`;
    if (minDate && new Date(composed).getTime() < minDate.getTime()) return min;
    return composed;
  }

  // 月历格子：周一起始 前后补灰格
  const cells = (() => {
    const first = new Date(viewYear, viewMonth, 1);
    const offset = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const daysPrev = new Date(viewYear, viewMonth, 0).getDate();
    const list: { day: number; muted: boolean }[] = [];
    for (let i = offset - 1; i >= 0; i--) list.push({ day: daysPrev - i, muted: true });
    for (let d = 1; d <= daysInMonth; d++) list.push({ day: d, muted: false });
    while (list.length % 7 !== 0 || list.length < 42) {
      list.push({ day: list.length - offset - daysInMonth + 1, muted: true });
      if (list.length >= 42) break;
    }
    return list.slice(0, 42);
  })();

  const fmt = (v: string) => {
    const d = v ? new Date(v) : null;
    return d
      ? `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
      : '选择时间';
  };

  return (
    <div ref={wrapRef} className="relative">
      {/* 触发框 苹果分段样式 年份高亮 */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center gap-2 rounded-xl border bg-bg px-3 py-2.5 text-left transition-all duration-200 ${
          open ? 'border-primary ring-2 ring-blue-500/25' : 'border-line hover:border-primary/60'
        }`}
      >
        <CalendarDays className="h-4 w-4 shrink-0 text-primary" />
        <span className="flex-1 truncate font-mono text-sm tabular-nums text-fg">
          <span className="rounded bg-primary px-1 py-0.5 text-white">{value ? cur.getFullYear() : '----'}</span>
          {value ? `/${pad(cur.getMonth() + 1)}/${pad(cur.getDate())} ${pad(cur.getHours())}:${pad(cur.getMinutes())}` : ''}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-fg-muted transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {/* 下拉面板 */}
      {open && (
        <div
          className={`anim-scale-in absolute left-0 right-0 z-50 rounded-2xl border border-line bg-bg p-3 shadow-[0_18px_50px_rgba(15,23,42,0.22)] ${
            openUp ? 'bottom-full mb-2 origin-bottom' : 'top-full mt-2 origin-top'
          }`}
        >
          <div className="flex gap-2">
            {/* 日历 */}
            <div className="min-w-0 flex-1">
              <div className="mb-1.5 flex items-center justify-between">
                <button
                  type="button"
                  aria-label="上一月"
                  onClick={() => {
                    const d = new Date(viewYear, viewMonth - 1, 1);
                    setViewYear(d.getFullYear());
                    setViewMonth(d.getMonth());
                  }}
                  className="rounded-md p-1 text-fg-muted transition-colors duration-150 hover:bg-bg-secondary hover:text-fg active:scale-90"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="text-[13px] font-medium tabular-nums">
                  {viewYear}年{viewMonth + 1}月
                </span>
                <button
                  type="button"
                  aria-label="下一月"
                  onClick={() => {
                    const d = new Date(viewYear, viewMonth + 1, 1);
                    setViewYear(d.getFullYear());
                    setViewMonth(d.getMonth());
                  }}
                  className="rounded-md p-1 text-fg-muted transition-colors duration-150 hover:bg-bg-secondary hover:text-fg active:scale-90"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-7 gap-y-0.5 text-center">
                {WEEK.map((w) => (
                  <span key={w} className="py-0.5 text-[11px] text-fg-muted">
                    {w}
                  </span>
                ))}
                {cells.map(({ day, muted }, i) => {
                  const isCurrentMonth = !muted;
                  const isSelected =
                    isCurrentMonth && selectedDay === day && value
                      ? cur.getMonth() === viewMonth && cur.getFullYear() === viewYear
                      : false;                  const isToday =
                    isCurrentMonth &&
                    today.getFullYear() === viewYear &&
                    today.getMonth() === viewMonth &&
                    today.getDate() === day;
                  const disabled =
                    isCurrentMonth &&
                    !!minDate &&
                    new Date(viewYear, viewMonth, day + 1).getTime() <
                      minDate.getTime();
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={disabled}
                      onClick={() => onChange(compose(day, hour, minute))}
                      className={`mx-auto flex h-7 w-7 items-center justify-center rounded-lg text-xs tabular-nums transition-all duration-150 active:scale-90 ${
                        isSelected
                          ? 'bg-primary text-white shadow-sm'
                          : isToday
                            ? 'border border-primary/60 text-primary'
                            : disabled
                              ? 'text-fg-muted/40'
                              : muted
                                ? 'text-fg-muted/50'
                                : 'text-fg hover:bg-bg-secondary'
                      }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 时 / 分滚动列 */}
            <div className="flex shrink-0 gap-1.5">
              <div className="flex flex-col">
                <span className="pb-1 text-center text-[10px] text-fg-muted">时</span>
                <div ref={hourRef} className="h-[168px] w-11 overflow-y-auto rounded-lg bg-bg-secondary/60 py-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {Array.from({ length: 24 }, (_, h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => onChange(compose(new Date(value || min || Date.now()).getDate(), h, minute))}
                      className={`mx-auto my-0.5 flex h-7 w-9 items-center justify-center rounded-md text-xs tabular-nums transition-all duration-150 active:scale-90 ${
                        h === hour ? 'bg-primary text-white shadow-sm' : 'text-fg hover:bg-bg'
                      }`}
                    >
                      {pad(h)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-col">
                <span className="pb-1 text-center text-[10px] text-fg-muted">分</span>
                <div ref={minRef} className="h-[168px] w-11 overflow-y-auto rounded-lg bg-bg-secondary/60 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {Array.from({ length: 60 }, (_, m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onChange(compose(new Date(value || min || Date.now()).getDate(), hour, m))}
                      className={`mx-auto my-0.5 flex h-7 w-9 items-center justify-center rounded-md text-xs tabular-nums transition-all duration-150 active:scale-90 ${
                        m === minute ? 'bg-primary text-white shadow-sm' : 'text-fg hover:bg-bg'
                      }`}
                    >
                      {pad(m)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 底部动作 */}
          <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
            <button
              type="button"
              onClick={() => {
                onClear();
                setOpen(false);
              }}
              className="rounded px-2 py-1 text-xs text-primary transition-colors duration-150 hover:bg-primary/10 active:scale-95"
            >
              清除
            </button>
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                setViewYear(now.getFullYear());
                setViewMonth(now.getMonth());
                const composed = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
                onChange(min && new Date(composed).getTime() < new Date(min).getTime() ? min : composed);
              }}
              className="rounded px-2 py-1 text-xs text-primary transition-colors duration-150 hover:bg-primary/10 active:scale-95"
            >
              今天
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
