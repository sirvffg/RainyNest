// app/api/console/emojis/[slug]/items/route.ts — 向自建库上传单张表情
// 写操作：服务端校验 emoji:manage 权限；内置库内容只读
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { invalidateEmojiCache } from '@/lib/comment/emoji-store';
import { LOTTIE_EMOJI_MAP } from '@/lib/comment/lottie-emojis';
import {
  MAX_LOTTIE_BYTES,
  assetExtOf,
  deleteEmojiAssets,
  isValidEmojiAsset,
  isValidEmojiName,
  isValidLibrarySlug,
  saveEmojiAssets,
  thumbExtOf,
} from '@/lib/comment/emoji-storage';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const deny = await requirePermission('emoji:manage');
  if (deny) return deny;

  const { slug } = await ctx.params;
  if (!isValidLibrarySlug(slug)) return NextResponse.json({ error: '非法的库标识' }, { status: 400 });

  const library = await db.emojiLibrary.findUnique({ where: { slug }, select: { id: true, source: true } });
  if (!library) return NextResponse.json({ error: '表情库不存在' }, { status: 404 });
  if (library.source === 'builtin') {
    return NextResponse.json({ error: '内置表情库内容只读 请新建自建库后上传' }, { status: 403 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: '请求必须是 multipart/form-data' }, { status: 400 });
  }

  const file = form.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: '缺少表情文件' }, { status: 400 });
  if (file.size > MAX_LOTTIE_BYTES) {
    return NextResponse.json({ error: '表情文件不能超过 4MB' }, { status: 400 });
  }

  const rawName = form.get('name');
  const rawLabel = form.get('label');
  const name = typeof rawName === 'string' ? rawName.trim().toLowerCase() : '';
  const label = typeof rawLabel === 'string' ? rawLabel.trim().slice(0, 30) : '';
  if (!isValidEmojiName(name)) {
    return NextResponse.json({ error: '短代码只能包含小写字母 数字 _ + -，长度 1-40' }, { status: 400 });
  }
  if (!label) return NextResponse.json({ error: '请填写中文名称' }, { status: 400 });
  if (LOTTIE_EMOJI_MAP[name] || (await db.emojiItem.findUnique({ where: { name }, select: { id: true } }))) {
    return NextResponse.json({ error: `短代码 ${name} 已被占用` }, { status: 409 });
  }

  const asset = Buffer.from(await file.arrayBuffer());
  const ext = assetExtOf(file.name);
  if (!ext) {
    return NextResponse.json(
      { error: '表情文件仅支持 Lottie JSON / GIF / WebP / PNG / JPG' },
      { status: 400 }
    );
  }
  if (!isValidEmojiAsset(asset, ext)) {
    return NextResponse.json(
      {
        error:
          ext === 'json'
            ? '文件内容不是有效的 Lottie 动画 JSON'
            : `文件内容不是有效的 ${ext.toUpperCase()} 图片`,
      },
      { status: 400 }
    );
  }

  let thumb: { buffer: Buffer; ext: string } | undefined;
  const thumbFile = form.get('thumb');
  if (thumbFile instanceof File && thumbFile.size > 0) {
    const ext = thumbExtOf(thumbFile.name);
    if (!ext) return NextResponse.json({ error: '缩略图仅支持 PNG / WebP / JPG / GIF' }, { status: 400 });
    thumb = { buffer: Buffer.from(await thumbFile.arrayBuffer()), ext };
  }

  const assets = await saveEmojiAssets(slug, name, { buffer: asset, ext }, thumb);
  const rawChar = form.get('char');
  const char = typeof rawChar === 'string' ? rawChar.trim().slice(0, 8) : '';

  try {
    const last = await db.emojiItem.findFirst({
      where: { libraryId: library.id },
      orderBy: { sortOrder: 'desc' },
      select: { sortOrder: true },
    });
    const item = await db.emojiItem.create({
      data: {
        libraryId: library.id,
        name,
        label,
        char,
        file: assets.file,
        thumb: assets.thumb ?? null,
        sortOrder: (last?.sortOrder ?? -1) + 1,
      },
    });
    invalidateEmojiCache();
    return NextResponse.json({ item }, { status: 201 });
  } catch {
    await deleteEmojiAssets(slug, name);
    return NextResponse.json({ error: '表情保存失败 请重试' }, { status: 500 });
  }
}
