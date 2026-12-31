// app/api/profile/route.ts — 当前登录用户资料（查看 / 更新 / 改密码）
import { NextResponse } from 'next/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { db } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { checkReservedName } from '@/lib/username';
import { invalidateUserAvatarCache, resolveUserAvatar } from '@/lib/avatar';
import { revokeAllSessions } from '@/lib/session-store';
import { clearUserLoginFailures } from '@/lib/login-guard';
import { invalidateVerificationCodes } from '@/lib/verification';
import { requireStepUp } from '@/lib/step-up';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 头像地址校验：允许站内上传路径（/uploads/logo/...）或 http(s) 图片链接 */
function isAvatarUrl(value: string): boolean {
  if (value.startsWith('/')) return !value.startsWith('//');
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const updateSchema = z.object({
  displayName: z.string().trim().min(1).max(30).optional(),
  // 用户可能没有邮箱 '' 视为不修改
  email: z.string().email('邮箱格式不正确').or(z.literal('')).optional().nullable(),
  bio: z.string().max(200).optional().nullable(),
  avatar: z
    .string()
    .trim()
    .max(500)
    .refine((value) => value === '' || isAvatarUrl(value), '头像必须是图片链接')
    .optional()
    .nullable(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(6, '新密码至少 6 位').max(72).optional(),
});

// GET 当前用户信息
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      username: true,
      displayName: true,
      email: true,
      emailVerified: true,
      phone: true,
      phoneVerified: true,
      bio: true,
      avatar: true,
      status: true,
      createdAt: true,
      lastLoginAt: true,
      siteOwner: true,
      roles: { select: { role: { select: { displayName: true } } } },
    },
  });
  if (!user || user.status !== 'ENABLED') {
    return NextResponse.json({ error: '用户不存在或已禁用' }, { status: 404 });
  }

  // 没有配置头像时回退使用已绑定第三方账号的资料头像
  const displayAvatar = await resolveUserAvatar(user.id, user.avatar);

  return NextResponse.json({
    ...user,
    siteOwner: Boolean(user.siteOwner),
    displayAvatar,
    roles: user.roles.map((ur) => ur.role.displayName),
    isSuperAdmin: hasPermission(session, '*'),
  });
}

// PATCH 更新资料 / 修改密码
export async function PATCH(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const { displayName, email, bio, avatar, currentPassword, newPassword } = parsed.data;

  // 邮箱空值视为不修改（注册用户可能没有邮箱）
  const emailInput = email === '' || email === null ? undefined : email;
  const avatarInput = avatar === '' ? null : avatar;

  const user = await db.user.findUnique({ where: { id: session.user.id } });
  if (!user || user.status !== 'ENABLED') {
    return NextResponse.json({ error: '用户不存在或已禁用' }, { status: 404 });
  }

  const data: Record<string, unknown> = {};
  if (displayName !== undefined) {
    // 显示名称变更时同样校验保留名单（站长不受限制）
    if (
      !user.siteOwner &&
      displayName.trim() !== (user.displayName ?? '').trim() &&
      (await checkReservedName(displayName))
    ) {
      return NextResponse.json({ error: '该昵称已被保留 请更换显示名称' }, { status: 400 });
    }
    data.displayName = displayName;
  }
  if (bio !== undefined) data.bio = bio;
  if (avatarInput !== undefined) data.avatar = avatarInput;

  // 改邮箱统一走 /api/profile/email（邮箱验证码 + 二次验证）不允许在资料接口直接修改
  if (
    emailInput !== undefined &&
    emailInput.trim().toLowerCase() !== (user.email || '').trim().toLowerCase()
  ) {
    return NextResponse.json({ error: '修改邮箱需要通过邮箱验证码验证' }, { status: 403 });
  }

  // 改密码：有本地密码时必须验证当前密码；无本地密码账号首次设置密码要求最近验证过身份
  if (newPassword) {
    if (user.passwordHash) {
      const valid = await bcrypt.compare(currentPassword || '', user.passwordHash);
      if (!valid) {
        return NextResponse.json({ error: '当前密码不正确' }, { status: 400 });
      }
    } else {
      const stepUp = await requireStepUp(session);
      if (stepUp) return stepUp;
    }
    data.passwordHash = await bcrypt.hash(newPassword, 10);
    data.loginFailCount = 0;
    data.lockedUntil = null;
  }

  await db.user.update({ where: { id: user.id }, data });
  if (newPassword) {
    // 密码变更后吊销其它设备会话（保留当前设备）并作废未使用的重置验证码
    await revokeAllSessions(user.id, session.user.sessionToken);
    await clearUserLoginFailures(user.id);
    if (user.email) {
      await invalidateVerificationCodes({ target: user.email, channel: 'EMAIL', purpose: 'RESET' });
    }
    if (user.phone) {
      await invalidateVerificationCodes({ target: user.phone, channel: 'PHONE', purpose: 'RESET' });
    }
  }
  invalidateUserAvatarCache(user.id);
  const savedAvatar = avatarInput !== undefined ? avatarInput : user.avatar;
  const displayAvatar = await resolveUserAvatar(user.id, savedAvatar);
  return NextResponse.json({ ok: true, avatar: savedAvatar, displayAvatar });
}
