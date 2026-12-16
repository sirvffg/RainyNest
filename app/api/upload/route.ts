// app/api/upload/route.ts — 附件上传（插件 attachmentStorage 优先，默认落 public/uploads/{yyyyMM}/）
import { NextResponse, NextRequest } from 'next/server';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { getAttachmentStorageProvider } from '@/lib/plugin/engine';
import { normalizeImage } from '@/lib/image';
import { matchesDeclaredType, sniffImage } from '@/lib/upload/image-type';

export const runtime = 'nodejs';

const ALLOWED_TYPES: Record<string, string> = {
  // 图片
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  // 音频
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
  // 视频
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/ogg': 'ogv',
  'video/quicktime': 'mov',
  // 文档
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'text/markdown': 'md',
  // 压缩包
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/x-7z-compressed': '7z',
  'application/x-rar-compressed': 'rar',
  'application/vnd.rar': 'rar',
};

// 浏览器有时不给 MIME（如 docx / md），按扩展名兜底
const EXT_FALLBACK = new Set([
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'svg',
  'mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac',
  'mp4', 'webm', 'ogv', 'mov',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md',
  'zip', '7z', 'rar',
]);

const MAX_SIZE = 50 * 1024 * 1024; // 50MB

// 按扩展名兜底时，这些后缀仍需做图片内容嗅探
const IMAGE_FILE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg']);

function resolveExt(file: File): string | null {
  const mapped = ALLOWED_TYPES[file.type];
  if (mapped) return mapped;
  if (!file.type || file.type === 'application/octet-stream') {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (EXT_FALLBACK.has(ext)) return ext;
  }
  return null;
}

export async function POST(req: NextRequest) {
  const check = await requirePermission('photo:upload');
  if (check) return check;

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
  if (file.size > MAX_SIZE) {
    return NextResponse.json({ error: '文件超过 50MB 上限' }, { status: 400 });
  }
  let ext = resolveExt(file);
  if (!ext) {
    return NextResponse.json(
      { error: '不支持的文件类型，仅限图片 / 音频 / 视频 / 文档 / 压缩包' },
      { status: 400 }
    );
  }

  const rawBuffer = Buffer.from(await file.arrayBuffer());
  let mimeType = file.type;
  const isImageUpload = file.type.startsWith('image/') || IMAGE_FILE_EXTS.has(ext);
  if (isImageUpload) {
    // 图片一律按真实字节判断类型，伪装后缀 / 夹带脚本的文件直接拒绝
    const sniffed = sniffImage(rawBuffer);
    if (!sniffed) {
      return NextResponse.json(
        { error: '图片内容不合法 仅支持 JPEG / PNG / GIF / WebP / AVIF / SVG' },
        { status: 400 }
      );
    }
    if (!matchesDeclaredType(file.type, sniffed)) {
      return NextResponse.json({ error: '文件类型与内容不一致 请勿修改扩展名' }, { status: 400 });
    }
    ext = sniffed.ext;
    mimeType = sniffed.mime;
  }
  // 图片按 EXIF 方向校正（sharp 不可用时原样返回）；其它附件原样存储
  const buffer = isImageUpload ? (await normalizeImage(rawBuffer)).buffer : rawBuffer;
  const session = await auth();

  // ⭐ 插件附件存储优先（七牛 / OSS / S3 等）
  let url = '';
  let storage = 'local';
  try {
    const provider = await getAttachmentStorageProvider();
    if (provider) {
      const result = await provider.upload({
        filename: file.name,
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
    console.error('[upload] attachmentStorage provider failed:', err);
  }

  // 默认本地存储
  if (!url) {
    const now = new Date();
    const folder = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const id = `${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const filename = `${id}.${ext}`;
    const dir = path.join(process.cwd(), 'public', 'uploads', folder);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, filename), buffer);
    url = `/uploads/${folder}/${filename}`;
  }

  // 附件库记录（失败不影响上传结果）
  try {
    await db.attachment.create({
      data: {
        name: file.name || `upload.${ext}`,
        url,
        mimeType,
        size: buffer.length,
        storage,
        uploaderId: session?.user?.id ?? null,
      },
    });
  } catch { /* 数据库未就绪 */ }

  // 附件库页面缓存失效
  revalidatePath('/console/attachments');

  return NextResponse.json({ url, storage }, { status: 201 });
}
