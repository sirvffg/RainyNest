// app/uc/posts/new/page.tsx — 个人中心：新建文章
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import PostEditor from '@/components/admin/PostEditor';
import UcForbidden from '@/components/uc/UcForbidden';

export const metadata: Metadata = { title: '新建文章' };
export const dynamic = 'force-dynamic';

export default async function UcNewPostPage() {
  const session = await auth();
  // 新建文章必须拥有创建权限，前端隐藏之外服务端再拦一次
  if (!hasPermission(session, 'post:create')) {
    return <UcForbidden title="无法创建文章" message="当前账号没有创建文章的权限。" permission="post:create" />;
  }
  const canPublish = hasPermission(session, 'post:publish');

  return (
    <div className="flex h-full min-h-[520px] flex-col gap-3">
      <div className="anim-fade-in-up flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link
            href="/uc/posts"
            aria-label="返回文章列表"
            className="inline-flex h-8 w-8 items-center justify-center rounded border border-line text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <h1 className="text-lg font-bold">新建文章</h1>
        </div>
        <div id="uc-editor-actions" className="flex flex-wrap items-center gap-2" />
      </div>

      <div className="min-h-0 flex-1">
        <PostEditor
          mode="create"
          apiBase="/api/uc/posts"
          listHref="/uc/posts"
          headerSlotId="uc-editor-actions"
          canPublish={canPublish}
        />
      </div>
    </div>
  );
}
