// lib/link/metadata.ts — 抓取站点标题、描述、图标、预览图（用于新建友链与批量导入）
import 'server-only';
import { safeFetch } from './safe-fetch';

export interface SiteMetadata {
  url: string;
  finalUrl: string;
  name: string;
  description: string | null;
  logo: string | null;
  preview: string | null;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name: string) => ENTITIES[name.toLowerCase()] ?? match);
}

function clean(text: string | null | undefined, max: number): string | null {
  if (!text) return null;
  const value = decodeEntities(text).replace(/\s+/g, ' ').trim();
  return value ? value.slice(0, max) : null;
}

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(tag))) {
    out[match[1].toLowerCase()] = match[3] ?? match[4] ?? match[5] ?? '';
  }
  return out;
}

function metaMap(html: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attrs = attributes(tag);
    const key = (attrs.property || attrs.name || '').toLowerCase();
    if (key && attrs.content && !map.has(key)) map.set(key, attrs.content);
  }
  return map;
}

function resolve(href: string | null | undefined, base: string): string | null {
  if (!href) return null;
  const value = decodeEntities(href).trim();
  if (!value || value.startsWith('data:')) return null;
  try {
    return new URL(value, base).toString();
  } catch {
    return null;
  }
}

/** 抓取站点信息；抓取失败时抛出可读错误 */
export async function fetchSiteMetadata(rawUrl: string): Promise<SiteMetadata> {
  // 部分站点首字节较慢（实测 10s+），给足 15s 再判失败
  const result = await safeFetch(rawUrl, { maxBytes: 512 * 1024, timeoutMs: 15000 });
  const html = result.body;
  const finalUrl = result.url;
  const meta = metaMap(html);

  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const name =
    clean(meta.get('og:title'), 100) ||
    clean(meta.get('twitter:title'), 100) ||
    clean(titleTag, 100) ||
    new URL(finalUrl).hostname;

  const description =
    clean(meta.get('og:description'), 500) ||
    clean(meta.get('description'), 500) ||
    clean(meta.get('twitter:description'), 500);

  const links = (html.match(/<link\b[^>]*>/gi) ?? []).map(attributes);
  const iconCandidates = links
    .filter((attrs) => /icon/i.test(attrs.rel || ''))
    .map((attrs) => ({ href: attrs.href, size: attrs.sizes || '' }))
    .filter((item) => Boolean(item.href));
  const apple = iconCandidates.find((item) => /apple/i.test(item.size) || /apple/i.test(item.href || ''));
  const logo =
    resolve(meta.get('og:image'), finalUrl) ||
    resolve(apple?.href, finalUrl) ||
    resolve(iconCandidates[0]?.href, finalUrl) ||
    `${new URL(finalUrl).origin}/favicon.ico`;

  return {
    url: rawUrl,
    finalUrl,
    name,
    description,
    logo,
    preview: resolve(meta.get('og:image'), finalUrl),
  };
}
