// app/api/links/sort/route.ts — 拖拽排序：按传入的 id 顺序重写 order
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';

const sortSchema = z.object({
  type: z.enum(['links', 'groups']),
  ids: z.array(z.string().min(1)).min(1).max(500),
});

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = sortSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  const { type, ids } = parsed.data;
  const permission = type === 'groups' ? 'link:group:manage' : 'link:update';
  const check = await requirePermission(permission);
  if (check) return check;

  await db.$transaction(async (tx) => {
    for (let index = 0; index < ids.length; index += 1) {
      if (type === 'groups') {
        await tx.linkGroup.update({ where: { id: ids[index] }, data: { order: index } });
      } else {
        await tx.link.update({ where: { id: ids[index] }, data: { order: index } });
      }
    }
  });

  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true, updated: ids.length });
}
