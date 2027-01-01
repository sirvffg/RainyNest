// components/admin/ConsoleShell.tsx — 后台框架：浅色侧栏（Halo 风格）+ 顶栏 + 移动端抽屉
// 侧栏：白底 / 顶部搜索（Ctrl+K 过滤菜单）/ 图标+文字菜单项（active 左竖条）/ 底部用户区

'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import ContentTabs from '@/components/admin/ContentTabs';
import UploadBridge from '@/components/shared/UploadBridge';
import {
  AlarmClock,
  BarChart3,
  ChevronDown,
  CloudRain,
  DatabaseBackup,
  FileStack,
  FileText,
  FolderOpen,
  Home,
  Images,
  KeyRound,
  LayoutDashboard,
  Link2,
  Mail,
  MoreHorizontal,
  Rss,
  ListTree,
  Loader2,
  LogOut,
  Menu,
  MessageSquare,
  MessageSquareText,
  Paperclip,
  Palette,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  ShieldBan,
  Smile,
  Sparkles,
  Tags,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface ConsoleUser {
  displayName: string;
  roles: string[];
  avatar?: string | null;
}

interface NavItem {
  // 折叠型条目（如「更多」）没有自己的路由，只有 children
  href?: string;
  title: string;
  icon: LucideIcon;
  children?: NavItem[];
}

export interface PluginNavItem {
  // 页面入口才有 href；插件自建的嵌套折叠项没有自己的地址
  href?: string;
  title: string;
  pluginName: string;
  // 归入的侧栏分组：内置分组名或自定义新分组名；缺省进「插件」组
  group?: string;
  // 归入的嵌套折叠项标题（如「更多」）；不存在时按此标题新建
  parent?: string;
  // 插件自建的嵌套折叠项子项
  children?: PluginNavItem[];
}

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    // 无分组标题的置顶入口
    label: '',
    items: [{ href: '/console', title: '仪表盘', icon: LayoutDashboard }],
  },
  {
    label: '内容',
    items: [
      { href: '/console/posts', title: '文章', icon: FileText },
      { href: '/console/comments', title: '评论', icon: MessageSquare },
      { href: '/console/pages', title: '页面', icon: FileStack },
      { href: '/console/moments', title: '说说', icon: Sparkles },
      { href: '/console/guestbook', title: '留言板', icon: MessageSquareText },
    ],
  },
  {
    label: '站点',
    items: [
      { href: '/console/gallery', title: '相册', icon: Images },
      { href: '/console/attachments', title: '附件', icon: Paperclip },
      { href: '/console/links', title: '友链', icon: Link2 },
      { href: '/console/feeds', title: '订阅', icon: Rss },
      { href: '/console/system/menu', title: '菜单', icon: ListTree },
      { href: '/console/emojis', title: '表情库', icon: Smile },
    ],
  },
  {
    label: '系统',
    items: [
      { href: '/console/system/settings', title: '设置', icon: Settings },
      {
        // Halo 风格：父菜单自身可跳转，同时带可展开子菜单
        href: '/console/system/users',
        title: '用户',
        icon: Users,
        children: [
          { href: '/console/system/roles', title: '角色管理', icon: ShieldCheck },
          { href: '/console/system/bans', title: '封禁管理', icon: ShieldBan },
          { href: '/console/users/auth-providers', title: '身份认证', icon: KeyRound },
        ],
      },
      { href: '/console/system/themes', title: '主题', icon: Palette },
      { href: '/console/system/plugins', title: '插件', icon: Puzzle },
      {
        // 嵌套折叠项：低频入口收进「更多」，不新增分组
        title: '更多',
        icon: MoreHorizontal,
        children: [
          { href: '/console/system/scheduler', title: '定时任务', icon: AlarmClock },
          { href: '/console/tools/notify-logs', title: '通知记录', icon: Mail },
        ],
      },
      // 独立入口：与「更多」平级，排在它下方
      { href: '/console/system/about', title: 'RainyNest', icon: CloudRain },
    ],
  },
  {
    label: '工具',
    items: [
      { href: '/console/tools/stats', title: '统计', icon: BarChart3 },
      { href: '/console/tools/backup', title: '备份', icon: DatabaseBackup },
      { href: '/console/tools/cache', title: '缓存', icon: RefreshCw },
    ],
  },
];

const ROLE_LABELS: Record<string, string> = {
  administrator: '管理员',
  editor: '编辑',
  author: '作者',
  contributor: '投稿者',
  reader: '读者',
  'link-owner': '友链管理',
};

const POST_LIST_ROUTES = new Set(['/console/posts', '/console/posts/article']);

const CONTENT_TITLES: { prefix: string; title: string; icon: LucideIcon }[] = [
  { prefix: '/console/links/applications', title: '友链申请', icon: Link2 },
  { prefix: '/console/posts/article', title: '文章', icon: FileText },
  { prefix: '/console/posts/categories', title: '分类', icon: FolderOpen },
  { prefix: '/console/posts/tags', title: '标签', icon: Tags },
  { prefix: '/console/categories', title: '分类', icon: FolderOpen },
  { prefix: '/console/tags', title: '标签', icon: Tags },
];

function isActive(pathname: string, href: string): boolean {
  if (href === '/console') return pathname === '/console';
  return pathname === href || pathname.startsWith(`${href}/`);
}

// 展开所有带路由的条目（含嵌套子项），用于激活判定与标题解析
function flattenItems(items: NavItem[]): (NavItem & { href: string })[] {
  const out: (NavItem & { href: string })[] = [];
  for (const item of items) {
    if (item.href) out.push(item as NavItem & { href: string });
    if (item.children) out.push(...flattenItems(item.children));
  }
  return out;
}

function resolveTitle(pathname: string, pluginNav: PluginNavItem[]): { title: string; icon: LucideIcon } {
  for (const item of CONTENT_TITLES) {
    if (isActive(pathname, item.prefix)) return { title: item.title, icon: item.icon };
  }
  let title = '控制台';
  let icon: LucideIcon = LayoutDashboard;
  let bestLen = 0;
  for (const group of NAV_GROUPS) {
    for (const item of flattenItems(group.items)) {
      if (isActive(pathname, item.href) && item.href.length > bestLen) {
        title = item.title;
        icon = item.icon;
        bestLen = item.href.length;
      }
    }
  }
  // 插件菜单可能是嵌套折叠项，递归取最长前缀命中
  const walkPluginNav = (items: PluginNavItem[]) => {
    for (const item of items) {
      if (item.href && isActive(pathname, item.href) && item.href.length > bestLen) {
        title = item.title;
        icon = Puzzle;
        bestLen = item.href.length;
      }
      if (item.children) walkPluginNav(item.children);
    }
  };
  walkPluginNav(pluginNav);
  return { title, icon };
}

// 内容管理页显示统一的「文章 / 分类 / 标签」切换
const CONTENT_TAB_ROUTES = new Set([
  '/console/posts',
  '/console/posts/article',
  '/console/categories',
  '/console/posts/categories',
  '/console/tags',
  '/console/posts/tags',
]);

// 文章 / 独立页面编辑页：内容区铺满整个可用高度，避免出现页面滚动条
const IMMERSIVE_EDITOR_ROUTES = /^\/console\/(posts|pages)\/(new|[^/]+\/edit)\/?$/;

export default function ConsoleShell({
  user,
  pluginNav = [],
  children,
}: {
  user: ConsoleUser;
  pluginNav?: PluginNavItem[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const immersiveEditor = IMMERSIVE_EDITOR_ROUTES.test(pathname);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  // 底部用户卡片点击后向上弹出的菜单
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [navItems, setNavItems] = useState<PluginNavItem[]>(pluginNav);

  const [filter, setFilter] = useState('');
  // 分组折叠状态（展开/收起动画为纯 CSS max-height 过渡）
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  // 嵌套折叠项（如「更多」）的展开状态，key 为 `分组/条目标题`
  const [openSubs, setOpenSubs] = useState<Record<string, boolean>>({});
  const searchRef = useRef<HTMLInputElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const [indicatorTop, setIndicatorTop] = useState<number | null>(null);
  // 指示层水平位置与宽度：跟随激活项真实边界（缩进子项比顶级项窄）
  const [indicatorLeft, setIndicatorLeft] = useState(0);
  const [indicatorWidth, setIndicatorWidth] = useState(0);
  // 收起分组时指示层不做位移动画（直接跳位）
  const [indicatorInstant, setIndicatorInstant] = useState(false);

  // 布局突变（收起分组 / 搜索过滤）时，指示层直接跳位，不做滑动动画
  function flashInstantIndicator() {
    setIndicatorInstant(true);
    window.setTimeout(() => setIndicatorInstant(false), 80);
  }

  function toggleGroup(label: string) {
    if (!collapsed[label]) flashInstantIndicator();
    setCollapsed((prev) => ({ ...prev, [label]: !prev[label] }));
  }

  function toggleSub(key: string) {
    if (!openSubs[key]) flashInstantIndicator();
    setOpenSubs((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  // 全侧栏共用一个激活指示层：按真实 DOM 坐标定位，跨分组切换也能连续滑动
  const updateActiveIndicator = useCallback(() => {
    const nav = navRef.current;
    if (!nav) return;

    const activeLink = nav.querySelector<HTMLElement>('[data-nav-active="true"]');
    const groupContent = activeLink?.closest<HTMLElement>('[data-nav-group-content]');
    if (!activeLink || !groupContent || groupContent.getBoundingClientRect().height < 1) {
      setIndicatorTop(null);
      return;
    }

    // 激活项被收起的容器（分组 / 嵌套子菜单）裁剪时隐藏指示层：
    // 被裁剪的项布局位置仍在，直接定位会落在上方其他按钮上
    let ancestor: HTMLElement | null = activeLink.parentElement;
    while (ancestor && ancestor !== nav) {
      if (ancestor.clientHeight < activeLink.offsetHeight) {
        setIndicatorTop(null);
        return;
      }
      ancestor = ancestor.parentElement;
    }

    // 用布局位置（offset 叠加）而非 rect：避免入场动画的 transform 干扰定位
    // top/left 同时累加，让指示层精确嵌套在激活项按钮范围内（含缩进子项）
    let top = 0;
    let left = 0;
    let el: HTMLElement | null = activeLink;
    while (el && el !== nav) {
      top += el.offsetTop;
      left += el.offsetLeft;
      el = el.offsetParent as HTMLElement | null;
    }
    setIndicatorTop(top);
    setIndicatorLeft(left);
    setIndicatorWidth(activeLink.offsetWidth);
  }, []);

  useLayoutEffect(() => {
    updateActiveIndicator();
    // 字体加载完成后行高/字宽可能微调，重新校准指示层位置
    document.fonts?.ready.then(() => updateActiveIndicator()).catch(() => {});
  }, [pathname, filter, navItems, collapsed, updateActiveIndicator]);

  // 菜单滚动时同步指示层；分组 max-height 动画结束后重新校准位置
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;

    const onScroll = () => updateActiveIndicator();
    nav.addEventListener('scroll', onScroll, { passive: true });

    const observer = new ResizeObserver(() => updateActiveIndicator());
    observer.observe(nav);
    nav.querySelectorAll('[data-nav-group-content]').forEach((node) => observer.observe(node));

    return () => {
      nav.removeEventListener('scroll', onScroll);
      observer.disconnect();
    };
  }, [updateActiveIndicator, navItems, filter]);

  // 合并插件菜单：分组命中内置分组则归入，parent 塞进嵌套折叠项，children 自建嵌套项
  const navGroups = useMemo(() => {
    type Group = { label: string; items: NavItem[] };
    // 复制条目与 children 数组，避免追加时污染模块级 NAV_GROUPS
    const arr: Group[] = NAV_GROUPS.map((g) => ({
      label: g.label,
      items: g.items.map((i) => (i.children ? { ...i, children: [...i.children] } : i)),
    }));
    const fallback: Group = { label: '插件', items: [] };

    const ensureGroup = (label?: string): Group => {
      if (!label || label === fallback.label) return fallback;
      const hit = arr.find((g) => g.label === label);
      if (hit) return hit;
      const created: Group = { label, items: [] };
      arr.push(created);
      return created;
    };

    // 插件菜单支持「父项可跳转 + 子菜单」以及纯折叠项
    const toNav = (p: PluginNavItem): NavItem | null => {
      const kids = p.children?.map(toNav).filter((i): i is NavItem => i !== null);
      if (!p.href && !kids?.length) return null;
      return {
        ...(p.href ? { href: p.href } : {}),
        title: p.title,
        icon: Puzzle,
        ...(kids?.length ? { children: kids } : {}),
      };
    };

    for (const p of navItems) {
      const group = ensureGroup(p.group);
      const leaf = toNav(p);
      if (!leaf) continue;

      // 插件自建的嵌套项 / 可跳转父菜单：同名已存在就合并子项
      if (leaf.children?.length && !p.parent) {
        const existed = group.items.find((i) => i.children && i.title === leaf.title);
        if (existed?.children) {
          existed.children.push(...leaf.children);
          if (leaf.href && !existed.href) existed.href = leaf.href;
        } else {
          group.items.push(leaf);
        }
        continue;
      }

      // 塞进嵌套折叠项：优先本分组，其次整个侧栏的同名项，都没有就按 parent 标题新建
      if (p.parent) {
        const host =
          group.items.find((i) => i.children && i.title === p.parent) ??
          arr.flatMap((g) => g.items).find((i) => i.children && i.title === p.parent);
        if (host?.children) host.children.push(leaf);
        else group.items.push({ title: p.parent, icon: Puzzle, children: [leaf] });
        continue;
      }

      group.items.push(leaf);
    }

    if (fallback.items.length > 0) arr.push(fallback);
    return arr;
  }, [navItems]);

  // 路由变化时收起抽屉、清空过滤、展开当前分组与所在嵌套项
  useEffect(() => {
    setDrawerOpen(false);
    setFilter('');
    setUserMenuOpen(false);
    const activeGroup = navGroups.find((g) =>
      flattenItems(g.items).some((i) => isActive(pathname, i.href)),
    );
    if (activeGroup?.label) setCollapsed((prev) => ({ ...prev, [activeGroup.label]: false }));
    setOpenSubs((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const group of navGroups) {
        for (const item of group.items) {
          const hitChild = item.children?.some((c) => c.href && isActive(pathname, c.href));
          const hitParent = Boolean(item.href && isActive(pathname, item.href));
          if (!hitChild && !hitParent) continue;
          const key = `${group.label}/${item.title}`;
          if (!next[key]) {
            next[key] = true;
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
  }, [pathname, navGroups]);

  // 插件启停后局部刷新侧栏菜单（监听全局事件，不整页刷新）
  useEffect(() => {
    const onNavChanged = () => {
      fetch('/api/console/plugin-nav', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : { items: [] }))
        .then((d) => setNavItems(Array.isArray(d?.items) ? d.items : []))
        .catch(() => {});
    };
    window.addEventListener('rainynest:plugin-nav-changed', onNavChanged);
    return () => window.removeEventListener('rainynest:plugin-nav-changed', onNavChanged);
  }, []);

  // Ctrl+K / Cmd+K 聚焦搜索框
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 点击用户卡片以外区域收起菜单
  useEffect(() => {
    if (!userMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [userMenuOpen]);

  const pageTitle = resolveTitle(pathname, navItems);
  const roleText = user.roles.map((r) => ROLE_LABELS[r] ?? r).join(' / ') || '成员';

  // 最长前缀命中才算激活，避免相邻路由（如 /console/links 与 /console/feeds）同时高亮
  const activeNavHref = useMemo(() => {
    let best = '';
    for (const group of navGroups) {
      for (const item of flattenItems(group.items)) {
        if (isActive(pathname, item.href) && item.href.length > best.length) best = item.href;
      }
    }
    return best;
  }, [navGroups, pathname]);

  // 搜索过滤菜单（嵌套项的标题命中时保留父项并只留命中的子项）
  const filteredGroups = useMemo(() => {
    const kw = filter.trim().toLowerCase();
    if (!kw) return navGroups;
    return navGroups
      .map((g) => ({
        ...g,
        items: g.items
          .map((item): NavItem | null => {
            const selfHit = item.title.toLowerCase().includes(kw);
            if (!item.children) return selfHit ? item : null;
            const kids = item.children.filter((c) => c.title.toLowerCase().includes(kw));
            if (kids.length > 0) return { ...item, children: kids };
            return selfHit ? item : null;
          })
          .filter((item): item is NavItem => item !== null),
      }))
      .filter((g) => g.items.length > 0);
  }, [navGroups, filter]);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut({ redirectTo: '/signin' });
    } catch {
      window.location.href = '/signin';
    }
  }

  return (
    <div className={`console-font bg-bg-secondary ${pathname === '/console/system/users' ? 'h-dvh overflow-hidden' : 'min-h-screen'}`}>
      {/* 移动端遮罩 */}
      <div
        className={`fixed inset-0 z-30 bg-black/50 backdrop-blur-sm transition-opacity duration-300 lg:hidden ${
          drawerOpen ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
        onClick={() => setDrawerOpen(false)}
        aria-hidden="true"
      />

      {/* 侧边栏（Halo 风格升级：光晕遮罩 + 虚线装饰 + 可折叠分组 + 玻璃用户区） */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-line bg-bg transition-transform duration-300 ease-smooth lg:translate-x-0 ${
          drawerOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* 顶部光晕装饰（径向遮罩渐隐） */}
        <div
          aria-hidden="true"
          className="nav-glow pointer-events-none absolute inset-x-0 top-0 h-44 [mask-image:radial-gradient(130%_100%_at_50%_0%,black,transparent)]"
        />

        {/* Logo */}
        <div className="anim-fade-in-down relative flex h-16 shrink-0 items-center gap-2.5 px-6">
          <Link
            href="/"
            target="_blank"
            title="访问前台"
            className="flex items-center gap-2.5 rounded-xl pr-2 transition-all duration-200 hover:opacity-80 active:scale-[0.98]"
          >
            <span className="nav-logo-badge flex h-9 w-9 items-center justify-center rounded-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.6)]">
              <CloudRain className="h-6 w-6 text-primary drop-shadow-[0_1px_3px_color-mix(in_srgb,var(--color-primary)_38%,transparent)]" strokeWidth={1.8} />
            </span>
            <div>
              <div className="text-base font-bold leading-tight">RainyNest</div>
              <div className="text-[10px] leading-tight text-fg-muted">博客控制台</div>
            </div>
          </Link>
          {/* 移动端关闭按钮 */}
          <button
            onClick={() => setDrawerOpen(false)}
            aria-label="关闭菜单"
            className="ml-auto inline-flex h-8 w-8 items-center justify-center rounded transition-all duration-200 hover:bg-bg-secondary active:scale-90 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 虚线装饰分隔 */}
        <div aria-hidden="true" className="mx-6 shrink-0 border-t-2 border-dashed border-line" />

        {/* 搜索（Ctrl+K，实时过滤菜单，毛玻璃底） */}
        <div className="anim-fade-in relative shrink-0 px-3 pb-3 pt-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-fg-muted transition-colors duration-200" />
            <input
              ref={searchRef}
              value={filter}
              onChange={(e) => {
                flashInstantIndicator();
                setFilter(e.target.value);
              }}
              placeholder="搜索菜单"
              className="nav-search h-9 w-full rounded-lg border border-line/70 bg-bg-secondary/60 pl-9 pr-12 text-sm outline-none backdrop-blur-[10px] transition-all duration-200 placeholder:text-fg-muted/70 focus:-translate-y-px focus:border-primary focus:bg-bg focus:text-fg focus:ring-[3px] focus:ring-[color-mix(in_srgb,var(--color-primary)_22%,transparent)]"
            />
            <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-line bg-bg px-1.5 py-0.5 text-[10px] font-medium text-fg-muted sm:block">
              Ctrl K
            </kbd>
          </div>
        </div>

        {/* 菜单（可折叠分组：纯 CSS max-height 平滑展开/收起） */}
        <nav ref={navRef} className="relative flex-1 space-y-2.5 overflow-y-auto px-3 pb-4">
          {filteredGroups.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs text-fg-muted">没有匹配的菜单</p>
          ) : (
            <>
              <div
                aria-hidden="true"
                className={`nav-indicator pointer-events-none absolute z-0 h-9 overflow-hidden rounded-[14px] border border-white/90 backdrop-blur-xl after:absolute after:inset-x-3 after:top-0 after:h-px after:rounded-full after:bg-white/95 after:content-[''] ${
                  indicatorInstant
                    ? ''
                    : 'transition-[transform,left,width,opacity] duration-500 ease-[cubic-bezier(.2,1.25,.35,1)]'
                } ${indicatorTop !== null ? 'opacity-100' : 'opacity-0'}`}
                style={{
                  transform: `translateY(${indicatorTop ?? 0}px)`,
                  left: indicatorLeft,
                  width: indicatorWidth,
                }}
              />
              {filteredGroups.map((group) => {
              const open = group.label ? !collapsed[group.label] : true;
              const hasActive = flattenItems(group.items).some((i) => isActive(pathname, i.href));
              return (
                <div key={group.label || '__pinned'}>
                  {group.label ? (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.label)}
                    aria-expanded={open}
                    className={`flex w-full items-center justify-between rounded-md px-2 pb-1 pt-1.5 text-xs font-medium transition-colors duration-200 ${
                      hasActive ? 'text-primary/80' : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    <span>{group.label}</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-300 ease-smooth ${open ? '' : '-rotate-90'}`}
                    />
                  </button>
                  ) : null}
                  <div
                    data-nav-group-content
                    onTransitionEnd={updateActiveIndicator}
                    className={`overflow-hidden ${
                      open ? 'transition-[max-height,opacity] duration-300 ease-smooth' : ''
                    }`}
                    style={{ maxHeight: open ? 480 : 0, opacity: open ? 1 : 0 }}
                  >
                    <div className="relative pb-1">
                      <div className="stagger relative space-y-0.5">
                        {group.items.map((item) => {
                          const Icon = item.icon;

                          // 嵌套项：父菜单可同时带路由与子菜单（Halo 风格：点击标题跳转，点击箭头展开收起）
                          if (item.children) {
                            const subKey = `${group.label}/${item.title}`;
                            const subOpen = openSubs[subKey] ?? false;
                            const parentActive = Boolean(item.href && activeNavHref === item.href);
                            const subHeight = Math.min(360, item.children.length * 40 + 8);
                            const itemBase =
                              'group/item relative flex h-9 items-center gap-3 rounded-[14px] border border-transparent px-3 text-left text-[13px] font-medium transition-[color,background-color,border-color,box-shadow,transform] duration-300 ease-[cubic-bezier(.2,.8,.2,1)] hover:-translate-y-px hover:border-white/55 hover:bg-white/35 hover:text-primary hover:shadow-[0_3px_10px_rgba(59,95,150,0.07)] active:translate-y-0 active:scale-[0.975] active:duration-100';
                            return (
                              <div key={`sub:${item.title}`}>
                                {item.href ? (
                                  <div className="flex items-center gap-0.5">
                                    <Link
                                      href={item.href}
                                      onClick={() => {
                                        setDrawerOpen(false);
                                        setOpenSubs((prev) => ({ ...prev, [subKey]: true }));
                                      }}
                                      data-nav-active={parentActive ? 'true' : 'false'}
                                      className={`${itemBase} min-w-0 flex-1 ${
                                        parentActive
                                          ? 'text-primary drop-shadow-[0_1px_5px_color-mix(in_srgb,var(--color-primary)_16%,transparent)]'
                                          : 'text-fg-muted'
                                      }`}
                                    >
                                      <Icon
                                        className={`h-[18px] w-[18px] shrink-0 transition-[transform,color,filter] duration-400 ease-[cubic-bezier(.2,1.3,.35,1)] ${
                                          parentActive
                                            ? 'scale-[1.08] text-primary drop-shadow-[0_2px_4px_color-mix(in_srgb,var(--color-primary)_22%,transparent)]'
                                            : 'text-current group-hover/item:scale-[1.12] group-hover/item:-translate-y-0.5 group-hover/item:-rotate-3'
                                        }`}
                                      />
                                      <span className="truncate">{item.title}</span>
                                    </Link>
                                    <button
                                      type="button"
                                      onClick={() => toggleSub(subKey)}
                                      aria-expanded={subOpen}
                                      aria-label={subOpen ? `收起${item.title}` : `展开${item.title}`}
                                      className="flex h-9 w-7 shrink-0 items-center justify-center rounded-[10px] text-fg-muted transition-all duration-200 hover:bg-white/35 hover:text-primary active:scale-90"
                                    >
                                      <ChevronDown
                                        className={`h-3.5 w-3.5 transition-transform duration-300 ease-smooth ${
                                          subOpen ? '' : '-rotate-90'
                                        }`}
                                      />
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => toggleSub(subKey)}
                                    aria-expanded={subOpen}
                                    className={`${itemBase} w-full text-fg-muted`}
                                  >
                                    <Icon className="h-[18px] w-[18px] shrink-0 text-current transition-[transform,color] duration-400 ease-[cubic-bezier(.2,1.3,.35,1)] group-hover/item:scale-[1.12] group-hover/item:-translate-y-0.5 group-hover/item:-rotate-3" />
                                    <span className="truncate">{item.title}</span>
                                    <ChevronDown
                                      className={`ml-auto h-3.5 w-3.5 shrink-0 text-fg-muted transition-transform duration-300 ease-smooth ${
                                        subOpen ? '' : '-rotate-90'
                                      }`}
                                    />
                                  </button>
                                )}
                                <div
                                  onTransitionEnd={updateActiveIndicator}
                                  className="overflow-hidden transition-[max-height,opacity] duration-300 ease-smooth"
                                  style={{ maxHeight: subOpen ? subHeight : 0, opacity: subOpen ? 1 : 0 }}
                                >
                                  <div className="ml-[21px] mt-0.5 space-y-0.5 border-l border-line pb-1 pl-2">
                                    {item.children.map((child) => {
                                      if (!child.href) return null;
                                      const ChildIcon = child.icon;
                                      const childActive = activeNavHref === child.href;
                                      return (
                                        <Link
                                          key={child.href}
                                          href={child.href}
                                          onClick={() => setDrawerOpen(false)}
                                          data-nav-active={childActive ? 'true' : 'false'}
                                          className={`group/item relative flex h-9 items-center gap-2.5 rounded-[14px] border border-transparent px-3 text-[12.5px] font-medium transition-[color,background-color,border-color,box-shadow,transform] duration-300 ease-[cubic-bezier(.2,.8,.2,1)] hover:-translate-y-px hover:border-white/55 hover:bg-white/35 hover:text-primary hover:shadow-[0_3px_10px_rgba(59,95,150,0.07)] active:translate-y-0 active:scale-[0.975] active:duration-100 ${
                                            childActive ? 'text-primary drop-shadow-[0_1px_5px_color-mix(in_srgb,var(--color-primary)_16%,transparent)]' : 'text-fg-muted'
                                          }`}
                                        >
                                          <ChildIcon
                                            className={`h-4 w-4 shrink-0 transition-transform duration-400 ease-[cubic-bezier(.2,1.3,.35,1)] ${
                                              childActive
                                                ? 'scale-[1.08]'
                                                : 'group-hover/item:scale-[1.12] group-hover/item:-translate-y-0.5'
                                            }`}
                                          />
                                          <span className="truncate">{child.title}</span>
                                        </Link>
                                      );
                                    })}
                                  </div>
                                </div>
                              </div>
                            );
                          }

                          if (!item.href) return null;
                          const active = activeNavHref === item.href;
                          const pluginName = navItems.find((p) => p.href === item.href)?.pluginName;
                          return (
                            <Link
                              key={item.href}
                              href={item.href}
                              onClick={() => setDrawerOpen(false)}
                              title={pluginName}
                              data-nav-active={active ? 'true' : 'false'}
                              className={`group/item relative flex h-9 items-center gap-3 rounded-[14px] border border-transparent px-3 text-[13px] font-medium transition-[color,background-color,border-color,box-shadow,transform] duration-300 ease-[cubic-bezier(.2,.8,.2,1)] hover:-translate-y-px hover:border-white/55 hover:bg-white/35 hover:text-primary hover:shadow-[0_3px_10px_rgba(59,95,150,0.07)] active:translate-y-0 active:scale-[0.975] active:duration-100 ${
                                active ? 'text-primary drop-shadow-[0_1px_5px_color-mix(in_srgb,var(--color-primary)_16%,transparent)]' : 'text-fg-muted'
                              }`}
                            >
                              <Icon
                                className={`h-[18px] w-[18px] shrink-0 transition-[transform,color,filter] duration-400 ease-[cubic-bezier(.2,1.3,.35,1)] ${
                                  active
                                    ? 'scale-[1.08] text-primary drop-shadow-[0_2px_4px_color-mix(in_srgb,var(--color-primary)_22%,transparent)]'
                                    : 'text-current group-hover/item:scale-[1.12] group-hover/item:-translate-y-0.5 group-hover/item:-rotate-3'
                                }`}
                              />
                              <span className="truncate">{item.title}</span>
                            </Link>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
              })}
            </>
          )}
        </nav>

        {/* 底部用户区（虚线边框 + 毛玻璃卡片，点击向上弹出菜单） */}
        <div ref={userMenuRef} className="relative shrink-0 px-3 pb-3">
          <div aria-hidden="true" className="mx-1 border-t-2 border-dashed border-line" />

          {userMenuOpen && (
            <div
              role="menu"
              className="anim-scale-in absolute bottom-full left-3 right-3 z-50 mb-2 origin-bottom rounded-xl border border-line bg-bg p-1.5 shadow-[0_10px_30px_rgba(15,23,42,0.14)]"
            >
              <Link
                role="menuitem"
                href="/uc"
                className="flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm text-fg transition-colors duration-150 hover:bg-bg-secondary active:scale-[0.985]"
              >
                <UserRound className="h-4 w-4 shrink-0 text-fg-muted" />
                个人中心
              </Link>
              <Link
                role="menuitem"
                href="/"
                className="flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm text-fg transition-colors duration-150 hover:bg-bg-secondary active:scale-[0.985]"
              >
                <Home className="h-4 w-4 shrink-0 text-fg-muted" />
                返回站点
              </Link>
              <div aria-hidden="true" className="mx-1 my-1 border-t border-line/70" />
              <button
                role="menuitem"
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm text-red-500 transition-colors duration-150 hover:bg-red-50 active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {signingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
                退出登录
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setUserMenuOpen((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={userMenuOpen}
            className={`anim-fade-in mt-2 flex w-full items-center gap-2.5 rounded-xl border border-dashed border-line/80 bg-bg-secondary/50 p-2 text-left backdrop-blur-[10px] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_3px_12px_color-mix(in_srgb,var(--color-primary)_14%,transparent)] active:translate-y-0 active:scale-[0.99] ${
              userMenuOpen ? 'border-primary/40 bg-bg-secondary/80' : ''
            }`}
          >
            <span className="nav-avatar flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-medium">
              {user.avatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={user.avatar}
                  alt=""
                  className="h-full w-full object-cover"
                />
              ) : (
                user.displayName.slice(0, 1).toUpperCase()
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium leading-tight">{user.displayName}</div>
              <div className="mt-0.5 truncate text-[11px] leading-tight text-fg-muted">{roleText}</div>
            </div>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-fg-muted transition-transform duration-300 ease-smooth ${
                userMenuOpen ? 'rotate-180 text-primary' : ''
              }`}
            />
          </button>
        </div>
      </aside>

      {/* 内容区 */}
      <div className={`lg:pl-64 ${pathname === '/console/system/users' ? 'h-dvh overflow-hidden' : ''}`}>
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-[color-mix(in_srgb,var(--color-bg)_88%,transparent)] px-4 backdrop-blur-md sm:px-6">
          <button
            onClick={() => setDrawerOpen(true)}
            aria-label="打开菜单"
            className="inline-flex h-9 w-9 items-center justify-center rounded transition-all duration-200 hover:bg-bg-secondary active:scale-90 lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>
          <h1
            key={pageTitle.title}
            className={`anim-fade-in-down min-w-0 text-xl font-bold ${immersiveEditor ? 'hidden sm:block' : ''}`}
          >
            <span className="flex -translate-y-px items-center gap-2">
              <pageTitle.icon className="h-5 w-5 shrink-0" />
              <span className="truncate leading-none">{pageTitle.title}</span>
            </span>
          </h1>
          {/* 页面级操作插槽（编辑器通过 Portal 注入） */}
          <div id="console-header-actions" className="ml-auto flex shrink-0 items-center gap-2" />
        </header>

        <main
          className={
            immersiveEditor
              ? 'h-[calc(100dvh-3.5rem)] overflow-hidden'
              : pathname === '/console/system/users'
                ? 'h-[calc(100dvh-3.5rem)] min-h-0 overflow-hidden px-2 py-2 sm:px-3 sm:py-3 lg:px-4 lg:py-3'
                : 'px-4 py-5 sm:px-6 lg:px-8'
          }
        >
          <div className={immersiveEditor ? 'h-full' : pathname === '/console/system/users' ? 'h-full min-h-0 w-full' : 'w-full'}>
            {CONTENT_TAB_ROUTES.has(pathname) && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <ContentTabs />
                {POST_LIST_ROUTES.has(pathname) && (
                  <Link
                    href="/console/posts/new"
                    className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5"
                  >
                    <Plus className="h-4 w-4" />
                    新建文章
                  </Link>
                )}
              </div>
            )}
            {children}
          </div>
        </main>
      </div>
      <UploadBridge />
    </div>
  );
}
