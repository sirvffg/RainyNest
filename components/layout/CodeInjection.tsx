'use client';

// components/layout/CodeInjection.tsx — 后台「站点 → 基本 → 代码注入」的 HTML 片段原位插入
// 浏览器解析后插到 head / body 末尾（DOMParser 解析出的 script 是惰性的，必须重建才会执行）
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

const MARK = 'data-rn-code-injection';

/** 内容页范围与 Halo 一致：文章页与自定义页面 */
const CONTENT_PATH_RE = /^\/(blog|pages)\/[^/]+\/?$/;

/** 不含 HTML 标签时按纯文字处理（页脚文字） */
const HTML_TAG_RE = /<[a-zA-Z!/]/;

/** 纯文字页脚：塞进主题页脚的末尾，没有 footer 元素时落到 body 末尾 */
function mountFooterText(text: string) {
  const p = document.createElement('p');
  p.textContent = text.trim();
  p.setAttribute(MARK, 'footer');
  p.style.cssText =
    'margin: 12px 0 0; text-align: center; font-size: 12px; line-height: 1.6; color: var(--fg-muted, #9ca3af)';
  (document.querySelector('footer') ?? document.body).appendChild(p);
}

function rebuildScript(source: HTMLScriptElement): HTMLScriptElement {
  const script = document.createElement('script');
  for (const attr of Array.from(source.attributes)) script.setAttribute(attr.name, attr.value);
  script.text = source.text;
  return script;
}

/** 把片段插到目标位置：body 内容与 head 内容分别取出，保持原有顺序拼接 */
function mountHtml(html: string, target: 'head' | 'body', scope: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const host = target === 'head' ? document.head : document.body;
  const nodes = [...Array.from(doc.head.childNodes), ...Array.from(doc.body.childNodes)];

  for (const node of nodes) {
    if (node.nodeType === Node.COMMENT_NODE) continue;
    const el =
      node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === 'SCRIPT'
        ? rebuildScript(node as HTMLScriptElement)
        : document.importNode(node, true);
    if (el.nodeType === Node.ELEMENT_NODE) (el as Element).setAttribute(MARK, scope);
    host.appendChild(el);
  }
}

interface CodeInjectionProps {
  head?: string | null;
  contentHead?: string | null;
  footer?: string | null;
}

export default function CodeInjection({ head, contentHead, footer }: CodeInjectionProps) {
  const pathname = usePathname();

  useEffect(() => {
    const isContent = CONTENT_PATH_RE.test(pathname || '');
    // 客户端跳转后先移除上一页注入的节点，避免重复挂载
    document.querySelectorAll(`[${MARK}]`).forEach((node) => node.remove());

    if (head?.trim()) mountHtml(head, 'head', 'global');
    if (isContent && contentHead?.trim()) mountHtml(contentHead, 'head', 'content');
    if (footer?.trim()) {
      // 只填文字时按页脚文字显示，填了标签才按 HTML 注入
      if (HTML_TAG_RE.test(footer)) mountHtml(footer, 'body', 'footer');
      else mountFooterText(footer);
    }
  }, [pathname, head, contentHead, footer]);

  return null;
}
