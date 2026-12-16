// app/api/links/groups/route.ts — 友链分组列表 / 创建
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requireSession, requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';

export async function GET() {
  const session = await requireSession();
  const groups = await db.linkGroup.findMany({
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    include: {
      _count: { select: { links: session ? true : { where: { status: 'PUBLISHED' } } } },
    },
  });
  return NextResponse.json({ list: groups });
}

const createSchema = z.object({
  name: z.string().min(1, '分组名称不能为空').max(50),
  description: z.string().max(200).optional().nullable(),
  order: z.number().int().optional(),
});

export async function POST(req: NextRequest) {
  const check = await requirePermission('link:group:manage');
  if (check) return check;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  const name = parsed.data.name.trim();
  const duplicated = await db.linkGroup.findUnique({ where: { name } });
  if (duplicated) return NextResponse.json({ error: '同名分组已存在' }, { status: 409 });

  let order = parsed.data.order;
  if (order === undefined) {
    const max = await db.linkGroup.aggregate({ _max: { order: true } });
    order = (max._max.order ?? -1) + 1;
  }

  const group = await db.linkGroup.create({
    data: { name, description: parsed.data.description?.trim() || null, order },
  });
  revalidatePath('/', 'layout');
  return NextResponse.json(group, { status: 201 });
}
