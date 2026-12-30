// app/uc/pages/new/page.tsx — 个人中心：新建独立页面
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import PageEditor from '@/components/admin/PageEditor';

export const metadata: Metadata = { title: '新建页面' };

export default async function UcNewPage() {
  const session = await auth();
  if (!session?.user) redirect('/signin?redirect=/uc/pages/new');
  if (!hasPermission(session, 'page:create')) redirect('/uc/pages');

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* 返回列表 / 设置 / 保存按钮由编辑器 portal 到这里 */}
      <div id="console-header-actions" className="flex shrink-0 items-center justify-end gap-2" />
      <div className="min-h-0 flex-1">
        <PageEditor mode="create" basePath="/uc" />
      </div>
    </div>
  );
}
