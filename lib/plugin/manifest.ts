// lib/plugin/manifest.ts — 读取安装态插件清单（scripts/plugins/<slug>/plugin.json）
// 用于后台入口显示与服务端二次校验：plugin.json 声明的 permissions 必须真正生效，不能只写不清
import fs from 'node:fs';
import path from 'node:path';
import type { PluginMeta } from './types';

const PLUGINS_DIR = path.join(process.cwd(), 'scripts', 'plugins');

/** 读取插件清单；目录不存在或解析失败返回 null */
export function readPluginManifest(slug: string): PluginMeta | null {
  try {
    const jsonPath = path.join(PLUGINS_DIR, slug, 'plugin.json');
    if (!fs.existsSync(jsonPath)) return null;
    return JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as PluginMeta;
  } catch {
    return null;
  }
}

/** 清单声明的权限名列表（空数组表示没有声明，视为不限制） */
export function getDeclaredPermissionNames(manifest: unknown): string[] {
  const permissions = (manifest as { permissions?: { name?: string }[] } | null | undefined)?.permissions;
  return (permissions ?? [])
    .map((p) => p?.name)
    .filter((n): n is string => typeof n === 'string' && n.length > 0);
}

/** 配置字段声明的权限：fieldKey → { permission, label }（来自 configSchema.<group>.fields.<key>.permission） */
export function getConfigFieldPermissions(manifest: unknown): Map<string, { permission: string; label: string }> {
  const map = new Map<string, { permission: string; label: string }>();
  const schema = (
    manifest as {
      configSchema?: Record<string, { fields?: Record<string, { permission?: unknown; label?: unknown }> }>;
    } | null
  )?.configSchema;
  for (const group of Object.values(schema ?? {})) {
    for (const [key, field] of Object.entries(group?.fields ?? {})) {
      if (typeof field?.permission === 'string' && field.permission) {
        map.set(key, { permission: field.permission, label: typeof field.label === 'string' ? field.label : key });
      }
    }
  }
  return map;
}

/** 扫描已安装插件清单，建立 权限名 → 所属插件 的映射（权限矩阵按插件分组用） */
export function getPluginPermissionMap(): Map<string, { slug: string; name: string }> {
  const map = new Map<string, { slug: string; name: string }>();
  try {
    for (const entry of fs.readdirSync(PLUGINS_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const manifest = readPluginManifest(entry.name);
      if (!manifest) continue;
      const slug = manifest.slug || entry.name;
      for (const name of getDeclaredPermissionNames(manifest)) {
        map.set(name, { slug, name: manifest.name || slug });
      }
    }
  } catch {
    // 插件目录不可用时返回空映射，不影响内置权限展示
  }
  return map;
}
