// app/uc/notifications/page.tsx — 个人中心「消息」
import type { Metadata } from 'next';
import UcNotifications from '@/components/uc/UcNotifications';

export const metadata: Metadata = { title: '消息' };

export default function UcNotificationsPage() {
  return <UcNotifications />;
}
