// app/(site)/forgot-password/page.tsx — 找回密码
import type { Metadata } from 'next';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import { safeRedirectPath } from '@/lib/safe-redirect';
import ForgotPasswordForm from './ForgotPasswordForm';

export const metadata: Metadata = { title: '找回密码' };

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string; callbackUrl?: string }>;
}) {
  const sp = await searchParams;
  const redirectTarget = safeRedirectPath(sp?.redirect || sp?.callbackUrl);
  const site = await getSiteSetting();
  return (
    <ForgotPasswordForm
      mailEnabled={isMailChannelEnabled(site)}
      smsEnabled={isSmsChannelEnabled(site)}
      redirect={redirectTarget}
    />
  );
}
