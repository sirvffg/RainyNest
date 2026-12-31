// app/sitemap.ts — sitemap.xml（enableSitemap 总开关 + 来源注册表）
// 来源清单与开关逻辑在 lib/sitemap/sources.ts：内置来源、插件 sitemapSources、自定义链接
import type { MetadataRoute } from 'next';
import { getSiteSetting } from '@/lib/site';
import { collectSitemapEntries } from '@/lib/sitemap/sources';

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = await getSiteSetting();
  if (site && !site.enableSitemap) return [];
  return collectSitemapEntries();
}
