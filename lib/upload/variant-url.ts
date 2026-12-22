// lib/upload/variant-url.ts — 图片尺寸变体的公共定义（前后端共用）
// 变体不落独立附件记录，统一用原图地址加 ?w= 参数按需生成，
// 这样历史附件也能直接使用，不需要回填或复制文件。

/** 详情里提供的尺寸档位（会按原图宽度过滤掉比原图更大的档位） */
export const VARIANT_WIDTHS = [320, 640, 960, 1280, 1920] as const;

/** 支持生成变体的位图扩展名（SVG 是矢量，不缩放） */
const BITMAP_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp']);

export function isBitmapUrl(url: string): boolean {
  const clean = (url || '').split('?')[0];
  const ext = clean.split('.').pop()?.toLowerCase() ?? '';
  return BITMAP_EXT.has(ext);
}

/** 只允许白名单宽度：避免 ?w=1 / ?w=999 这类任意值把 CDN 缓存打散 */
export function isAllowedVariantWidth(value: unknown): boolean {
  const width = Number(value);
  return VARIANT_WIDTHS.some((item) => item === width);
}

/** 生成指定宽度的变体地址；非本地位图返回 null */
export function variantUrl(url: string, width: number): string | null {
  if (!url || !url.startsWith('/uploads/') || !isBitmapUrl(url)) return null;
  return `${url}${url.includes('?') ? '&' : '?'}w=${width}`;
}
