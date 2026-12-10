// components/markdown/MomarkEnhancer.tsx — 前台 Momark 客户端增强
// 服务端已用 @momark/core 渲染 HTML，这里补齐代码复制、图片灯箱、图表等交互
'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

// 与 public/momark 下的离线资源保持一致
const ASSET_OPTIONS = {
  drawioBaseUrl: '/momark/drawio/',
  abcjsUrl: '/momark/abcjs/abcjs-basic-min.js',
  graphvizUrl: '/momark/graphviz/viz-standalone.mjs',
  echartsUrl: '/momark/echarts/echarts.min.js',
  jszipUrl: '/momark/preview/jszip.min.js',
  docxPreviewUrl: '/momark/preview/docx-preview.min.js',
  xlsxUrl: '/momark/preview/xlsx.full.min.js',
  pptxPreviewUrl: '/momark/preview/pptx-preview.min.js',
};

let corePromise: Promise<typeof import('@momark/core')> | null = null;

function loadCore() {
  if (!corePromise) corePromise = import('@momark/core');
  return corePromise;
}

// Momark 内核默认从 jsDelivr 加载 Mermaid，这里改为本地 /momark/mermaid 产物
type MermaidApi = {
  initialize: (config: Record<string, unknown>) => void;
  render: (id: string, text: string) => Promise<{ svg: string }>;
};

type MermaidModule = MermaidApi & { default?: MermaidApi };

const importModule = new Function('url', 'return import(url)') as (url: string) => Promise<MermaidModule>;
let mermaidPromise: Promise<MermaidApi | null> | null = null;

function loadMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = importModule('/momark/mermaid/mermaid.esm.min.mjs')
      .then((mod) => mod.default ?? mod)
      .catch(() => null);
  }
  return mermaidPromise;
}

function resolveMermaidTheme(node: HTMLElement): string {
  const holder = node.closest('[data-theme]') as HTMLElement | null;
  const mode = holder?.dataset.theme ?? document.documentElement.dataset.theme;
  const dark = mode === 'dark';
  const declared = (dark ? node.dataset.mermaidDark : node.dataset.mermaidLight)?.trim();
  return declared || (dark ? 'dark' : 'default');
}

/** 在调用内核增强前先把 Mermaid 渲染掉，内核会跳过已渲染节点，从而不再请求 CDN */
async function renderMermaid(root: ParentNode): Promise<void> {
  const nodes = Array.from(root.querySelectorAll<HTMLElement>('.momark-mermaid:not(.is-rendered)'));
  if (!nodes.length) return;
  const mermaid = await loadMermaid();
  if (!mermaid) return;

  let seq = 0;
  for (const node of nodes) {
    const canvas = node.querySelector<HTMLElement>('.momark-mermaid__canvas');
    const source = node.querySelector('.momark-mermaid__source')?.textContent ?? '';
    if (!canvas || !source.trim()) continue;
    try {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: resolveMermaidTheme(node),
      });
      const result = await mermaid.render(`momark-local-mermaid-${Date.now().toString(36)}-${seq++}`, source);
      if (result.svg.includes('translate(undefined, NaN)')) throw new Error('invalid svg');
      canvas.innerHTML = result.svg;
      node.classList.add('is-rendered');
    } catch {
      node.classList.add('is-failed');
    }
  }
}

/** 内联目录锚点只滚动、不写 location.hash；内核已接管时跳过 */
function bindTocLinks(): () => void {
  const onClick = (event: MouseEvent): void => {
    if (event.defaultPrevented) return;
    const link = (event.target as Element | null)?.closest?.(
      '.momark-toc-inline a[href^="#"]'
    ) as HTMLAnchorElement | null;
    if (!link) return;
    const href = link.getAttribute('href');
    if (!href || href.length < 2) return;
    let id = href.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      /* 编码异常按原文匹配 */
    }
    const target = document.getElementById(id);
    if (!target) return;
    event.preventDefault();
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  document.addEventListener('click', onClick);
  return () => document.removeEventListener('click', onClick);
}

export default function MomarkEnhancer() {
  const pathname = usePathname();

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    const unbindToc = bindTocLinks();

    const run = () => {
      timer = null;
      if (cancelled) return;
      Promise.all([loadCore(), renderMermaid(document)])
        .then(([{ enhance }]) => {
          if (cancelled) return;
          document.querySelectorAll<HTMLElement>('.momark-prose').forEach((el) => {
            enhance(el, ASSET_OPTIONS);
          });
        })
        .catch(() => {
          /* 增强失败不影响正文展示 */
        });
    };

    // 客户端路由切换时正文可能晚于布局提交（流式渲染），统一防抖重试
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(run, 120);
    };

    schedule();
    const observer = new MutationObserver((mutations) => {
      if (mutations.some((m) => m.addedNodes.length > 0)) schedule();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      observer.disconnect();
      unbindToc();
    };
  }, [pathname]);

  return null;
}
