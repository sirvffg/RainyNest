// app/api/links/[id]/owner/route.ts — 友链归属账号：绑定已有用户 / 用联系方式邮箱新建用户并发信
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { db } from '@/lib/prisma';
import { requirePermission } from '@/lib/api-auth';
import { grantLinkOwnerRole, revokeLinkOwnerRoleIfUnused } from '@/lib/link/owner-role';
import { createLinkOwnerAccount } from '@/lib/link/application';
import { normalizeEmail, resolveUserIdByEmail } from '@/lib/user-lookup';

type Ctx = { params: Promise<{ id: string }> };

const postSchema = z.object({
  action: z.enum(['bind', 'create']),
  /** action=bind 时的目标用户 */
  userId: z.string().optional(),
});

export async function POST(req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('link:update');
  if (check) return check;

  const { id } = await params;
  const link = await db.link.findUnique({
    where: { id },
    select: { id: true, name: true, contact: true, ownerUserId: true },
  });
  if (!link) return NextResponse.json({ error: '友链不存在' }, { status: 404 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  let ownerId: string | null = null;

  if (parsed.data.action === 'bind') {
    if (!parsed.data.userId) return NextResponse.json({ error: '请选择要绑定的用户' }, { status: 400 });
    const user = await db.user.findUnique({
      where: { id: parsed.data.userId },
      select: { id: true, username: true },
    });
    if (!user) return NextResponse.json({ error: '用户不存在' }, { status: 404 });
    ownerId = user.id;
  } else {
    // 新建：联系方式必须是一个邮箱，且不能已被占用（已存在时提示改为绑定）
    const email = normalizeEmail(link.contact ?? '');
    if (!email) {
      return NextResponse.json({ error: '联系方式不是邮箱 请先在编辑里填写邮箱再新建用户' }, { status: 400 });
    }
    const existingId = await resolveUserIdByEmail(email);
    if (existingId) {
      return NextResponse.json(
        { error: '该邮箱已有账号 请改用「绑定已有用户」', existingUserId: existingId },
        { status: 409 }
      );
    }
    ownerId = await createLinkOwnerAccount({ email, displayName: link.name, emailVerified: true });
    if (!ownerId) return NextResponse.json({ error: '创建用户失败' }, { status: 500 });
  }

  await db.link.update({ where: { id }, data: { ownerUserId: ownerId } });
  await grantLinkOwnerRole(ownerId);
  // 换绑：原账号名下已没有其它友链时收回「友链管理」角色
  if (link.ownerUserId && link.ownerUserId !== ownerId) {
    await revokeLinkOwnerRoleIfUnused(link.ownerUserId);
  }

  const owner = await db.user.findUnique({ where: { id: ownerId }, select: { id: true, username: true } });
  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true, owner });
}
