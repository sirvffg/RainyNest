// lib/backup/unzip.ts — 流式 ZIP 解包（只做备份恢复需要的部分）
// 为什么不用 AdmZip：它会把整包读进内存，GB 级备份直接 OOM。
// 这里只解析中央目录 + 逐条流式读取，支持 store(0) 与 deflate(8)，并校验 CRC 与大小。
// 不支持：ZIP64（>4GB）、data descriptor（bit 3），遇到时抛出明确错误。
import { createReadStream, createWriteStream } from 'node:fs';
import { open, rename, rm, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import zlib from 'node:zlib';

export interface ZipDirEntry {
  name: string;
  method: number;
  flags: number;
  crc: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
/** 上限定为 4GB：超过就走 ZIP64，本实现不支持 */
const MAX_ENTRY_BYTES = 4 * 1024 * 1024 * 1024;
const MAX_CENTRAL_BYTES = 256 * 1024 * 1024;

/** CRC32 查表（与 zip.ts 保持一致，单独一份避免相互依赖） */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crcUpdate(crc: number, chunk: Buffer): number {
  let c = crc;
  for (let i = 0; i < chunk.length; i++) c = CRC_TABLE[(c ^ chunk[i]) & 0xff] ^ (c >>> 8);
  return c;
}

async function readAt(handle: Awaited<ReturnType<typeof open>>, offset: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, offset);
  return buffer.subarray(0, bytesRead);
}

/** 读取 zip 的中央目录，返回全部条目 */
export async function readZipDirectory(filePath: string): Promise<ZipDirEntry[]> {
  const info = await stat(filePath);
  if (info.size < 22) throw new Error('不是有效的 ZIP 文件');

  const handle = await open(filePath, 'r');
  try {
    // EOCD 在文件尾部，最多再带 64KB 注释
    const tailLength = Math.min(info.size, 66_000);
    const tail = await readAt(handle, info.size - tailLength, tailLength);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIGNATURE) {
        const commentLength = tail.readUInt16LE(i + 20);
        if (i + 22 + commentLength === tail.length) {
          eocd = i;
          break;
        }
      }
    }
    if (eocd < 0) throw new Error('不是有效的 ZIP 文件（找不到目录结尾）');

    const entryCount = tail.readUInt16LE(eocd + 10);
    const centralSize = tail.readUInt32LE(eocd + 12);
    const centralOffset = tail.readUInt32LE(eocd + 16);
    if (centralSize === 0xffffffff || centralOffset === 0xffffffff || entryCount === 0xffff) {
      throw new Error('备份使用了 ZIP64 格式，暂不支持恢复，请重新导出备份');
    }
    if (centralSize > MAX_CENTRAL_BYTES) throw new Error('ZIP 目录过大，无法解析');

    const central = await readAt(handle, centralOffset, centralSize);
    const entries: ZipDirEntry[] = [];
    let p = 0;
    while (p + 46 <= central.length && central.readUInt32LE(p) === CENTRAL_SIGNATURE) {
      const flags = central.readUInt16LE(p + 8);
      const method = central.readUInt16LE(p + 10);
      const crc = central.readUInt32LE(p + 16);
      const compressedSize = central.readUInt32LE(p + 20);
      const size = central.readUInt32LE(p + 24);
      const nameLen = central.readUInt16LE(p + 28);
      const extraLen = central.readUInt16LE(p + 30);
      const commentLen = central.readUInt16LE(p + 32);
      const localOffset = central.readUInt32LE(p + 42);
      const name = central.toString('utf8', p + 46, p + 46 + nameLen);
      if (size > MAX_ENTRY_BYTES) throw new Error(`条目过大：${name}`);
      entries.push({ name, method, flags, crc, compressedSize, size, localOffset });
      p += 46 + nameLen + extraLen + commentLen;
    }
    if (entries.length === 0) throw new Error('ZIP 内没有可恢复的文件');
    return entries;
  } finally {
    await handle.close();
  }
}

/**
 * 把单个条目解压到目标文件：
 * 先写 .part 再 rename，避免中途失败留下半个数据库文件。
 */
export async function extractZipEntry(
  filePath: string,
  entry: ZipDirEntry,
  destPath: string
): Promise<void> {
  // bit 3 = data descriptor：中央目录里的压缩大小不可信，本实现直接拒绝
  if (entry.flags & 0x8) {
    throw new Error(`条目 ${entry.name} 使用了数据描述符，暂不支持恢复`);
  }
  if (entry.method !== 0 && entry.method !== 8) {
    throw new Error(`条目 ${entry.name} 使用了不支持的压缩方式（${entry.method}）`);
  }

  const handle = await open(filePath, 'r');
  let dataOffset: number;
  try {
    const header = await readAt(handle, entry.localOffset, 30);
    if (header.length < 30 || header.readUInt32LE(0) !== LOCAL_SIGNATURE) {
      throw new Error(`条目 ${entry.name} 的本地头损坏`);
    }
    const nameLen = header.readUInt16LE(26);
    const extraLen = header.readUInt16LE(28);
    dataOffset = entry.localOffset + 30 + nameLen + extraLen;
  } finally {
    await handle.close();
  }

  const tempPath = `${destPath}.part-${Date.now().toString(36)}`;
  let crc = 0xffffffff;
  let written = 0;
  const verify = new Transform({
    transform(chunk, _encoding, callback) {
      const buffer = chunk as Buffer;
      crc = crcUpdate(crc, buffer);
      written += buffer.length;
      callback(null, chunk);
    },
  });

  try {
    if (entry.compressedSize === 0 && entry.size > 0) {
      throw new Error(`条目 ${entry.name} 缺少压缩数据`);
    }
    const source =
      entry.compressedSize > 0
        ? createReadStream(filePath, { start: dataOffset, end: dataOffset + entry.compressedSize - 1 })
        : createReadStream(filePath, { start: dataOffset, end: dataOffset });
    // store 方式直接用原流；deflate 方式先解压
    const input = entry.method === 8 ? source.pipe(zlib.createInflateRaw()) : source;
    await pipeline(input, verify, createWriteStream(tempPath));

    const actualCrc = (crc ^ 0xffffffff) >>> 0;
    if (entry.size > 0 && written !== entry.size) {
      throw new Error(`条目 ${entry.name} 大小校验失败（${written}/${entry.size}）`);
    }
    if (entry.size > 0 && actualCrc !== entry.crc) {
      throw new Error(`条目 ${entry.name} CRC 校验失败，备份文件可能已损坏`);
    }
    await rename(tempPath, destPath);
  } catch (err) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw err;
  }
}
