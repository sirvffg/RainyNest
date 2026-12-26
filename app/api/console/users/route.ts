// app/api/console/users/route.ts — 用户列表 / 创建
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { requirePermission, requireSession } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { normalizePhone } from '@/lib/sms';
import { USERNAME_RE, USERNAME_RULE_HINT, checkReservedName } from '@/lib/username';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import {
  isEmailTaken,
  isPlaceholderEmail,
  normalizeEmail,
  placeholderEmail,
} from '@/lib/user-lookup';
import { auditRequestIp, logUserAudit } from '@/lib/user-audit';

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

  const [list, allRoles, site] = await Promise.all([
    db.user.findMany({
      select: userSelect,
      orderBy: { createdAt: 'desc' },
    }),
    db.role.findMany({ select: { id: true, name: true, displayName: true }, orderBy: { createdAt: 'asc' } }),
    getSiteSetting(),
  ]);
  // 插件扩展点：userDetailTab（按当前用户权限过滤）
  let tabs: unknown[] = [];
  try {
    const { collectTabs } = await import('@/lib/plugin/ui');
    tabs = await collectTabs('userDetailTab', session?.user?.permissions);
  } catch { /* 插件系统未就绪 */ }

  const perms = session?.user?.permissions ?? [];
  const mailEnabled = isMailChannelEnabled(site);
  const smsEnabled = isSmsChannelEnabled(site);
  return NextResponse.json({
    // 占位邮箱一律视为未绑定邮箱
    list: list.map((user) => ({
      ...user,
      email: isPlaceholderEmail(user.email) ? null : user.email,
    })),
    roles: allRoles,
    tabs,
    // 通知通道状态：前端据此决定邮箱 / 手机号是否必填
    channels: { mail: mailEnabled, sms: smsEnabled },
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
  // 邮箱 / 手机号是否必填由后台通知通道决定 这里只校验格式
  email: z.string().trim().email('邮箱格式不正确').or(z.literal('')).optional(),
  phone: z.string().max(20).optional(),
  password: z.string().min(6, '密码至少 6 位').max(100),
  roleIds: z.array(z.string()).optional(),
});

export async function POST(req: NextRequest) {
  const check = await requirePermission('user:create');
  if (check) return check;
  const session = await requireSession();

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
  const { username, displayName, password } = parsed.data;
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
  // 通知通道联动：启用邮件必须填邮箱 启用短信必须填手机号 通道关闭时对应项选填
  const site = await getSiteSetting();
  const mailEnabled = isMailChannelEnabled(site);
  const smsEnabled = isSmsChannelEnabled(site);
  const emailInput = normalizeEmail(parsed.data.email);
  if (mailEnabled && !emailInput) {
    return NextResponse.json({ error: '已开启邮件通知 邮箱为必填' }, { status: 400 });
  }
  if (smsEnabled && !phone) {
    return NextResponse.json({ error: '已开启短信通知 手机号为必填' }, { status: 400 });
  }
  // 邮箱列非空且唯一：未填时用占位地址 展示层会当作未绑定
  let email = emailInput;
  if (!email) {
    email = placeholderEmail(username);
    if (await isEmailTaken(email)) {
      email = placeholderEmail(`${username}.${Date.now().toString(36)}`);
    }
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
        // 管理员录入的邮箱视为已验证（占位邮箱除外）
        emailVerified: emailInput ? new Date() : null,
        phone,
        phoneVerified: phone ? new Date() : null,
        passwordHash,
        roles: { create: roleIds.map((roleId) => ({ roleId })) },
      },
      select: userSelect,
    });
    await logUserAudit({
      actorId: session?.user?.id ?? null,
      actorName: session?.user?.username ?? session?.user?.name ?? null,
      targetId: user.id,
      targetName: user.username,
      action: 'create',
      detail: `新建账号 @${user.username}`,
      ip: auditRequestIp(req),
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
