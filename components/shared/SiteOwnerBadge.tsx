// components/shared/SiteOwnerBadge.tsx — 站长标识：评论 / 留言板 / 说说等内容统一使用这一个实现
import { Crown } from 'lucide-react';

export default function SiteOwnerBadge({ className = '' }: { className?: string }) {
  return (
    <span
      title="站长"
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium leading-none text-amber-600 transition-transform duration-200 hover:scale-105 ${className}`}
    >
      <Crown className="h-3 w-3" />
      站长
    </span>
  );
}
