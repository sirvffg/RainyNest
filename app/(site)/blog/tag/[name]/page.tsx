// app/blog/tag/[name]/page.tsx — 按标签筛选文章列表
import Link from 'next/link';
import type { Metadata } from 'next';
import { Tag as TagIcon, ArrowLeft } from 'lucide-react';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import JsonLd from '@/components/seo/JsonLd';
import { breadcrumbJsonLd } from '@/lib/seo/jsonld';
import PostCard, { type PostCardData } from '@/components/post/PostCard';
import { resolveSystemTemplate, type TagTemplateProps } from '@/lib/theme/templates';
import { decodeRouteSlug } from '@/lib/slug';
import { socialMeta } from '@/lib/seo/meta';

export const revalidate = 300;

interface Props {
  params: Promise<{ name: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { name } = await params;
  const site = await getSiteSetting();
  const title = `标签「${decodeRouteSlug(name)}」下的文章`;
  return {
    title,
    alternates: { canonical: `/blog/tag/${encodeURIComponent(name)}` },
    ...socialMeta(site, { title }),
  };
}

export default async function TagPostsPage({ params }: Props) {
  const { name: rawName } = await params;
  const name = decodeRouteSlug(rawName);

  let posts: PostCardData[] = [];
  let tag: { name: string; slug: string } | null = null;
  try {
    const found = await db.tag.findFirst({ where: { OR: [{ name }, { slug: name }] } });
    if (found) {
      tag = { name: found.name, slug: found.slug };
      posts = await db.post.findMany({
        where: { status: 'PUBLISHED', tags: { some: { tagId: found.id } } },
        orderBy: [{ isTop: 'desc' }, { publishedAt: 'desc' }],
        include: { category: { select: { name: true, slug: true } } },
      });
    }
  } catch { /* 数据库未就绪 */ }

  // 结构化数据：首页 > 标签 > 当前标签
  const site = await getSiteSetting();
  const baseUrl = site.url.replace(/\/+$/, '');
  const breadcrumbLd = breadcrumbJsonLd(baseUrl, [
    { name: '首页', path: '/' },
    { name: '标签', path: '/tags' },
    { name: tag?.name || name },
  ]);

  const listNode =
    posts.length === 0 ? (
      <div className="mt-10 rounded-lg border border-dashed border-line p-12 text-center text-fg-muted anim-fade-in">
        该标签下暂无文章
      </div>
    ) : (
      <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-4 stagger">
        {posts.map((post, i) => (
          <PostCard key={post.id} post={post} index={i} />
        ))}
      </div>
    );

  // 主题覆盖标签详情：templates/tag.tsx
  let Override: Awaited<ReturnType<typeof resolveSystemTemplate<TagTemplateProps>>> = null;
  try {
    Override = await resolveSystemTemplate<TagTemplateProps>('tag');
  } catch (err) {
    console.error('[Theme] tag 模板加载失败，回退内置模板:', err);
  }

  if (Override) {
    const Template = Override.default;
    return (
      <>
        <JsonLd data={breadcrumbLd} />
        <Template tag={tag} posts={posts} slots={{ list: listNode }} />
      </>
    );
  }

  return (
    <div>
      <JsonLd data={breadcrumbLd} />
      <header className="anim-fade-in-up">
        <Link
          href="/tags"
          className="inline-flex items-center gap-1 text-sm text-fg-muted transition-all duration-200 hover:text-primary active:scale-95"
        >
          <ArrowLeft className="w-4 h-4" />
          全部标签
        </Link>
        <h1 className="mt-3 text-3xl font-bold inline-flex items-center gap-3">
          <TagIcon className="w-7 h-7 text-primary" />
          {name}
        </h1>
        <p className="mt-2 text-fg-muted text-sm">
          {tag ? `共 ${posts.length} 篇文章` : '标签不存在'}
        </p>
      </header>

      {listNode}
    </div>
  );
}
