// app/gallery/page.tsx — 相册列表（页面模板可被主题覆盖：templates/gallery.tsx）
import type { Metadata } from 'next';
import { Camera } from 'lucide-react';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import GalleryCard, { type GalleryCardData } from '@/components/gallery/GalleryCard';
import { resolveSystemTemplate, type GalleryTemplateProps } from '@/lib/theme/templates';
import { socialMeta } from '@/lib/seo/meta';

export const revalidate = 300;

export async function generateMetadata(): Promise<Metadata> {
  const site = await getSiteSetting();
  return {
    alternates: { canonical: '/gallery' },
    ...socialMeta(site, { title: site.title || 'RainyNest', description: site.description || undefined }),
  };
}

export default async function GalleryListPage() {
  let galleries: GalleryCardData[] = [];
  try {
    const rows = await db.gallery.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { photos: true } },
        photos: { take: 1, orderBy: { createdAt: 'asc' }, select: { url: true } },
      },
    });
    // 没设封面时回退到第一张照片
    galleries = rows.map(({ photos, ...g }) => ({
      ...g,
      coverImage: g.coverImage || photos[0]?.url || null,
    }));
  } catch { /* 数据库未就绪 */ }

  const listNode =
    galleries.length === 0 ? (
      <div className="mt-10 rounded-lg border border-dashed border-line p-12 text-center text-fg-muted anim-fade-in">
        还没有相册
      </div>
    ) : (
      <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 stagger">
        {galleries.map((g) => (
          <GalleryCard key={g.id} gallery={g} />
        ))}
      </div>
    );

  let Override: Awaited<ReturnType<typeof resolveSystemTemplate<GalleryTemplateProps>>> = null;
  try {
    Override = await resolveSystemTemplate<GalleryTemplateProps>('gallery');
  } catch (err) {
    console.error('[Theme] gallery 模板加载失败，回退内置模板:', err);
  }

  if (Override) {
    const Template = Override.default;
    return (
      <Template
        galleries={galleries.map((g) => ({
          id: g.id,
          title: g.title,
          slug: g.slug,
          description: g.description,
          coverImage: g.coverImage,
          count: g._count.photos,
        }))}
        slots={{ list: listNode }}
      />
    );
  }

  return (
    <div>
      <header className="anim-fade-in-up">
        <h1 className="text-3xl font-bold inline-flex items-center gap-3">
          <Camera className="w-7 h-7 text-primary" />
          相册
        </h1>
        <p className="mt-2 text-fg-muted text-sm">共 {galleries.length} 个相册</p>
      </header>

      {listNode}
    </div>
  );
}
