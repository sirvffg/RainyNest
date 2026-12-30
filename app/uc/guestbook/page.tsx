// app/uc/guestbook/page.tsx — 个人中心：留言板管理（复用后台留言页）
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { hasResourceEntry } from '@/lib/permission/scope';
import GuestbookList from '@/components/admin/GuestbookList';

export const metadata: Metadata = { title: '留言板' };

export default async function UcGuestbookPage() {
  const session = await auth();
  if (!session?.user) redirect('/signin?redirect=/uc/guestbook');
  if (!hasResourceEntry(session, 'guestbook')) {
    redirect('/uc');
  }

  // 审核 置顶 回复属于编辑全部；只有编辑自己的账号只能删除自己的留言
  return <GuestbookList canModerate={hasPermission(session, 'guestbook:edit:all')} />;
}
