// app/api/console/attachments/route.ts — 附件库：分页 / 搜索 / 分类筛选 / 批量删除 / 可见性
import { NextResponse, NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import type { Prisma } from '@prisma/client';
import { requirePermission, requireSession, hasPermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import {
  deleteAttachment,
  findReferencedUrls,
  getStorageUsage,
  setAttachmentVisibility,
} from '@/lib/upload/service';

export const runtime = 'nodejs';

/** 文件大类筛选：按 MIME 前缀归类 */
const KIND_FILTERS: Record<string, Prisma.AttachmentWhereInput> = {
  image: { mimeType: { startsWith: 'image/' } },
  video: { mimeType: { startsWith: 'video/' } },
  audio: { mimeType: { startsWith: 'audio/' } },
  document: {
    OR: [
      { mimeType: { startsWith: 'application/pdf' } },
      { mimeType: { startsWith: 'text/' } },
      { mimeType: { contains: 'word' } },
      { mimeType: { contains: 'excel' } },
      { mimeType: { contains: 'spreadsheet' } },
      { mimeType: { contains: 'presentation' } },
      { mimeType: { contains: 'msword' } },
      { mimeType: { contains: 'ms-' } },
    ],
  },
  archive: {
    OR: [
      { mimeType: { contains: 'zip' } },
      { mimeType: { contains: '7z' } },
      { mimeType: { contains: 'rar' } },
    ],
  },
  other: {
    NOT: [
      { mimeType: { startsWith: 'image/' } },
      { mimeType: { startsWith: 'video/' } },
      { mimeType: { startsWith: 'audio/' } },
    ],
  },
};

export async function GET(req: NextRequest) {
  // 上传者都可进入附件库，但默认只看自己上传的
  const check = await requirePermission('photo:upload');
  if (check) return check;
  const session = await requireSession();
  // 管理员 / 有删除权限的角色（编辑器）可查看全站附件，普通作者仅自己的
  const canSeeAll = hasPermission(session, 'photo:delete');
  const permissions = session?.user?.permissions;

  const { searchParams } = new URL(req.url);
  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  const size = Math.min(60, Math.max(1, Number(searchParams.get('size')) || 24));
  const q = (searchParams.get('q') || '').trim();
  // 视图：默认只列正常附件，trashed=回收站
  const status = searchParams.get('status') === 'trashed' ? 'trashed' : 'active';
  // 分类筛选：image / video / audio / document / archive / other
  const kind = (searchParams.get('kind') || '').trim();
  // 存储后端筛选：local 或插件提供者名称
  const storage = (searchParams.get('storage') || '').trim();
  const scene = (searchParams.get('scene') || '').trim();

  const where: Prisma.AttachmentWhereInput = {
    status,
    ...(canSeeAll ? {} : { uploaderId: session?.user?.id ?? '__none__' }),
    ...(kind && KIND_FILTERS[kind] ? KIND_FILTERS[kind] : {}),
    ...(storage ? { storage } : {}),
    ...(scene === 'comment' || scene === 'attachment' ? { scene } : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q } },
            { url: { contains: q } },
            { mimeType: { contains: q } },
          ],
        }
      : {}),
  };

  try {
    const [list, total, activeCount, trashedCount, usage, storages] = await Promise.all([
      db.attachment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * size,
        take: size,
        include: { uploader: { select: { displayName: true, username: true } } },
      }),
      db.attachment.count({ where }),
      // 两个视图的计数都按当前筛选条件统计，便于前端显示回收站角标
      db.attachment.count({ where: { ...where, status: 'active' } }),
      db.attachment.count({ where: { ...where, status: 'trashed' } }),
      getStorageUsage(),
      db.attachment.groupBy({ by: ['storage'], _count: { _all: true } }),
    ]);

    // 「使用中」标记：整页只发一轮批量引用检查，避免逐条查询
    let inUse: string[] = [];
    try {
      const referenced = await findReferencedUrls(list.map((item) => item.url));
      inUse = [...referenced];
    } catch (err) {
      console.error('[api/console/attachments] 引用检查失败:', err);
    }

    // 插件扩展点：附件选择器 Tab / 行操作（按当前用户权限过滤）
    let tabs: unknown[] = [];
    let operations: unknown[] = [];
    try {
      const { collectTabs, collectListOperations } = await import('@/lib/plugin/ui');
      [tabs, operations] = await Promise.all([
        collectTabs('attachmentSelectorTab', permissions),
        collectListOperations('attachmentListItemOperation', permissions),
      ]);
    } catch { /* 插件系统未就绪 */ }

    return NextResponse.json({
      list,
      total,
      page,
      size,
      pages: Math.ceil(total / size),
      tabs,
      operations,
      status,
      inUse,
      counts: { active: activeCount, trashed: trashedCount },
      storageUsage: usage,
      storages: storages.map((row) => ({ storage: row.storage, count: row._count._all })),
    });
  } catch (err) {
    console.error('[api/console/attachments] failed:', err);
    return NextResponse.json({ error: '读取附件库失败' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const check = await requirePermission('photo:delete');
  if (check) return check;
  const session = await requireSession();

  const { searchParams } = new URL(req.url);
  // 支持单条 id 与批量 ids（逗号分隔，最多 100 条）
  const idsParam = searchParams.get('ids');
  const single = searchParams.get('id');
  const ids = (idsParam ? idsParam.split(',') : single ? [single] : [])
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, 100);
  if (ids.length === 0) return NextResponse.json({ error: '缺少 id' }, { status: 400 });

  // force=1：确认强制删除仍被内容引用的附件
  const force = searchParams.get('force') === '1';
  // permanent=1|true：跳过回收站直接物理删除（回收站里「永久删除」用）
  const permanentParam = searchParams.get('permanent');
  const permanent = permanentParam === '1' || permanentParam === 'true';

  // 批量删除：逐条处理，仍被引用的返回引用清单由前端二次确认
  const results: Array<{ id: string; ok: boolean; error?: string; trashed?: boolean }> = [];
  let references: unknown[] = [];
  let pending = false;
  for (const id of ids) {
    const result = await deleteAttachment(id, { force, permanent, actorId: session?.user?.id });
    if (result.ok) {
      results.push({ id, ok: true, trashed: result.trashed });
      continue;
    }
    if (result.status === 409 && !force && references.length === 0) {
      references = result.references ?? [];
    }
    pending = pending || Boolean(result.pending);
    results.push({ id, ok: false, error: result.error });
    // 单条删除沿用原来的错误语义，前端逻辑不变
    if (ids.length === 1) {
      return NextResponse.json(
        { error: result.error, references: result.references ?? [], pending: result.pending ?? false },
        { status: result.status }
      );
    }
  }

  revalidatePath('/console/attachments');
  const failed = results.filter((item) => !item.ok);
  return NextResponse.json({
    ok: failed.length === 0,
    trashed: results.some((item) => item.trashed),
    results,
    deleted: results.length - failed.length,
    failed: failed.length,
    references,
    pending,
  });
}

/** 修改附件可见性：public 直读 / private 需签名地址 */
export async function PATCH(req: NextRequest) {
  const check = await requirePermission('photo:delete');
  if (check) return check;
  const session = await requireSession();

  let body: { id?: string; visibility?: string };
  try {
    body = (await req.json()) as { id?: string; visibility?: string };
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  if (!body.id) return NextResponse.json({ error: '缺少 id' }, { status: 400 });
  const visibility = body.visibility === 'private' ? 'private' : 'public';
  const result = await setAttachmentVisibility(body.id, visibility, session?.user?.id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  revalidatePath('/console/attachments');
  return NextResponse.json({ ok: true, visibility });
}
