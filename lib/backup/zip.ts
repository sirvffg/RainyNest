// lib/backup/zip.ts — 流式 ZIP 打包（store 方式，不压缩）
// 备份包里主要是已压缩的图片 / 视频和 SQLite 文件，再压一次收益很低；
// 用「只存储」可以直接边读磁盘边写响应体，避免把整包读进内存。
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { PassThrough, Readable } from 'node:stream';

export interface ZipEntry {
  /** 包内路径，统一用 / 分隔 */
  name: string;
  /** 磁盘绝对路径 */
  absPath: string;
  size: number;
  mtime: Date;
}

/** CRC32 查表 */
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

/** Unix / JS 时间转换成 ZIP 的 DOS 时间格式 */
function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** 统计文件的 CRC32：需要完整读一遍文件，保证写头时就能填对 */
function fileCrc(absPath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    let crc = 0xffffffff;
    const stream = createReadStream(absPath);
    stream.on('data', (chunk) => {
      crc = crcUpdate(crc, chunk as Buffer);
    });
    stream.on('end', () => resolve((crc ^ 0xffffffff) >>> 0));
    stream.on('error', reject);
  });
}

async function writeChunk(pass: PassThrough, chunk: Buffer): Promise<void> {
  if (pass.write(chunk)) return;
  await new Promise<void>((resolve) => pass.once('drain', () => resolve()));
}

async function pipeFile(pass: PassThrough, absPath: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(absPath);
    stream.on('data', async (chunk) => {
      stream.pause();
      try {
        await writeChunk(pass, chunk as Buffer);
        stream.resume();
      } catch (err) {
        stream.destroy(err as Error);
      }
    });
    stream.on('end', resolve);
    stream.on('error', reject);
  });
}

/** ZIP 单条目上限：超过 4GB 需要 ZIP64，这里直接拒绝并提示 */
const MAX_TOTAL_BYTES = 4 * 1024 * 1024 * 1024 - 1024;

export interface ZipStreamResult {
  stream: ReadableStream<Uint8Array>;
  /** 预期总字节数，用于设置 Content-Length */
  size: number;
}

/**
 * 把一批磁盘文件打包成 ZIP 流。
 * 每个文件会被读两遍（一遍算 CRC，一遍写数据），换来与文件总量无关的内存占用。
 */
export function createZipStream(entries: ZipEntry[]): ZipStreamResult {
  let total = 22; // EOCD
  for (const entry of entries) {
    const nameLen = Buffer.byteLength(entry.name, 'utf8');
    total += 30 + nameLen + entry.size; // 本地头 + 数据
    total += 46 + nameLen; // 中央目录
  }
  if (total > MAX_TOTAL_BYTES) {
    throw new Error('备份体积超过 4GB，无法单包下载，请分批清理上传目录后再试');
  }

  const pass = new PassThrough();
  void (async () => {
    try {
      const central: Buffer[] = [];
      let offset = 0;

      for (const entry of entries) {
        const nameBuf = Buffer.from(entry.name, 'utf8');
        const { time, date } = dosDateTime(entry.mtime);
        const crc = entry.size > 0 ? await fileCrc(entry.absPath) : 0;

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4); // 解压所需版本
        local.writeUInt16LE(0x0800, 6); // UTF-8 文件名
        local.writeUInt16LE(0, 8); // store
        local.writeUInt16LE(time, 10);
        local.writeUInt16LE(date, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(entry.size, 18);
        local.writeUInt32LE(entry.size, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);

        await writeChunk(pass, local);
        await writeChunk(pass, nameBuf);
        if (entry.size > 0) await pipeFile(pass, entry.absPath);

        const dir = Buffer.alloc(46);
        dir.writeUInt32LE(0x02014b50, 0);
        dir.writeUInt16LE(20, 4); // 生成版本
        dir.writeUInt16LE(20, 6);
        dir.writeUInt16LE(0x0800, 8);
        dir.writeUInt16LE(0, 10);
        dir.writeUInt16LE(time, 12);
        dir.writeUInt16LE(date, 14);
        dir.writeUInt32LE(crc, 16);
        dir.writeUInt32LE(entry.size, 20);
        dir.writeUInt32LE(entry.size, 24);
        dir.writeUInt16LE(nameBuf.length, 28);
        dir.writeUInt16LE(0, 30); // extra
        dir.writeUInt16LE(0, 32); // comment
        dir.writeUInt16LE(0, 34); // disk
        dir.writeUInt16LE(0, 36); // internal attr
        dir.writeUInt32LE(0, 38); // external attr
        dir.writeUInt32LE(offset, 42);
        central.push(dir, nameBuf);

        offset += local.length + nameBuf.length + entry.size;
      }

      const centralBuf = Buffer.concat(central);
      await writeChunk(pass, centralBuf);

      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      end.writeUInt16LE(0, 4);
      end.writeUInt16LE(0, 6);
      end.writeUInt16LE(entries.length, 8);
      end.writeUInt16LE(entries.length, 10);
      end.writeUInt32LE(centralBuf.length, 12);
      end.writeUInt32LE(offset, 16);
      end.writeUInt16LE(0, 20);
      await writeChunk(pass, end);
      pass.end();
    } catch (err) {
      console.error('[backup] 打包失败:', err);
      pass.destroy(err as Error);
    }
  })();

  return {
    stream: Readable.toWeb(pass) as ReadableStream<Uint8Array>,
    size: total,
  };
}

/** 递归收集目录下的文件条目（用于备份目录与 public/uploads） */
export async function collectZipEntries(
  rootDir: string,
  prefix = '',
  depth = 0
): Promise<ZipEntry[]> {
  if (depth > 12) return [];
  const { readdir } = await import('node:fs/promises');
  const path = await import('node:path');
  let names: import('node:fs').Dirent[];
  try {
    names = await readdir(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const entries: ZipEntry[] = [];
  for (const item of names) {
    const absPath = path.join(rootDir, item.name);
    const rel = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) {
      entries.push(...(await collectZipEntries(absPath, rel, depth + 1)));
      continue;
    }
    if (!item.isFile()) continue;
    try {
      const info = await stat(absPath);
      entries.push({ name: rel.replace(/\\/g, '/'), absPath, size: info.size, mtime: info.mtime });
    } catch {
      /* 单个文件读不到就跳过，不让整包失败 */
    }
  }
  return entries;
}
