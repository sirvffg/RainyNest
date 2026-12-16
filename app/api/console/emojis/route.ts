// app/api/console/emojis/route.ts — 后台表情库：列表 / 新建
// 所有写操作都需要 emoji:manage 权限（服务端校验，不能只靠隐藏按钮）
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission, slugify } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { getAllEmojiLibraries, invalidateEmojiCache } from '@/lib/comment/emoji-store';
import { isValidLibrarySlug } from '@/lib/comment/emoji-storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const deny = await requirePermission('emoji:manage');
  if (deny) return deny;

  const libraries = await getAllEmojiLibraries();
  return NextResponse.json({ libraries });
}

export async function POST(req: NextRequest) {
  const deny = await requirePermission('emoji:manage');
  if (deny) return deny;

  const body = await req.json().catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
  if (!name) return NextResponse.json({ error: '请填写库名称' }, { status: 400 });

  const license = typeof body?.license === 'string' ? body.license.trim().slice(0, 120) : '';
  const homepage = typeof body?.homepage === 'string' ? body.homepage.trim().slice(0, 300) : '';

  let slug = slugify(name);
  if (!isValidLibrarySlug(slug)) slug = `emoji-${Date.now().toString(36)}`;
  const existed = await db.emojiLibrary.findUnique({ where: { slug }, select: { id: true } });
  if (existed) {
    return NextResponse.json({ error: `库标识 ${slug} 已被占用 请换个名称` }, { status: 409 });
  }

  const last = await db.emojiLibrary.findFirst({ orderBy: { sortOrder: 'desc' }, select: { sortOrder: true } });
  const library = await db.emojiLibrary.create({
    data: {
      slug,
      name,
      license: license || null,
      homepage: homepage || null,
      source: 'custom',
      enabled: true,
      sortOrder: (last?.sortOrder ?? -1) + 1,
    },
  });
  invalidateEmojiCache();
  return NextResponse.json({ library }, { status: 201 });
}
