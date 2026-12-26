// app/register/page.tsx — 注册页（与登录页共用独立全屏布局）
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import { auth } from '@/lib/auth';
import { safeRedirectPath } from '@/lib/safe-redirect';
import RegisterForm from './RegisterForm';

export const metadata: Metadata = {
  title: '注册账号',
};

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string; callbackUrl?: string }>;
}) {
  const sp = await searchParams;
  const redirectTarget = safeRedirectPath(sp?.redirect || sp?.callbackUrl);

  // 已登录用户访问注册页直接回到目标页面
  const session = await auth();
  if (session?.user?.id) {
    redirect(redirectTarget);
  }

  const site = await getSiteSetting();
  const allowRegister = site.allowRegister === true;
  const smsEnabled = isSmsChannelEnabled(site);
  const mailEnabled = isMailChannelEnabled(site);
  const phoneRequired = allowRegister && Boolean(site.registerRequirePhone);
  const emailRequired = allowRegister && Boolean(site.registerRequireEmail);
  return (
    <RegisterForm
      allowRegister={allowRegister}
      redirect={redirectTarget}
      smsEnabled={smsEnabled}
      phoneRequired={phoneRequired}
      emailRequired={emailRequired}
      mailEnabled={mailEnabled}
      agreement={
        allowRegister && site.registerAgreementEnabled
          ? {
              title: site.registerAgreementTitle?.trim() || '用户协议',
              content: site.registerAgreementContent || '',
            }
          : null
      }
    />
  );
}
