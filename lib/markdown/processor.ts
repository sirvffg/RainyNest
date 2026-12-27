// lib/markdown/processor.ts — 服务端 Markdown → HTML（Momark 渲染内核）
// 前台文章 / 独立页面 / 预览接口统一走 @momark/core 渲染，
// 与后台 Momark 编辑器同源；客户端再由 MomarkEnhancer 补齐交互增强。
import 'server-only';
import { getMomark } from '@momark/core';
import { fireExtensionPoint } from '../plugin/engine';
import { getSiteSetting } from '../site';

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const WIKI_LINK_RE = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// [[双链]] → /pages/xxx（跳过围栏代码块）
function convertWikiLinks(source: string): string {
  const lines = source.split(/\r?\n/);
  let fence: string | null = null;

  return lines
    .map((line) => {
      const marker = /^\s*(`{3,}|~{3,})/.exec(line);
      if (marker) {
        const char = marker[1][0];
        if (!fence) fence = char;
        else if (fence === char) fence = null;
        return line;
      }
      if (fence) return line;

      return line.replace(WIKI_LINK_RE, (all, target: string, label?: string) => {
        const name = target.trim();
        if (!name) return all;
        const text = (label ?? name).trim();
        return `[${text}](/pages/${encodeURIComponent(name)})`;
      });
    })
    .join('\n');
}

// 邮箱混淆：只处理标签之外的文本，保留 href 等属性
function obfuscateEmails(html: string): string {
  return html.replace(/(<[^>]*>)|([^<]+)/g, (match, tag: string | undefined, text: string | undefined) => {
    if (tag) return tag;
    if (!text) return match;
    return text.replace(EMAIL_RE, (email) => {
      const at = email.indexOf('@');
      const user = email.slice(0, at);
      const domain = email.slice(at + 1);
      return `${user}[at]${domain.replace(/\./g, '[dot]')}`;
    });
  });
}

export async function renderMarkdown(content: string): Promise<string> {
  // ① 插件先预处理 Markdown（onRenderMarkdown 扩展点）
  let processed = typeof content === 'string' ? content : '';
  try {
    const results = await fireExtensionPoint('onRenderMarkdown', processed);
    for (const r of results) {
      if (typeof r === 'string') processed = r;
    }
  } catch {
    /* 插件系统未就绪时直接渲染 */
  }

  // ② 站点开关：Momark 内核不支持的少量语法在这里预处理 / 后处理
  let wikiLink = false;
  let emailProtection = true;
  try {
    const site = await getSiteSetting();
    wikiLink = site.enableWikiLink;
    emailProtection = site.enableEmailProtection;
  } catch {
    /* 数据库未就绪 */
  }

  if (wikiLink) {
    try {
      processed = convertWikiLinks(processed);
    } catch {
      /* 预处理失败时按原文渲染 */
    }
  }

  // ③ Momark 渲染内核；异常时降级为转义后的原文，避免页面 500
  try {
    const momark = await getMomark();
    const result = await momark.render(processed, {
      allowHtml: true,
      sanitize: false,
      highlight: true,
      math: true,
      externalLinks: true,
      breaks: true,
      codeTheme: { light: 'github-light', dark: 'github-dark' },
    });

    let html = result.html;
    if (emailProtection) html = obfuscateEmails(html);
    return html;
  } catch {
    return `<pre class="markdown-fallback">${escapeHtml(processed)}</pre>`;
  }
}

// 阅读时间与评论渲染分别位于独立模块，这里统一导出方便调用方使用
export { estimateReadingTime, estimateReadingStats } from './reading-time';
export { renderCommentMarkdown } from './comment';
