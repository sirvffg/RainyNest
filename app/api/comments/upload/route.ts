// app/api/comments/upload/route.ts — 评论图片上传
// 允许匿名访问的前提是站点开启「允许匿名上传」；否则保持登录并具备上传资格
import { NextResponse, NextRequest } from 'next/server';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { getAttachmentStorageProvider } from '@/lib/plugin/engine';
import { normalizeImage } from '@/lib/image';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { getCommentConfig, canUploadCommentImage } from '@/lib/comment/config';
import { matchesDeclaredType, sniffImage } from '@/lib/upload/image-type';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const site = await getSiteSetting();
  const ip = resolveClientIp(req.headers, site) || 'unknown';
  if (isRateLimited(`comment-upload:${ip}`, 20, 10 * 60_000)) {
    return NextResponse.json({ error: '上传过于频繁 请稍后重试' }, { status: 429 });
  }

  const session = await auth();
  const config = await getCommentConfig();
  if (!canUploadCommentImage(config, session?.user)) {
    if (!session?.user?.id) {
      return NextResponse.json({ error: '登录后才能上传图片' }, { status: 401 });
    }
    return NextResponse.json({ error: '当前未开启评论图片上传' }, { status: 403 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: '请求必须是 multipart/form-data' }, { status: 400 });
  }
  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: '缺少 file 字段' }, { status: 400 });
  }
  const maxBytes = config.uploadMaxSize * 1024 * 1024;
  if (file.size > maxBytes) {
    return NextResponse.json({ error: `图片不能超过 ${config.uploadMaxSize}MB` }, { status: 400 });
  }

  const raw = Buffer.from(await file.arrayBuffer());
  // 只认文件真实内容：把 .exe / .html 改名成 .jpg 会在这里被拦下
  const sniffed = sniffImage(raw);
  if (!sniffed || sniffed.svg) {
    return NextResponse.json(
      { error: '文件内容不是有效图片 仅支持 JPEG / PNG / GIF / WebP / AVIF' },
      { status: 400 }
    );
  }
  if (!matchesDeclaredType(file.type, sniffed)) {
    return NextResponse.json({ error: '文件类型与内容不一致 请勿修改扩展名' }, { status: 400 });
  }
  // 扩展名与 MIME 以真实内容为准，避免伪造后缀
  const ext = sniffed.ext;
  const mimeType = sniffed.mime;

  const buffer = (await normalizeImage(raw)).buffer;

  let url = '';
  let storage = 'local';
  try {
    const provider = await getAttachmentStorageProvider();
    if (provider) {
      const result = await provider.upload({
        filename: `${path.parse(file.name || 'image').name}.${ext}`,
        mimeType,
        size: buffer.length,
        buffer,
      });
      if (result?.url) {
        url = result.url;
        storage = provider.name;
      }
    }
  } catch (err) {
    console.error('[comment-upload] attachmentStorage provider failed:', err);
  }

  if (!url) {
    const now = new Date();
    const folder = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const id = `${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const filename = `${id}.${ext}`;
    const dir = path.join(process.cwd(), 'public', 'uploads', 'comments', folder);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, filename), buffer);
    url = `/uploads/comments/${folder}/${filename}`;
  }

  try {
    await db.attachment.create({
      data: {
        name: file.name || `comment.${ext}`,
        url,
        mimeType,
        size: buffer.length,
        storage,
        uploaderId: session?.user?.id ?? null,
      },
    });
  } catch { /* 附件库写入失败不影响上传 */ }

  return NextResponse.json({ url }, { status: 201 });
}
