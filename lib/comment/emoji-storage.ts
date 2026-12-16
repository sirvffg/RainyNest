// lib/comment/emoji-storage.ts — 自建表情库文件落盘 / 校验 / 删除（Server-only）
// 目录：public/emoji-library/<库标识>/<短代码>.json，缩略图同名（png/webp/jpg/gif）
import 'server-only';
import { mkdir, writeFile, rm, unlink } from 'node:fs/promises';
import path from 'node:path';
import { sniffImage } from '@/lib/upload/image-type';

export const EMOJI_ROOT = path.join(process.cwd(), 'public', 'emoji-library');

/** 单个表情文件上限（Lottie JSON / GIF / WebP / PNG / JPG） */
export const MAX_LOTTIE_BYTES = 4 * 1024 * 1024;
/** 单张缩略图上限 */
export const MAX_THUMB_BYTES = 2 * 1024 * 1024;

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const NAME_RE = /^[a-z0-9_+-]{1,40}$/;

/** 库标识只允许小写字母、数字与连字符，避免路径穿越 */
export function isValidLibrarySlug(value: string): boolean {
  return SLUG_RE.test(value);
}

/** 表情短代码：与评论正文 :name: 的解析规则一致 */
export function isValidEmojiName(value: string): boolean {
  return NAME_RE.test(value);
}

/** 校验 Lottie JSON 内容（不信任扩展名，按内容判断） */
export function isValidLottie(raw: Buffer): boolean {
  if (raw.length === 0 || raw.length > MAX_LOTTIE_BYTES) return false;
  try {
    const json = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
    if (!json || typeof json !== 'object' || Array.isArray(json)) return false;
    return Array.isArray(json.layers) || typeof json.v === 'string';
  } catch {
    return false;
  }
}

/** 缩略图扩展名（按文件名判断，内容由前端直接展示） */
export function thumbExtOf(filename: string): string | null {
  const match = /\.(png|webp|jpe?g|gif)$/i.exec(filename);
  if (!match) return null;
  return match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
}

/** 表情文件扩展名：json=Lottie，gif/webp=动图，png/jpg=静态图 */
export type EmojiAssetExt = 'json' | 'gif' | 'webp' | 'png' | 'jpg';

export function assetExtOf(filename: string): EmojiAssetExt | null {
  const match = /\.(json|gif|webp|png|jpe?g)$/i.exec(filename);
  if (!match) return null;
  const ext = match[1].toLowerCase();
  return (ext === 'jpeg' ? 'jpg' : ext) as EmojiAssetExt;
}

/** 校验表情内容：JSON 必须是 Lottie 结构，图片必须与 magic bytes 一致 */
export function isValidEmojiAsset(buffer: Buffer, ext: string): boolean {
  if (ext === 'json') return isValidLottie(buffer);
  if (!['gif', 'webp', 'png', 'jpg'].includes(ext)) return false;
  if (buffer.length === 0 || buffer.length > MAX_LOTTIE_BYTES) return false;
  const sniffed = sniffImage(buffer);
  return Boolean(sniffed && sniffed.ext === ext);
}

/** 写入一张表情的图片文件与缩略图，返回站内访问地址 */
export async function saveEmojiAssets(
  libSlug: string,
  name: string,
  asset: { buffer: Buffer; ext: string },
  thumb?: { buffer: Buffer; ext: string }
): Promise<{ file: string; thumb?: string }> {
  if (!isValidLibrarySlug(libSlug) || !isValidEmojiName(name)) {
    throw new Error('非法的库标识或表情短代码');
  }
  const dir = path.join(EMOJI_ROOT, libSlug);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${name}.${asset.ext}`), asset.buffer);

  let thumbUrl: string | undefined;
  if (thumb && thumb.buffer.length <= MAX_THUMB_BYTES) {
    await writeFile(path.join(dir, `${name}.${thumb.ext}`), thumb.buffer);
    thumbUrl = `/emoji-library/${libSlug}/${name}.${thumb.ext}`;
  }
  return { file: `/emoji-library/${libSlug}/${name}.${asset.ext}`, thumb: thumbUrl };
}

/** 删除单个表情的落盘文件（动画可能是 json/gif/webp，缩略图任意支持的扩展名） */
export async function deleteEmojiAssets(libSlug: string, name: string): Promise<void> {
  if (!isValidLibrarySlug(libSlug) || !isValidEmojiName(name)) return;
  const dir = path.join(EMOJI_ROOT, libSlug);
  for (const ext of ['json', 'gif', 'webp', 'png', 'jpg']) {
    await unlink(path.join(dir, `${name}.${ext}`)).catch(() => {});
  }
}

/** 删除整个库的目录（内置库不落盘，调用前需确认 source=custom） */
export async function deleteLibraryAssets(libSlug: string): Promise<void> {
  if (!isValidLibrarySlug(libSlug)) return;
  await rm(path.join(EMOJI_ROOT, libSlug), { recursive: true, force: true });
}
