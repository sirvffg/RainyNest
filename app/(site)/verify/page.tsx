// app/(site)/verify/page.tsx — 未完成验证账号的验证页
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { resolveUnverifiedFlags } from '@/lib/account-restriction';
import VerifyForm from './VerifyForm';

export const metadata: Metadata = { title: '完成账号验证' };

export default async function VerifyPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/signin?redirect=/verify');

  const site = await getSiteSetting();
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: {
      email: true,
      emailVerified: true,
      phone: true,
      phoneVerified: true,
      siteOwner: true,
      roles: { select: { role: { select: { name: true } } } },
    },
  });
  if (!user) redirect('/signin');

  const isAdmin =
    user.siteOwner || user.roles.some((item) => item.role.name === 'administrator');
  const flags = isAdmin
    ? { needEmail: false, needPhone: false, unverified: false }
    : resolveUnverifiedFlags(site, user);
  if (!flags.unverified) redirect('/');

  return (
    <VerifyForm
      email={user.email}
      phone={user.phone}
      needEmail={flags.needEmail}
      needPhone={flags.needPhone}
    />
  );
}
