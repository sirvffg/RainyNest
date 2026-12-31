'use client';

// components/uc/UcShell.tsx — 个人中心外壳：左侧栏（我的 / 消息 / 文章）+ 移动端顶栏
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import UploadBridge from '@/components/shared/UploadBridge';
import SiteOwnerBadge from '@/components/shared/SiteOwnerBadge';
import {
  Activity,
  Bell,
  BookOpen,
  ChevronsUpDown,
  Clock,
  CloudRain,
  FileText,
  FileStack,
  Globe,
  Heart,
  Home,
  LayoutDashboard,
  Link2,
  LogOut,
  MessageSquare,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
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
  email?: string | null;
  roleText?: string;
  /** 站长账号：名字旁展示站长标识 */
  siteOwner?: boolean;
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
  canPages = false,
  canMoments = false,
  canGuestbook = false,
  canManageLinks = false,
  pluginNav = [],
  children,
}: {
  user: UcUser;
  /** 是否有内容创作权限：无权限时隐藏「文章」入口（页面本身也会服务端拦截） */
  canPosts?: boolean;
  /** 页面管理权限（page:create 或 page:view|edit:*） */
  canPages?: boolean;
  /** 说说管理权限（moment:create 或 moment:view|edit:*） */
  canMoments?: boolean;
  /** 留言板权限（guestbook:view|edit:*） */
  canGuestbook?: boolean;
  /** 是否有自己的友链管理权限（友链申请通过后自动授予） */
  canManageLinks?: boolean;
  pluginNav?: UcPluginNavItem[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);
  // 底部用户菜单：点击头像区域向上弹出
  const [menuOpen, setMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);
  // 桌面端侧栏收缩状态
  const [collapsed, setCollapsed] = useState(false);
  // 访客等无创作权限的角色不显示「文章」导航；页面 / 说说 / 留言板 / 友链管理按权限显示
  const navItems = [
    ...(canPosts ? NAV : NAV.filter((item) => item.href !== '/uc/posts')),
    ...(canPages ? [{ href: '/uc/pages', label: '页面', icon: FileStack }] : []),
    ...(canMoments ? [{ href: '/uc/moments', label: '说说', icon: Sparkles }] : []),
    ...(canGuestbook ? [{ href: '/uc/guestbook', label: '留言板', icon: MessageSquareText }] : []),
    ...(canManageLinks ? [{ href: '/uc/links', label: '友链', icon: Link2 }] : []),
  ];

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

  // 点击外部或按 Esc 关闭用户菜单；路由切换时自动收起
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // 编辑器页面走沉浸式布局：铺满宽度与高度，不套内容最大宽度
  const immersive =
    pathname === '/uc/posts/new' ||
    /^\/uc\/posts\/[^/]+\/edit$/.test(pathname) ||
    pathname === '/uc/pages/new' ||
    /^\/uc\/pages\/[^/]+\/edit$/.test(pathname);

  const nav = (
    <nav className="flex flex-col gap-1">
      {navItems.map((item) => {
        const active = isActive(pathname, item.href);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            title={collapsed ? item.label : undefined}
            aria-label={item.label}
            className={`group relative flex items-center rounded-lg text-sm transition-all duration-200 active:scale-[0.97] ${
              collapsed ? 'justify-center px-0 py-2.5' : 'gap-2.5 px-3 py-2.5'
            } ${
              active
                ? 'bg-primary/10 font-medium text-primary'
                : 'text-fg-muted hover:bg-bg-secondary hover:text-fg'
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" strokeWidth={1.8} />
            {!collapsed && <span className="truncate">{item.label}</span>}
            {item.href === '/uc/notifications' && unread > 0 && (
              collapsed ? (
                <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-red-500" />
              ) : (
                <span className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-medium leading-none text-white">
                  {unread > 99 ? '99+' : unread}
                </span>
              )
            )}
            {active && <span className="absolute -left-2 top-2 bottom-2 w-1 rounded-full bg-primary" />}
          </Link>
        );
      })}

      {pluginNav.length > 0 && (
        <>
          {collapsed ? (
            <div className="mx-auto my-2 h-px w-6 bg-line" />
          ) : (
            <div className="mt-4 px-3 pb-1 text-[11px] font-medium tracking-wide text-fg-muted/70">
              插件页面
            </div>
          )}
          {pluginNav.map((item) => {
            const active = isActive(pathname, item.href);
            const Icon = pluginIcon(item.icon);
            return (
              <Link
                key={item.href}
                href={item.href}
                title={collapsed ? item.label : undefined}
                aria-label={item.label}
                className={`group relative flex items-center rounded-lg text-sm transition-all duration-200 active:scale-[0.97] ${
                  collapsed ? 'justify-center px-0 py-2.5' : 'gap-2.5 px-3 py-2.5'
                } ${
                  active
                    ? 'bg-primary/10 font-medium text-primary'
                    : 'text-fg-muted hover:bg-bg-secondary hover:text-fg'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                {!collapsed && <span className="truncate">{item.label}</span>}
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
      <aside
        className={`fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-line bg-bg transition-[width] duration-300 ease-smooth md:flex ${
          collapsed ? 'w-[76px]' : 'w-60'
        }`}
      >
        <Link
          href="/"
          title={collapsed ? '个人中心' : undefined}
          className={`flex h-16 shrink-0 items-center border-b border-line text-lg font-bold transition-transform duration-200 hover:scale-105 active:scale-95 ${
            collapsed ? 'justify-center px-0' : 'gap-2 px-5'
          }`}
        >
          <CloudRain className="h-6 w-6 shrink-0 text-primary" strokeWidth={2} />
          {!collapsed && <span className="truncate">个人中心</span>}
        </Link>

        <div className="flex-1 overflow-x-hidden overflow-y-auto px-3 py-4 anim-fade-in">{nav}</div>

        <div ref={userMenuRef} className="relative shrink-0 px-3 pb-3 pt-2">
          {/* 向上弹出的用户操作菜单 */}
          <div
            id="uc-footer-menu"
            role="menu"
            aria-hidden={!menuOpen}
            className={`absolute z-50 overflow-hidden rounded-[14px] border border-line/70 bg-bg shadow-[0_10px_32px_rgba(15,23,42,0.14)] transition-all duration-200 ease-[cubic-bezier(.2,.8,.2,1)] ${
              collapsed
                ? 'bottom-2 left-full ml-2 w-56 origin-bottom-left'
                : 'bottom-full left-2 right-2 mb-2 origin-bottom'
            } ${
              menuOpen
                ? 'pointer-events-auto translate-y-0 scale-100 opacity-100'
                : 'pointer-events-none translate-y-2 scale-[0.97] opacity-0'
            }`}
          >
            {/* 用户信息头部 */}
            <div className="px-3 pt-3 pb-2.5">
              <div className="flex items-center gap-3">
                {user.avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={user.avatar}
                    alt=""
                    className="h-10 w-10 shrink-0 rounded-full border border-line object-cover"
                  />
                ) : (
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-bg-secondary text-sm font-medium text-fg">
                    {(user.displayName || user.username || '?').slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold leading-tight" title={user.displayName}>
                    {user.displayName}
                  </p>
                  <p className="mt-1 truncate text-xs leading-tight text-fg-muted" title={user.email || `@${user.username}`}>
                    {user.email || `@${user.username}`}
                  </p>
                </div>
              </div>
              <span className="mt-2 inline-flex items-center gap-1 rounded-md bg-bg-secondary px-1.5 py-1 text-[11px] leading-none text-fg-muted">
                <Shield className="h-3 w-3" />
                {user.roleText || '成员'}
              </span>
            </div>

            <div className="mx-2 border-t border-line/70" />

            {/* 菜单项 */}
            <div className="p-1.5">
              {user.canConsole && (
                <Link
                  role="menuitem"
                  href="/console"
                  onClick={() => setMenuOpen(false)}
                  className="flex items-center gap-3 rounded-lg px-2.5 py-2.5 text-sm text-fg transition-colors duration-150 hover:bg-bg-secondary active:scale-[0.985]"
                >
                  <LayoutDashboard className="h-4 w-4 shrink-0 text-fg-muted" />
                  管理后台
                </Link>
              )}
              <Link
                role="menuitem"
                href="/"
                onClick={() => setMenuOpen(false)}
                className="flex items-center gap-3 rounded-lg px-2.5 py-2.5 text-sm text-fg transition-colors duration-150 hover:bg-bg-secondary active:scale-[0.985]"
              >
                <Home className="h-4 w-4 shrink-0 text-fg-muted" />
                返回站点
              </Link>
            </div>

            <div className="mx-2 border-t border-line/70" />

            <div className="p-1.5">
              <button
                role="menuitem"
                type="button"
                onClick={() => signOut({ callbackUrl: '/' })}
                className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2.5 text-left text-sm text-red-500 transition-colors duration-150 hover:bg-red-50 active:scale-[0.985]"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                退出登录
              </button>
            </div>
          </div>

          <div className={collapsed ? 'flex flex-col items-center gap-1.5' : 'flex items-center gap-1.5'}>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls="uc-footer-menu"
              title={collapsed ? user.displayName : undefined}
              className={`group flex items-center rounded-xl text-left transition-all duration-200 active:scale-[0.985] ${
                collapsed ? 'w-full justify-center p-1.5' : 'min-w-0 flex-1 gap-2.5 p-2'
              } ${menuOpen ? 'bg-bg-secondary' : 'bg-bg-secondary/55 hover:bg-bg-secondary'}`}
            >
              {user.avatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={user.avatar}
                  alt=""
                  className="h-9 w-9 shrink-0 rounded-full border border-line object-cover transition-transform duration-300 ease-smooth group-hover:scale-105"
                />
              ) : (
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-bg text-sm font-medium text-fg transition-transform duration-300 ease-smooth group-hover:scale-105">
                  {(user.displayName || user.username || '?').slice(0, 1).toUpperCase()}
                </span>
              )}
              {!collapsed && (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1">
                      <span className="truncate text-sm font-semibold leading-tight" title={user.displayName}>
                        {user.displayName}
                      </span>
                      {user.siteOwner && <SiteOwnerBadge />}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] leading-tight text-fg-muted" title={user.roleText || `@${user.username}`}>
                      {user.roleText || `@${user.username}`}
                    </span>
                  </span>
                  <ChevronsUpDown className="h-4 w-4 shrink-0 text-fg-muted transition-colors duration-200 group-hover:text-fg" />
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setCollapsed((v) => !v);
              }}
              aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
              title={collapsed ? '展开侧栏' : '收起侧栏'}
              className={`flex shrink-0 items-center justify-center rounded-xl text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-fg active:scale-95 ${
                collapsed ? 'h-9 w-9' : 'h-11 w-11'
              }`}
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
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

      <main
        className={`${immersive ? 'h-[calc(100dvh-6.5rem)] md:h-dvh' : ''} ${
          collapsed ? 'md:pl-[76px]' : 'md:pl-60'
        } transition-[padding] duration-300 ease-smooth`}
      >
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
