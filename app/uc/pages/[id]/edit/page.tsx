// app/uc/pages/[id]/edit/page.tsx — 个人中心：编辑独立页面（服务端校验权限并加载数据）
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { editScope } from '@/lib/permission/scope';
import PageEditor from '@/components/admin/PageEditor';
import type { PageEditorInitial } from '@/components/admin/PageEditor';

export const metadata: Metadata = { title: '编辑页面' };

export default async function UcEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const session = await auth();
  if (!session?.user) redirect(`/signin?redirect=/uc/pages/${id}/edit`);
  if (editScope(session, 'page') === 'none') redirect('/uc/pages');

  let initial: PageEditorInitial | null = null;
  try {
    const h = await headers();
    const host = h.get('host') ?? 'localhost:3000';
    const proto = h.get('x-forwarded-proto') ?? 'http';
    // 带上登录态，草稿页面只有有权限的用户能读到
    const res = await fetch(`${proto}://${host}/api/pages/${id}`, {
      headers: { cookie: h.get('cookie') ?? '' },
      cache: 'no-store',
    });
    if (res.ok) {
      const data = await res.json();
      initial = {
        title: data?.title ?? '',
        slug: data?.slug ?? '',
        summary: data?.summary ?? '',
        content: data?.content ?? '',
        status: data?.status ?? 'PUBLISHED',
        contentFormat: data?.contentFormat ?? 'markdown',
        allowComment: !!data?.allowComment,
      };
    }
  } catch {
    initial = null;
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* 返回列表 / 设置 / 保存按钮由编辑器 portal 到这里 */}
      <div id="console-header-actions" className="flex shrink-0 items-center justify-end gap-2" />
      <div className="min-h-0 flex-1">
        <PageEditor mode="edit" pageId={id} initial={initial} basePath="/uc" />
      </div>
    </div>
  );
}
