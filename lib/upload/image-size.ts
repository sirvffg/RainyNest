// lib/upload/image-size.ts — 不依赖 sharp 的图片宽高读取
// 只解析文件头，覆盖 JPEG / PNG / GIF / WebP / BMP / AVIF，
// 这样没装 sharp 的环境也能把附件宽高写进附件库（前端可据此避免布局抖动）。

export interface ImageSize {
  width: number;
  height: number;
}

function readPng(buffer: Buffer): ImageSize | null {
  // 8 字节签名 + IHDR：宽高各 4 字节大端
  if (buffer.length < 24) return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function readGif(buffer: Buffer): ImageSize | null {
  if (buffer.length < 10) return null;
  return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
}

function readBmp(buffer: Buffer): ImageSize | null {
  if (buffer.length < 26) return null;
  return { width: buffer.readInt32LE(18), height: Math.abs(buffer.readInt32LE(22)) };
}

function readJpeg(buffer: Buffer): ImageSize | null {
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    // SOF0-SOF15（排除 DHT / JPG / DAC）
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    const length = buffer.readUInt16BE(offset + 2);
    if (length < 2) return null;
    offset += 2 + length;
  }
  return null;
}

function readWebp(buffer: Buffer): ImageSize | null {
  if (buffer.length < 30) return null;
  const kind = buffer.toString('latin1', 12, 16);
  if (kind === 'VP8 ') {
    return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
  }
  if (kind === 'VP8L') {
    const bits = buffer.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (kind === 'VP8X') {
    return {
      width: 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16)),
      height: 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16)),
    };
  }
  return null;
}

/** 读取图片宽高；无法识别时返回 null（不抛错） */
export function readImageSize(buffer: Buffer): ImageSize | null {
  try {
    if (buffer.length < 12) return null;
    // PNG
    if (buffer.readUInt32BE(0) === 0x89504e47) return readPng(buffer);
    // JPEG
    if (buffer[0] === 0xff && buffer[1] === 0xd8) return readJpeg(buffer);
    // GIF
    if (buffer.toString('latin1', 0, 3) === 'GIF') return readGif(buffer);
    // WebP（RIFF....WEBP）
    if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') {
      return readWebp(buffer);
    }
    // BMP
    if (buffer.toString('latin1', 0, 2) === 'BM') return readBmp(buffer);
    return null;
  } catch {
    return null;
  }
}
