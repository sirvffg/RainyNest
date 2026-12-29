// lib/markdown/comment.ts — 评论内容 Markdown 渲染（Server-only，严格白名单）
// 与文章管线分离：评论不启用 raw HTML / 代码高亮 / 自定义 class，
// 避免用户输入注入脚本或样式；最终再经过一层白名单清洗（防御性兜底）。
import 'server-only';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeRaw from 'rehype-raw';
import rehypeParse from 'rehype-parse';
import rehypeStringify from 'rehype-stringify';
import type { Root as HastRoot, Element as HastElement, ElementContent, Properties } from 'hast';
import { getEmojiIndex, type EmojiIndexEntry } from '@/lib/comment/emoji-store';

// 允许的基础排版标签（评论场景足够用）
const ALLOWED_TAGS = new Set([
  'p', 'br', 'strong', 'em', 'b', 'i', 'u', 's', 'del', 'ins', 'mark', 'small', 'sub', 'sup',
  'blockquote', 'ul', 'ol', 'li', 'a', 'code', 'pre', 'hr', 'img',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
]);

// 危险/无意义标签整体丢弃（连同子节点）
const DROP_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'input',
  'button', 'select', 'textarea', 'link', 'meta', 'base', 'video', 'audio', 'canvas',
]);

const SAFE_HREF_RE = /^(https?:|mailto:|tel:)/i;

function safeHref(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const href = value.trim();
  if (!href) return null;
  if (href.startsWith('/') || href.startsWith('#')) return href;
  return SAFE_HREF_RE.test(href) ? href : null;
}

// 只保留明确允许的属性，其余（style/on* 等）全部移除
function pickProperties(el: HastElement): Properties {
  const src = (el.properties || {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  if (el.tagName === 'a') {
    const href = safeHref(src.href);
    if (href) {
      out.href = href;
      out.target = '_blank';
      out.rel = ['noopener', 'noreferrer', 'nofollow'];
    }
    if (typeof src.title === 'string') out.title = src.title.slice(0, 200);
  }

  // 图片：允许站内上传目录，以及 OSS 等存储库返回的 http(s) 绝对地址
  if (el.tagName === 'img') {
    const raw = typeof src.src === 'string' ? src.src.trim() : '';
    const allowed =
      /^\/uploads\/[A-Za-z0-9/_.-]+$/.test(raw) || /^https?:\/\/[^\s"'<>]+$/i.test(raw);
    if (allowed) {
      out.src = raw;
      out.loading = 'lazy';
      out.decoding = 'async';
      out.referrerPolicy = 'no-referrer';
      if (typeof src.alt === 'string') out.alt = src.alt.slice(0, 200);
    }
  }

  if (el.tagName === 'code') {
    const classes = Array.isArray(src.className)
      ? src.className.map(String)
      : typeof src.className === 'string'
        ? src.className.split(/\s+/)
        : [];
    const lang = classes.find((c) => /^language-[A-Za-z0-9_+#.-]+$/.test(c));
    if (lang) out.className = [lang];
  }

  if (el.tagName === 'ol' && typeof src.start === 'number' && Number.isFinite(src.start)) {
    out.start = src.start;
  }

  if ((el.tagName === 'th' || el.tagName === 'td') && (src.align === 'left' || src.align === 'center' || src.align === 'right')) {
    out.align = src.align;
  }

  return out as Properties;
}

function cleanChildren(parent: HastRoot | HastElement): void {
  const next: ElementContent[] = [];
  for (const child of parent.children as ElementContent[]) {
    if (child.type === 'comment') continue;
    if (child.type === 'text') {
      next.push(child);
      continue;
    }
    if (child.type !== 'element') continue;

    const el = child as HastElement;
    if (DROP_TAGS.has(el.tagName)) continue;

    cleanChildren(el);
    el.properties = pickProperties(el);

    // 图片地址不合法（非站内上传目录且非 http(s)）时整张丢弃
    if (el.tagName === 'img' && !(el.properties as Record<string, unknown>).src) {
      continue;
    }

    // 未在白名单内的标签：剥掉外壳，保留其文本/子结构
    if (!ALLOWED_TAGS.has(el.tagName)) {
      next.push(...el.children);
      continue;
    }
    next.push(el);
  }
  parent.children = next;
}

function rehypeCommentSanitize() {
  return (tree: unknown) => {
    cleanChildren(tree as HastRoot);
  };
}

// 动态表情：把 :name: 短代码替换为带 data-lottie 的 span，前端懒加载播放
// 表情索引来自数据库（后台可增删表情库），每次渲染前刷新到模块变量，渲染器缓存不受影响
let emojiIndex: Record<string, EmojiIndexEntry> = {};

function buildLottieNode(emoji: EmojiIndexEntry): HastElement {
  return {
    type: 'element',
    tagName: 'span',
    properties: {
      className: ['rn-lottie-emoji'],
      'data-lottie': emoji.name,
      'data-lottie-src': emoji.src,
      title: `:${emoji.name}:`,
    },
    children: [
      {
        type: 'element',
        tagName: 'span',
        properties: { className: ['rn-lottie-fallback'] },
        children: [{ type: 'text', value: emoji.char }],
      },
    ],
  };
}

/** GIF / WebP 动图表情直接 img 渲染，无需前端脚本 */
function buildImageNode(emoji: EmojiIndexEntry): HastElement {
  return {
    type: 'element',
    tagName: 'img',
    properties: {
      className: ['rn-emoji-image'],
      src: emoji.src,
      alt: emoji.label || `:${emoji.name}:`,
      title: `:${emoji.name}:`,
      loading: 'lazy',
      decoding: 'async',
    },
    children: [],
  };
}

function buildEmojiNode(emoji: EmojiIndexEntry): HastElement {
  return emoji.kind === 'image' ? buildImageNode(emoji) : buildLottieNode(emoji);
}

function splitLottieText(value: string): ElementContent[] {
  const re = /:([a-z0-9_+-]+):/g;
  const out: ElementContent[] = [];
  let last = 0;
  for (const match of value.matchAll(re)) {
    const emoji = emojiIndex[match[1]];
    if (!emoji) continue;
    const index = match.index ?? 0;
    if (index > last) out.push({ type: 'text', value: value.slice(last, index) });
    out.push(buildEmojiNode(emoji));
    last = index + match[0].length;
  }
  if (!out.length) return [{ type: 'text', value }];
  if (last < value.length) out.push({ type: 'text', value: value.slice(last) });
  return out;
}

function walkLottieEmoji(node: HastRoot | HastElement, inCode: boolean): void {
  const tag = (node as HastElement).tagName;
  const nextInCode = inCode || tag === 'code' || tag === 'pre';
  const children: ElementContent[] = [];
  for (const child of node.children as ElementContent[]) {
    if (child.type === 'text') {
      if (nextInCode) children.push(child);
      else children.push(...splitLottieText(child.value));
      continue;
    }
    if (child.type === 'element') walkLottieEmoji(child, nextInCode);
    children.push(child);
  }
  node.children = children;
}

function rehypeLottieEmoji() {
  return (tree: unknown) => {
    walkLottieEmoji(tree as HastRoot, false);
  };
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let commentProcessor: { markdown: Map<boolean, Renderer>; html: Map<boolean, Renderer> } | null = null;

type Renderer = (source: string) => Promise<string>;

function buildMarkdownRenderer(lottie: boolean): Renderer {
  let processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    // 不开启 allowDangerousHtml：评论中的原始 HTML 直接被丢弃
    .use(remarkRehype)
    .use(rehypeCommentSanitize);
  if (lottie) processor = processor.use(rehypeLottieEmoji);
  const final = processor.use(rehypeStringify);
  return async (source: string) => String(await final.process(source));
}

function buildHtmlRenderer(lottie: boolean): Renderer {
  // 富文本编辑器的 HTML：先解析原始 HTML，再走同一套白名单清洗
  let processor = unified()
    .use(rehypeParse, { fragment: true })
    .use(rehypeRaw)
    .use(rehypeCommentSanitize);
  if (lottie) processor = processor.use(rehypeLottieEmoji);
  const final = processor.use(rehypeStringify);
  return async (source: string) => String(await final.process(source));
}

function getRenderer(format: 'markdown' | 'html', lottie: boolean): Renderer {
  if (!commentProcessor) commentProcessor = { markdown: new Map(), html: new Map() };
  const cache = commentProcessor[format];
  let renderer = cache.get(lottie);
  if (!renderer) {
    renderer = format === 'html' ? buildHtmlRenderer(lottie) : buildMarkdownRenderer(lottie);
    cache.set(lottie, renderer);
  }
  return renderer;
}

/**
 * 渲染用户评论内容：基础 Markdown + 严格白名单，异常时降级为纯文本。
 * options.lottie 为 false 时不转换动态表情短代码（用于编辑器回填）。
 */
export async function renderCommentMarkdown(
  content: string,
  options?: { lottie?: boolean }
): Promise<string> {
  const source = typeof content === 'string' ? content : '';
  try {
    if (options?.lottie !== false) emojiIndex = await getEmojiIndex();
    return await getRenderer('markdown', options?.lottie !== false)(source);
  } catch {
    // 渲染失败不能让接口 500：原样转义输出
    return `<p class="markdown-fallback">${escapeHtml(source)}</p>`;
  }
}

/** 渲染富文本编辑器提交的 HTML（同样经过白名单清洗） */
export async function renderCommentHtml(content: string, options?: { lottie?: boolean }): Promise<string> {
  const source = typeof content === 'string' ? content : '';
  try {
    if (options?.lottie !== false) emojiIndex = await getEmojiIndex();
    return await getRenderer('html', options?.lottie !== false)(source);
  } catch {
    return `<p class="markdown-fallback">${escapeHtml(source)}</p>`;
  }
}

export async function renderCommentContent(
  content: string,
  format: string,
  options?: { lottie?: boolean }
): Promise<string> {
  return format === 'html'
    ? renderCommentHtml(content, options)
    : renderCommentMarkdown(content, options);
}

// 后台填写的富文本（友链申请条款等）：Markdown 与内联 HTML 同时生效，
// 内联 HTML 先由 rehype-raw 解析，再走与评论一致的白名单清洗
let richRenderer: Renderer | null = null;

/** 渲染后台富文本：Markdown + HTML 混排，异常时降级为转义后的纯文本 */
export async function renderRichText(content: string): Promise<string> {
  const source = typeof content === 'string' ? content : '';
  try {
    if (!richRenderer) {
      const final = unified()
        .use(remarkParse)
        .use(remarkGfm)
        .use(remarkRehype, { allowDangerousHtml: true })
        .use(rehypeRaw)
        .use(rehypeCommentSanitize)
        .use(rehypeStringify);
      richRenderer = async (value: string) => String(await final.process(value));
    }
    return await richRenderer(source);
  } catch {
    return `<p class="markdown-fallback">${escapeHtml(source)}</p>`;
  }
}
