// app/(site)/register/page.tsx — 注册页
import type { Metadata } from 'next';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import RegisterForm from './RegisterForm';

export const metadata: Metadata = {
  title: '注册账号',
};

export default async function RegisterPage() {
  const site = await getSiteSetting();
  const allowRegister = site.allowRegister === true;
  const smsEnabled = isSmsChannelEnabled(site);
  const mailEnabled = isMailChannelEnabled(site);
  return (
    <RegisterForm
      allowRegister={allowRegister}
      smsEnabled={smsEnabled}
      phoneRequired={allowRegister && smsEnabled && Boolean(site.registerRequirePhone)}
      emailRequired={allowRegister && mailEnabled && Boolean(site.registerRequireEmail)}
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
