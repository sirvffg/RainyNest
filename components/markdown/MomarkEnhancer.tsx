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

export default function MomarkEnhancer() {
  const pathname = usePathname();

  useEffect(() => {
    let cancelled = false;
    loadCore()
      .then(({ enhance }) => {
        if (cancelled) return;
        document.querySelectorAll<HTMLElement>('.momark-prose').forEach((el) => {
          if (el.dataset.momarkEnhanced === '1') return;
          enhance(el, ASSET_OPTIONS);
          el.dataset.momarkEnhanced = '1';
        });
      })
      .catch(() => {
        /* 增强失败不影响正文展示 */
      });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  return null;
}
