// components/admin/ContentTabs.tsx — 内容管理顶栏：文章 / 分类 / 标签 切换
'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FileText, FolderOpen, Tags } from 'lucide-react';

const TABS = [
  { href: '/console/posts/article', label: '文章', icon: FileText },
  { href: '/console/posts/categories', label: '分类', icon: FolderOpen },
  { href: '/console/posts/tags', label: '标签', icon: Tags },
];

// 旧地址仍可访问，激活状态统一归一到新地址
const ALIASES: Record<string, string> = {
  '/console/posts': '/console/posts/article',
  '/console/categories': '/console/posts/categories',
  '/console/tags': '/console/posts/tags',
};

export default function ContentTabs() {
  const pathname = usePathname();
  const activeHref = ALIASES[pathname] ?? pathname;
  const navRef = useRef<HTMLDivElement>(null);
  const animatedRef = useRef(false);
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });
  const [animated, setAnimated] = useState(false);

  const measure = useCallback(() => {
    const nav = navRef.current;
    const item = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !item) return;
    const navRect = nav.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    setIndicator({
      left: itemRect.left - navRect.left - nav.clientLeft + nav.scrollLeft - 4,
      width: itemRect.width,
    });
    // 首次定位完成后再开启过渡，避免滑块从 0 宽滑入
    if (!animatedRef.current && itemRect.width > 0) {
      animatedRef.current = true;
      window.setTimeout(() => setAnimated(true), 120);
    }
  }, []);

  useLayoutEffect(() => {
    measure();
  }, [measure, pathname]);

  useEffect(() => {
    const onResize = () => measure();
    window.addEventListener('resize', onResize);
    void document.fonts.ready.then(measure);
    return () => window.removeEventListener('resize', onResize);
  }, [measure]);

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--x', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--y', `${e.clientY - rect.top}px`);
  }

  return (
    <div
      ref={navRef}
      role="tablist"
      aria-label="内容管理"
      onPointerMove={handlePointerMove}
      className="glass-tabs glass-tabs--sm anim-fade-in-up"
    >
      <span
        aria-hidden="true"
        className={`glass-tabs-indicator ${animated ? '' : 'glass-tabs-indicator--instant'}`}
        style={{ width: indicator.width, transform: `translateX(${indicator.left}px)` }}
      />
      {TABS.map(({ href, label, icon: Icon }) => {
        const active = activeHref === href;
        return (
          <Link
            key={href}
            href={href}
            role="tab"
            aria-selected={active}
            aria-current={active ? 'page' : undefined}
            className={`glass-tabs-item ${active ? 'is-active' : ''}`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </Link>
        );
      })}
    </div>
  );
}
