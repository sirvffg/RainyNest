// app/uc/links/page.tsx — 个人中心：友链管理（维护自己申请并通过审核的友链）
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { LINK_SELF_MANAGE } from '@/lib/link/owner-role';
import UcLinkManager from '@/components/uc/UcLinkManager';

export const dynamic = 'force-dynamic';
export const metadata = { title: '友链管理', robots: { index: false } };

export default async function UcLinksPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/signin?redirect=/uc/links');
  if (!hasPermission(session, LINK_SELF_MANAGE)) redirect('/uc');

  const links = await db.link.findMany({
    where: { ownerUserId: session.user.id },
    orderBy: [{ featured: 'desc' }, { order: 'asc' }],
    select: {
      id: true,
      name: true,
      url: true,
      logo: true,
      description: true,
      featured: true,
      status: true,
      backlinkState: true,
      checkState: true,
    },
  });

  return <UcLinkManager initialLinks={links} />;
}
