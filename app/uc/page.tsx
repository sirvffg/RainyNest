// app/uc/page.tsx — 个人中心入口：默认进入「我的」
import { redirect } from 'next/navigation';

export default function UcIndexPage() {
  redirect('/uc/profile');
}
