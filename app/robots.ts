// app/robots.ts — robots.txt
import type { MetadataRoute } from 'next';
import { getSiteSetting } from '@/lib/site';

export default async function robots(): Promise<MetadataRoute.Robots> {
  const site = await getSiteSetting();
  const base = (site?.url || 'http://localhost:3000').replace(/\/$/, '');

  // SEO 基本：屏蔽搜索引擎时全站禁止抓取（对齐 Halo 的 Block spiders）
  if (site?.seoBlockSpiders) {
    return { rules: { userAgent: '*', disallow: '/' } };
  }

  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/console', '/api', '/signin'],
    },
    sitemap: `${base}/sitemap.xml`,
  };
}
