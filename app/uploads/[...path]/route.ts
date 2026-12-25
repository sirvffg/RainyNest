// app/uploads/[...path]/route.ts — 运行时上传文件的读取路由
// 为什么需要它：运行时写入的文件不在构建产物里，统一由这个路由读磁盘返回。
// 防盗链、私有附件签名、安全响应头在 middleware.ts 里已经处理，这里只负责按文件返回内容。
import { type NextRequest } from 'next/server';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { ALLOWED_TYPES } from '@/lib/upload/policy';
import { resolveLocalUploadPath } from '@/lib/upload/service';
import { isAllowedVariantWidth, isBitmapUrl } from '@/lib/upload/variant-url';
import { renderVariant } from '@/lib/upload/variants';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 上传根目录：只允许读取数据根 uploads 下的文件，越界路径一律返回 null */
function resolvePublicUploadPath(segments: string[]): string | null {
  return resolveLocalUploadPath(`/uploads/${segments.join('/')}`);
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
  // 压缩包以及未登记 MIME 的自定义后缀一律强制下载 避免浏览器按内容嗅探直接渲染
  if (ext === 'zip' || ext === '7z' || ext === 'rar' || !EXT_MIME[ext]) {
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
  // 私有附件走签名地址：签名只代表「本次可访问」，响应不允许任何中间层缓存
  const isSigned = req.nextUrl.searchParams.has('sig');
  headers['Cache-Control'] = isSigned ? 'private, no-store' : 'public, max-age=604800';

  // 尺寸变体：只接受白名单宽度（防止任意 ?w= 把 CDN 缓存打散），按需缩放并缓存
  const widthParam = req.nextUrl.searchParams.get('w');
  if (widthParam !== null) {
    if (!isAllowedVariantWidth(widthParam)) {
      return new Response('宽度不在允许范围（320 / 640 / 960 / 1280 / 1920）', {
        status: 400,
        headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      });
    }
    if (!isBitmapUrl(file)) {
      return new Response('该文件不支持尺寸变体', {
        status: 400,
        headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      });
    }
    const variant = await renderVariant(file, Number(widthParam));
    if (variant) {
      headers['Content-Type'] = variant.contentType;
      headers['Content-Length'] = String(variant.buffer.length);
      headers['Cache-Control'] = isSigned
        ? 'private, no-store'
        : 'public, max-age=31536000, immutable';
      return new Response(new Uint8Array(variant.buffer), { status: 200, headers });
    }
    // sharp 不可用或生成失败：回退原图，保证不 404
  }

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
