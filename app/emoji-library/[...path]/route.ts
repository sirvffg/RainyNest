// app/emoji-library/[...path]/route.ts — 自建表情库素材的运行时读取路由
// 素材放在数据根 emoji-library 下（不再放 public，避免运行时数据混进构建产物），
// 对外访问地址仍是 /emoji-library/<库标识>/<文件名>，评论渲染无需改动。
import { type NextRequest } from 'next/server';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { emojiDir } from '@/lib/paths';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 只允许读取数据根 emoji-library 下的文件，越界路径一律返回 null */
function resolveEmojiPath(segments: string[]): string | null {
  const root = emojiDir();
  const file = path.resolve(root, ...segments);
  if (!file.startsWith(root + path.sep)) return null;
  return file;
}

const MIME: Record<string, string> = {
  json: 'application/json; charset=utf-8',
  gif: 'image/gif',
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
};

export async function GET(_req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: segments } = await ctx.params;
  const safeSegments = (segments || []).filter((seg) => seg && seg !== '..' && !seg.includes('\0'));
  const file = resolveEmojiPath(safeSegments);
  if (!file) return new Response('Forbidden', { status: 403 });

  let info;
  try {
    info = await stat(file);
  } catch {
    return new Response('Not Found', { status: 404 });
  }
  if (!info.isFile()) return new Response('Not Found', { status: 404 });

  const ext = (safeSegments[safeSegments.length - 1].split('.').pop() || '').toLowerCase();
  const stream = Readable.toWeb(createReadStream(file));
  return new Response(stream as ReadableStream<Uint8Array>, {
    status: 200,
    headers: {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': String(info.size),
      'Cache-Control': 'public, max-age=604800',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
