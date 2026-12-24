// lib/upload/variant-url.ts — 图片尺寸变体的公共定义（前后端共用）
// 变体不落独立附件记录，统一用原图地址加处理参数按需生成，这样历史附件也能直接使用：
// - 站内本地库：/uploads/x.png?w=640，由上传读取路由用 sharp 缩放成 WebP 并缓存
// - OSS / COS / OBS：直接带对象存储原生图片处理参数，由存储侧按需生成
// - 没有原生图片处理能力的存储（S3 兼容 / 雨云等）：改走站内 /api/attachments/variant 代理生成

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

/** 对象存储原生图片处理：storage 提供者 → 查询参数拼装（统一转 WebP） */
const REMOTE_VARIANT_BUILDERS: Record<string, (width: number) => string> = {
  'aliyun-oss': (width) => `x-oss-process=image/resize,w_${width}/format,webp`,
  'tencent-cos': (width) => `imageMogr2/thumbnail/${width}x/format/webp`,
  'huawei-obs': (width) => `x-image-process=image/resize,w_${width}/format,webp`,
};

/** 该存储是否支持原生图片处理（否则走站内变体代理） */
export function isNativeVariantStorage(storage?: string | null): boolean {
  return !!storage && !!REMOTE_VARIANT_BUILDERS[storage];
}

/** 站内变体代理地址：域名切换成站点自己的，由服务端拉图缩放后缓存 */
export function proxyVariantUrl(url: string, width: number): string {
  return `/api/attachments/variant?url=${encodeURIComponent(url)}&w=${width}`;
}

/** 是否是对象存储里的绝对地址 */
function isRemoteUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

/** 该附件能否生成尺寸变体：远程库没有原生处理能力时由站内代理生成，GIF 保持动画不缩放 */
export function canVariant(url: string, storage?: string | null): boolean {
  if (!url || !isBitmapUrl(url)) return false;
  if (/\.gif$/i.test(url.split('?')[0])) return false;
  if (url.startsWith('/uploads/')) return true;
  return isRemoteUrl(url);
}

/** 生成指定宽度的变体地址；不支持时返回 null（调用方回退原图） */
export function variantUrl(url: string, width: number, storage?: string | null): string | null {
  if (!canVariant(url, storage)) return null;
  if (url.startsWith('/uploads/')) {
    return `${url}${url.includes('?') ? '&' : '?'}w=${width}`;
  }
  // 有原生图片处理的交给存储侧，没有的走站内代理（图片地址自动换成站点域名）
  const builder = storage ? REMOTE_VARIANT_BUILDERS[storage] : undefined;
  if (builder) return `${url}${url.includes('?') ? '&' : '?'}${builder(width)}`;
  return proxyVariantUrl(url, width);
}
