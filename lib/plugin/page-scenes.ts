// lib/plugin/page-scenes.ts — 插件页面上传场景
// 插件页面路由声明 upload: true 后，自动生成稳定的上传场景标识，
// 在「设置 → 附件 → 存储 → 按场景指定存储库」里像友链一样为该页面指定存储库。
import 'server-only';
import { bootPlugins, getLoadedPlugins } from './engine';

export type PluginPageKind = 'admin' | 'uc' | 'frontend';

export interface PluginPageScene {
  /** 上传场景标识：plugin:<kind>:<slug>:<path> */
  key: string;
  label: string;
  pluginName: string;
  pluginSlug: string;
  kind: PluginPageKind;
  path: string;
  /** 页面入口地址（便于后台展示） */
  href: string;
}

const KIND_LABEL: Record<PluginPageKind, string> = {
  admin: '插件后台页面',
  uc: '插件个人中心页面',
  frontend: '插件前台页面',
};

/** 统一生成上传场景标识（页面路由声明 upload: true 时使用） */
export function pluginSceneKey(kind: PluginPageKind, slug: string, path: string): string {
  const normalized = String(path || '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
  return `plugin:${kind}:${slug}:${normalized}`;
}

/** 校验场景标识是否合法（/api/upload 等入口只放行这种格式的插件场景） */
export function isPluginSceneKey(scene: string | null | undefined): boolean {
  return typeof scene === 'string' && /^plugin:(admin|uc|frontend):[a-z0-9-]+:.{0,160}$/i.test(scene);
}

interface RawRoute {
  title?: unknown;
  path?: unknown;
  upload?: unknown;
}

function normalizeRoutes(raw: unknown): RawRoute[] {
  if (!Array.isArray(raw)) return [];
  const list: RawRoute[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const route = item as RawRoute & { children?: unknown };
    if (typeof route.path === 'string') list.push(route);
    // 后台嵌套折叠项里带 path 的子页面也算
    if (Array.isArray(route.children)) {
      list.push(...normalizeRoutes(route.children));
    }
  }
  return list;
}

/** 收集所有声明了上传的插件页面场景（供设置页选择存储库） */
export async function getPluginPageScenes(): Promise<PluginPageScene[]> {
  try {
    await bootPlugins();
  } catch {
    return [];
  }
  const scenes: PluginPageScene[] = [];
  const seen = new Set<string>();
  for (const plugin of getLoadedPlugins()) {
    const handlers = plugin.handlers as unknown as {
      customAdminRoutes?: unknown;
      customUcRoutes?: unknown;
      customFrontendRoutes?: unknown;
    };
    const groups: { kind: PluginPageKind; routes: RawRoute[] }[] = [
      { kind: 'admin', routes: normalizeRoutes(handlers.customAdminRoutes) },
      { kind: 'uc', routes: normalizeRoutes(handlers.customUcRoutes) },
      { kind: 'frontend', routes: normalizeRoutes(handlers.customFrontendRoutes) },
    ];
    for (const group of groups) {
      for (const route of group.routes) {
        if (route.upload !== true) continue;
        const path = String(route.path ?? '')
          .replace(/^\/+/, '')
          .replace(/\/+$/, '');
        const key = pluginSceneKey(group.kind, plugin.slug, path);
        if (seen.has(key)) continue;
        seen.add(key);
        const title = typeof route.title === 'string' && route.title.trim() ? route.title.trim() : path || '首页';
        const href =
          group.kind === 'admin'
            ? `/console/plugin-ext/${plugin.slug}/${path}`
            : group.kind === 'uc'
              ? `/uc/p/${plugin.slug}${path ? `/${path}` : ''}`
              : `/${path}`;
        scenes.push({
          key,
          label: `${KIND_LABEL[group.kind]} · ${plugin.meta.name} · ${title}`,
          pluginName: plugin.meta.name,
          pluginSlug: plugin.slug,
          kind: group.kind,
          path,
          href,
        });
      }
    }
  }
  return scenes.sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
}
