// app/uc/posts/page.tsx — 个人中心「文章」
import type { Metadata } from 'next';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { hasResourceEntry } from '@/lib/permission/scope';
import UcPosts from '@/components/uc/UcPosts';
import UcForbidden from '@/components/uc/UcForbidden';

export const metadata: Metadata = { title: '我的文章' };
export const dynamic = 'force-dynamic';

export default async function UcPostsPage() {
  const session = await auth();
  const canCreate = hasPermission(session, 'post:create');
  // 访客等既不能创作也没有文章查看范围的账号不能进入文章管理页
  if (!canCreate && !hasResourceEntry(session, 'post')) {
    return (
      <UcForbidden
        title="无法访问文章管理"
        message="当前账号没有内容创作权限，文章入口已隐藏。"
        permission="post:create"
      />
    );
  }
  return (
    <UcPosts
      canCreate={canCreate}
      canPublish={hasPermission(session, 'post:publish')}
      canViewAll={hasPermission(session, 'post:view:all')}
    />
  );
}
