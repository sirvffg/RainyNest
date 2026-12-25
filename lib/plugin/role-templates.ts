// lib/plugin/role-templates.ts — 导入插件声明的权限点与角色模板
// 流程：先 upsert plugin.json 的 permissions，再 upsert RoleTemplate 并重建模板权限关联
import { db } from '../prisma';
import type { LoadedPlugin } from './types';

// 插件声明的权限点逐个落库（name 唯一，displayName/group 取声明值）
// 注意：这里只做声明式注册，不代表插件代码受沙箱约束
export async function importPluginPermissions(plugins: LoadedPlugin[]): Promise<void> {
  for (const plugin of plugins) {
    const permissions = plugin.meta.permissions;
    if (!permissions?.length) continue;

    for (const permission of permissions) {
      if (!permission?.name) continue;
      const displayName = permission.displayName || permission.name;
      const group = permission.group || plugin.meta.name || plugin.slug;
      try {
        await db.permission.upsert({
          where: { name: permission.name },
          update: { displayName, group },
          create: { name: permission.name, displayName, group },
        });
      } catch (err) {
        // 权限点写入失败只记日志，不影响插件加载
        console.error(`[Plugin] ${plugin.slug} 权限点 ${permission.name} 写入失败:`, err);
      }
    }
  }
}

export interface PluginRbacManifest {
  permissions?: { name?: string }[];
  roleTemplates?: { name?: string; permissions?: string[] }[];
}

/**
 * 卸载插件时清理其注册的系统侧 RBAC 数据
 * - 删除该插件的角色模板（引用模板的角色 roleTemplateId 由外键置空）
 * - 删除插件声明的权限点 + 以 plugin:<slug>: 开头的残留权限点
 * - 同时强制移除这些权限点在角色、角色模板上的所有绑定（包括内置角色）
 */
export async function cleanupPluginRbac(
  slug: string,
  manifest?: PluginRbacManifest | null
): Promise<{ templates: number; permissions: number }> {
  const names = new Set<string>();
  for (const p of manifest?.permissions ?? []) {
    if (p?.name) names.add(p.name);
  }
  for (const t of manifest?.roleTemplates ?? []) {
    for (const n of t?.permissions ?? []) {
      if (n) names.add(n);
    }
  }
  // 数据库里已存在的角色模板引用的权限也纳入清理范围
  const templateRows = await db.roleTemplate.findMany({
    where: { pluginSlug: slug },
    select: { permissions: { select: { permission: { select: { name: true } } } } },
  });
  for (const t of templateRows) {
    for (const tp of t.permissions) names.add(tp.permission.name);
  }

  const templates = await db.roleTemplate.deleteMany({ where: { pluginSlug: slug } });

  const matched = await db.permission.findMany({
    where: {
      OR: [
        { name: { startsWith: `plugin:${slug}:` } },
        ...(names.size > 0 ? [{ name: { in: [...names] } }] : []),
      ],
    },
    select: { id: true },
  });
  const ids = matched.map((p) => p.id);
  let permissions = 0;
  if (ids.length > 0) {
    await db.rolePermission.deleteMany({ where: { permissionId: { in: ids } } });
    await db.roleTemplatePermission.deleteMany({ where: { permissionId: { in: ids } } });
    const removed = await db.permission.deleteMany({ where: { id: { in: ids } } });
    permissions = removed.count;
  }
  return { templates: templates.count, permissions };
}

export async function importRoleTemplates(plugins: LoadedPlugin[]): Promise<void> {
  for (const plugin of plugins) {
    const templates = plugin.meta.roleTemplates;
    if (!templates?.length) continue;

    try {
      for (const template of templates) {
        const permissionIds: string[] = [];

        // ① 权限先落库（插件声明的权限可能尚未出现在 Permission 表）
        for (const name of template.permissions ?? []) {
          if (!name) continue;
          const permission = await db.permission.upsert({
            where: { name },
            update: {},
            create: {
              name,
              displayName: name,
              group: plugin.meta.name || plugin.slug,
            },
            select: { id: true },
          });
          permissionIds.push(permission.id);
        }

        // ② 角色模板 upsert
        const dependsOn = template.dependsOn?.length ? JSON.stringify(template.dependsOn) : null;
        const roleTemplate = await db.roleTemplate.upsert({
          where: { name: template.name },
          update: {
            displayName: template.displayName,
            description: template.description ?? null,
            pluginSlug: plugin.slug,
            dependsOn,
          },
          create: {
            name: template.name,
            displayName: template.displayName,
            description: template.description ?? null,
            pluginSlug: plugin.slug,
            dependsOn,
          },
          select: { id: true },
        });

        // ③ 重建模板与权限的关联
        await db.roleTemplatePermission.deleteMany({ where: { roleTemplateId: roleTemplate.id } });
        if (permissionIds.length > 0) {
          await db.roleTemplatePermission.createMany({
            data: permissionIds.map((permissionId) => ({ roleTemplateId: roleTemplate.id, permissionId })),
          });
        }
      }
    } catch (err) {
      // 模板导入失败只记日志，不影响插件加载
      console.error(`[Plugin] ${plugin.slug} roleTemplates 导入失败:`, err);
    }
  }
}
