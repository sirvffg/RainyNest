// app/uploads/[...path]/route.ts — 运行时上传文件的读取路由
// 为什么需要它：Next.js 只保证「构建时已存在」的 public 文件被静态服务，
// 运行时写入 public/uploads 的新文件会 404，因此统一由这个路由读磁盘返回。
// 防盗链、私有附件签名、安全响应头在 middleware.ts 里已经处理，这里只负责按文件返回内容。
import { type NextRequest } from 'next/server';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { ALLOWED_TYPES } from '@/lib/upload/policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 上传根目录：只允许读取 public/uploads 下的文件，越界路径一律返回 null */
function resolvePublicUploadPath(segments: string[]): string | null {
  const root = path.join(process.cwd(), 'public', 'uploads');
  const file = path.resolve(root, ...segments);
  if (file !== root && !file.startsWith(root + path.sep)) return null;
  return file;
}

/** 扩展名 → MIME（由上传白名单反查，保证与允许的类型一致） */
const EXT_MIME: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const [mime, ext] of Object.entries(ALLOWED_TYPES)) {
    if (!map[ext]) map[ext] = mime;
  }
  return map;
})();

/** 只按扩展名给安全响应头，SVG 额外沙箱化，压缩包强制下载 */
function contentHeaders(ext: string): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
    'Accept-Ranges': 'bytes',
  };
  if (ext === 'svg') {
    headers['Content-Type'] = 'image/svg+xml';
    headers['Content-Security-Policy'] =
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";
  } else {
    headers['Content-Type'] = EXT_MIME[ext] || 'application/octet-stream';
  }
  if (ext === 'zip' || ext === '7z' || ext === 'rar') {
    headers['Content-Disposition'] = 'attachment';
  }
  return headers;
}

/** 解析 Range 请求头（只支持单段） */
function parseRange(range: string | null, size: number): { start: number; end: number } | null {
  if (!range) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  let start = rawStart ? Number(rawStart) : 0;
  let end = rawEnd ? Number(rawEnd) : size - 1;
  if (!rawStart && rawEnd) {
    // bytes=-N：最后 N 字节
    start = Math.max(0, size - Number(rawEnd));
    end = size - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return null;
  return { start, end: Math.min(end, size - 1) };
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: segments } = await ctx.params;
  const safeSegments = (segments || []).filter((segment) => segment && segment !== '..');
  const file = resolvePublicUploadPath(safeSegments);
  // 越界路径（../、绝对路径等）一律拒绝
  if (!file) return new Response('Forbidden', { status: 403 });

  let info;
  try {
    info = await stat(file);
  } catch {
    return new Response('Not Found', { status: 404 });
  }
  if (!info.isFile()) return new Response('Not Found', { status: 404 });

  const ext = (segments[segments.length - 1].split('.').pop() || '').toLowerCase();
  const headers = contentHeaders(ext);
  // 私有附件走签名地址：不允许中间层缓存
  const isSigned = req.nextUrl.searchParams.has('sig');
  headers['Cache-Control'] = isSigned ? 'private, max-age=600' : 'public, max-age=604800';

  const range = parseRange(req.headers.get('range'), info.size);
  if (range) {
    headers['Content-Range'] = `bytes ${range.start}-${range.end}/${info.size}`;
    headers['Content-Length'] = String(range.end - range.start + 1);
    const stream = Readable.toWeb(createReadStream(file, { start: range.start, end: range.end }));
    return new Response(stream as ReadableStream<Uint8Array>, { status: 206, headers });
  }

  headers['Content-Length'] = String(info.size);
  const stream = Readable.toWeb(createReadStream(file));
  return new Response(stream as ReadableStream<Uint8Array>, { status: 200, headers });
}
