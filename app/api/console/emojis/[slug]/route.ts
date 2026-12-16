// app/api/console/emojis/[slug]/route.ts — 后台表情库：改名 / 开关 / 删除
// 内置库只允许改名称与开关，不允许删除；自建库删除时一并清理落盘文件
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { invalidateEmojiCache } from '@/lib/comment/emoji-store';
import { deleteLibraryAssets, isValidLibrarySlug } from '@/lib/comment/emoji-storage';

export const runtime = 'nodejs';

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const deny = await requirePermission('emoji:manage');
  if (deny) return deny;

  const { slug } = await ctx.params;
  if (!isValidLibrarySlug(slug)) return NextResponse.json({ error: '非法的库标识' }, { status: 400 });

  const body = await req.json().catch(() => null);
  const data: Record<string, unknown> = {};
  if (typeof body?.name === 'string' && body.name.trim()) data.name = body.name.trim().slice(0, 40);
  if (typeof body?.license === 'string') data.license = body.license.trim().slice(0, 120) || null;
  if (typeof body?.homepage === 'string') data.homepage = body.homepage.trim().slice(0, 300) || null;
  if (typeof body?.enabled === 'boolean') data.enabled = body.enabled;
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: '没有需要更新的字段' }, { status: 400 });
  }

  try {
    const library = await db.emojiLibrary.update({ where: { slug }, data });
    invalidateEmojiCache();
    return NextResponse.json({ library });
  } catch {
    return NextResponse.json({ error: '表情库不存在' }, { status: 404 });
  }
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const deny = await requirePermission('emoji:manage');
  if (deny) return deny;

  const { slug } = await ctx.params;
  if (!isValidLibrarySlug(slug)) return NextResponse.json({ error: '非法的库标识' }, { status: 400 });

  const library = await db.emojiLibrary.findUnique({ where: { slug }, select: { source: true } });
  if (!library) return NextResponse.json({ error: '表情库不存在' }, { status: 404 });

  if (library.source === 'builtin') {
    // 内置库内容随程序发布：删除只写占位标记，既不在后台/前台出现，也不会被自动重建
    await db.emojiLibrary.update({
      where: { slug },
      data: { source: 'builtin-removed', enabled: false },
    });
    invalidateEmojiCache();
    return NextResponse.json({ ok: true });
  }

  await db.emojiLibrary.delete({ where: { slug } });
  await deleteLibraryAssets(slug);
  invalidateEmojiCache();
  return NextResponse.json({ ok: true });
}
