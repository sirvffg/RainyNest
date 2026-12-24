'use client';

// components/uc/UcShell.tsx — 个人中心外壳：左侧栏（我的 / 消息 / 文章）+ 移动端顶栏
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import UploadBridge from '@/components/shared/UploadBridge';
import {
  Activity,
  Bell,
  BookOpen,
  Clock,
  CloudRain,
  FileText,
  Globe,
  Heart,
  Home,
  LayoutDashboard,
  Link2,
  LogOut,
  MessageSquare,
  Puzzle,
  Rss,
  Search,
  Settings,
  Shield,
  Sparkles,
  Star,
  Tag,
  UserRound,
  Users,
  Zap,
  type LucideIcon,
} from 'lucide-react';

export interface UcUser {
  displayName: string;
  username: string;
  avatar: string | null;
  canConsole: boolean;
}

/** 插件通过 customUcRoutes 声明的个人中心页面导航项 */
export interface UcPluginNavItem {
  href: string;
  label: string;
  icon?: string;
}

const NAV = [
  { href: '/uc/profile', label: '我的', icon: UserRound },
  { href: '/uc/notifications', label: '消息', icon: Bell },
  { href: '/uc/posts', label: '文章', icon: FileText },
];

// 插件声明的 icon 字符串 → lucide 图标，未识别时用 Puzzle
const PLUGIN_ICONS: Record<string, LucideIcon> = {
  activity: Activity,
  'book-open': BookOpen,
  bell: Bell,
  clock: Clock,
  file: FileText,
  globe: Globe,
  heart: Heart,
  link: Link2,
  message: MessageSquare,
  rss: Rss,
  search: Search,
  settings: Settings,
  shield: Shield,
  sparkles: Sparkles,
  star: Star,
  tag: Tag,
  users: Users,
  zap: Zap,
};

function pluginIcon(name?: string): LucideIcon {
  if (!name) return Puzzle;
  const key = name
    .replace(/Icon$/i, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase();
  return PLUGIN_ICONS[key] ?? Puzzle;
}

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function UcShell({
  user,
  canPosts = true,
  pluginNav = [],
  children,
}: {
  user: UcUser;
  /** 是否有内容创作权限：无权限时隐藏「文章」入口（页面本身也会服务端拦截） */
  canPosts?: boolean;
  pluginNav?: UcPluginNavItem[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);
  // 访客等无创作权限的角色不显示「文章」导航
  const navItems = canPosts ? NAV : NAV.filter((item) => item.href !== '/uc/posts');

  // 未读角标：进入页面、切换路由或消息状态变化时刷新
  useEffect(() => {
    let alive = true;
    const load = () => {
      fetch('/api/uc/notifications/stats')
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (alive && typeof data?.unread === 'number') setUnread(data.unread);
        })
        .catch(() => {});
    };
    load();
    window.addEventListener('uc-notifications-updated', load);
    return () => {
      alive = false;
      window.removeEventListener('uc-notifications-updated', load);
    };
  }, [pathname]);

  // 编辑器页面走沉浸式布局：铺满宽度与高度，不套内容最大宽度
  const immersive = pathname === '/uc/posts/new' || /^\/uc\/posts\/[^/]+\/edit$/.test(pathname);

  const nav = (
    <nav className="flex flex-col gap-1">
      {navItems.map((item) => {
        const active = isActive(pathname, item.href);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`group relative flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm transition-all duration-200 active:scale-[0.97] ${
              active
                ? 'bg-primary/10 font-medium text-primary'
                : 'text-fg-muted hover:bg-bg-secondary hover:text-fg'
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" strokeWidth={1.8} />
            <span>{item.label}</span>
            {item.href === '/uc/notifications' && unread > 0 && (
              <span className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-medium leading-none text-white">
                {unread > 99 ? '99+' : unread}
              </span>
            )}
            {active && <span className="absolute -left-2 top-2 bottom-2 w-1 rounded-full bg-primary" />}
          </Link>
        );
      })}

      {pluginNav.length > 0 && (
        <>
          <div className="mt-4 px-3 pb-1 text-[11px] font-medium tracking-wide text-fg-muted/70">
            插件页面
          </div>
          {pluginNav.map((item) => {
            const active = isActive(pathname, item.href);
            const Icon = pluginIcon(item.icon);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`group relative flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm transition-all duration-200 active:scale-[0.97] ${
                  active
                    ? 'bg-primary/10 font-medium text-primary'
                    : 'text-fg-muted hover:bg-bg-secondary hover:text-fg'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                <span className="truncate">{item.label}</span>
                {active && <span className="absolute -left-2 top-2 bottom-2 w-1 rounded-full bg-primary" />}
              </Link>
            );
          })}
        </>
      )}
    </nav>
  );

  return (
    <div className="min-h-screen bg-bg">
      {/* 桌面端左侧栏 */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line bg-bg md:flex">
        <Link
          href="/"
          className="flex h-16 items-center gap-2 border-b border-line px-5 text-lg font-bold transition-transform duration-200 hover:scale-105 active:scale-95"
        >
          <CloudRain className="h-6 w-6 text-primary" strokeWidth={2} />
          <span>个人中心</span>
        </Link>

        <div className="flex-1 overflow-y-auto px-3 py-4 anim-fade-in">{nav}</div>

        <div className="border-t border-line p-3">
          <div className="flex items-center gap-2.5 rounded-lg px-2 py-2">
            {user.avatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={user.avatar}
                alt=""
                className="h-9 w-9 shrink-0 rounded-full border border-line object-cover"
              />
            ) : (
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <UserRound className="h-5 w-5" />
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{user.displayName}</p>
              <p className="truncate text-xs text-fg-muted">@{user.username}</p>
            </div>
          </div>

          <div className="mt-1 flex flex-col gap-0.5">
            {user.canConsole && (
              <Link
                href="/console"
                className="flex items-center gap-2 rounded-md px-2.5 py-2 text-xs text-fg-muted transition-colors duration-150 hover:bg-bg-secondary hover:text-fg"
              >
                <LayoutDashboard className="h-3.5 w-3.5" />
                管理后台
              </Link>
            )}
            <Link
              href="/"
              className="flex items-center gap-2 rounded-md px-2.5 py-2 text-xs text-fg-muted transition-colors duration-150 hover:bg-bg-secondary hover:text-fg"
            >
              <Home className="h-3.5 w-3.5" />
              返回站点
            </Link>
            <button
              type="button"
              onClick={() => signOut({ callbackUrl: '/' })}
              className="flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs text-red-500 transition-colors duration-150 hover:bg-red-50 active:scale-[0.98]"
            >
              <LogOut className="h-3.5 w-3.5" />
              退出登录
            </button>
          </div>
        </div>
      </aside>

      {/* 移动端顶栏 */}
      <header className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur-md anim-fade-in-down md:hidden">
        <div className="flex h-14 items-center justify-between px-4">
          <Link href="/" className="flex items-center gap-2 font-bold active:scale-95">
            <CloudRain className="h-5 w-5 text-primary" strokeWidth={2} />
            <span>个人中心</span>
          </Link>
          <button
            type="button"
            onClick={() => signOut({ callbackUrl: '/' })}
            aria-label="退出登录"
            className="rounded p-2 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-red-500 active:scale-90"
          >
            <LogOut className="h-5 w-5" />
          </button>
        </div>
        <div className="flex items-center gap-1 overflow-x-auto px-2 pb-2">
          {navItems.map((item) => {
            const active = isActive(pathname, item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm transition-all duration-200 active:scale-95 ${
                  active ? 'bg-primary/10 font-medium text-primary' : 'text-fg-muted hover:bg-bg-secondary'
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={1.8} />
                {item.label}
                {item.href === '/uc/notifications' && unread > 0 && (
                  <span className="ml-0.5 inline-flex min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] leading-4 text-white">
                    {unread > 99 ? '99+' : unread}
                  </span>
                )}
              </Link>
            );
          })}
          {pluginNav.map((item) => {
            const active = isActive(pathname, item.href);
            const Icon = pluginIcon(item.icon);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm transition-all duration-200 active:scale-95 ${
                  active ? 'bg-primary/10 font-medium text-primary' : 'text-fg-muted hover:bg-bg-secondary'
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={1.8} />
                {item.label}
              </Link>
            );
          })}
        </div>
      </header>

      <main className={immersive ? 'h-[calc(100dvh-6.5rem)] md:h-dvh md:pl-60' : 'md:pl-60'}>
        <div
          className={
            immersive
              ? 'flex h-full w-full flex-col px-3 py-3 md:px-5 md:py-4'
              : 'w-full px-4 py-6 md:px-8 md:py-8'
          }
        >
          {children}
        </div>
      </main>
      <UploadBridge />
    </div>
  );
}
