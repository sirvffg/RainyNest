// app/api/console/attachments/sign/route.ts — 签发私有附件的临时访问地址
// 私有附件（visibility=private）直接访问会被中间件拒绝，必须用这里签发的地址。
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { signUploadUrl } from '@/lib/upload/sign';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  // 上传者即可签发自己用过的地址；附件记录必须存在
  const check = await requirePermission('photo:upload');
  if (check) return check;

  const url = (req.nextUrl.searchParams.get('url') || '').trim();
  if (!url) return NextResponse.json({ error: '缺少 url' }, { status: 400 });

  const attachment = await db.attachment.findFirst({
    where: { url },
    select: { id: true, visibility: true, status: true },
  });
  if (!attachment) return NextResponse.json({ error: '附件不存在' }, { status: 404 });
  if (attachment.status === 'trashed') {
    return NextResponse.json({ error: '附件在回收站中 请先恢复' }, { status: 400 });
  }

  // 有效期：默认 1 小时，最多 24 小时
  const ttl = Math.min(24 * 3600, Math.max(60, Number(req.nextUrl.searchParams.get('ttl')) || 3600));
  const signed = await signUploadUrl(url, ttl);
  return NextResponse.json({ ok: true, url: signed, expiresIn: ttl });
}
