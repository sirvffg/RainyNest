'use client';

// components/layout/UserMenu.tsx — Header 右侧用户入口（未登录显示登录按钮 已登录显示下拉菜单）
import { useState, useEffect, useRef } from 'react';
import { signOut } from 'next-auth/react';
import Link from 'next/link';
import { Bell, CircleUserRound, LogOut, LayoutDashboard, UserRound } from 'lucide-react';

interface SessionUser {
  id?: string;
  name?: string | null;
  username?: string;
  roles?: string[];
  permissions?: string[];
}

export default function UserMenu() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [loginHref, setLoginHref] = useState('/signin');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // 登录入口带上当前页面路径 登录 / 注册后回到原页面
    const path = `${window.location.pathname}${window.location.search}`;
    if (path && !/^\/(signin|register)(\/|\?|#|$)/.test(path)) {
      setLoginHref(`/signin?redirect=${encodeURIComponent(path)}`);
    }
  }, []);

  useEffect(() => {
    fetch('/api/auth/session')
      .then(async (res) => {
        const data = await res.json();
        setUser(data?.user && data.user.id ? (data.user as SessionUser) : null);
      })
      .catch(() => setReady(true))
      .finally(() => setReady(true));

    fetch('/api/uc/notifications/stats')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setUnread(typeof data?.unread === 'number' ? data.unread : 0))
      .catch(() => {});

    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  if (!ready) {
    return <div className="w-8 h-8 rounded-full skeleton" aria-hidden />;
  }

  // 未登录：登录按钮
  if (!user) {
    return (
      <Link
        href={loginHref}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium bg-primary text-white transition-all duration-200 hover:bg-primary-hover active:scale-95"
      >
        <UserRound className="w-4 h-4" />
        <span className="hidden sm:inline">登录</span>
      </Link>
    );
  }

  const canConsole = user.permissions?.includes('*') || user.permissions?.includes('console:login');

  return (
    <div className="relative" ref={ref}>
      <button
        aria-label="用户菜单"
        onClick={() => setOpen(!open)}
        className="relative flex items-center gap-1.5 rounded-full p-1 transition-all duration-200 hover:bg-bg-secondary active:scale-90"
      >
        <CircleUserRound className="h-6 w-6 text-primary" strokeWidth={1.5} />
        {unread > 0 && (
          <span className="absolute right-0.5 top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-red-500 px-0.5 text-[9px] leading-none text-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-48 rounded-lg border border-line bg-bg shadow-lg py-1.5 z-50 anim-scale-in origin-top-right">
          <div className="px-3 py-1.5 border-b border-line">
            <p className="text-sm font-medium truncate">{user.name || user.username}</p>
            <p className="text-xs text-fg-muted truncate">@{user.username}</p>
          </div>
          <Link
            href="/uc"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 px-3 py-2 text-sm text-fg transition-colors duration-150 hover:bg-bg-secondary active:scale-[0.98]"
          >
            <CircleUserRound className="w-4 h-4 text-fg-muted" />
            个人中心
          </Link>
          <Link
            href="/uc/notifications"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 px-3 py-2 text-sm text-fg transition-colors duration-150 hover:bg-bg-secondary active:scale-[0.98]"
          >
            <Bell className="w-4 h-4 text-fg-muted" />
            消息中心
            {unread > 0 && (
              <span className="ml-auto rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] leading-none text-white">
                {unread > 99 ? '99+' : unread}
              </span>
            )}
          </Link>
          {canConsole && (
            <Link
              href="/console"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 px-3 py-2 text-sm text-fg transition-colors duration-150 hover:bg-bg-secondary active:scale-[0.98]"
            >
              <LayoutDashboard className="w-4 h-4 text-fg-muted" />
              管理后台
            </Link>
          )}
          <button
            onClick={() => signOut({ callbackUrl: '/' })}
            className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-500 transition-colors duration-150 hover:bg-bg-secondary active:scale-[0.98]"
          >
            <LogOut className="w-4 h-4" />
            退出登录
          </button>
        </div>
      )}
    </div>
  );
}
