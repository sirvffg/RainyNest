// lib/theme-role-templates.ts — 导入主题 theme.json 声明的权限点与角色模板
// 插件走 lib/plugin/role-templates.ts，主题在这里做同样的事，结果都汇总到 RoleTemplate 表
import fs from 'node:fs';
import path from 'node:path';
import { db } from './prisma';

const THEMES_DIR = path.join(process.cwd(), 'scripts', 'themes');

interface ThemePermissionDef {
  name?: string;
  displayName?: string;
  group?: string;
}

interface ThemeRoleTemplateDef {
  name?: string;
  displayName?: string;
  description?: string;
  permissions?: string[];
  dependsOn?: string[];
}

let imported = false;

/** 扫描安装态主题，导入权限点与角色模板（幂等，进程内只跑一次，可 force 重跑） */
export async function importThemeRoleTemplates(force = false): Promise<void> {
  if (imported && !force) return;
  imported = true;

  let dirs: string[] = [];
  try {
    dirs = fs.readdirSync(THEMES_DIR);
  } catch {
    return;
  }

  for (const dir of dirs) {
    const jsonPath = path.join(THEMES_DIR, dir, 'theme.json');
    if (!fs.existsSync(jsonPath)) continue;

    let meta: Record<string, unknown>;
    try {
      meta = JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as Record<string, unknown>;
    } catch {
      continue;
    }

    const slug = typeof meta.slug === 'string' ? meta.slug : dir;
    const themeName = typeof meta.name === 'string' ? meta.name : slug;
    const groupName = `主题：${themeName}`;

    const permissions = Array.isArray(meta.permissions) ? (meta.permissions as ThemePermissionDef[]) : [];
    for (const perm of permissions) {
      if (!perm?.name) continue;
      try {
        await db.permission.upsert({
          where: { name: perm.name },
          update: {},
          create: {
            name: perm.name,
            displayName: perm.displayName || perm.name,
            group: perm.group || groupName,
          },
        });
      } catch (err) {
        console.error(`[Theme] ${slug} 权限点 ${perm.name} 写入失败:`, err);
      }
    }

    const templates = Array.isArray(meta.roleTemplates) ? (meta.roleTemplates as ThemeRoleTemplateDef[]) : [];
    for (const template of templates) {
      if (!template?.name || !template?.displayName) continue;
      try {
        const permissionIds: string[] = [];
        for (const name of template.permissions ?? []) {
          if (!name) continue;
          const perm = await db.permission.upsert({
            where: { name },
            update: {},
            create: { name, displayName: name, group: groupName },
            select: { id: true },
          });
          permissionIds.push(perm.id);
        }

        const dependsOn = template.dependsOn?.length ? JSON.stringify(template.dependsOn) : null;
        const roleTemplate = await db.roleTemplate.upsert({
          where: { name: template.name },
          update: {
            displayName: template.displayName,
            description: template.description ?? null,
            pluginSlug: `theme:${slug}`,
            dependsOn,
          },
          create: {
            name: template.name,
            displayName: template.displayName,
            description: template.description ?? null,
            pluginSlug: `theme:${slug}`,
            dependsOn,
          },
          select: { id: true },
        });

        await db.roleTemplatePermission.deleteMany({ where: { roleTemplateId: roleTemplate.id } });
        if (permissionIds.length > 0) {
          await db.roleTemplatePermission.createMany({
            data: permissionIds.map((permissionId) => ({ roleTemplateId: roleTemplate.id, permissionId })),
          });
        }
      } catch (err) {
        console.error(`[Theme] ${slug} 角色模板 ${template.name} 导入失败:`, err);
      }
    }
  }
}
