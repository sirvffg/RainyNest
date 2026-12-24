// lib/upload/variants.ts — 图片尺寸变体的按需生成与磁盘缓存
// 请求 /uploads/x.png?w=640 时由上传读取路由调用：sharp 缩放为 WebP 并缓存到 data/cache/image-variants，
// 同一路径同一宽度只生成一次；sharp 不可用或生成失败时调用方回退原图。
// 远程存储里没有原生图片处理能力的（S3 兼容 / 雨云等）由 renderRemoteVariant 拉取后按同一份缓存生成。
import 'server-only';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dataRoot } from '@/lib/paths';

const CACHE_DIR = path.join(dataRoot(), 'cache', 'image-variants');
/** 变体宽度上限，避免被大数值打爆内存 */
export const MAX_VARIANT_WIDTH = 2560;
/** 远程原图体积上限，超过直接回退原图不代理 */
const MAX_REMOTE_BYTES = 20 * 1024 * 1024;

export interface VariantResult {
  buffer: Buffer;
  contentType: string;
}

type SharpFactory = (input: string | Buffer) => import('sharp').Sharp;

/** 懒加载 sharp：没装时返回 null，调用方回退原图 */
async function loadSharp(): Promise<SharpFactory | null> {
  try {
    const mod = (await import('sharp')) as unknown as { default?: SharpFactory };
    return mod.default ?? (mod as unknown as SharpFactory);
  } catch (err) {
    console.warn('[upload] sharp 不可用，图片变体回退原图:', err);
    return null;
  }
}

async function readCache(cacheFile: string): Promise<VariantResult | null> {
  try {
    const cached = await readFile(cacheFile);
    return { buffer: cached, contentType: 'image/webp' };
  } catch {
    return null;
  }
}

async function writeCache(cacheFile: string, buffer: Buffer): Promise<void> {
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(cacheFile, buffer).catch(() => {});
}

/** 按宽度生成（或读取缓存）本地文件变体；失败返回 null，由调用方回退原图 */
export async function renderVariant(file: string, width: number): Promise<VariantResult | null> {
  // 动画 GIF 转 WebP 只会保留首帧（动图变静止图），直接回退原图保持动画
  if (/\.gif$/i.test(file)) return null;
  const safeWidth = Math.min(MAX_VARIANT_WIDTH, Math.max(16, Math.round(width)));
  const key = createHash('sha1').update(`${file}:${safeWidth}`).digest('hex');
  const cacheFile = path.join(CACHE_DIR, `${key}.webp`);

  const cached = await readCache(cacheFile);
  if (cached) return cached;

  const sharp = await loadSharp();
  if (!sharp) return null;

  try {
    const buffer = await sharp(file)
      .rotate()
      .resize({ width: safeWidth, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    await writeCache(cacheFile, buffer);
    return { buffer, contentType: 'image/webp' };
  } catch (err) {
    console.warn('[upload] 生成图片变体失败:', err);
    return null;
  }
}

/**
 * 远程图片变体：拉取原图后缩放成 WebP 并缓存。
 * 给没有原生图片处理能力的存储用（S3 兼容 / 雨云等），调用方需先确认地址可信。
 */
export async function renderRemoteVariant(
  url: string,
  width: number
): Promise<VariantResult | null> {
  if (!/^https?:\/\//i.test(url) || /\.gif$/i.test(url.split('?')[0])) return null;
  const safeWidth = Math.min(MAX_VARIANT_WIDTH, Math.max(16, Math.round(width)));
  const key = createHash('sha1').update(`remote:${url}:${safeWidth}`).digest('hex');
  const cacheFile = path.join(CACHE_DIR, `${key}.webp`);

  const cached = await readCache(cacheFile);
  if (cached) return cached;

  const sharp = await loadSharp();
  if (!sharp) return null;

  try {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const declaredSize = Number(res.headers.get('content-length') || 0);
    if (declaredSize > MAX_REMOTE_BYTES) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const input = Buffer.from(await res.arrayBuffer());
    if (input.length === 0 || input.length > MAX_REMOTE_BYTES) return null;
    const buffer = await sharp(input)
      .rotate()
      .resize({ width: safeWidth, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    await writeCache(cacheFile, buffer);
    return { buffer, contentType: 'image/webp' };
  } catch (err) {
    console.warn('[upload] 生成远程图片变体失败:', err);
    return null;
  }
}
