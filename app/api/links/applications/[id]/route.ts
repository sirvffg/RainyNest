// app/api/links/applications/[id]/route.ts — 友链申请审核 / 删除
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { approveLinkApplication, rejectLinkApplication } from '@/lib/link/application';

type Ctx = { params: Promise<{ id: string }> };

const reviewSchema = z.object({
  action: z.enum(['approve', 'reject']),
  groupId: z.string().nullable().optional(),
  name: z.string().max(100).optional(),
  url: z.string().max(2048).optional(),
  // 审核时补填 / 修正友链页面（写入反链检测页）
  backlinkUrl: z.string().max(2048).optional(),
  note: z.string().max(300).optional(),
});

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('link:application:review');
  if (check) return check;

  const { id } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = reviewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  if (parsed.data.action === 'approve') {
    const result = await approveLinkApplication(id, {
      groupId: parsed.data.groupId ?? null,
      name: parsed.data.name,
      url: parsed.data.url,
      backlinkUrl: parsed.data.backlinkUrl,
    });
    if (!result.ok) return NextResponse.json({ error: result.message }, { status: result.code });
    revalidatePath('/', 'layout');
    return NextResponse.json({ ok: true, linkId: result.linkId });
  }

  const result = await rejectLinkApplication(id, parsed.data.note);
  if (!result.ok) return NextResponse.json({ error: result.message }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('link:application:review');
  if (check) return check;

  const { id } = await params;
  const existing = await db.linkApplication.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '申请不存在' }, { status: 404 });

  await db.linkApplication.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
