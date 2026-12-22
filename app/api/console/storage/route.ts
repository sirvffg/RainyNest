// app/api/console/storage/route.ts — 存储对账与迁移（运维接口）
// GET  读取对账结果（settings:view）
// POST 迁移本地附件到插件后端（settings:update），默认 dryRun 只列候选
//      action=rebuild-references 时重建附件引用索引（内容量大或恢复备份后使用）
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/api-auth';
import { auditStorage, migrateLocalAttachments } from '@/lib/upload/audit';
import { rebuildReferenceIndex } from '@/lib/upload/url-index';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const check = await requirePermission('settings:view');
  if (check) return check;
  const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get('limit')) || 50));
  try {
    return NextResponse.json(await auditStorage(limit));
  } catch (err) {
    console.error('[api/console/storage] 对账失败:', err);
    return NextResponse.json({ error: '存储对账失败' }, { status: 500 });
  }
}

const migrateSchema = z.object({
  action: z.enum(['migrate', 'rebuild-references']).optional(),
  provider: z.string().min(1).max(100).optional(),
  dryRun: z.boolean().optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export async function POST(req: NextRequest) {
  const check = await requirePermission('settings:update');
  if (check) return check;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = migrateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  // 重建附件引用索引：扫描文章 / 页面 / 说说 / 评论，重写 ContentUrl 并置为就绪
  if (parsed.data.action === 'rebuild-references') {
    try {
      const result = await rebuildReferenceIndex();
      return NextResponse.json({ ok: true, ...result });
    } catch (err) {
      console.error('[api/console/storage] 重建引用索引失败:', err);
      return NextResponse.json({ error: '重建引用索引失败' }, { status: 500 });
    }
  }

  if (!parsed.data.provider) {
    return NextResponse.json({ error: 'provider 必填' }, { status: 400 });
  }
  try {
    const result = await migrateLocalAttachments({
      provider: parsed.data.provider,
      dryRun: parsed.data.dryRun,
      limit: parsed.data.limit,
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '迁移失败' },
      { status: 400 }
    );
  }
}
