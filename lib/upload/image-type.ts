// lib/upload/image-type.ts — 图片内容类型嗅探（不信任客户端 MIME 与扩展名）
// 上传的文件只按真实字节判断类型：改名成 .jpg 的可执行文件、HTML 伪装图片都会被拒绝。
export interface SniffedImage {
  mime: string;
  ext: string;
  /** SVG 是文本矢量格式，需要额外做脚本特征检查 */
  svg?: boolean;
}

const MAX_SVG_BYTES = 1024 * 1024;

function startsWith(buffer: Buffer, bytes: number[], offset = 0): boolean {
  if (buffer.length < offset + bytes.length) return false;
  for (let i = 0; i < bytes.length; i += 1) {
    if (buffer[offset + i] !== bytes[i]) return false;
  }
  return true;
}

function ascii(buffer: Buffer, start: number, end: number): string {
  return buffer.subarray(start, end).toString('latin1');
}

/** SVG 里能执行脚本 / 加载外部资源的特征，命中即拒绝 */
const SVG_DANGER = [
  /<script[\s>]/i,
  /<foreignObject[\s>]/i,
  /<iframe[\s>]/i,
  /<embed[\s>]/i,
  /<object[\s>]/i,
  /\son[a-z]+\s*=/i,
  /javascript\s*:/i,
  /<use[^>]+href\s*=\s*["']?\s*(?:https?:)?\/\//i,
  /<!ENTITY/i,
];

function sniffSvg(buffer: Buffer): SniffedImage | null {
  if (buffer.length > MAX_SVG_BYTES) return null;
  const head = buffer.subarray(0, 512).toString('utf8').trimStart();
  if (!head.startsWith('<svg') && !head.startsWith('<?xml')) return null;
  const text = buffer.toString('utf8');
  if (!/<svg[\s>]/i.test(text)) return null;
  if (SVG_DANGER.some((re) => re.test(text))) return null;
  return { mime: 'image/svg+xml', ext: 'svg', svg: true };
}

/**
 * 按 magic bytes 判断图片真实类型。
 * 返回 null 表示不是受支持的图片（含伪装成图片的其它文件）。
 */
export function sniffImage(buffer: Buffer): SniffedImage | null {
  if (!buffer || buffer.length < 12) return null;

  // JPEG：FF D8 FF
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  // PNG：89 50 4E 47 0D 0A 1A 0A
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { mime: 'image/png', ext: 'png' };
  }
  // GIF87a / GIF89a
  const gif = ascii(buffer, 0, 6);
  if (gif === 'GIF87a' || gif === 'GIF89a') {
    return { mime: 'image/gif', ext: 'gif' };
  }
  // WebP：RIFF....WEBP
  if (ascii(buffer, 0, 4) === 'RIFF' && ascii(buffer, 8, 12) === 'WEBP') {
    return { mime: 'image/webp', ext: 'webp' };
  }
  // AVIF：....ftyp + avif/avis 品牌
  if (ascii(buffer, 4, 8) === 'ftyp') {
    const brand = ascii(buffer, 8, 12);
    if (brand === 'avif' || brand === 'avis') {
      return { mime: 'image/avif', ext: 'avif' };
    }
  }
  // SVG 是文本格式，放最后判断
  return sniffSvg(buffer);
}

/** 声明为图片时，校验真实内容与声明是否一致 */
export function matchesDeclaredType(declared: string, sniffed: SniffedImage): boolean {
  if (!declared || declared === 'application/octet-stream') return true;
  if (declared === sniffed.mime) return true;
  // 少数客户端会发非标准的 image/jpg
  return declared === 'image/jpg' && sniffed.mime === 'image/jpeg';
}
