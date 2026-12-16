// app/api/links/batch/route.ts — 友链批量操作（发布 / 隐藏 / 移动分组 / 删除）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';

const batchSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
  action: z.enum(['publish', 'hide', 'move', 'delete']),
  groupId: z.string().nullable().optional(),
});

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = batchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  const { ids, action, groupId } = parsed.data;
  // 批量操作同样在服务端逐项校验权限，不依赖前端隐藏按钮
  const check = await requirePermission(action === 'delete' ? 'link:delete' : 'link:update');
  if (check) return check;

  if (action === 'move' && groupId) {
    const group = await db.linkGroup.findUnique({ where: { id: groupId } });
    if (!group) return NextResponse.json({ error: '分组不存在' }, { status: 400 });
  }

  const result = await db.$transaction(async (tx) => {
    if (action === 'delete') {
      const { count } = await tx.link.deleteMany({ where: { id: { in: ids } } });
      return { affected: count };
    }
    if (action === 'move') {
      const { count } = await tx.link.updateMany({
        where: { id: { in: ids } },
        data: { groupId: groupId ?? null },
      });
      return { affected: count };
    }
    const { count } = await tx.link.updateMany({
      where: { id: { in: ids } },
      data: { status: action === 'publish' ? 'PUBLISHED' : 'HIDDEN' },
    });
    return { affected: count };
  });

  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true, ...result });
}
