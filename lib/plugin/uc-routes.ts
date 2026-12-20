// lib/plugin/uc-routes.ts — 插件个人中心页面（customUcRoutes 扩展点）
// 路由挂载在 /uc/p/<插件slug>/<path>，由宿主提供页面与导航，插件只声明页面
import 'server-only';
import { bootPlugins, getLoadedPlugins } from './engine';
import type { UcRouteDef } from './types';

// 类型唯一来源：@rainynest/plugin-types（0.10.0+）
export type PluginUcRouteDef = UcRouteDef;

export interface ResolvedPluginUcRoute extends UcRouteDef {
  pluginSlug: string;
}

/** 收集所有已加载插件声明的个人中心页面 */
export async function getPluginUcRoutes(): Promise<ResolvedPluginUcRoute[]> {
  await bootPlugins();
  const routes: ResolvedPluginUcRoute[] = [];

  for (const plugin of getLoadedPlugins()) {
    const handlers = plugin.handlers as unknown as { customUcRoutes?: PluginUcRouteDef[] };
    if (!handlers.customUcRoutes?.length) continue;

    for (const route of handlers.customUcRoutes) {
      if (!route || typeof route.path !== 'string' || !route.title) continue;
      routes.push({
        ...route,
        path: route.path.replace(/^\/+/, ''),
        pluginSlug: plugin.slug,
      });
    }
  }

  return routes;
}

/** 页面导航地址 */
export function pluginUcHref(route: ResolvedPluginUcRoute): string {
  return `/uc/p/${route.pluginSlug}${route.path ? `/${route.path}` : ''}`;
}

/** 按插件 slug + 剩余路径精确匹配页面 */
export function findPluginUcRoute(
  routes: ResolvedPluginUcRoute[],
  slug: string,
  path: string[]
): ResolvedPluginUcRoute | null {
  const joined = path.join('/');
  return (
    routes.find(
      (route) => route.pluginSlug === slug && route.path === joined
    ) ?? null
  );
}
