// app/console/posts/new/page.tsx — 新建文章

import type { Metadata } from 'next';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import PostEditor from '@/components/admin/PostEditor';

export const metadata: Metadata = { title: '新建文章' };

export default async function NewPostPage() {
  const session = await auth();
  const canPublish = hasPermission(session, 'post:publish');
  return <PostEditor mode="create" canPublish={canPublish} />;
}
