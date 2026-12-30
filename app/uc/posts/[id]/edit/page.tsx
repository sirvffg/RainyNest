// app/uc/posts/[id]/edit/page.tsx — 个人中心：编辑我的文章
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { editScope } from '@/lib/permission/scope';
import { db } from '@/lib/prisma';
import PostEditor, { type PostEditorInitial } from '@/components/admin/PostEditor';
import UcForbidden from '@/components/uc/UcForbidden';

export const metadata: Metadata = { title: '编辑文章' };
export const dynamic = 'force-dynamic';

export default async function UcEditPostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await auth();
  // 编辑文章必须拥有编辑范围，前端隐藏之外服务端再拦一次
  const scope = editScope(session, 'post');
  if (scope === 'none') {
    return <UcForbidden title="无法编辑文章" message="当前账号没有编辑文章的权限。" permission="post:edit:own" />;
  }
  const canPublish = hasPermission(session, 'post:publish');

  let initial: PostEditorInitial | null = null;
  if (session?.user?.id) {
    const post = await db.post.findFirst({
      // 编辑全部可打开任意文章，编辑自己只能打开自己的
      where: { id, ...(scope === 'all' ? {} : { authorId: session.user.id }) },
      include: { tags: { include: { tag: true } } },
    });
    if (post) {
      initial = {
        title: post.title,
        slug: post.slug,
        summary: post.summary ?? '',
        content: post.content,
        coverImage: post.coverImage ?? '',
        status: post.status,
        scheduledAt: post.status === 'SCHEDULED' ? post.publishedAt?.toISOString() ?? null : null,
        isTop: post.isTop,
        allowComment: post.allowComment,
        categoryId: post.categoryId ?? null,
        tags: post.tags.map((t) => t.tag.name),
      };
    }
  }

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
          <h1 className="min-w-0 truncate text-lg font-bold">
            {initial?.title || '编辑文章'}
          </h1>
        </div>
        <div id="uc-editor-actions" className="flex flex-wrap items-center gap-2" />
      </div>

      <div className="min-h-0 flex-1">
        <PostEditor
          mode="edit"
          postId={id}
          initial={initial}
          apiBase="/api/uc/posts"
          listHref="/uc/posts"
          headerSlotId="uc-editor-actions"
          canPublish={canPublish}
        />
      </div>
    </div>
  );
}
