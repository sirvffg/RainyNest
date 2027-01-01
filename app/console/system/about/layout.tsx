// app/console/system/about/layout.tsx — 后台页面标题
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'RainyNest' };

export default function AboutLayout({ children }: { children: React.ReactNode }) {
  return children;
}
