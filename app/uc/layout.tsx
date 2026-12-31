// app/uc/layout.tsx — 个人中心布局：登录校验 + 侧栏外壳
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { hasResourceEntry } from '@/lib/permission/scope';
import { db } from '@/lib/prisma';
import { getPluginUcRoutes, pluginUcHref } from '@/lib/plugin/uc-routes';
import { resolveUserAvatar } from '@/lib/avatar';
import UcShell, { type UcPluginNavItem } from '@/components/uc/UcShell';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { default: '个人中心', template: '%s - 个人中心' },
  robots: { index: false },
};

const ROLE_LABELS: Record<string, string> = {
  administrator: '超级管理员',
  editor: '编辑',
  author: '作者',
  trusted_author: '信任作者',
  'link-owner': '友链管理',
  viewer: '访客',
};

export default async function UcLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user?.id) redirect('/signin?redirect=/uc');

  let avatar: string | null = null;
  let email: string | null = null;
  let siteOwner = false;
  try {
    const user = await db.user.findUnique({
      where: { id: session.user.id },
      select: { avatar: true, email: true, siteOwner: true },
    });
    // 没配置头像时回退使用已绑定第三方账号的资料头像
    avatar = await resolveUserAvatar(session.user.id, user?.avatar ?? null);
    email = user?.email ?? null;
    siteOwner = Boolean(user?.siteOwner);
  } catch {
    /* 数据库暂不可用时用默认头像 */
  }

  const roleText =
    (session.user.roles ?? []).map((r) => ROLE_LABELS[r] ?? r).join(' / ') || '成员';

  const canConsole =
    session.user.roles?.includes('administrator') || hasPermission(session, 'console:login');
  // 有创作权限或内容查看 / 编辑范围才展示对应入口
  const canPosts = hasPermission(session, 'post:create') || hasResourceEntry(session, 'post');
  const canPages = hasPermission(session, 'page:create') || hasResourceEntry(session, 'page');
  const canMoments = hasPermission(session, 'moment:create') || hasResourceEntry(session, 'moment');
  const canGuestbook = hasResourceEntry(session, 'guestbook');
  // 自己的友链管理（友链申请通过后自动授予）
  const canManageLinks = hasPermission(session, 'link:self:manage');

  // 插件个人中心页面：按权限点过滤导航，直接访问时页面内还会再校验一次
  let pluginNav: UcPluginNavItem[] = [];
  try {
    const routes = await getPluginUcRoutes();
    pluginNav = routes
      // 插件页面必须声明权限点才开放：没有 permission 的路由默认不展示
      .filter((route) => route.permission && hasPermission(session, route.permission))
      .sort(
        (a, b) => (a.order ?? 100) - (b.order ?? 100) || a.title.localeCompare(b.title)
      )
      .map((route) => ({
        href: pluginUcHref(route),
        label: route.title,
        icon: route.icon,
      }));
  } catch {
    /* 插件系统未就绪时不影响个人中心 */
  }

  return (
    <UcShell
      user={{
        displayName: session.user.name || session.user.username || '用户',
        username: session.user.username || 'user',
        avatar,
        email,
        roleText,
        siteOwner,
        canConsole,
      }}
      canPosts={canPosts}
      canPages={canPages}
      canMoments={canMoments}
      canGuestbook={canGuestbook}
      canManageLinks={canManageLinks}
      pluginNav={pluginNav}
    >
      {children}
    </UcShell>
  );
}
