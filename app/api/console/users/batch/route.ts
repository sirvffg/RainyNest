// app/api/console/users/batch/route.ts — 用户批量操作（删除 / 启用 / 禁用）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { auditRequestIp, logUserAudit } from '@/lib/user-audit';

const schema = z.object({
  action: z.enum(['delete', 'enable', 'disable']),
  ids: z.array(z.string().min(1)).min(1, '请先选择用户').max(100, '单次最多操作 100 个用户'),
});

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }
  const { action } = parsed.data;
  const session = await auth();
  const selfId = session?.user?.id;
  // 自己不能批量删自己 / 改自己状态，静默排除
  const ids = parsed.data.ids.filter((id) => id !== selfId);
  if (ids.length === 0) {
    return NextResponse.json({ error: '不能对自己执行该操作' }, { status: 400 });
  }

  if (action === 'delete') {
    const check = await requirePermission('user:delete');
    if (check) return check;

    const users = await db.user.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        username: true,
        siteOwner: true,
        roles: { select: { role: { select: { name: true } } } },
      },
    });
    if (users.length === 0) return NextResponse.json({ error: '用户不存在' }, { status: 404 });

    // 站长不可删除：需先转移站长身份
    if (users.some((u) => u.siteOwner)) {
      return NextResponse.json(
        { error: '所选用户包含站长 不能删除 请先将站长身份转移给其他超级管理员' },
        { status: 400 }
      );
    }

    // 不能把管理员删光
    const adminIds = users
      .filter((u) => u.roles.some((r) => r.role.name === 'administrator'))
      .map((u) => u.id);
    if (adminIds.length > 0) {
      const totalAdmins = await db.user.count({
        where: { roles: { some: { role: { name: 'administrator' } } } },
      });
      if (totalAdmins - adminIds.length < 1) {
        return NextResponse.json({ error: '不能删除全部管理员账号' }, { status: 400 });
      }
    }

    const result = await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await logUserAudit({
      actorId: session?.user?.id ?? null,
      actorName: session?.user?.username ?? session?.user?.name ?? null,
      action: 'batch',
      detail: `批量删除 ${result.count} 个用户：${users.map((u) => `@${u.username}`).join(' ')}`,
      ip: auditRequestIp(req),
    });
    revalidatePath('/', 'layout');
    return NextResponse.json({ ok: true, affected: result.count });
  }

  const check = await requirePermission('user:update');
  if (check) return check;

  // 站长不可被禁用：与他人账号不同 站长禁用后全站无站长
  if (action === 'disable') {
    const ownerCount = await db.user.count({ where: { id: { in: ids }, siteOwner: true } });
    if (ownerCount > 0) {
      return NextResponse.json(
        { error: '所选用户包含站长 不能禁用 请先将站长身份转移给其他超级管理员' },
        { status: 400 }
      );
    }
  }

  // 只更新状态确实需要变的人，避免「本来就是启用」也被算进变更数
  const target = action === 'enable' ? 'ENABLED' : 'DISABLED';
  const total = await db.user.count({ where: { id: { in: ids } } });
  const result = await db.user.updateMany({
    where: { id: { in: ids }, status: { not: target } },
    data: { status: target },
  });
  if (result.count > 0) {
    const names = await db.user.findMany({
      where: { id: { in: ids } },
      select: { username: true },
    });
    await logUserAudit({
      actorId: session?.user?.id ?? null,
      actorName: session?.user?.username ?? session?.user?.name ?? null,
      action: action === 'enable' ? 'enable' : 'disable',
      detail: `批量${action === 'enable' ? '启用' : '禁用'} ${result.count} 个用户：${names.map((u) => `@${u.username}`).join(' ')}`,
      ip: auditRequestIp(req),
    });
  }
  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true, affected: result.count, skipped: total - result.count });
}
