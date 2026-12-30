// app/uc/pages/page.tsx — 个人中心：独立页面管理（复用后台列表组件）
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { hasResourceEntry } from '@/lib/permission/scope';
import PagesList from '@/components/admin/PagesList';

export const metadata: Metadata = { title: '页面' };

export default async function UcPagesPage() {
  const session = await auth();
  if (!session?.user) redirect('/signin?redirect=/uc/pages');
  const canCreate = hasPermission(session, 'page:create');
  if (!canCreate && !hasResourceEntry(session, 'page')) {
    redirect('/uc');
  }

  return (
    <div className="space-y-4">
      {/* 新建按钮由列表组件 portal 到这里 */}
      <div id="console-header-actions" className="flex items-center justify-end gap-2" />
      <PagesList basePath="/uc" canCreate={canCreate} />
    </div>
  );
}
