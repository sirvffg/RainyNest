// lib/sitemap/sources.ts — sitemap 内容来源注册表
// 内置来源、插件扩展点（sitemapSources）与管理员自定义链接统一汇总到这里，
// 设置页据此列出来源开关，被禁用的来源不会写进 sitemap.xml
import type { MetadataRoute } from 'next';
import type { SitemapSourceDef } from '@rainynest/plugin-types';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { fireExtensionPoint } from '@/lib/plugin/engine';

type Entry = MetadataRoute.Sitemap[number];

export interface SitemapSourceGroup {
  id: string;
  name: string;
  origin: 'system' | 'plugin' | 'custom';
}

export interface SitemapSourceSummary extends SitemapSourceGroup {
  count: number;
  enabled: boolean;
  /** 该来源的链接（最多返回前 50 条，供设置页展示） */
  urls: string[];
}

const CUSTOM_GROUP_ID = 'custom';

// 内置来源：id 同时是设置里记录禁用状态的键
const SYSTEM_GROUPS: { id: string; name: string }[] = [
  { id: 'site-pages', name: '固定页面' },
  { id: 'posts', name: '文章' },
  { id: 'tags', name: '标签总览页' },
  { id: 'gallery', name: '相册列表' },
  { id: 'gallery-items', name: '相册详情' },
];

export function parseDisabled(value: string | null | undefined): Set<string> {
  return new Set(
    (value || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  );
}

export function parseCustomUrls(value: string | null | undefined): string[] {
  return (value || '')
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
}

// 单条隐藏链接与自定义链接同格式（换行分隔）
export function parseExcludedUrls(value: string | null | undefined): string[] {
  return parseCustomUrls(value);
}

function resolveUrl(base: string, raw: string): string {
  if (/^https?:\/\//i.test(raw)) return raw;
  return `${base}${raw.startsWith('/') ? '' : '/'}${raw}`;
}

async function buildSystemGroups(base: string): Promise<Map<string, Entry[]>> {
  const groups = new Map<string, Entry[]>();
  groups.set('site-pages', [
    { url: `${base}/`, changeFrequency: 'daily', priority: 1 },
    { url: `${base}/blog`, changeFrequency: 'daily', priority: 0.9 },
    { url: `${base}/links`, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${base}/archive`, changeFrequency: 'weekly', priority: 0.5 },
  ]);
  groups.set('posts', []);
  groups.set('tags', [{ url: `${base}/tags`, changeFrequency: 'weekly', priority: 0.4 }]);
  groups.set('gallery', [{ url: `${base}/gallery`, changeFrequency: 'weekly', priority: 0.4 }]);
  groups.set('gallery-items', []);

  try {
    const posts = await db.post.findMany({
      where: { status: 'PUBLISHED' },
      select: { slug: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
      take: 5000,
    });
    groups.set(
      'posts',
      posts.map((post) => ({
        url: `${base}/blog/${post.slug}`,
        lastModified: post.updatedAt,
        changeFrequency: 'weekly',
        priority: 0.8,
      }))
    );
    const galleries = await db.gallery.findMany({
      where: { status: 'PUBLISHED' },
      select: { slug: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
    });
    groups.set(
      'gallery-items',
      galleries.map((gallery) => ({
        url: `${base}/gallery/${gallery.slug}`,
        lastModified: gallery.updatedAt,
        changeFrequency: 'weekly',
        priority: 0.5,
      }))
    );
  } catch {
    // 数据库未就绪时只保留固定页面
  }
  return groups;
}

async function buildPluginGroups(base: string): Promise<Map<string, { name: string; entries: Entry[] }>> {
  const groups = new Map<string, { name: string; entries: Entry[] }>();
  let results: (SitemapSourceDef[] | Promise<SitemapSourceDef[]> | undefined)[] = [];
  try {
    results = await fireExtensionPoint('sitemapSources');
  } catch {
    return groups;
  }
  for (const raw of results) {
    for (const source of (await raw) ?? []) {
      if (!source?.id) continue;
      const id = `plugin:${source.id}`;
      if (groups.has(id)) continue;
      const entries: Entry[] = [];
      for (const item of source.urls ?? []) {
        if (typeof item === 'string') {
          entries.push({ url: resolveUrl(base, item) });
        } else if (item?.url) {
          entries.push({
            url: resolveUrl(base, item.url),
            lastModified: item.lastModified,
            changeFrequency: item.changeFrequency,
            priority: item.priority,
          });
        }
      }
      groups.set(id, { name: source.name || source.id, entries });
    }
  }
  return groups;
}

export async function listSitemapSources(): Promise<SitemapSourceSummary[]> {
  const site = await getSiteSetting();
  const base = (site?.url || 'http://localhost:3000').replace(/\/$/, '');
  const disabled = parseDisabled(site?.sitemapDisabledSources);
  const system = await buildSystemGroups(base);
  const pluginGroups = await buildPluginGroups(base);

  const preview = (list: Entry[] = []) => list.slice(0, 50).map((entry) => entry.url);

  const summaries: SitemapSourceSummary[] = SYSTEM_GROUPS.map((group) => {
    const list = system.get(group.id) ?? [];
    return {
      ...group,
      origin: 'system' as const,
      count: list.length,
      enabled: !disabled.has(group.id),
      urls: preview(list),
    };
  });
  for (const [id, group] of pluginGroups) {
    summaries.push({
      id,
      name: group.name,
      origin: 'plugin',
      count: group.entries.length,
      enabled: !disabled.has(id),
      urls: preview(group.entries),
    });
  }
  const customUrls = parseCustomUrls(site?.sitemapCustomUrls);
  summaries.push({
    id: CUSTOM_GROUP_ID,
    name: '自定义链接',
    origin: 'custom',
    count: customUrls.length,
    // 是否启用只看开关，不因暂时没有链接而算作未启用
    enabled: !disabled.has(CUSTOM_GROUP_ID),
    urls: customUrls.slice(0, 50),
  });
  return summaries;
}

export async function collectSitemapEntries(): Promise<MetadataRoute.Sitemap> {
  const site = await getSiteSetting();
  const base = (site?.url || 'http://localhost:3000').replace(/\/$/, '');
  const disabled = parseDisabled(site?.sitemapDisabledSources);
  const entries: MetadataRoute.Sitemap = [];

  for (const [id, list] of await buildSystemGroups(base)) {
    if (!disabled.has(id)) entries.push(...list);
  }
  for (const [id, group] of await buildPluginGroups(base)) {
    if (!disabled.has(id)) entries.push(...group.entries);
  }
  if (!disabled.has(CUSTOM_GROUP_ID)) {
    for (const raw of parseCustomUrls(site?.sitemapCustomUrls)) {
      entries.push({ url: resolveUrl(base, raw), changeFrequency: 'monthly', priority: 0.3 });
    }
  }
  // 单条隐藏：按规范化后的完整地址匹配，来源与自定义链接都适用
  const excluded = new Set(parseExcludedUrls(site?.sitemapExcludedUrls).map((raw) => resolveUrl(base, raw)));
  return entries.filter((entry) => !excluded.has(entry.url));
}
