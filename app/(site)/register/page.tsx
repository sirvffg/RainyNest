// app/register/page.tsx — 注册页
import type { Metadata } from 'next';
import { getSiteSetting } from '@/lib/site';
import RegisterForm from './RegisterForm';

export const metadata: Metadata = {
  title: '注册账号',
};

export default async function RegisterPage() {
  const site = await getSiteSetting();
  const smsEnabled = site.smsEnabled && site.smsProvider !== 'none';
  return (
    <RegisterForm
      smsEnabled={smsEnabled}
      phoneRequired={smsEnabled && site.registerRequirePhone}
    />
  );
}
