// lib/markdown/reading-time.ts — 阅读时间与字数统计（Server-only，纯函数）
// 中文按 400 字/分钟、英文按 200 词/分钟，返回向上取整的分钟数（至少 1 分钟）。
// 全站唯一实现：文章详情的阅读时间与字数都由宿主用它计算，插件不再重复实现。
// 注意：这里只提供估算能力，不自动向文章 HTML 插入内容，避免破坏文章模板。
import 'server-only';

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const WORD_RE = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g;

export interface ReadingStats {
  /** 预计阅读分钟数（至少 1） */
  minutes: number;
  /** 字数：中日韩按字计，英文按词计 */
  words: number;
}

/** 剔除代码块、行内代码、图片与 HTML 标签后分别统计中日韩字数与英文词数 */
function analyze(content: string): { cjk: number; latin: number } {
  const text = content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ');

  const cjk = (text.match(CJK_RE) || []).length;
  // 先剔除中日韩字符，再按英文词计数
  const latin = (text.replace(CJK_RE, ' ').match(WORD_RE) || []).length;
  return { cjk, latin };
}

/** 阅读时间 + 字数（文章详情模板直接使用） */
export function estimateReadingStats(content: string): ReadingStats {
  try {
    if (!content) return { minutes: 1, words: 0 };
    const { cjk, latin } = analyze(content);
    return {
      minutes: Math.max(1, Math.ceil(cjk / 400 + latin / 200)),
      words: cjk + latin,
    };
  } catch {
    return { minutes: 1, words: 0 };
  }
}

export function estimateReadingTime(content: string): number {
  return estimateReadingStats(content).minutes;
}
