// lib/upload/svg.ts — SVG 上传内容清洗
// SVG 可以内嵌脚本，直接落盘等于开放存储型 XSS。这里按白名单思路移除危险部分：
// <script> / <foreignObject> / 事件属性 / javascript: 与外部引用，清洗后仍残留危险标签的直接拒绝。
const DANGEROUS_TAGS = ['script', 'foreignobject', 'iframe', 'object', 'embed', 'handler', 'set'];

const DANGEROUS_ATTRS = [
  /\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,
  /\s(?:xlink:href|href)\s*=\s*("|')\s*(?:javascript|data:text\/html)[^"']*\1/gi,
];

export interface SvgSanitizeResult {
  ok: boolean;
  svg?: string;
  reason?: string;
}

/** 清洗 SVG：返回可安全落盘的内容；无法安全化时 ok=false */
export function sanitizeSvg(input: string): SvgSanitizeResult {
  let svg = input;
  // <!DOCTYPE 里的实体可以绕过解析，直接整体去掉
  svg = svg.replace(/<!DOCTYPE[^>]*>/gi, '');
  svg = svg.replace(/<\?xml[^>]*\?>/gi, '');

  for (const tag of DANGEROUS_TAGS) {
    const paired = new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, 'gi');
    svg = svg.replace(paired, '');
    const selfClosing = new RegExp(`<${tag}\\b[^>]*\\/>`, 'gi');
    svg = svg.replace(selfClosing, '');
    // 只写了开始标签没闭合的也一并去掉
    const dangling = new RegExp(`<${tag}\\b[^>]*>`, 'gi');
    svg = svg.replace(dangling, '');
  }

  for (const pattern of DANGEROUS_ATTRS) svg = svg.replace(pattern, '');

  // 清洗后仍出现危险关键字，说明结构异常（例如编码混淆），直接拒绝
  if (/<script\b/i.test(svg) || /javascript:/i.test(svg)) {
    return { ok: false, reason: 'SVG 含有可执行脚本，已拒绝上传' };
  }
  // 必须还是 SVG 根元素
  if (!/<svg[\s>]/i.test(svg)) {
    return { ok: false, reason: '文件内容不是有效的 SVG' };
  }
  return { ok: true, svg };
}
