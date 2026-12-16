// app/api/emojis/route.ts — 前台表情面板数据（匿名可读）
// 公开原因：评论编辑器需要渲染表情面板，数据仅包含启用中的表情名称/标签/图片地址，无敏感信息
import { NextResponse } from 'next/server';
import { getEmojiLibraries } from '@/lib/comment/emoji-store';

export const dynamic = 'force-dynamic';

export async function GET() {
  const libraries = await getEmojiLibraries();
  return NextResponse.json(
    {
      libraries: libraries.map((lib) => ({
        id: lib.slug,
        label: lib.name,
        license: lib.license ?? '',
        homepage: lib.homepage ?? '',
        emojis: lib.emojis.map((item) => ({
          name: item.name,
          char: item.char,
          label: item.label,
          thumb: item.thumb,
          src: item.src,
          kind: item.kind,
        })),
      })),
    },
    { headers: { 'Cache-Control': 'public, max-age=60' } }
  );
}
