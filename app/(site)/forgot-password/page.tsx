// app/(site)/forgot-password/page.tsx — 找回密码
import type { Metadata } from 'next';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import ForgotPasswordForm from './ForgotPasswordForm';

export const metadata: Metadata = { title: '找回密码' };

export default async function ForgotPasswordPage() {
  const site = await getSiteSetting();
  return (
    <ForgotPasswordForm
      mailEnabled={isMailChannelEnabled(site)}
      smsEnabled={isSmsChannelEnabled(site)}
    />
  );
}
