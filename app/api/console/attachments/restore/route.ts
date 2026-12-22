// app/api/console/attachments/restore/route.ts — 附件回收站：恢复为正常附件
// 写操作：服务端校验 photo:delete（与删除同一权限，能删才能恢复）
// 支持批量（ids）：逐条恢复，文件已丢失的会跳过并在结果里说明。
import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requirePermission, requireSession } from '@/lib/api-auth';
import { restoreAttachment } from '@/lib/upload/service';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const check = await requirePermission('photo:delete');
  if (check) return check;
  const session = await requireSession();

  const body = (await req.json().catch(() => null)) as { id?: unknown; ids?: unknown } | null;
  const ids = (Array.isArray(body?.ids) ? body?.ids : [body?.id])
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
    .slice(0, 100);
  if (ids.length === 0) return NextResponse.json({ error: '缺少 id' }, { status: 400 });

  // 单条：保持原有错误语义（文件丢失返回 409）
  if (ids.length === 1) {
    const result = await restoreAttachment(ids[0], session?.user?.id);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    revalidatePath('/console/attachments');
    // 与批量返回结构对齐，前端一套逻辑处理
    return NextResponse.json({ ok: true, restored: 1, failed: 0, results: [{ id: ids[0], ok: true }] });
  }

  const results: Array<{ id: string; ok: boolean; error?: string }> = [];
  for (const id of ids) {
    const result = await restoreAttachment(id, session?.user?.id);
    results.push(result.ok ? { id, ok: true } : { id, ok: false, error: result.error });
  }

  revalidatePath('/console/attachments');
  const failed = results.filter((item) => !item.ok);
  return NextResponse.json({
    ok: failed.length === 0,
    restored: results.length - failed.length,
    failed: failed.length,
    results,
  });
}
