// app/api/links/groups/[id]/route.ts — 友链分组更新 / 删除
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';

type Ctx = { params: Promise<{ id: string }> };

const putSchema = z.object({
  name: z.string().min(1).max(50).optional(),
  description: z.string().max(200).optional().nullable(),
  order: z.number().int().optional(),
});

export async function PUT(req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('link:group:manage');
  if (check) return check;

  const { id } = await params;
  const existing = await db.linkGroup.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '分组不存在' }, { status: 404 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = putSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  const name = parsed.data.name?.trim();
  if (name && name !== existing.name) {
    const duplicated = await db.linkGroup.findUnique({ where: { name } });
    if (duplicated) return NextResponse.json({ error: '同名分组已存在' }, { status: 409 });
  }

  const group = await db.linkGroup.update({
    where: { id },
    data: {
      name: name ?? existing.name,
      description:
        parsed.data.description === undefined
          ? existing.description
          : parsed.data.description?.trim() || null,
      order: parsed.data.order ?? existing.order,
    },
  });
  revalidatePath('/', 'layout');
  return NextResponse.json(group);
}

// 删除分组：默认把组内友链转为未分组；deleteLinks=1 时连带删除组内友链
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('link:group:manage');
  if (check) return check;
  const deleteLinks = req.nextUrl.searchParams.get('deleteLinks') === '1';

  const { id } = await params;
  const existing = await db.linkGroup.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '分组不存在' }, { status: 404 });

  if (deleteLinks) {
    const deleteCheck = await requirePermission('link:delete');
    if (deleteCheck) return deleteCheck;
  }

  const deleted = await db.$transaction(async (tx) => {
    const links = await tx.link.count({ where: { groupId: id } });
    if (deleteLinks) {
      await tx.link.deleteMany({ where: { groupId: id } });
    } else {
      await tx.link.updateMany({ where: { groupId: id }, data: { groupId: null } });
    }
    await tx.linkGroup.delete({ where: { id } });
    return links;
  });

  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true, movedLinks: deleteLinks ? 0 : deleted, deletedLinks: deleteLinks ? deleted : 0 });
}
