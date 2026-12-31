// app/install/page.tsx — 安装向导入口
// 已安装直接回首页；未安装时把环境自检结果与地址默认值交给客户端向导
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getInstallState } from '@/lib/install/state';
import { runEnvironmentChecks } from '@/lib/install/checks';
import InstallWizard from '@/components/install/InstallWizard';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '安装向导',
  robots: { index: false, follow: false },
};

export default async function InstallPage() {
  const state = await getInstallState();
  if (state.installed) redirect('/');

  const checks = await runEnvironmentChecks();

  const headerList = await headers();
  const host = headerList.get('x-forwarded-host') || headerList.get('host') || 'localhost:3000';
  const proto = headerList.get('x-forwarded-proto') || (host.startsWith('localhost') ? 'http' : 'https');

  return (
    <InstallWizard
      checks={checks}
      defaults={{
        siteTitle: 'RainyNest',
        siteDescription: '一个关于技术与生活的博客',
        siteUrl: `${proto}://${host}`,
      }}
    />
  );
}
