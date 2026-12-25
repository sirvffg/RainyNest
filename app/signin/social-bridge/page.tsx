// app/signin/social-bridge/page.tsx — 第三方登录桥接页
import { Suspense } from 'react';
import SocialBridgeClient from './SocialBridgeClient';

export const dynamic = 'force-dynamic';

export default function SocialBridgePage() {
  return (
    <Suspense fallback={null}>
      <SocialBridgeClient />
    </Suspense>
  );
}
