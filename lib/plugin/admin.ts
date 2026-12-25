// lib/plugin/admin.ts — 插件后台导航项收集（服务端）
// 汇总所有已加载插件的 customAdminRoutes，供 ConsoleShell 渲染「插件」菜单组
import 'server-only';
import type { AdminNestedNavDef, AdminRouteDef } from '@rainynest/plugin-types';
import { bootPlugins, getLoadedPlugins } from './engine';
import { getDeclaredPermissionNames } from './manifest';

type AdminRouteNode = AdminRouteDef | AdminNestedNavDef;

export interface PluginNavItem {
  slug: string;
  pluginName: string;
  // 页面入口才有 path / href；插件自建的嵌套折叠项没有自己的地址
  path?: string;
  title: string;
  href?: string;
  // 归入的后台侧栏分组：内置分组名（总览/内容/站点/系统/工具）或自定义新分组名；缺省进「插件」组
  group?: string;
  // 归入的嵌套折叠项标题（如「更多」）；宿主侧同名项不存在时按此标题新建
  parent?: string;
  // 插件自建的嵌套折叠项子项
  children?: PluginNavItem[];
}

export async function getPluginNavItems(permissions: string[] = []): Promise<PluginNavItem[]> {
  try {
    await bootPlugins();
  } catch {
    return []; // 插件系统未就绪（构建期等）→ 无扩展菜单
  }

  const items: PluginNavItem[] = [];
  for (const plugin of getLoadedPlugins()) {
    // 插件自定义后台页面的权限点：plugin:<slug>:page（清单声明了才生效，超管 * 放行）
    const pagePermission = `plugin:${plugin.slug}:page`;
    const declared = getDeclaredPermissionNames(plugin.meta);
    if (declared.includes(pagePermission) && !permissions.includes('*') && !permissions.includes(pagePermission)) {
      continue;
    }

    const toNavItem = (route: AdminRouteNode): PluginNavItem => {
      const base = {
        slug: plugin.slug,
        pluginName: plugin.meta.name,
        title: route.title,
        group: route.group,
      };
      // 自建嵌套折叠项：没有自己的地址，只收一层带 path 的菜单项
      if (!('path' in route)) {
        return { ...base, children: route.children.map((child) => toNavItem(child)) };
      }
      // 带 children 的路由：父菜单自身可跳转，同时保留可展开子菜单
      const children = route.children?.map((child) => toNavItem(child));
      return {
        ...base,
        path: route.path,
        href: `/console/plugin-ext/${plugin.slug}/${route.path}`,
        parent: route.parent,
        ...(children?.length ? { children } : {}),
      };
    };

    for (const route of plugin.handlers.customAdminRoutes ?? []) items.push(toNavItem(route));
  }
  return items;
}
