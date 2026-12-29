// POST /api/console/site-asset — 站点 Logo / Favicon 直传（浏览器原生文件选择框）
// 不走附件库：按固定文件名写入数据根 uploads 根目录（logo.webp / favicon.webp），不产生附件记录
// 上传图片统一无损转 WebP（不压缩画质、不缩放尺寸）
// 需要 settings:update 权限（与保存站点设置一致）
import { NextResponse, type NextRequest } from 'next/server';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { requirePermission } from '@/lib/api-auth';
import { uploadsDir } from '@/lib/paths';

const MAX_BYTES = 10 * 1024 * 1024;

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
};

// 历史可能存在的落盘扩展名，上传新文件后清理同名旧文件
const CLEANUP_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif', 'ico'];

function isSupportedImage(file: File): boolean {
  if (MIME_EXT[file.type]) return true;
  // 部分系统不提供 MIME，回退按扩展名判断（ico 无法被 sharp 读取，不在支持范围）
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif'].includes(ext);
}

export async function POST(req: NextRequest) {
  const check = await requirePermission('settings:update');
  if (check) return check;

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const type = String(form.get('type') || '');
  if (type !== 'logo' && type !== 'favicon') {
    return NextResponse.json({ error: '上传类型无效' }, { status: 400 });
  }

  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: '缺少文件' }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: '图片文件不能超过 10 MB' }, { status: 413 });
  }
  if (!isSupportedImage(file)) {
    return NextResponse.json({ error: '仅支持图片格式（PNG / JPEG / WebP / GIF / AVIF / SVG）' }, { status: 400 });
  }

  // 统一无损转 WebP：lossless 不损失画质，不指定 resize 保持原始尺寸
  let webp: Buffer;
  try {
    type SharpFactory = (input: string | Buffer) => import('sharp').Sharp;
    const mod = (await import('sharp')) as unknown as { default?: SharpFactory };
    const sharp = mod.default ?? (mod as unknown as SharpFactory);
    webp = await sharp(Buffer.from(await file.arrayBuffer())).rotate().webp({ lossless: true }).toBuffer();
  } catch (err) {
    console.warn('[site-asset] 图片转 WebP 失败:', err);
    return NextResponse.json({ error: '图片转换失败 请更换图片后重试' }, { status: 400 });
  }

  const root = uploadsDir();
  await mkdir(root, { recursive: true });
  const target = path.join(root, `${type}.webp`);
  const temp = path.join(root, `.${type}.webp.${Date.now()}.tmp`);
  await writeFile(temp, webp);
  try {
    await rename(temp, target);
  } catch (err) {
    await unlink(temp).catch(() => {});
    throw err;
  }
  // 清理旧扩展名的同名站点资源，避免 logo.png / logo.webp 并存
  for (const oldExt of CLEANUP_EXTS) {
    if (oldExt === 'webp') continue;
    await unlink(path.join(root, `${type}.${oldExt}`)).catch(() => {});
  }

  // 对外统一地址（/logo.webp、/favicon.webp），带版本参数覆盖同名文件的浏览器缓存
  return NextResponse.json({ url: `/${type}.webp?v=${Date.now()}` });
}
