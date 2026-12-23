// lib/upload/variants.ts — 图片尺寸变体的按需生成与磁盘缓存
// 请求 /uploads/x.png?w=640 时由上传读取路由调用：sharp 缩放为 WebP 并缓存到 data/cache/image-variants，
// 同一路径同一宽度只生成一次；sharp 不可用或生成失败时调用方回退原图。
import 'server-only';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dataRoot } from '@/lib/paths';

const CACHE_DIR = path.join(dataRoot(), 'cache', 'image-variants');
/** 变体宽度上限，避免被大数值打爆内存 */
export const MAX_VARIANT_WIDTH = 2560;

export interface VariantResult {
  buffer: Buffer;
  contentType: string;
}

/** 按宽度生成（或读取缓存）变体；失败返回 null，由调用方回退原图 */
export async function renderVariant(file: string, width: number): Promise<VariantResult | null> {
  // 动画 GIF 转 WebP 只会保留首帧（动图变静止图），直接回退原图保持动画
  if (/\.gif$/i.test(file)) return null;
  const safeWidth = Math.min(MAX_VARIANT_WIDTH, Math.max(16, Math.round(width)));
  const key = createHash('sha1').update(`${file}:${safeWidth}`).digest('hex');
  const cacheFile = path.join(CACHE_DIR, `${key}.webp`);

  try {
    const cached = await readFile(cacheFile);
    return { buffer: cached, contentType: 'image/webp' };
  } catch {
    // 缓存未命中，继续生成
  }

  let sharp: ((input: string) => import('sharp').Sharp) | null = null;
  try {
    const mod = (await import('sharp')) as unknown as {
      default?: (input: string) => import('sharp').Sharp;
    };
    sharp = mod.default ?? (mod as unknown as (input: string) => import('sharp').Sharp);
  } catch (err) {
    console.warn('[upload] sharp 不可用，图片变体回退原图:', err);
    return null;
  }
  if (!sharp) return null;

  try {
    const buffer = await sharp(file)
      .rotate()
      .resize({ width: safeWidth, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    await mkdir(CACHE_DIR, { recursive: true });
    await writeFile(cacheFile, buffer).catch(() => {});
    return { buffer, contentType: 'image/webp' };
  } catch (err) {
    console.warn('[upload] 生成图片变体失败:', err);
    return null;
  }
}
