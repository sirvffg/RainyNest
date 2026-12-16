// lib/comment/emoji-import.ts — 批量导入解析：zip 压缩包或多个文件（Server-only）
// 表情文件支持 Lottie JSON / GIF / WebP 动图 / PNG / JPG 静态图；
// 同一组里同名 PNG、JPG 自动作为静态缩略图（表情本身是静态图时不再单独生成缩略图）
// 可选 manifest.json：{ "items": [{ "file": "1.gif", "name": "cat", "label": "猫咪", "char": "🐱", "thumb": "1.png" }] }
import 'server-only';
import AdmZip from 'adm-zip';
import {
  MAX_LOTTIE_BYTES,
  MAX_THUMB_BYTES,
  isValidEmojiAsset,
  thumbExtOf,
  type EmojiAssetExt,
} from './emoji-storage';

export interface ImportThumb {
  buffer: Buffer;
  ext: string;
}

export interface ImportAsset {
  buffer: Buffer;
  ext: EmojiAssetExt;
}

export interface ImportEntry {
  /** 表情原始文件名，用于推导短代码与默认中文名 */
  sourceName: string;
  asset: ImportAsset;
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

/** 可作为表情主文件的扩展名，按优先级排列（动画优先于静态图） */
const ASSET_ORDER: EmojiAssetExt[] = ['json', 'gif', 'webp', 'png', 'jpg'];

/** 文件名去掉扩展名并转小写，用于表情与缩略图配对 */
function baseKey(filename: string): string {
  const base = filename.replace(/\\/g, '/').split('/').pop() || filename;
  return base.replace(/\.[^.]+$/, '').toLowerCase();
}

function extOfName(filename: string): string {
  const match = /\.([^.]+)$/.exec(filename);
  const ext = match ? match[1].toLowerCase() : '';
  return ext === 'jpeg' ? 'jpg' : ext;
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

/** 从原始文件列表中配对表情主文件与缩略图 */
function buildEntries(files: RawFile[], manifestText?: string): ImportParseResult {
  const skipped: ImportSkipped[] = [];
  const manifest = manifestText ? parseManifest(manifestText) : new Map<string, ManifestMeta>();

  // 按文件名（去扩展名）分组：同一组内挑一个作为表情主文件，其余图片作为缩略图候选
  const groups = new Map<string, RawFile[]>();
  for (const file of files) {
    const ext = extOfName(file.name);
    if (!ASSET_ORDER.includes(ext as EmojiAssetExt) && !IMAGE_RE.test(file.name)) continue;
    const key = baseKey(file.name);
    const group = groups.get(key);
    if (group) group.push(file);
    else groups.set(key, [file]);
  }

  const entries: ImportEntry[] = [];
  for (const [key, group] of groups) {
    const meta = manifest.get(key);

    // 主文件优先级：Lottie JSON > GIF > WebP > PNG > JPG
    let assetFile: RawFile | undefined;
    for (const ext of ASSET_ORDER) {
      assetFile = group.find((file) => extOfName(file.name) === ext);
      if (assetFile) break;
    }
    if (!assetFile) {
      skipped.push({ name: key, reason: '没有可用的表情文件' });
      continue;
    }
    const ext = extOfName(assetFile.name) as EmojiAssetExt;
    if (assetFile.buffer.length > MAX_LOTTIE_BYTES) {
      skipped.push({ name: assetFile.name, reason: '表情文件超过 4MB' });
      continue;
    }
    if (!isValidEmojiAsset(assetFile.buffer, ext)) {
      skipped.push({
        name: assetFile.name,
        reason: ext === 'json' ? '不是有效的 Lottie JSON' : `文件内容不是有效的 ${ext.toUpperCase()}`,
      });
      continue;
    }

    // 缩略图：静态图本身即可预览，不需要额外缩略图
    let thumbFile: RawFile | undefined;
    const isStatic = ext === 'png' || ext === 'jpg';
    if (!isStatic) {
      if (meta?.thumb) {
        const targetKey = baseKey(meta.thumb);
        const targetExt = extOfName(meta.thumb);
        const pool = groups.get(targetKey) ?? group;
        thumbFile =
          pool.find((file) => extOfName(file.name) === targetExt) ??
          pool.find((file) => file !== assetFile);
      } else {
        thumbFile =
          group.find((file) => file !== assetFile && extOfName(file.name) === 'png') ||
          group.find((file) => file !== assetFile && extOfName(file.name) === 'jpg') ||
          group.find((file) => file !== assetFile && ['webp', 'gif'].includes(extOfName(file.name)));
      }
    }

    let thumb: ImportThumb | undefined;
    if (thumbFile && thumbFile !== assetFile) {
      const thumbExt = thumbExtOf(thumbFile.name);
      if (thumbExt && thumbFile.buffer.length <= MAX_THUMB_BYTES) {
        thumb = { buffer: thumbFile.buffer, ext: thumbExt };
      }
    }

    entries.push({
      sourceName: assetFile.name,
      asset: { buffer: assetFile.buffer, ext },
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
  let zipEntries: ReturnType<AdmZip['getEntries']>;
  try {
    zipEntries = zip.getEntries();
  } catch {
    return { entries: [], skipped: [{ name: '压缩包', reason: '压缩包已损坏或不是有效的 zip' }] };
  }
  for (const entry of zipEntries) {
    if (entry.isDirectory) continue;
    const name = entry.entryName;
    if (name.includes('__MACOSX') || name.startsWith('.')) continue;
    const base = name.split('/').pop() || '';
    if (!base || base.startsWith('.')) continue;
    if (!/\.json$/i.test(base) && !IMAGE_RE.test(base)) continue;
    let data: Buffer;
    try {
      data = entry.getData();
    } catch {
      continue;
    }
    if (base.toLowerCase() === 'manifest.json') {
      manifestText = data.toString('utf8');
      continue;
    }
    files.push({ name: base, buffer: data });
  }
  return buildEntries(files, manifestText);
}

/** 解析多文件上传（表情文件 + 同名图片缩略图） */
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
