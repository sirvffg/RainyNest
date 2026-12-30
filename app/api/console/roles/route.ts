// app/api/console/roles/route.ts — 角色列表 / 创建
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/prisma';
import { requirePermission } from '@/lib/api-auth';
import { getPluginPermissionMap } from '@/lib/plugin/manifest';
import { ensureLinkOwnerRole } from '@/lib/link/owner-role';
import { ensureCorePermissions } from '@/lib/permission/bootstrap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 角色列表 + 全部权限 + 插件注册的角色模板（前端按 group 分组展示）
export async function GET() {
  const check = await requirePermission('role:list');
  if (check) return check;

  // 内置「友链管理」角色按需创建，保证角色页能直接分配
  await ensureLinkOwnerRole().catch(() => undefined);
  // 补齐代码已校验但老库缺注册的权限点，并按内置矩阵授予对应角色
  await ensureCorePermissions().catch(() => undefined);

  const [list, permissions, templates] = await Promise.all([
    db.role.findMany({
      include: {
        permissions: { include: { permission: true } },
        roleTemplate: { select: { name: true, displayName: true, pluginSlug: true } },
        _count: { select: { users: true } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    db.permission.findMany({ orderBy: [{ group: 'asc' }, { name: 'asc' }] }),
    db.roleTemplate.findMany({
      include: { permissions: { include: { permission: true } } },
      orderBy: [{ pluginSlug: 'asc' }, { name: 'asc' }],
    }),
  ]);

  // 权限来源映射：插件清单声明的权限 → 所属插件
  const pluginPermissionMap = getPluginPermissionMap();

  return NextResponse.json({
    list,
    // 附带权限来源：插件声明的权限会带上 pluginSlug / pluginName，前端按插件分组展示
    permissions: permissions.map((p) => {
      const source = pluginPermissionMap.get(p.name);
      return { ...p, pluginSlug: source?.slug ?? null, pluginName: source?.name ?? null };
    }),
    templates,
  });
}

const createSchema = z.object({
  name: z
    .string()
    .min(2, '角色标识至少 2 个字符')
    .max(50)
    .regex(/^[a-zA-Z0-9_-]+$/, '角色标识只能包含字母 数字 下划线 连字符'),
  displayName: z.string().trim().min(1, '角色名称不能为空').max(50),
  description: z.string().max(200).optional().nullable(),
  permissionIds: z.array(z.string()).optional(),
  /** 从插件注册的角色模板创建：未传 permissionIds 时自动带上模板权限 */
  templateId: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const check = await requirePermission('role:create');
  if (check) return check;

  const body = await req.json().catch(() => null);
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }
  const { name, displayName, description, permissionIds, templateId } = parsed.data;

  // 模板权限：没显式传 permissionIds 时用模板自带的权限
  let template = null;
  if (templateId) {
    template = await db.roleTemplate.findUnique({
      where: { id: templateId },
      include: { permissions: { select: { permissionId: true } } },
    });
    if (!template) return NextResponse.json({ error: '角色模板不存在' }, { status: 400 });
  }

  const wanted = permissionIds && permissionIds.length > 0
    ? permissionIds
    : template?.permissions.map((p) => p.permissionId) ?? [];

  // 只关联真实存在的权限，避免外键错误
  const validPermissions = wanted.length
    ? await db.permission.findMany({ where: { id: { in: wanted } }, select: { id: true } })
    : [];

  // 后台入口闭环：自定义角色没勾「访问后台」时自动补上，
  // 否则角色建好了却会被中间件重定向回首页（表现为「权限配了但进不去」）。
  const consoleLogin = await db.permission.findUnique({ where: { name: 'console:login' } });
  if (consoleLogin && !validPermissions.some((p) => p.id === consoleLogin.id)) {
    validPermissions.push({ id: consoleLogin.id });
  }

  try {
    const role = await db.role.create({
      data: {
        name,
        displayName,
        description: description || null,
        ...(template ? { roleTemplateId: template.id } : {}),
        permissions: { create: validPermissions.map((p) => ({ permissionId: p.id })) },
      },
      include: {
        permissions: { include: { permission: true } },
        roleTemplate: { select: { name: true, displayName: true, pluginSlug: true } },
        _count: { select: { users: true } },
      },
    });
    return NextResponse.json(role, { status: 201 });
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === 'P2002') {
      return NextResponse.json({ error: '角色标识已存在' }, { status: 400 });
    }
    console.error('[api/console/roles] create failed:', err);
    return NextResponse.json({ error: '创建角色失败' }, { status: 500 });
  }
}
