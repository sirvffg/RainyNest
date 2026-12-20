// app/uc/profile/page.tsx — 个人中心「我的」
import type { Metadata } from 'next';
import UcProfile from '@/components/uc/UcProfile';

export const metadata: Metadata = { title: '我的' };

export default function UcProfilePage() {
  return <UcProfile />;
}
