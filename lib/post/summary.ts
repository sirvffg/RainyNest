// lib/post/summary.ts — 文章摘要自动生成
// 后台与个人中心保存文章时，未填摘要（或误把 frontmatter 存进摘要）则从正文提取纯文本截取前 120 字；
// 插件仍可通过 excerptGenerator 扩展点覆盖生成结果
const SUMMARY_LENGTH = 120;

// 去除 Markdown 语法符号得到纯文本
export function toPlainText(content: string): string {
  return (content || '')
    .replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, ' ') // YAML frontmatter
    .replace(/```[\s\S]*?```/g, ' ') // 代码块
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ') // 图片
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // 链接保留文字
    .replace(/<[^>]+>/g, ' ') // 内联 HTML
    .replace(/[#*`>_~\-|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 空摘要，或误存的前言 / frontmatter 特征摘要 */
export function isInvalidSummary(summary: string | null | undefined): boolean {
  const value = (summary || '').trim();
  if (!value) return true;
  return /^---\s*[\s\S]*?\n---/.test(value) || /^(title|tags|author|date|categories)\s*:/i.test(value);
}

export function buildPostSummary(content: string, length = SUMMARY_LENGTH): string {
  const text = toPlainText(content);
  return text ? text.slice(0, length) : '';
}
