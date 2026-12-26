// app/api/console/users/[id]/route.ts — 用户更新 / 删除
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { checkReservedName, renameUser } from '@/lib/username';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import { normalizePhone } from '@/lib/sms';
import { revokeAllSessions } from '@/lib/session-store';
import { clearUserLoginFailures } from '@/lib/login-guard';
import { isPlaceholderEmail, normalizeEmail } from '@/lib/user-lookup';
import { auditRequestIp, logUserAudit } from '@/lib/user-audit';
import bcrypt from 'bcryptjs';

type Ctx = { params: Promise<{ id: string }> };

// 用户白名单字段：绝不返回 passwordHash / token / extra 等敏感字段
const userSelect = {
  id: true,
  username: true,
  displayName: true,
  email: true,
  emailVerified: true,
  phone: true,
  phoneVerified: true,
  avatar: true,
  status: true,
  siteOwner: true,
  createdAt: true,
  updatedAt: true,
  lastLoginAt: true,
  roles: {
    select: {
      userId: true,
      roleId: true,
      role: { select: { id: true, name: true, displayName: true } },
    },
  },
} as const;

const putSchema = z.object({
  // 用户名可改：格式与唯一性在 renameUser 里校验 旧名会保留到历史表
  username: z.string().min(3, '用户名至少 3 个字符').max(20, '用户名最长 20 个字符').optional(),
  displayName: z.string().min(1).max(100).optional(),
  // 注册用户可能没有邮箱 '' / null 视为不修改
  email: z.string().email('邮箱格式不正确').or(z.literal('')).optional().nullable(),
  // 手机号：空串 / null 表示解绑，填写时校验格式与占用
  phone: z.string().max(20).optional().nullable(),
  status: z.enum(['ENABLED', 'DISABLED', 'LOCKED']).optional(),
  password: z.string().min(6, '密码至少 6 位').max(100).optional().nullable(),
  roleIds: z.array(z.string()).optional(),
  // 站长标识：全站唯一，仅超级管理员可设置
  siteOwner: z.boolean().optional(),
});

export async function PUT(req: NextRequest, { params }: Ctx) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  // 改角色需要 user:assign-role；其他字段需要 user:update；重置密码需要 user:reset-password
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
  const input = parsed.data;

  const perms = session.user.permissions || [];
  const isSuper = perms.includes('*');
  const baseOk = isSuper || perms.includes('user:update');
  if (!baseOk) {
    return NextResponse.json({ error: '没有执行此操作的权限' }, { status: 403 });
  }
  if (input.password !== undefined && input.password !== null && !isSuper && !perms.includes('user:reset-password')) {
    return NextResponse.json({ error: '没有重置密码的权限' }, { status: 403 });
  }
  if (input.roleIds !== undefined && !isSuper && !perms.includes('user:assign-role')) {
    return NextResponse.json({ error: '没有分配角色的权限' }, { status: 403 });
  }
  if (input.siteOwner !== undefined && !isSuper) {
    return NextResponse.json({ error: '只有超级管理员可以设置站长' }, { status: 403 });
  }

  // 邮箱空值（'' / null）统一视为不修改 注册用户可能没有邮箱
  if (input.email === '' || input.email === null) {
    delete input.email;
  }

  const { id } = await params;
  const existing = await db.user.findUnique({
    where: { id },
    select: {
      displayName: true,
      email: true,
      status: true,
      username: true,
      phone: true,
      siteOwner: true,
      roles: { select: { role: { select: { name: true } } } },
    },
  });
  if (!existing) return NextResponse.json({ error: '用户不存在' }, { status: 404 });

  // 站长账号不可禁用 / 锁定：禁用后全站无人持有站长身份 通知与站长权限都会中断
  if (existing.siteOwner && input.status !== undefined && input.status !== 'ENABLED') {
    return NextResponse.json(
      { error: '站长账号不能被禁用 请先将站长身份转移给其他超级管理员' },
      { status: 400 }
    );
  }

  // 通知通道联动：通道开启时对应联系方式必填 关闭时选填（占位邮箱视为未绑定）
  const site = await getSiteSetting();
  const mailEnabled = isMailChannelEnabled(site);
  const smsEnabled = isSmsChannelEnabled(site);
  const existingEmail = isPlaceholderEmail(existing.email) ? '' : existing.email;
  if (mailEnabled && !(input.email ?? existingEmail ?? '').trim()) {
    return NextResponse.json({ error: '已开启邮件通知 邮箱为必填' }, { status: 400 });
  }
  const nextPhone =
    input.phone !== undefined ? (input.phone ?? '').trim() : (existing.phone ?? '').trim();
  if (smsEnabled && !nextPhone) {
    return NextResponse.json({ error: '已开启短信通知 手机号为必填' }, { status: 400 });
  }

  // 角色校验：角色必须存在；超级管理员为独占角色；非超管不能分配/收回超级管理员角色
  if (input.roleIds !== undefined) {
    const uniqueIds = [...new Set(input.roleIds)];
    const requestedRoles = await db.role.findMany({
      where: { id: { in: uniqueIds } },
      select: { name: true },
    });
    if (requestedRoles.length !== uniqueIds.length) {
      return NextResponse.json({ error: '包含不存在的角色' }, { status: 400 });
    }
    const assignsAdmin = requestedRoles.some((r) => r.name === 'administrator');
    if (assignsAdmin && uniqueIds.length > 1) {
      return NextResponse.json(
        { error: '超级管理员角色不能与其他角色同时分配' },
        { status: 400 }
      );
    }
    const existingIsAdmin = existing.roles.some((ur) => ur.role.name === 'administrator');
    if (!isSuper && (assignsAdmin || existingIsAdmin)) {
      return NextResponse.json(
        { error: '只有超级管理员可以管理超级管理员账号的角色' },
        { status: 403 }
      );
    }
    input.roleIds = uniqueIds;
  }

  // 站长设置校验：必须是超级管理员账号；联系方式只需配置后台已开启通知渠道对应的项
  if (input.siteOwner === true || (existing.siteOwner && input.siteOwner !== false)) {
    const finalEmail = (input.email ?? existingEmail ?? '').trim();
    const finalPhone = nextPhone;
    let finalRoleNames = existing.roles.map((ur) => ur.role.name);
    if (input.roleIds !== undefined) {
      const roles = await db.role.findMany({
        where: { id: { in: input.roleIds } },
        select: { name: true },
      });
      finalRoleNames = roles.map((r) => r.name);
    }
    if (!finalRoleNames.includes('administrator')) {
      return NextResponse.json({ error: '只有超级管理员账号可以被设为站长' }, { status: 400 });
    }
    if (mailEnabled && !finalEmail) {
      return NextResponse.json({ error: '已开启邮件通知 站长账号必须配置邮箱' }, { status: 400 });
    }
    if (smsEnabled && !finalPhone) {
      return NextResponse.json({ error: '已开启短信通知 站长账号必须配置手机号' }, { status: 400 });
    }
  }

  // 显示名称变更：保留名单统一校验（站长不受限制）
  const remainsOwner = input.siteOwner === true || (existing.siteOwner && input.siteOwner !== false);
  if (
    !remainsOwner &&
    input.displayName !== undefined &&
    input.displayName.trim() !== (existing.displayName ?? '').trim() &&
    (await checkReservedName(input.displayName))
  ) {
    return NextResponse.json({ error: '该昵称已被保留 请更换显示名称' }, { status: 400 });
  }

  // 用户名变更：单独的事务（写历史 + 更新），失败时不继续改其他字段
  if (input.username && input.username.trim() !== existing.username) {
    const renamed = await renameUser(id, input.username);
    if (renamed.error) return NextResponse.json({ error: renamed.error }, { status: 400 });
  }
  delete input.username;

  const data: Record<string, unknown> = {
    displayName: input.displayName ?? existing.displayName,
    email: input.email ?? existing.email,
    status: input.status ?? existing.status,
  };
  // 管理员录入 / 修改邮箱视为已验证，与手机号保持一致
  if (input.email && normalizeEmail(input.email) !== normalizeEmail(existing.email)) {
    data.emailVerified = new Date();
  }
  // 手机号由管理员录入：留空解绑，填写则视为已验证；未变化时不动验证状态
  if (input.phone !== undefined) {
    const raw = (input.phone || '').trim();
    const phone = raw ? normalizePhone(raw) : null;
    if (raw && !phone) return NextResponse.json({ error: '手机号格式不正确' }, { status: 400 });
    if (phone !== (existing.phone ?? null)) {
      if (phone) {
        const taken = await db.user.findFirst({
          where: { phone, NOT: { id } },
          select: { id: true },
        });
        if (taken) return NextResponse.json({ error: '该手机号已被其他账号使用' }, { status: 409 });
        data.phone = phone;
        data.phoneVerified = new Date();
      } else {
        data.phone = null;
        data.phoneVerified = null;
      }
    }
  }
  if (input.password) {
    data.passwordHash = await bcrypt.hash(input.password, 10);
  }

  // 审计摘要：本次实际变更了哪些字段
  const changes: string[] = [];
  if (input.username) changes.push(`用户名 → ${input.username}`);
  if (input.displayName !== undefined && input.displayName.trim() !== existing.displayName) changes.push('昵称');
  if (input.email) changes.push('邮箱');
  if (input.phone !== undefined && (input.phone ?? '').trim() !== (existing.phone ?? '')) changes.push('手机号');
  if (input.status && input.status !== existing.status) changes.push(input.status === 'ENABLED' ? '启用账号' : '禁用账号');
  if (input.password) changes.push('重置密码');
  if (input.roleIds !== undefined) changes.push('调整角色');
  if (input.siteOwner !== undefined) changes.push(input.siteOwner ? '设为站长' : '取消站长');
  const auditAction =
    input.password
      ? 'reset-password'
      : input.status && input.status !== existing.status
        ? input.status === 'ENABLED'
          ? 'enable'
          : 'disable'
        : input.siteOwner !== undefined
          ? 'site-owner'
          : input.roleIds !== undefined
            ? 'assign-role'
            : 'update';

  try {
    const user = await db.$transaction(async (tx) => {
      // 站长全站唯一：设置新站长前先取消其他人的站长标识
      if (input.siteOwner === true) {
        await tx.user.updateMany({
          where: { siteOwner: true, NOT: { id } },
          data: { siteOwner: false },
        });
      }
      if (input.siteOwner !== undefined) data.siteOwner = input.siteOwner;
      const updated = await tx.user.update({
        where: { id },
        data,
        select: userSelect,
      });
      // 角色整体替换
      if (input.roleIds !== undefined) {
        await tx.userRole.deleteMany({ where: { userId: id } });
        if (input.roleIds.length > 0) {
          await tx.userRole.createMany({ data: input.roleIds.map((roleId) => ({ userId: id, roleId })) });
        }
      }
      return updated;
    });
    // 管理员重置密码 / 禁用账号后立即吊销其全部登录会话
    if (input.password) {
      await clearUserLoginFailures(id);
    }
    if (input.password || (input.status && input.status !== 'ENABLED')) {
      await revokeAllSessions(id);
    }
    await logUserAudit({
      actorId: session.user.id ?? null,
      actorName: session.user.username ?? session.user.name ?? null,
      targetId: id,
      targetName: user.username,
      action: auditAction,
      detail: changes.length > 0 ? changes.join('、') : '保存用户资料',
      ip: auditRequestIp(req),
    });
    return NextResponse.json(user);
  } catch (err) {
    const e = err as { code?: string; meta?: { target?: string[] | string } };
    if (e.code === 'P2002') {
      const target = String(e.meta?.target ?? '');
      return NextResponse.json(
        { error: target.includes('username') ? '用户名已被占用' : '邮箱已被其他用户使用' },
        { status: 400 }
      );
    }
    console.error('[api/console/users/id] update failed:', err);
    return NextResponse.json({ error: '更新用户失败' }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('user:delete');
  if (check) return check;

  const session = await auth();
  const { id } = await params;
  if (session?.user?.id && session.user.id === id) {
    return NextResponse.json({ error: '不能删除自己的账号' }, { status: 400 });
  }

  const existing = await db.user.findUnique({
    where: { id },
    select: {
      username: true,
      siteOwner: true,
      roles: { select: { role: { select: { name: true } } } },
    },
  });
  if (!existing) return NextResponse.json({ error: '用户不存在' }, { status: 404 });

  // 站长不可删除：需先在编辑里把站长标签转移给其他超级管理员
  if (existing.siteOwner) {
    return NextResponse.json(
      { error: '该用户是站长 不能删除 请先将站长身份转移给其他超级管理员' },
      { status: 400 }
    );
  }

  // 不能删除最后一个管理员
  const isAdmin = existing.roles.some((ur) => ur.role.name === 'administrator');
  if (isAdmin) {
    const adminCount = await db.user.count({
      where: { roles: { some: { role: { name: 'administrator' } } } },
    });
    if (adminCount <= 1) {
      return NextResponse.json({ error: '不能删除最后一个管理员账号' }, { status: 400 });
    }
  }

  await db.user.delete({ where: { id } }); // sessions/posts/comments 等按 onDelete 策略处理
  await logUserAudit({
    actorId: session?.user?.id ?? null,
    actorName: session?.user?.username ?? session?.user?.name ?? null,
    targetId: id,
    targetName: existing.username,
    action: 'delete',
    detail: `删除账号 @${existing.username}`,
    ip: auditRequestIp(_req),
  });
  return NextResponse.json({ ok: true });
}
