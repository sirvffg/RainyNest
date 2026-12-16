// app/api/links/import/route.ts — 批量导入（浏览器书签 HTML / JSON）：先预览，再提交
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { parseBookmarks } from '@/lib/link/bookmarks';
import { canonicalUrlKey, normalizeHttpUrl } from '@/lib/link/url';

const importSchema = z.object({
  html: z.string().min(1, '请粘贴书签文件内容').max(2_000_000),
  commit: z.boolean().optional(),
  createGroups: z.boolean().optional(),
  groupId: z.string().nullable().optional(),
});

export async function POST(req: NextRequest) {
  const check = await requirePermission('link:import');
  if (check) return check;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = importSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  const items = parseBookmarks(parsed.data.html).map((item) => ({
    ...item,
    url: normalizeHttpUrl(item.url) ?? item.url,
    key: canonicalUrlKey(item.url),
  }));

  const existing = await db.link.findMany({ select: { url: true } });
  const existingKeys = new Set(existing.map((row) => canonicalUrlKey(row.url)).filter(Boolean));
  const preview = items.map((item) => ({
    name: item.name,
    url: item.url,
    description: item.description,
    group: item.group,
    exists: item.key ? existingKeys.has(item.key) : false,
  }));

  if (!parsed.data.commit) {
    return NextResponse.json({
      preview,
      total: preview.length,
      imported: preview.filter((item) => !item.exists).length,
      skipped: preview.filter((item) => item.exists).length,
    });
  }

  const createGroups = parsed.data.createGroups ?? true;
  const fixedGroupId = parsed.data.groupId || null;
  const fresh = preview.filter((item) => !item.exists);
  if (fresh.length === 0) {
    return NextResponse.json({ ok: true, created: 0, skipped: preview.length });
  }

  const max = await db.link.aggregate({ _max: { order: true } });
  let nextOrder = (max._max.order ?? -1) + 1;

  const groups = await db.linkGroup.findMany();
  const groupMap = new Map(groups.map((group) => [group.name, group.id]));

  let created = 0;
  for (const item of fresh) {
    let groupId = fixedGroupId;
    const groupName = item.group?.trim();
    if (!groupId && groupName && createGroups) {
      const cached = groupMap.get(groupName);
      if (cached) {
        groupId = cached;
      } else {
        const group = await db.linkGroup.create({ data: { name: groupName, order: groupMap.size } });
        groupMap.set(groupName, group.id);
        groupId = group.id;
      }
    }
    await db.link.create({
      data: {
        name: item.name,
        url: item.url,
        description: item.description,
        groupId,
        order: nextOrder,
        status: 'PUBLISHED',
      },
    });
    nextOrder += 1;
    created += 1;
  }

  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true, created, skipped: preview.length - created });
}
