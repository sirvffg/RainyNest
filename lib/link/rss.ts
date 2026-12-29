// lib/link/rss.ts — 友链 RSS 订阅：自动发现订阅地址、解析条目、写入 LinkFeedItem
import 'server-only';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { taskDetail } from '@/lib/scheduler/log';
import { safeFetch } from './safe-fetch';
import { parseDiscoverPaths } from './discover-paths';

const MAX_ITEMS_PER_FEED = 30;
const KEEP_ITEMS_PER_LINK = 100;

export interface FeedEntry {
  title: string;
  url: string;
  publishedAt: Date | null;
  summary: string | null;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function unwrapCdata(value: string): string {
  return value.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '');
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function pickTag(block: string, tag: string): string | null {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
  if (!match) return null;
  const value = stripTags(unwrapCdata(decodeEntities(match[1]))).trim();
  return value || null;
}

/** Atom 的地址写在 <link rel="alternate" href="..."/> 上 */
function pickAtomLink(block: string): string | null {
  const tags = block.match(/<link\b[^>]*\/?>/gi) ?? [];
  for (const tag of tags) {
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    const rel = /rel\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (href && (!rel || rel.toLowerCase() === 'alternate')) return href;
  }
  return null;
}

function resolveUrl(raw: string | null, base: string): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw, base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** 解析 RSS 2.0 / Atom，返回按时间倒序的条目 */
export function parseFeed(xml: string, baseUrl: string): FeedEntry[] {
  const isAtom = /<feed[\s>]/i.test(xml);
  const blocks = xml.match(isAtom ? /<entry\b[\s\S]*?<\/entry>/gi : /<item\b[\s\S]*?<\/item>/gi) ?? [];
  const entries: FeedEntry[] = [];

  for (const block of blocks) {
    const title = pickTag(block, 'title');
    const link = isAtom ? resolveUrl(pickAtomLink(block), baseUrl) : resolveUrl(pickTag(block, 'link') ?? pickTag(block, 'guid'), baseUrl);
    if (!title || !link) continue;

    const dateText =
      pickTag(block, 'pubDate') ?? pickTag(block, 'published') ?? pickTag(block, 'updated') ?? pickTag(block, 'dc:date');
    const date = dateText ? new Date(dateText) : null;
    const summaryRaw =
      pickTag(block, 'description') ?? pickTag(block, 'summary') ?? pickTag(block, 'content:encoded') ?? pickTag(block, 'content');

    entries.push({
      title: title.slice(0, 300),
      url: link,
      publishedAt: date && !Number.isNaN(date.getTime()) ? date : null,
      summary: summaryRaw ? summaryRaw.slice(0, 500) : null,
    });
  }

  return entries
    .sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0))
    .slice(0, MAX_ITEMS_PER_FEED);
}

/** 从首页 HTML 的 <link rel="alternate"> 里找订阅地址 */
export function discoverFeedUrl(html: string, pageUrl: string): string | null {
  const tags = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    if (!/type\s*=\s*["'][^"']*(rss|atom)/i.test(tag)) continue;
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    const resolved = resolveUrl(href ?? null, pageUrl);
    if (resolved) return resolved;
  }
  return null;
}

export interface FeedFetchResult {
  ok: boolean;
  items: number;
  notModified?: boolean;
  error?: string;
  /** 实际使用的订阅地址（自填或自动发现）；发现失败为 null */
  feedUrl?: string | null;
  /** 订阅地址的 HTTP 状态码 */
  status?: number | null;
}

/** 连续失败时按 1→2→4… 小时退避，最长 7 天 */
function backoffHours(baseHours: number, failures: number): number {
  return Math.min(baseHours * 2 ** Math.min(failures, 5), 168);
}

/** 按候选路径逐个探测订阅地址：命中返回地址，全部未命中返回 null */
async function probeFeedPaths(baseUrl: string, paths: string[]): Promise<string | null> {
  for (const path of paths) {
    const candidate = resolveUrl(path, baseUrl);
    if (!candidate) continue;
    try {
      const res = await safeFetch(candidate, {
        maxBytes: 512 * 1024,
        timeoutMs: 6000,
        accept: 'application/rss+xml,application/atom+xml,application/xml,text/xml',
      });
      if (res.status >= 400) continue;
      // 内容看起来是 feed 才认（避免把 404 页面或 HTML 当成订阅）
      if (!/<rss|<feed|<channel/i.test(res.body.slice(0, 2000))) continue;
      return res.url;
    } catch {
      /* 换下一个候选 */
    }
  }
  return null;
}

/** 抓取单条友链的订阅并落库；订阅地址留空时自动发现，支持 ETag/Last-Modified 条件请求 */
export async function fetchLinkFeed(link: {
  id: string;
  url: string;
  rssUrl: string | null;
  rssEtag?: string | null;
  rssLastModified?: string | null;
}, options: { paths?: string[] } = {}): Promise<FeedFetchResult> {
  let feedUrl: string | null = link.rssUrl?.trim() || null;
  try {
    if (!feedUrl) {
      const page = await safeFetch(link.url, {
        maxBytes: 512 * 1024,
        timeoutMs: 15000,
        accept: 'text/html,application/xhtml+xml',
      });
      if (page.status >= 400) throw new Error(`HTTP ${page.status}`);
      feedUrl = discoverFeedUrl(page.body, page.url);
      // 首页没声明订阅时按后台配置的候选路径继续找
      if (!feedUrl && options.paths?.length) {
        feedUrl = await probeFeedPaths(page.url, options.paths);
      }
    }
    if (!feedUrl) {
      await db.link.update({
        where: { id: link.id },
        data: {
          rssState: 'FAILED',
          rssError: '未发现 RSS/Atom 订阅',
          rssCheckedAt: new Date(),
          rssFailureCount: { increment: 1 },
        },
      });
      return { ok: false, items: 0, error: '未发现订阅', feedUrl: null, status: null };
    }

    const conditional: Record<string, string> = {};
    if (link.rssEtag) conditional['if-none-match'] = link.rssEtag;
    if (link.rssLastModified) conditional['if-modified-since'] = link.rssLastModified;

    const feed = await safeFetch(feedUrl, {
      maxBytes: 3 * 1024 * 1024,
      timeoutMs: 15000,
      accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      headers: conditional,
    });

    // 未变更：只刷新时间与验证器，不解析不写库
    if (feed.status === 304) {
      await db.link.update({
        where: { id: link.id },
        data: {
          rssState: 'OK',
          rssError: null,
          rssCheckedAt: new Date(),
          rssFailureCount: 0,
          rssEtag: feed.etag ?? link.rssEtag ?? null,
          rssLastModified: feed.lastModified ?? link.rssLastModified ?? null,
        },
      });
      return { ok: true, items: 0, notModified: true, feedUrl, status: feed.status };
    }
    if (feed.status >= 400) throw new Error(`HTTP ${feed.status}`);

    const entries = parseFeed(feed.body, feed.url);
    if (entries.length > 0) {
      // SQLite 不支持 skipDuplicates：先剔除已存在的条目再插入
      const existing = await db.linkFeedItem.findMany({
        where: { linkId: link.id, url: { in: entries.map((entry) => entry.url) } },
        select: { url: true },
      });
      const seen = new Set(existing.map((row) => row.url));
      const fresh = entries.filter((entry) => !seen.has(entry.url));
      if (fresh.length > 0) {
        await db.linkFeedItem.createMany({
          data: fresh.map((entry) => ({
            linkId: link.id,
            title: entry.title,
            url: entry.url,
            summary: entry.summary,
            publishedAt: entry.publishedAt,
          })),
        });
      }
    }

    // 每个友链只保留最近 100 条，避免无限增长
    const stale = await db.linkFeedItem.findMany({
      where: { linkId: link.id },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      skip: KEEP_ITEMS_PER_LINK,
      select: { id: true },
    });
    if (stale.length > 0) {
      await db.linkFeedItem.deleteMany({ where: { id: { in: stale.map((row) => row.id) } } });
    }

    await db.link.update({
      where: { id: link.id },
      data: {
        rssUrl: link.rssUrl?.trim() || feedUrl,
        rssState: 'OK',
        rssError: null,
        rssCheckedAt: new Date(),
        rssFailureCount: 0,
        rssEtag: feed.etag ?? link.rssEtag ?? null,
        rssLastModified: feed.lastModified ?? link.rssLastModified ?? null,
      },
    });
    return { ok: true, items: entries.length, feedUrl, status: feed.status };
  } catch (err) {
    const message = (err as Error).message.slice(0, 300);
    await db.link.update({
      where: { id: link.id },
      data: {
        rssState: 'FAILED',
        rssError: message,
        rssCheckedAt: new Date(),
        rssFailureCount: { increment: 1 },
      },
    }).catch(() => undefined);
    return { ok: false, items: 0, error: message, feedUrl };
  }
}

export interface FeedBatchResult {
  fetched: number;
  failed: number;
  items: number;
}

/** 按设置挑出到期未抓取的友链批量抓取 */
export async function runFeedFetchBatch(limitOverride?: number): Promise<FeedBatchResult> {
  const site = await getSiteSetting();
  const empty = { fetched: 0, failed: 0, items: 0 };
  if (!site.linkRssEnabled) {
    taskDetail('「友链订阅抓取」已关闭，本轮跳过');
    return empty;
  }

  const intervalHours = site.linkRssIntervalHours > 0 ? site.linkRssIntervalHours : 6;
  const limit = limitOverride ?? (site.linkRssMaxPerRun > 0 ? site.linkRssMaxPerRun : 20);
  const cutoff = new Date(Date.now() - intervalHours * 3600 * 1000);

  const candidates = await db.link.findMany({
    where: {
      status: 'PUBLISHED',
      OR: [{ rssCheckedAt: null }, { rssCheckedAt: { lt: cutoff } }],
    },
    orderBy: [{ rssCheckedAt: 'asc' }],
    take: limit * 3,
    select: {
      id: true,
      url: true,
      rssUrl: true,
      rssEtag: true,
      rssLastModified: true,
      rssFailureCount: true,
      rssCheckedAt: true,
    },
  });

  // 连续失败的源按退避窗口跳过，避免坏源每轮占用配额
  const now = Date.now();
  const due = candidates
    .filter((link) => {
      if (link.rssCheckedAt === null || link.rssFailureCount === 0) return true;
      const waitMs = backoffHours(intervalHours, link.rssFailureCount) * 3600 * 1000;
      return now - link.rssCheckedAt.getTime() >= waitMs;
    })
    .slice(0, limit);

  const result: FeedBatchResult = { ...empty };
  if (due.length === 0) {
    // 没有到期项时也把每条为什么被跳过写清楚，避免日志只剩一句「没有到期」
    if (candidates.length === 0) {
      taskDetail('没有已发布友链，本轮跳过');
      return result;
    }
    for (const link of candidates) {
      if (link.rssCheckedAt === null || link.rssFailureCount === 0) continue;
      const waitHours = backoffHours(intervalHours, link.rssFailureCount);
      const nextAt = new Date(link.rssCheckedAt.getTime() + waitHours * 3600 * 1000);
      taskDetail(
        `跳过 ${link.url}：连续失败 ${link.rssFailureCount} 次，已退避 ${waitHours} 小时，下次 ${nextAt.toLocaleString('zh-CN')}`
      );
    }
    taskDetail(`其余友链上次抓取未超过 ${intervalHours} 小时间隔`);
    return result;
  }
  for (const link of due) {
    const outcome = await fetchLinkFeed(link, { paths: parseDiscoverPaths(site.linkFeedDiscoverPaths) });
    const source = outcome.feedUrl ? `订阅 ${outcome.feedUrl}` : '订阅地址自动发现';
    if (outcome.ok) {
      result.fetched += 1;
      result.items += outcome.items;
      taskDetail(
        `抓取 ${link.url} → ${source}${outcome.status ? ` HTTP ${outcome.status}` : ''}，${
          outcome.notModified ? '未变更（304），不解析' : outcome.items > 0 ? `新增 ${outcome.items} 条` : '无新条目'
        }`
      );
    } else {
      result.failed += 1;
      taskDetail(
        `抓取 ${link.url} → ${source} 失败：${outcome.error ?? '未知错误'}（失败次数 +1，按退避重试）`
      );
    }
  }
  return result;
}
