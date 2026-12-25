// app/uc/profile/page.tsx — 个人中心「我的」
import type { Metadata } from 'next';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import UcProfile from '@/components/uc/UcProfile';

export const metadata: Metadata = { title: '我的' };

export default async function UcProfilePage() {
  const site = await getSiteSetting();
  return (
    <UcProfile
      mailEnabled={isMailChannelEnabled(site)}
      smsEnabled={isSmsChannelEnabled(site)}
      passkeyEnabled={site.enablePasskey === true}
      authenticatorEnabled={site.enableAuthenticator === true}
    />
  );
}
