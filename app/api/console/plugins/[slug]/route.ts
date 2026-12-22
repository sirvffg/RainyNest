// app/api/console/plugins/[slug]/route.ts — 插件资源级操作：DELETE 卸载（仅管理员）
// 内置插件（source=builtin）只允许停用不允许卸载；上传插件删除目录 + DB 记录
// keepData=1 保留插件数据（数据根 plugins-db/<slug>.db 与 plugins-json/<slug>.run.json、.config.json），
// 否则连数据一起删除
// 无论是否保留数据，都会清理插件注册在系统侧的 RBAC 数据（权限点、角色模板及其绑定）
import { NextResponse, NextRequest } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { resetPluginCache } from '@/lib/plugin/engine';
import { unregisterTasksBySource } from '@/lib/scheduler';
import { closePluginDb } from '@/lib/plugin-db';
import { pluginsDbDir } from '@/lib/paths';
import { deletePluginJsonFiles } from '@/lib/plugin/json-store';
import { rmDirSafe, revalidateSitePages } from '@/lib/ext-installer';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ slug: string }> };

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('plugin:uninstall');
  if (check) return check;

  const { slug } = await params;
  const keepData = req.nextUrl.searchParams.get('keepData') === '1';

  const existing = await db.plugin.findUnique({ where: { slug } });
  const pluginDir = path.join(process.cwd(), 'scripts', 'plugins', slug);

  if (!existing && !fs.existsSync(pluginDir)) {
    return NextResponse.json({ error: '插件不存在' }, { status: 404 });
  }
  // 内置插件（native）不允许卸载：以磁盘清单为准
  // 同时记录清单里声明的权限点与角色模板，卸载后要清理系统侧注册项，避免数据库残留
  type DiskManifest = {
    native?: boolean;
    permissions?: { name?: string }[];
    roleTemplates?: { name?: string; permissions?: string[] }[];
  };
  let diskMeta: DiskManifest | null = null;
  const diskManifestPath = path.join(pluginDir, 'plugin.json');
  if (fs.existsSync(diskManifestPath)) {
    try {
      diskMeta = JSON.parse(fs.readFileSync(diskManifestPath, 'utf-8')) as DiskManifest;
    } catch {
      // 清单解析失败时继续走原有校验，不阻断卸载
    }
  }
  if (diskMeta?.native === true) {
    return NextResponse.json({ error: '内置插件不可卸载' }, { status: 403 });
  }
  if (existing?.source === 'builtin') {
    return NextResponse.json({ error: '内置插件不允许卸载 如需关闭请使用停用' }, { status: 400 });
  }

  try {
    // 先停用再卸载
    if (existing?.isActive) {
      await db.plugin.update({ where: { slug }, data: { isActive: false } });
    }
    // 删除安装目录（Windows 句柄占用时 rename 兜底）
    if (fs.existsSync(pluginDir)) {
      rmDirSafe(pluginDir);
    }
    // 删除 DB 记录
    if (existing) {
      await db.plugin.delete({ where: { slug } });
    }
    // 清理插件注册在系统侧的 RBAC 数据（目录已删，用前面读到的清单声明）
    // ① 角色模板：按 pluginSlug 删除（RoleTemplatePermission 级联；引用它的 Role.roleTemplateId 置空）
    await db.roleTemplate.deleteMany({ where: { pluginSlug: slug } });
    // ② 权限点：只删本插件声明的，且未被其他角色模板、内置角色引用
    // （RolePermission / RoleTemplatePermission 级联移除绑定，不会留下孤儿关联）
    const declaredPermissions = (diskMeta?.permissions ?? [])
      .map((p) => p?.name)
      .filter((n): n is string => typeof n === 'string' && n.length > 0);
    const templatePermissions = (diskMeta?.roleTemplates ?? [])
      .flatMap((t) => t?.permissions ?? [])
      .filter((n): n is string => typeof n === 'string' && n.length > 0);
    const permissionNames = [...new Set([...declaredPermissions, ...templatePermissions])];
    if (permissionNames.length > 0) {
      await db.permission.deleteMany({
        where: {
          name: { in: permissionNames },
          roleTemplates: { none: {} },
          roles: { none: { role: { builtIn: true } } },
        },
      });
    }
    // 处理插件独立库
    if (!keepData) {
      closePluginDb(slug);
      for (const suffix of ['', '-wal', '-shm']) {
        const f = path.join(pluginsDbDir(), `${slug}.db${suffix}`);
        if (fs.existsSync(f)) fs.rmSync(f, { force: true });
      }
      // 删除 JSON 存储（run.json 运行数据 + config.json 配置）
      deletePluginJsonFiles(slug);
    }
  } catch (err) {
    console.error('[api/console/plugins/uninstall] failed:', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : '卸载失败' }, { status: 500 });
  }

  // 插件已卸载：注销它注册的全部定时任务，避免残留任务继续用旧代码运行
  unregisterTasksBySource(`plugin:${slug}`);
  resetPluginCache();
  revalidateSitePages();
  console.log(`[Plugin] ${slug} 已卸载（${keepData ? '保留数据' : '数据已删除'}）`);
  return NextResponse.json({ ok: true, slug, keepData });
}
