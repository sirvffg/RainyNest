// components/shared/GlobalTooltip.tsx — 全站统一悬浮提示
// 接管所有带 title 的元素：悬停 / 键盘聚焦时读取 title，隐藏浏览器原生提示，
// 渲染统一气泡；离开后把 title 原样还原，无障碍属性与站点原有行为保持不变。
'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** 暂存被接管的 title 文本，离开时还原 */
const TIP_ATTR = 'data-rn-tip';
/** 这些标签的 title 不接管（原生行为或没有可定位区域） */
const SKIP_TAGS = new Set(['HTML', 'BODY', 'IFRAME', 'OBJECT', 'EMBED', 'STYLE', 'SCRIPT', 'TEMPLATE']);
/** 悬停多久后出现，避免划过时闪烁 */
const SHOW_DELAY = 90;
/** 退场动画时长，与 globals.css 的 rn-tip-out 保持一致 */
const HIDE_DELAY = 120;
/** 锚点上方空间不足时改为下方展示 */
const FLIP_THRESHOLD = 64;

interface TipState {
  text: string;
  /** 锚点水平中心 */
  x: number;
  /** top 模式为锚点上边缘，bottom 模式为锚点下边缘 */
  y: number;
  placement: 'top' | 'bottom';
}

export default function GlobalTooltip() {
  const [mounted, setMounted] = useState(false);
  const [tip, setTip] = useState<TipState | null>(null);
  const [leaving, setLeaving] = useState(false);
  const anchorRef = useRef<HTMLElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const showTimer = useRef<number | null>(null);
  const hideTimer = useRef<number | null>(null);
  const visibleRef = useRef(false);

  useEffect(() => setMounted(true), []);

  // 位置钳制：气泡超出视口左右边时贴边（出现时才计算，不影响首屏）
  useEffect(() => {
    const el = tipRef.current;
    if (!el || !tip || leaving) return;
    const rect = el.getBoundingClientRect();
    const half = rect.width / 2;
    const min = 8 + half;
    const max = window.innerWidth - 8 - half;
    el.style.left = `${Math.min(Math.max(tip.x, min), max)}px`;
  }, [tip, leaving]);

  // 锚点被列表刷新移除时收起，避免气泡悬空残留
  useEffect(() => {
    if (!tip) return;
    const timer = window.setInterval(() => {
      const anchor = anchorRef.current;
      if (anchor && !anchor.isConnected) {
        anchorRef.current = null;
        visibleRef.current = false;
        setLeaving(false);
        setTip(null);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [tip]);

  useEffect(() => {
    if (!mounted) return;

    const clearShowTimer = () => {
      if (showTimer.current !== null) {
        window.clearTimeout(showTimer.current);
        showTimer.current = null;
      }
    };

    const clearHideTimer = () => {
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current);
        hideTimer.current = null;
      }
    };

    const restoreTitle = (el: Element | null) => {
      if (!el) return;
      const text = el.getAttribute(TIP_ATTR);
      if (text !== null) {
        el.setAttribute('title', text);
        el.removeAttribute(TIP_ATTR);
      }
    };

    const showTip = (el: HTMLElement, text: string) => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const placement: 'top' | 'bottom' = rect.top > FLIP_THRESHOLD ? 'top' : 'bottom';
      clearHideTimer();
      visibleRef.current = true;
      setLeaving(false);
      setTip({
        text,
        x: rect.left + rect.width / 2,
        y: placement === 'top' ? rect.top - 8 : rect.bottom + 8,
        placement,
      });
    };

    const hideNow = () => {
      clearShowTimer();
      clearHideTimer();
      restoreTitle(anchorRef.current);
      anchorRef.current = null;
      visibleRef.current = false;
      setLeaving(false);
      setTip(null);
    };

    // 播放退场动画后再卸载；title 立即还原，避免原生提示补位
    const hideAnimated = () => {
      clearShowTimer();
      restoreTitle(anchorRef.current);
      anchorRef.current = null;
      if (!visibleRef.current) {
        setTip(null);
        return;
      }
      setLeaving(true);
      clearHideTimer();
      hideTimer.current = window.setTimeout(() => {
        hideTimer.current = null;
        visibleRef.current = false;
        setTip(null);
        setLeaving(false);
      }, HIDE_DELAY);
    };

    const scheduleShow = (el: HTMLElement) => {
      const text = (el.getAttribute('title') || '').trim();
      if (!text) return;
      clearShowTimer();
      clearHideTimer();
      if (anchorRef.current && anchorRef.current !== el) restoreTitle(anchorRef.current);
      anchorRef.current = el;
      el.setAttribute(TIP_ATTR, text);
      el.removeAttribute('title');
      showTimer.current = window.setTimeout(() => {
        showTimer.current = null;
        if (!el.isConnected || anchorRef.current !== el) return;
        showTip(el, text);
      }, SHOW_DELAY);
    };

    const resolveAnchor = (node: EventTarget | null): HTMLElement | null => {
      if (!(node instanceof Element)) return null;
      const el = node.closest('[title]') as HTMLElement | null;
      if (!el || SKIP_TAGS.has(el.tagName)) return null;
      return el;
    };

    const onPointerOver = (event: Event) => {
      const target = resolveAnchor(event.target);
      if (!target || target === anchorRef.current) return;
      scheduleShow(target);
    };

    const onPointerOut = (event: Event) => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const related = (event as PointerEvent).relatedTarget;
      // 在锚点内部移动不收起
      if (related instanceof Node && anchor.contains(related)) return;
      const target = event.target;
      if (!(target instanceof Node) || !anchor.contains(target)) return;
      hideAnimated();
    };

    const onFocusIn = (event: Event) => {
      const target = resolveAnchor(event.target);
      if (target) scheduleShow(target);
    };

    const onFocusOut = () => {
      if (anchorRef.current) hideAnimated();
    };

    // 滚动 / 窗口尺寸变化 / 点击 / Esc：直接收起，避免气泡跟着错位
    const onViewportChange = () => {
      if (anchorRef.current) hideNow();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onViewportChange();
    };

    const canHover = window.matchMedia('(hover: hover)').matches;
    if (canHover) {
      document.addEventListener('pointerover', onPointerOver, true);
      document.addEventListener('pointerout', onPointerOut, true);
    }
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('pointerdown', onViewportChange, true);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);
    document.addEventListener('keydown', onKeyDown);

    return () => {
      if (canHover) {
        document.removeEventListener('pointerover', onPointerOver, true);
        document.removeEventListener('pointerout', onPointerOut, true);
      }
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('pointerdown', onViewportChange, true);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
      document.removeEventListener('keydown', onKeyDown);
      clearShowTimer();
      clearHideTimer();
      restoreTitle(anchorRef.current);
      anchorRef.current = null;
    };
  }, [mounted]);

  if (!mounted || !tip) return null;

  return createPortal(
    <div
      ref={tipRef}
      className="rn-tip"
      data-placement={tip.placement}
      style={{
        left: tip.x,
        top: tip.y,
        transform: tip.placement === 'top' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
      }}
      role="tooltip"
    >
      <div className={`rn-tip__inner${leaving ? ' is-leaving' : ''}`}>{tip.text}</div>
    </div>,
    document.body
  );
}
