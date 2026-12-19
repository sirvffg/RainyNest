// 后台页面标题：角色（本页为客户端组件，无法导出 metadata，这里单独声明）
import type { Metadata } from 'next';

export const metadata: Metadata = { title: '角色' };

export default function ConsolePageLayout({ children }: { children: React.ReactNode }) {
  return children;
}
