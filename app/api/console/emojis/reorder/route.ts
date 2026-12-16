// app/api/console/emojis/reorder/route.ts — 表情库排序（按传入的标识顺序重写 sortOrder）
// 写操作：服务端校验 emoji:manage 权限
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { invalidateEmojiCache } from '@/lib/comment/emoji-store';
import { isValidLibrarySlug } from '@/lib/comment/emoji-storage';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const deny = await requirePermission('emoji:manage');
  if (deny) return deny;

  const body = await req.json().catch(() => null);
  const raw: unknown[] = Array.isArray(body?.slugs) ? body.slugs : [];
  const slugs: string[] = raw.filter((s: unknown): s is string => typeof s === 'string');
  if (slugs.length === 0 || !slugs.every(isValidLibrarySlug)) {
    return NextResponse.json({ error: '排序参数不合法' }, { status: 400 });
  }

  const existing = await db.emojiLibrary.findMany({ select: { slug: true } });
  const known = new Set<string>(existing.map((row) => row.slug));
  const ordered = slugs.filter((slug) => known.has(slug));
  if (ordered.length !== existing.length) {
    return NextResponse.json({ error: '排序列表与现有表情库不一致 请刷新后重试' }, { status: 409 });
  }

  await db.$transaction(
    ordered.map((slug, index) => db.emojiLibrary.update({ where: { slug }, data: { sortOrder: index } }))
  );
  invalidateEmojiCache();
  return NextResponse.json({ ok: true });
}
