// lib/seo/jsonld.ts — 结构化数据构造（供前台页面复用）
import type { SiteSetting } from '@prisma/client';

/** 面包屑：末项不传 path，表示当前页 */
export function breadcrumbJsonLd(baseUrl: string, items: { name: string; path?: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      ...(item.path ? { item: `${baseUrl}${item.path}` } : {}),
    })),
  };
}

/** 发布者实体：类型 / 名称 / 链接 / Logo 未配置时回落到站点信息 */
export function publisherJsonLd(site: SiteSetting) {
  const base = site.url.replace(/\/+$/, '');
  const name = site.seoPublisherName?.trim() || site.title;
  const url = site.seoPublisherUrl?.trim() || base;
  const rawLogo = site.seoPublisherLogo?.trim() || site.logo || '';
  // 结构化数据里的图片必须是绝对地址，站内相对路径用站点 URL 补全
  const logo = rawLogo ? (/^https?:\/\//i.test(rawLogo) ? rawLogo : `${base}${rawLogo}`) : '';
  return {
    '@type': site.seoPublisherType === 'Person' ? 'Person' : 'Organization',
    name,
    url,
    ...(logo ? { logo: { '@type': 'ImageObject', url: logo } } : {}),
  };
}
