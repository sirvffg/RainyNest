// 后台页面标题：主题设置（本页为客户端组件，无法导出 metadata，这里单独声明）
import type { Metadata } from 'next';

export const metadata: Metadata = { title: '主题设置' };

export default function ConsolePageLayout({ children }: { children: React.ReactNode }) {
  return children;
}
