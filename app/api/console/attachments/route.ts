// app/api/console/attachments/route.ts — 附件库：分页 / 搜索 / 分类筛选 / 批量删除 / 可见性
import { NextResponse, NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import type { Prisma } from '@prisma/client';
import { requirePermission, requireSession, hasPermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { getBuiltinDriver } from '@/lib/upload/providers';
import {
  backfillImageDimensions,
  deleteAttachment,
  findReferencedUrls,
  getStorageUsage,
  setAttachmentCleanupExempt,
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
  // 存储后端筛选：local 或插件提供者名称（兼容旧参数，按提供者过滤）
  const storage = (searchParams.get('storage') || '').trim();
  // 存储库筛选：策略 ID；none 表示未关联存储库的历史附件
  const policy = (searchParams.get('policy') || '').trim();
  const scene = (searchParams.get('scene') || '').trim();
  // 使用中筛选：used 仅被引用 | unused 仅未被引用（按当页做引用检查，total 为近似值）
  const usageFilter = (searchParams.get('usage') || '').trim();

  // 系统保留的本地库（provider=local 且 name=local）：根目录下按场景分目录存放，
  // 早期没有 policyId 的本地附件物理上也在这个库里，统一归到它名下
  let systemLocalPolicyId: string | null = null;
  try {
    const systemLocal = await db.storagePolicy.findFirst({
      where: { provider: 'local', name: 'local' },
      select: { id: true },
    });
    systemLocalPolicyId = systemLocal?.id ?? null;
  } catch {
    /* 读取失败时按未关联处理 */
  }

  // 多个条件都带 OR 时必须用 AND 组合，否则后写的 OR 会覆盖前面的筛选
  const andFilters: Prisma.AttachmentWhereInput[] = [];
  if (kind && KIND_FILTERS[kind]) andFilters.push(KIND_FILTERS[kind]);
  if (policy) {
    andFilters.push(
      policy === 'none'
        ? { policyId: null }
        : policy === systemLocalPolicyId
          ? // 系统本地库：同时包含策略已关联与历史未关联的本地附件
            { OR: [{ policyId: policy }, { policyId: null, storage: 'local' }] }
          : { policyId: policy }
    );
  }
  if (q) {
    andFilters.push({
      OR: [
        { name: { contains: q } },
        { url: { contains: q } },
        { mimeType: { contains: q } },
      ],
    });
  }

  const where: Prisma.AttachmentWhereInput = {
    status,
    ...(canSeeAll ? {} : { uploaderId: session?.user?.id ?? '__none__' }),
    ...(storage ? { storage } : {}),
    ...(scene === 'comment' || scene === 'attachment' ? { scene } : {}),
    ...(andFilters.length > 0 ? { AND: andFilters } : {}),
  };

  try {
    // 使用中筛选需要在拿到的候选里再做引用判断，所以多取一些候选（最多 180 条）
    const filterByUsage = usageFilter === 'used' || usageFilter === 'unused';
    const [rows, total, activeCount, trashedCount, storageUsage, storageGroups, policyRows] = await Promise.all([
      db.attachment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * size,
        take: filterByUsage ? size * 3 : size,
        include: {
          uploader: { select: { displayName: true, username: true } },
          policy: { select: { displayName: true } },
        },
      }),
      db.attachment.count({ where }),
      // 两个视图的计数都按当前筛选条件统计，便于前端显示回收站角标
      db.attachment.count({ where: { ...where, status: 'active' } }),
      db.attachment.count({ where: { ...where, status: 'trashed' } }),
      getStorageUsage(),
      // 按存储库聚合：同一个本地后端下的多个库要分开列出；只统计当前视图状态与可见范围
      db.attachment.groupBy({
        by: ['policyId', 'storage'],
        where: {
          status,
          ...(canSeeAll ? {} : { uploaderId: session?.user?.id ?? '__none__' }),
        },
        _count: { _all: true },
      }),
      db.storagePolicy.findMany({ select: { id: true, displayName: true } }),
    ]);

    // 补齐历史图片宽高：老记录没有尺寸时按磁盘文件补算并写回
    try {
      await backfillImageDimensions(rows);
    } catch (err) {
      console.error('[api/console/attachments] 宽高补齐失败:', err);
    }

    // 「使用中」标记：整页只发一轮批量引用检查，避免逐条查询
    let inUse: string[] = [];
    try {
      const referenced = await findReferencedUrls(rows.map((item) => item.url));
      inUse = [...referenced];
    } catch (err) {
      console.error('[api/console/attachments] 引用检查失败:', err);
    }

    const inUseSet = new Set(inUse);
    const list =
      usageFilter === 'used'
        ? rows.filter((item) => inUseSet.has(item.url)).slice(0, size)
        : usageFilter === 'unused'
          ? rows.filter((item) => !inUseSet.has(item.url)).slice(0, size)
          : rows;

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

    const policyNames = new Map(policyRows.map((row) => [row.id, row.displayName]));
    // 同一个存储库合并计数：未关联策略的本地附件归到系统保留的本地库
    const merged = new Map<
      string,
      { policyId: string; storage: string; displayName: string; count: number }
    >();
    for (const row of storageGroups) {
      const policyId = row.policyId ?? (row.storage === 'local' ? systemLocalPolicyId ?? '' : '');
      const key = policyId || `unlinked:${row.storage}`;
      const providerLabel = getBuiltinDriver(row.storage)?.label ?? row.storage;
      const displayName =
        (policyId ? policyNames.get(policyId) : undefined) ?? `${providerLabel}（未关联存储库）`;
      const exist = merged.get(key);
      if (exist) {
        exist.count += row._count._all;
      } else {
        merged.set(key, { policyId, storage: row.storage, displayName, count: row._count._all });
      }
    }
    const storages = [...merged.values()].sort((a, b) => b.count - a.count);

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
      usage: usageFilter,
      // 使用中筛选下 total 是近似值（按当页候选估算）
      totalApproximate: filterByUsage,
      counts: { active: activeCount, trashed: trashedCount },
      storageUsage,
      storages,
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

/**
 * 修改附件可见性：public 直读 / private 需签名地址。
 * 支持批量（ids）与强制（force）：仍被内容引用的附件默认拒绝设为私密，避免正文图片裂掉。
 */
export async function PATCH(req: NextRequest) {
  const check = await requirePermission('photo:delete');
  if (check) return check;
  const session = await requireSession();

  let body: {
    id?: string;
    ids?: string[];
    visibility?: string;
    force?: boolean;
    cleanupExempt?: boolean;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const ids = (body.ids && body.ids.length > 0 ? body.ids : body.id ? [body.id] : [])
    .filter(Boolean)
    .slice(0, 100);
  if (ids.length === 0) return NextResponse.json({ error: '缺少 id' }, { status: 400 });

  // 豁免自动清理：只改标记，不动可见性；豁免后不会被孤儿清理与回收站过期清理处理
  if (typeof body.cleanupExempt === 'boolean') {
    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const id of ids) {
      const result = await setAttachmentCleanupExempt(id, body.cleanupExempt, session?.user?.id);
      results.push(result.ok ? { id, ok: true } : { id, ok: false, error: result.error });
    }
    if (ids.length === 1 && !results[0].ok) {
      return NextResponse.json({ error: results[0].error }, { status: 400 });
    }
    revalidatePath('/console/attachments');
    const failed = results.filter((item) => !item.ok);
    return NextResponse.json({
      ok: failed.length === 0,
      cleanupExempt: body.cleanupExempt,
      updated: results.length - failed.length,
      skipped: failed.length,
      results,
    });
  }

  const visibility = body.visibility === 'private' ? 'private' : 'public';
  const force = body.force === true;

  // 单条：沿用原有错误语义（引用冲突直接 409 + 引用清单）
  if (ids.length === 1) {
    const result = await setAttachmentVisibility(ids[0], visibility, session?.user?.id, { force });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, references: result.references ?? [] },
        { status: result.status }
      );
    }
    revalidatePath('/console/attachments');
    return NextResponse.json({ ok: true, visibility });
  }

  // 批量：逐条处理，被引用的（且未强制）跳过并在结果里说明原因
  const results: Array<{ id: string; ok: boolean; error?: string }> = [];
  for (const id of ids) {
    const result = await setAttachmentVisibility(id, visibility, session?.user?.id, { force });
    results.push(result.ok ? { id, ok: true } : { id, ok: false, error: result.error });
  }
  revalidatePath('/console/attachments');
  const failed = results.filter((item) => !item.ok);
  return NextResponse.json({
    ok: failed.length === 0,
    visibility,
    updated: results.length - failed.length,
    skipped: failed.length,
    results,
  });
}
