// lib/upload/file-type.ts — 非图片附件的内容级校验
// 图片由 image-type.ts 按 magic bytes 嗅探；这里对压缩包 / 文档 / 音频 / 视频 / 文本做结构级校验，
// 不只比对开头几个字节：Office 文档检查包内必需条目，PDF 检查结束标记，OLE 检查流名称，
// 视频检查容器内是否真的存在 moov / mdat 等数据块。
import AdmZip from 'adm-zip';

function startsWith(buffer: Buffer, bytes: number[], offset = 0): boolean {
  if (buffer.length < offset + bytes.length) return false;
  return bytes.every((b, i) => buffer[offset + i] === b);
}

function ascii(buffer: Buffer, offset: number, length: number): string {
  if (buffer.length < offset + length) return '';
  return buffer.toString('latin1', offset, offset + length);
}

/** ZIP 结束记录：只检查开头的 PK\x03\x04 会把截断文件当成合法压缩包 */
function hasZipEnd(buffer: Buffer): boolean {
  return buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) !== -1;
}

/** 读取 ZIP 中央目录，检查必需条目（docx / xlsx / pptx 都是 ZIP 容器） */
function zipHasEntries(buffer: Buffer, required: string[]): boolean {
  try {
    const names = new Set(new AdmZip(buffer).getEntries().map((e) => e.entryName.toLowerCase()));
    return required.every((name) => names.has(name));
  } catch {
    return false;
  }
}

/** OLE 复合文档里的流名称是 UTF-16LE 编码，用来区分 doc / xls / ppt */
function hasUtf16Text(buffer: Buffer, text: string): boolean {
  return buffer.includes(Buffer.from(text, 'utf16le'));
}

function isOle(buffer: Buffer): boolean {
  return startsWith(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
}

/** 检测常见操作系统可执行文件 / 字节码 / 脚本头：防止改成工程文件后缀绕过上传 */
function detectExecutableContent(buffer: Buffer): string | null {
  if (startsWith(buffer, [0x7f, 0x45, 0x4c, 0x46])) return 'Linux 可执行文件（ELF）';
  if (startsWith(buffer, [0x4d, 0x5a])) return 'Windows 可执行文件（PE/MZ）';
  if (
    startsWith(buffer, [0xfe, 0xed, 0xfa, 0xce]) ||
    startsWith(buffer, [0xfe, 0xed, 0xfa, 0xcf]) ||
    startsWith(buffer, [0xce, 0xfa, 0xed, 0xfe]) ||
    startsWith(buffer, [0xcf, 0xfa, 0xed, 0xfe])
  ) {
    return 'macOS 可执行文件（Mach-O）';
  }
  if (startsWith(buffer, [0xca, 0xfe, 0xba, 0xbe])) return 'Java 字节码 / 通用二进制';
  if (
    startsWith(buffer, [0x00, 0x61, 0x73, 0x6d]) &&
    buffer.length >= 8 &&
    buffer[4] === 0x01
  ) {
    return 'WebAssembly 模块';
  }
  if (ascii(buffer, 0, 2) === '#!') return '脚本文件（#!）';
  return null;
}

function isText(buffer: Buffer): boolean {
  if (buffer.includes(0)) return false;
  // 先按 UTF-8 严格解码；失败再按 GB18030（兼容 GBK / GB2312）严格解码，
  // 两种编码都不成立才认定为二进制，避免中文 Windows 下的 txt 被误拒。
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return true;
  } catch {
    try {
      new TextDecoder('gb18030', { fatal: true }).decode(buffer);
      return true;
    } catch {
      return false;
    }
  }
}

function isMp3(buffer: Buffer): boolean {
  return ascii(buffer, 0, 3) === 'ID3' || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
}

function isAac(buffer: Buffer): boolean {
  // ADTS 帧同步：0xFFF + layer=00
  return buffer[0] === 0xff && (buffer[1] & 0xf6) === 0xf0;
}

/** mp4 / m4a / mov 共用 ISO BMFF 容器：ftyp 之后必须存在 moov 或 mdat 数据块 */
function isIsoBmff(buffer: Buffer): boolean {
  if (ascii(buffer, 4, 4) !== 'ftyp') return false;
  return buffer.includes('moov') || buffer.includes('mdat');
}

/**
 * 校验非图片附件的真实内容是否与扩展名匹配。
 * @returns 错误文案；内容合法返回 null
 */
export function validateFileContent(buffer: Buffer, ext: string): string | null {
  switch (ext) {
    case 'zip': {
      const head =
        startsWith(buffer, [0x50, 0x4b, 0x03, 0x04]) ||
        startsWith(buffer, [0x50, 0x4b, 0x05, 0x06]) ||
        startsWith(buffer, [0x50, 0x4b, 0x07, 0x08]);
      return head && hasZipEnd(buffer) ? null : '文件内容不是完整的 ZIP 压缩包';
    }
    case 'docx':
      return zipHasEntries(buffer, ['[content_types].xml', 'word/document.xml'])
        ? null
        : '文件内容不是有效的 Word 文档（docx）';
    case 'xlsx':
      return zipHasEntries(buffer, ['[content_types].xml', 'xl/workbook.xml'])
        ? null
        : '文件内容不是有效的 Excel 文档（xlsx）';
    case 'pptx':
      return zipHasEntries(buffer, ['[content_types].xml', 'ppt/presentation.xml'])
        ? null
        : '文件内容不是有效的 PowerPoint 文档（pptx）';
    case '7z':
      return startsWith(buffer, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])
        ? null
        : '文件内容不是有效的 7z 压缩包';
    case 'rar':
      return ascii(buffer, 0, 4) === 'Rar!' && buffer[4] === 0x1a && buffer[5] === 0x07
        ? null
        : '文件内容不是有效的 RAR 压缩包';
    case 'pdf': {
      const tail = buffer.subarray(Math.max(0, buffer.length - 2048));
      return ascii(buffer, 0, 5) === '%PDF-' && tail.includes(Buffer.from('%%EOF'))
        ? null
        : '文件内容不是完整的 PDF';
    }
    case 'doc':
      return isOle(buffer) && hasUtf16Text(buffer, 'WordDocument')
        ? null
        : '文件内容不是有效的 Word 文档（doc）';
    case 'xls':
      return isOle(buffer) && (hasUtf16Text(buffer, 'Workbook') || hasUtf16Text(buffer, 'Book'))
        ? null
        : '文件内容不是有效的 Excel 文档（xls）';
    case 'ppt':
      return isOle(buffer) && hasUtf16Text(buffer, 'PowerPoint Document')
        ? null
        : '文件内容不是有效的 PowerPoint 文档（ppt）';
    case 'txt':
    case 'md':
      return isText(buffer) ? null : '文本文件包含二进制内容或无法识别的编码';
    case 'mp3':
      return isMp3(buffer) ? null : '文件内容不是有效的 MP3 音频';
    case 'wav':
      return ascii(buffer, 0, 4) === 'RIFF' &&
        ascii(buffer, 8, 4) === 'WAVE' &&
        buffer.includes('fmt ')
        ? null
        : '文件内容不是有效的 WAV 音频';
    case 'aac':
      return isAac(buffer) ? null : '文件内容不是有效的 AAC 音频';
    case 'flac':
      return ascii(buffer, 0, 4) === 'fLaC' ? null : '文件内容不是有效的 FLAC 音频';
    case 'ogg':
    case 'ogv':
      return ascii(buffer, 0, 4) === 'OggS' ? null : '文件内容不是有效的 Ogg 媒体文件';
    case 'm4a':
    case 'mp4':
    case 'mov':
      return isIsoBmff(buffer) ? null : '文件内容不是有效的 MP4 / MOV 媒体文件';
    case 'webm':
      return startsWith(buffer, [0x1a, 0x45, 0xdf, 0xa3]) &&
        buffer.subarray(0, 128).includes('webm')
        ? null
        : '文件内容不是有效的 WebM 视频';
    default: {
      // 工程 / 创意 / 自定义后缀不做格式解析，但必须拒绝伪装成这些后缀的可执行文件与脚本
      const executable = detectExecutableContent(buffer);
      if (executable) return `文件内容疑似${executable} 不允许上传可执行文件或脚本`;
      return null;
    }
  }
}
