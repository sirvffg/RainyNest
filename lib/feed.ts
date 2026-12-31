// lib/feed.ts — RSS 2.0 / Atom 1.0 订阅源（系统内置唯一实现）
// 公开只读：仅输出已发布文章，不含草稿、未审核内容或任何用户私有字段
import 'server-only';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { renderMarkdown } from '@/lib/markdown/processor';

const EXCERPT_LENGTH = 300;

interface FeedPost {
  slug: string;
  title: string;
  summary: string | null;
  coverImage: string | null;
  content: string;
  html: string | null;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  author: { displayName: string };
  category: { name: string } | null;
  tags: { tag: { name: string } }[];
}

// XML 转义并剔除 XML 1.0 不允许的控制字符
function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// CDATA 包裹：剔除非法控制字符，内部出现 ]]> 时按 XML 规范拆分
function cdata(value: string): string {
  return `<![CDATA[${value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/\]\]>/g, ']]]]><![CDATA[>')}]]>`;
}

// 去除 Markdown 语法得到纯文本摘要
function toPlainText(content: string): string {
  return content
    .replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#*`>_~\-|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function excerpt(post: FeedPost): string {
  const text = (post.summary ?? '').trim() || toPlainText(post.content);
  return text.length > EXCERPT_LENGTH ? `${text.slice(0, EXCERPT_LENGTH)}...` : text;
}

function postDate(post: FeedPost): Date {
  return post.publishedAt ?? post.createdAt;
}

function postUrl(base: string, slug: string): string {
  return `${base}/blog/${encodeURIComponent(slug)}`;
}

// 封面相对地址补全为绝对地址（订阅源在外部阅读器打开，相对路径无效）
function absoluteUrl(base: string, value: string): string {
  if (/^https?:\/\//i.test(value)) return value;
  return `${base}${value.startsWith('/') ? '' : '/'}${value}`;
}

function imageMime(url: string): string {
  const ext = url.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'avif') return 'image/avif';
  if (ext === 'svg') return 'image/svg+xml';
  return 'image/jpeg';
}

// 正文开头插入封面图
function withCover(html: string, cover: string | null, title: string): string {
  if (!cover) return html;
  return `<p><img src="${escapeXml(cover)}" alt="${escapeXml(title)}" /></p>\n${html}`;
}

// 站点图标绝对地址：统一归到 /favicon.webp 与 /logo.webp（内联 data URI 不塞进订阅源，本地 uploads 固定名也归一）
function resolveIconUrl(base: string, raw: string | null | undefined, name: 'favicon' | 'logo' = 'favicon'): string | null {
  const value = (raw || '').trim();
  if (!value) return null;
  if (value.startsWith('data:')) return `${base}/${name}.webp`;
  const local = /^\/uploads\/(favicon|logo)\.[a-z0-9]+(?:\?.*)?$/i.exec(value);
  if (local) return `${base}/${local[1].toLowerCase()}.webp`;
  return absoluteUrl(base, value);
}

function categoriesOf(post: FeedPost): string[] {
  const names = [post.category?.name, ...post.tags.map(({ tag }) => tag.name)];
  return [...new Set(names.map((n) => (n ?? '').trim()).filter(Boolean))];
}

async function getPosts(): Promise<FeedPost[]> {
  try {
    return await db.post.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      select: {
        slug: true,
        title: true,
        summary: true,
        coverImage: true,
        content: true,
        html: true,
        publishedAt: true,
        createdAt: true,
        updatedAt: true,
        author: { select: { displayName: true } },
        category: { select: { name: true } },
        tags: { select: { tag: { select: { name: true } } } },
      },
    });
  } catch {
    return [];
  }
}

async function resolveHtml(post: FeedPost): Promise<string> {
  if (post.html && post.html.trim()) return post.html;
  try {
    return await renderMarkdown(post.content);
  } catch {
    return '';
  }
}

async function loadFeedData() {
  const [site, posts] = await Promise.all([getSiteSetting(), getPosts()]);
  const base = (site?.url || 'http://localhost:3000').replace(/\/$/, '');
  const title = site?.title || 'RainyNest';
  const description = site?.description || '';
  const icon = resolveIconUrl(base, site?.favicon, 'favicon') || resolveIconUrl(base, site?.logo, 'logo');
  const logo = resolveIconUrl(base, site?.logo, 'logo');
  const updatedAt =
    posts.length > 0
      ? new Date(Math.max(...posts.map((p) => p.updatedAt.getTime())))
      : new Date();
  return { site, posts, base, title, description, updatedAt, icon, logo };
}

export async function buildRssFeed(): Promise<string> {
  const { posts, base, title, description, updatedAt, icon } = await loadFeedData();

  const items = await Promise.all(
    posts.map(async (post) => {
      const url = postUrl(base, post.slug);
      const html = await resolveHtml(post);
      const cover = post.coverImage ? absoluteUrl(base, post.coverImage) : null;
      const contentHtml = withCover(html, cover, post.title);
      return [
        '    <item>',
        `      <title>${escapeXml(post.title)}</title>`,
        `      <link>${escapeXml(url)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(url)}</guid>`,
        `      <pubDate>${postDate(post).toUTCString()}</pubDate>`,
        `      <dc:creator>${escapeXml(post.author.displayName)}</dc:creator>`,
        ...categoriesOf(post).map((name) => `      <category>${escapeXml(name)}</category>`),
        `      <description>${escapeXml(excerpt(post))}</description>`,
        ...(cover
          ? [
              `      <enclosure url="${escapeXml(cover)}" length="0" type="${imageMime(cover)}" />`,
              `      <media:content url="${escapeXml(cover)}" medium="image" type="${imageMime(cover)}" />`,
            ]
          : []),
        ...(contentHtml ? [`      <content:encoded>${cdata(contentHtml)}</content:encoded>`] : []),
        '    </item>',
      ].join('\n');
    })
  );

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/">',
    '  <channel>',
    `    <title>${escapeXml(title)}</title>`,
    `    <link>${escapeXml(base)}</link>`,
    `    <description>${escapeXml(description)}</description>`,
    '    <language>zh-CN</language>',
    `    <lastBuildDate>${updatedAt.toUTCString()}</lastBuildDate>`,
    '    <generator>RainyNest</generator>',
    `    <atom:link href="${escapeXml(`${base}/rss.xml`)}" rel="self" type="application/rss+xml" />`,
  ];

  if (icon) {
    lines.push(
      '    <image>',
      `      <url>${escapeXml(icon)}</url>`,
      `      <title>${escapeXml(title)}</title>`,
      `      <link>${escapeXml(base)}</link>`,
      '    </image>'
    );
  }

  lines.push(...items, '  </channel>', '</rss>');
  return lines.join('\n');
}

export async function buildAtomFeed(): Promise<string> {
  const { site, posts, base, title, description, updatedAt, icon, logo } = await loadFeedData();

  const entries = await Promise.all(
    posts.map(async (post) => {
      const url = postUrl(base, post.slug);
      const html = await resolveHtml(post);
      const cover = post.coverImage ? absoluteUrl(base, post.coverImage) : null;
      const contentHtml = withCover(html, cover, post.title);
      return [
        '  <entry>',
        `    <title>${escapeXml(post.title)}</title>`,
        `    <link href="${escapeXml(url)}" rel="alternate" type="text/html" />`,
        ...(cover
          ? [`    <link href="${escapeXml(cover)}" rel="enclosure" type="${imageMime(cover)}" length="0" />`]
          : []),
        `    <id>${escapeXml(url)}</id>`,
        `    <published>${postDate(post).toISOString()}</published>`,
        `    <updated>${post.updatedAt.toISOString()}</updated>`,
        `    <author><name>${escapeXml(post.author.displayName)}</name></author>`,
        ...categoriesOf(post).map((name) => `    <category term="${escapeXml(name)}" />`),
        `    <summary type="text">${escapeXml(excerpt(post))}</summary>`,
        ...(contentHtml ? [`    <content type="html">${cdata(contentHtml)}</content>`] : []),
        '  </entry>',
      ].join('\n');
    })
  );

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="zh-CN">',
    `  <title>${escapeXml(title)}</title>`,
    `  <subtitle>${escapeXml(description)}</subtitle>`,
    `  <link href="${escapeXml(base)}" rel="alternate" type="text/html" />`,
    `  <link href="${escapeXml(`${base}/atom.xml`)}" rel="self" type="application/atom+xml" />`,
    `  <id>${escapeXml(base)}</id>`,
    `  <updated>${updatedAt.toISOString()}</updated>`,
    ...(icon ? [`  <icon>${escapeXml(icon)}</icon>`] : []),
    ...(logo ? [`  <logo>${escapeXml(logo)}</logo>`] : []),
    '  <generator>RainyNest</generator>',
    `  <author><name>${escapeXml(title)}</name></author>`,
    ...entries,
    '</feed>',
  ];
  return lines.join('\n');
}

/** RSS 订阅响应：/rss.xml 与 /rss 共用，关闭订阅时返回 404 */
export async function rssResponse(): Promise<Response> {
  const site = await getSiteSetting();
  if (site.enableRss === false) return new Response('RSS 订阅已关闭', { status: 404 });
  return new Response(await buildRssFeed(), {
    headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' },
  });
}

/** Atom 订阅响应：/atom.xml 与 /atom 共用，关闭订阅时返回 404 */
export async function atomResponse(): Promise<Response> {
  const site = await getSiteSetting();
  if (site.enableRss === false) return new Response('订阅源已关闭', { status: 404 });
  return new Response(await buildAtomFeed(), {
    headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' },
  });
}
