// app/uc/moments/page.tsx — 个人中心：说说管理（复用后台说说页）
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { hasResourceEntry } from '@/lib/permission/scope';
import MomentsList from '@/components/admin/MomentsList';

export const metadata: Metadata = { title: '说说' };

export default async function UcMomentsPage() {
  const session = await auth();
  if (!session?.user) redirect('/signin?redirect=/uc/moments');
  const canCreate = hasPermission(session, 'moment:create');
  if (!canCreate && !hasResourceEntry(session, 'moment')) {
    redirect('/uc');
  }

  return <MomentsList canCreate={canCreate} />;
}
