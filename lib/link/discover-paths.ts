// lib/link/discover-paths.ts — 自动寻找友链页的候选路径
// 后台「友链 → 检测 → 自动寻找友链页」下面的文本框就是这份列表，这里只放内置默认值。
// 路径可以是站内相对路径（/links）也可以是完整地址（https://a.com/friends）。
export const DEFAULT_DISCOVER_PATHS = [
  '/links',
  '/link',
  '/friends',
  '/friend',
  '/friendlinks',
  '/friend-links',
  '/blogroll',
  '/links.html',
  '/friendlinks.html',
  '/flink',
  '/about',
];

/** 默认值文本（后台第一次打开时的内容） */
export const DEFAULT_DISCOVER_PATHS_TEXT = DEFAULT_DISCOVER_PATHS.join('\n');

/** 自动发现 RSS / Atom 订阅时的候选路径（对方首页没有 <link rel="alternate"> 时按顺序尝试） */
export const DEFAULT_FEED_PATHS = [
  '/feed',
  '/rss',
  '/rss.xml',
  '/atom.xml',
  '/feed.xml',
  '/index.xml',
  '/feed/',
  '/rss/',
  '/blog/feed',
  '/posts/index.xml',
];

export const DEFAULT_FEED_PATHS_TEXT = DEFAULT_FEED_PATHS.join('\n');

/** 路径数量上限：防止一个站点被请求太多路径 */
export const MAX_DISCOVER_PATHS = 30;

/** 后台文本框 → 路径数组：一行一条，也接受逗号分隔；去空、去重、补前导斜杠 */
export function parseDiscoverPaths(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  for (const piece of raw.split(/[\n,，;；]+/)) {
    const value = piece.trim();
    if (!value) continue;
    if (/^https?:\/\//i.test(value) || value.startsWith('/')) seen.add(value);
    else seen.add(`/${value}`);
    if (seen.size >= MAX_DISCOVER_PATHS) break;
  }
  return [...seen];
}
