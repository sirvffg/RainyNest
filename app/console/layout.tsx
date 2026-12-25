// app/console/layout.tsx — 后台布局：登录校验 + 框架壳

import type { Metadata } from 'next';
import { auth } from '@/lib/auth';
import { redirect } from 'next/navigation';
import ConsoleShell from '@/components/admin/ConsoleShell';
import { getPluginNavItems } from '@/lib/plugin/admin';
import { db } from '@/lib/prisma';
import { resolveUserAvatar } from '@/lib/avatar';
// 后台专用字体：HarmonyOS Sans SC（本地自托管）
import './harmonyos-font.css';

export const metadata: Metadata = {
  title: { default: '控制台', template: '%s - RainyNest 控制台' },
};

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect('/signin?redirect=/console');

  let avatar: string | null = null;
  try {
    if (session.user.id) {
      const row = await db.user.findUnique({
        where: { id: session.user.id },
        select: { avatar: true },
      });
      // 没配置头像时回退使用已绑定第三方账号的资料头像
      avatar = await resolveUserAvatar(session.user.id, row?.avatar ?? null);
    }
  } catch {
    /* 数据库暂不可用时用首字母头像 */
  }

  const user = {
    displayName: session.user.name || session.user.username || '管理员',
    roles: session.user.roles ?? [],
    avatar,
  };

  // 插件注入的后台菜单（customAdminRoutes 扩展点）：按 plugin:<slug>:page 权限过滤
  const pluginNav = await getPluginNavItems(session.user.permissions ?? []);

  return <ConsoleShell user={user} pluginNav={pluginNav}>{children}</ConsoleShell>;
}
