// app/api/console/attachments/references/route.ts — 查看附件被哪些内容使用
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission, requireSession, hasPermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { findAttachmentReferences } from '@/lib/upload/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const check = await requirePermission('photo:upload');
  if (check) return check;
  const session = await requireSession();
  // 与附件库列表一致：有删除权限可查全站附件，普通作者仅能查自己上传的
  const canSeeAll = hasPermission(session, 'photo:delete');

  const id = (req.nextUrl.searchParams.get('id') || '').trim();
  if (!id) return NextResponse.json({ error: '缺少 id' }, { status: 400 });

  const attachment = await db.attachment.findFirst({
    where: { id, ...(canSeeAll ? {} : { uploaderId: session?.user?.id ?? '__none__' }) },
    select: { url: true },
  });
  if (!attachment) return NextResponse.json({ error: '附件不存在' }, { status: 404 });

  try {
    const references = await findAttachmentReferences(attachment.url);
    return NextResponse.json({ ok: true, references });
  } catch (err) {
    console.error('[api/console/attachments/references] failed:', err);
    return NextResponse.json({ error: '读取引用失败' }, { status: 500 });
  }
}
