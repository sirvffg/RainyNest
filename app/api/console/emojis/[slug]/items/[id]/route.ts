// app/api/console/emojis/[slug]/items/[id]/route.ts — 编辑 / 删除单张表情
// 写操作：服务端校验 emoji:manage 权限
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { invalidateEmojiCache } from '@/lib/comment/emoji-store';
import { deleteEmojiAssets, isValidLibrarySlug } from '@/lib/comment/emoji-storage';

export const runtime = 'nodejs';

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ slug: string; id: string }> }) {
  const deny = await requirePermission('emoji:manage');
  if (deny) return deny;

  const { slug, id } = await ctx.params;
  if (!isValidLibrarySlug(slug)) return NextResponse.json({ error: '非法的库标识' }, { status: 400 });

  const item = await db.emojiItem.findUnique({
    where: { id },
    include: { library: { select: { slug: true, source: true } } },
  });
  if (!item || item.library.slug !== slug) {
    return NextResponse.json({ error: '表情不存在' }, { status: 404 });
  }
  if (item.library.source === 'builtin') {
    return NextResponse.json({ error: '内置表情库内容只读' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const data: Record<string, unknown> = {};
  if (typeof body?.label === 'string' && body.label.trim()) data.label = body.label.trim().slice(0, 30);
  if (typeof body?.enabled === 'boolean') data.enabled = body.enabled;
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: '没有需要更新的字段' }, { status: 400 });
  }

  const updated = await db.emojiItem.update({ where: { id }, data });
  invalidateEmojiCache();
  return NextResponse.json({ item: updated });
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ slug: string; id: string }> }) {
  const deny = await requirePermission('emoji:manage');
  if (deny) return deny;

  const { slug, id } = await ctx.params;
  if (!isValidLibrarySlug(slug)) return NextResponse.json({ error: '非法的库标识' }, { status: 400 });

  const item = await db.emojiItem.findUnique({
    where: { id },
    include: { library: { select: { slug: true, source: true } } },
  });
  if (!item || item.library.slug !== slug) {
    return NextResponse.json({ error: '表情不存在' }, { status: 404 });
  }
  if (item.library.source === 'builtin') {
    return NextResponse.json({ error: '内置表情库内容只读' }, { status: 403 });
  }

  await db.emojiItem.delete({ where: { id } });
  await deleteEmojiAssets(slug, item.name);
  invalidateEmojiCache();
  return NextResponse.json({ ok: true });
}
