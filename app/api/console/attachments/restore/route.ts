// app/api/console/attachments/restore/route.ts — 附件回收站：恢复为正常附件
// 写操作：服务端校验 photo:delete（与删除同一权限，能删才能恢复）
import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/api-auth';
import { restoreAttachment } from '@/lib/upload/service';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const check = await requirePermission('photo:delete');
  if (check) return check;

  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  if (!id) return NextResponse.json({ error: '缺少 id' }, { status: 400 });

  const result = await restoreAttachment(id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  revalidatePath('/console/attachments');
  return NextResponse.json({ ok: true });
}
