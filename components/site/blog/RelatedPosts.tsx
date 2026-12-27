// components/site/blog/RelatedPosts.tsx — 文章详情底部「相关文章」卡片（系统内置）
// 数据由宿主 getRelatedPosts 计算后以 props 传入，主题模板通过 slots.related 摆放
import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import type { RelatedPostItem } from '@/lib/post/related';

export default function RelatedPosts({ items }: { items: RelatedPostItem[] }) {
  if (items.length === 0) return null;

  return (
    <section className="mt-12">
      <h2 className="inline-flex items-center gap-2 text-xl font-bold anim-fade-in-up">
        <Sparkles className="w-5 h-5 text-primary" />
        相关文章
      </h2>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {items.map((item, i) => (
          <Link
            key={item.slug}
            href={`/blog/${item.slug}`}
            className="group anim-fade-in-up rounded-xl border border-line bg-bg p-4 transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-sm"
            style={{ animationDelay: `${0.05 + i * 0.05}s` }}
          >
            <h3 className="line-clamp-2 text-sm font-semibold transition-colors duration-200 group-hover:text-primary">
              {item.title}
            </h3>
            {item.summary && (
              <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-fg-muted">{item.summary}</p>
            )}
            <time
              dateTime={item.publishedAt.toISOString()}
              className="mt-3 block text-[11px] text-fg-muted"
            >
              {item.publishedAt.toLocaleDateString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' })}
            </time>
          </Link>
        ))}
      </div>
    </section>
  );
}
