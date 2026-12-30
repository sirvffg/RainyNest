// components/moments/MomentCard.tsx — 单条说说卡片
import Link from 'next/link';
import { ArrowRight, User } from 'lucide-react';
import PhotoLightbox from '@/components/gallery/PhotoLightbox';
import MarkdownRenderer from '@/components/markdown/MarkdownRenderer';
import SiteOwnerBadge from '@/components/shared/SiteOwnerBadge';

export interface MomentCardData {
  id: string;
  content: string;
  images: string | null;
  createdAt: Date;
  user: { displayName: string; avatar: string | null; siteOwner?: boolean };
}

function parseImages(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
  } catch {
    return [];
  }
}

export default function MomentCard({ moment, index = 0 }: { moment: MomentCardData; index?: number }) {
  const images = parseImages(moment.images);

  return (
    <article
      className="anim-fade-in-up"
      style={{ animationDelay: `${Math.min(index, 8) * 0.05}s` }}
    >
      <div className="rounded-lg border border-line bg-bg p-4 md:p-5 transition-all duration-300 hover:shadow-md hover:border-primary/40">
        {/* 作者信息 */}
        <div className="flex items-center gap-3">
          {moment.user.avatar ? (
            <img
              src={moment.user.avatar}
              alt={moment.user.displayName}
              loading="lazy"
              className="w-9 h-9 rounded-full object-cover transition-transform duration-200 hover:scale-110"
            />
          ) : (
            <span className="flex items-center justify-center w-9 h-9 rounded-full bg-bg-secondary text-fg-muted transition-colors duration-200 hover:text-primary">
              <User className="w-4 h-4" />
            </span>
          )}
          <div className="min-w-0">
            <p className="flex items-center gap-1 text-sm font-semibold leading-tight">
              {moment.user.displayName}
              {moment.user.siteOwner && <SiteOwnerBadge />}
            </p>
            <time
              dateTime={moment.createdAt.toISOString()}
              className="text-xs text-fg-muted"
            >
              {moment.createdAt.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })}
            </time>
          </div>
        </div>

        {/* 内容（Markdown 渲染，与文章正文同一套管线） */}
        <MarkdownRenderer
          content={moment.content}
          className="mt-3 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
        />

        {/* 图片网格（可点击进入 lightbox） */}
        {images.length > 0 && (
          <PhotoLightbox
            photos={images.map((url) => ({ url }))}
            className="mt-3"
          />
        )}

        {/* 详情入口 */}
        <div className="mt-3 flex justify-end">
          <Link
            href={`/moments/${moment.id}`}
            className="group inline-flex items-center gap-1 text-xs text-fg-muted transition-colors duration-200 hover:text-primary"
          >
            查看详情
            <ArrowRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
          </Link>
        </div>
      </div>
    </article>
  );
}
