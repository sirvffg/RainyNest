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
