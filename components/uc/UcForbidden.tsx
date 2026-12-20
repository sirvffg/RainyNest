// components/uc/UcForbidden.tsx — 个人中心无权限提示（服务端渲染，直接访问 URL 时使用）
import Link from 'next/link';
import { ArrowLeft, ShieldAlert } from 'lucide-react';

export default function UcForbidden({
  title = '没有访问权限',
  message = '当前账号没有访问该页面的权限，请联系管理员分配对应角色或权限点。',
  permission,
}: {
  title?: string;
  message?: string;
  permission?: string;
}) {
  return (
    <div className="anim-fade-in-up mx-auto mt-10 max-w-lg rounded-xl border border-line bg-bg p-10 text-center shadow-sm">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-500">
        <ShieldAlert className="h-7 w-7" strokeWidth={1.6} />
      </span>
      <h1 className="mt-4 text-lg font-bold">{title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-fg-muted">
        {message}
        {permission && (
          <>
            {' '}需要权限点{' '}
            <code className="rounded bg-bg-secondary px-1.5 py-0.5 text-xs">{permission}</code>
            。
          </>
        )}
      </p>
      <Link
        href="/uc/profile"
        className="mt-5 inline-flex items-center gap-1.5 rounded bg-primary px-4 py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-primary-hover active:scale-95"
      >
        <ArrowLeft className="h-4 w-4" />
        返回个人中心
      </Link>
    </div>
  );
}
