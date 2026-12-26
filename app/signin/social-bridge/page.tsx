// app/signin/social-bridge/page.tsx — 第三方登录桥接页
import { Suspense } from 'react';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import SocialBridgeClient from './SocialBridgeClient';

export const dynamic = 'force-dynamic';

export default async function SocialBridgePage() {
  const site = await getSiteSetting();
  return (
    <Suspense fallback={null}>
      <SocialBridgeClient
        mailEnabled={isMailChannelEnabled(site)}
        smsEnabled={isSmsChannelEnabled(site)}
      />
    </Suspense>
  );
}
