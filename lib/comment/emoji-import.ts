// lib/comment/emoji-import.ts — 批量导入解析：zip 压缩包或多个文件（Server-only）
// 支持可选的 manifest.json：{ "items": [{ "file": "1.json", "name": "cat", "label": "猫咪", "char": "🐱", "thumb": "1.png" }] }
import 'server-only';
import AdmZip from 'adm-zip';
import { MAX_LOTTIE_BYTES, MAX_THUMB_BYTES, isValidLottie, thumbExtOf } from './emoji-storage';

export interface ImportThumb {
  buffer: Buffer;
  ext: string;
}

export interface ImportEntry {
  /** 原始文件名，用于推导短代码与默认中文名 */
  sourceName: string;
  lottie: Buffer;
  thumb?: ImportThumb;
  nameHint?: string;
  labelHint?: string;
  charHint?: string;
}

export interface ImportSkipped {
  name: string;
  reason: string;
}

export interface ImportParseResult {
  entries: ImportEntry[];
  skipped: ImportSkipped[];
}

interface RawFile {
  name: string;
  buffer: Buffer;
}

interface ManifestMeta {
  name?: string;
  label?: string;
  char?: string;
  thumb?: string;
}

const IMAGE_RE = /\.(png|webp|jpe?g|gif)$/i;

/** 文件名去掉扩展名并转小写，用于 JSON 与缩略图配对 */
function baseKey(filename: string): string {
  const base = filename.replace(/\\/g, '/').split('/').pop() || filename;
  return base.replace(/\.[^.]+$/, '').toLowerCase();
}

function parseManifest(text: string): Map<string, ManifestMeta> {
  const map = new Map<string, ManifestMeta>();
  try {
    // Windows 下另存的 JSON 常带 BOM，先去干净再解析
    const data = JSON.parse(text.replace(/^\uFEFF/, '')) as { items?: unknown };
    const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const file = typeof item.file === 'string' ? baseKey(item.file) : '';
      const name = typeof item.name === 'string' ? item.name : '';
      const key = file || name.toLowerCase();
      if (!key) continue;
      map.set(key, {
        name: name || undefined,
        label: typeof item.label === 'string' ? item.label : undefined,
        char: typeof item.char === 'string' ? item.char : undefined,
        thumb: typeof item.thumb === 'string' ? item.thumb : undefined,
      });
    }
  } catch {
    // manifest 解析失败时忽略，按文件名推导
  }
  return map;
}

/** 从原始文件列表中配对动画与缩略图 */
function buildEntries(files: RawFile[], manifestText?: string): ImportParseResult {
  const entries: ImportEntry[] = [];
  const skipped: ImportSkipped[] = [];
  const manifest = manifestText ? parseManifest(manifestText) : new Map<string, ManifestMeta>();

  const images = new Map<string, RawFile>();
  for (const file of files) {
    if (IMAGE_RE.test(file.name)) images.set(baseKey(file.name), file);
  }

  for (const file of files) {
    if (file.name.toLowerCase().endsWith('manifest.json')) continue;
    if (!file.name.toLowerCase().endsWith('.json')) continue;
    const base = baseKey(file.name);

    if (file.buffer.length > MAX_LOTTIE_BYTES) {
      skipped.push({ name: file.name, reason: '动画文件超过 4MB' });
      continue;
    }
    if (!isValidLottie(file.buffer)) {
      skipped.push({ name: file.name, reason: '不是有效的 Lottie JSON' });
      continue;
    }

    const meta = manifest.get(base);
    const thumbFile = meta?.thumb ? images.get(baseKey(meta.thumb)) : images.get(base);
    let thumb: ImportThumb | undefined;
    if (thumbFile) {
      const ext = thumbExtOf(thumbFile.name);
      if (ext && thumbFile.buffer.length <= MAX_THUMB_BYTES) {
        thumb = { buffer: thumbFile.buffer, ext };
      }
    }

    entries.push({
      sourceName: file.name,
      lottie: file.buffer,
      thumb,
      nameHint: meta?.name,
      labelHint: meta?.label,
      charHint: meta?.char,
    });
  }

  return { entries, skipped };
}

/** 解析 zip 压缩包 */
export function parseEmojiArchive(buffer: Buffer): ImportParseResult {
  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    return { entries: [], skipped: [{ name: '压缩包', reason: '无法读取 zip 文件' }] };
  }
  const files: RawFile[] = [];
  let manifestText: string | undefined;
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const name = entry.entryName;
    if (name.includes('__MACOSX') || name.startsWith('.')) continue;
    const base = name.split('/').pop() || '';
    if (!base || base.startsWith('.')) continue;
    if (!/\.json$/i.test(base) && !IMAGE_RE.test(base)) continue;
    const data = entry.getData();
    if (base.toLowerCase() === 'manifest.json') {
      manifestText = data.toString('utf8');
      continue;
    }
    files.push({ name: base, buffer: data });
  }
  return buildEntries(files, manifestText);
}

/** 解析多文件上传（.json 动画 + 同名图片缩略图） */
export async function parseEmojiFiles(
  files: File[],
  manifestText?: string
): Promise<ImportParseResult> {
  const raws: RawFile[] = [];
  for (const file of files) {
    const buffer = Buffer.from(await file.arrayBuffer());
    raws.push({ name: file.name, buffer });
  }
  return buildEntries(raws, manifestText);
}
