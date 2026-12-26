// app/api/console/users/route.ts — 用户列表 / 创建
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { requirePermission, requireSession } from '@/lib/api-auth';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { normalizePhone } from '@/lib/sms';
import { USERNAME_RE, USERNAME_RULE_HINT, checkReservedName } from '@/lib/username';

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

// 用户列表（含角色摘要）
export async function GET() {
  const check = await requirePermission('user:list');
  if (check) return check;
  const session = await requireSession();

  const [list, allRoles] = await Promise.all([
    db.user.findMany({
      select: userSelect,
      orderBy: { createdAt: 'desc' },
    }),
    db.role.findMany({ select: { id: true, name: true, displayName: true }, orderBy: { createdAt: 'asc' } }),
  ]);
  // 插件扩展点：userDetailTab（按当前用户权限过滤）
  let tabs: unknown[] = [];
  try {
    const { collectTabs } = await import('@/lib/plugin/ui');
    tabs = await collectTabs('userDetailTab', session?.user?.permissions);
  } catch { /* 插件系统未就绪 */ }

  const perms = session?.user?.permissions ?? [];
  return NextResponse.json({
    list,
    roles: allRoles,
    tabs,
    // 站长标识仅超级管理员可设置
    canAssignOwner: Boolean(session?.user?.permissions?.includes('*')),
    // 详情里的退登设备等写操作需要 user:update
    canUpdate: perms.includes('*') || perms.includes('user:update'),
  });
}

// 创建用户（密码 bcrypt 哈希，可关联角色）
const createSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, '用户名至少 3 个字符')
    .max(20, '用户名最长 20 个字符')
    .regex(USERNAME_RE, USERNAME_RULE_HINT),
  displayName: z.string().min(1, '昵称不能为空').max(100),
  email: z.string().email('邮箱格式不正确'),
  phone: z.string().max(20).optional(),
  password: z.string().min(6, '密码至少 6 位').max(100),
  roleIds: z.array(z.string()).optional(),
});

export async function POST(req: NextRequest) {
  const check = await requirePermission('user:create');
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
  const { username, displayName, email, password } = parsed.data;
  // 保留名单统一校验（用户名与显示名称共用一份）
  if (await checkReservedName(username)) {
    return NextResponse.json({ error: '该用户名已被保留 不允许使用' }, { status: 400 });
  }
  if (await checkReservedName(displayName)) {
    return NextResponse.json({ error: '该昵称已被保留 请更换显示名称' }, { status: 400 });
  }
  const roleIds = [...new Set(parsed.data.roleIds || [])];
  if (roleIds.length > 0) {
    const roles = await db.role.findMany({
      where: { id: { in: roleIds } },
      select: { name: true },
    });
    if (roles.length !== roleIds.length) {
      return NextResponse.json({ error: '包含不存在的角色' }, { status: 400 });
    }
    if (roles.some((r) => r.name === 'administrator')) {
      if (roleIds.length > 1) {
        return NextResponse.json(
          { error: '超级管理员角色不能与其他角色同时分配' },
          { status: 400 }
        );
      }
      const session = await auth();
      if (!(session?.user?.permissions || []).includes('*')) {
        return NextResponse.json({ error: '只有超级管理员可以分配超级管理员角色' }, { status: 403 });
      }
    }
  }
  // 手机号由管理员录入时视为已确认
  const rawPhone = (parsed.data.phone || '').trim();
  const phone = rawPhone ? normalizePhone(rawPhone) : null;
  if (rawPhone && !phone) {
    return NextResponse.json({ error: '手机号格式不正确' }, { status: 400 });
  }
  if (phone) {
    const taken = await db.user.findFirst({ where: { phone }, select: { id: true } });
    if (taken) return NextResponse.json({ error: '该手机号已被其他账号使用' }, { status: 409 });
  }

  const passwordHash = await bcrypt.hash(password, 10);

  try {
    const user = await db.user.create({
      data: {
        username,
        displayName,
        email,
        phone,
        phoneVerified: phone ? new Date() : null,
        passwordHash,
        roles: { create: roleIds.map((roleId) => ({ roleId })) },
      },
      select: userSelect,
    });
    return NextResponse.json(user, { status: 201 });
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === 'P2002') {
      return NextResponse.json({ error: '用户名或邮箱已存在' }, { status: 400 });
    }
    console.error('[api/console/users] create failed:', err);
    return NextResponse.json({ error: '创建用户失败' }, { status: 500 });
  }
}
