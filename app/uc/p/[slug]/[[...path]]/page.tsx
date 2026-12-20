// app/uc/p/[slug]/[[...path]]/page.tsx — 插件个人中心页面
// 插件通过 customUcRoutes 声明页面，挂载在 /uc/p/<插件slug>/<path>
// 访问权限：登录 + 路由声明的 permission 服务端强校验，缺权限直接 403
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import type { ComponentType } from 'react';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import UcForbidden from '@/components/uc/UcForbidden';
import {
  findPluginUcRoute,
  getPluginUcRoutes,
  type ResolvedPluginUcRoute,
} from '@/lib/plugin/uc-routes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Props {
  params: Promise<{ slug: string; path?: string[] }>;
}

async function resolveRoute(params: Props['params']): Promise<ResolvedPluginUcRoute | null> {
  const { slug, path } = await params;
  try {
    const routes = await getPluginUcRoutes();
    return findPluginUcRoute(routes, slug, path ?? []);
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const route = await resolveRoute(params);
  return { title: route?.title ?? '个人中心' };
}

async function loadComponent(route: ResolvedPluginUcRoute): Promise<ComponentType | null> {
  try {
    const ret = (route.component as () => unknown)();
    if (ret && typeof (ret as Promise<unknown>).then === 'function') {
      const mod = (await ret) as { default: ComponentType };
      return mod.default ?? null;
    }
    // 兼容插件直接传入组件（非动态导入）的写法
    return route.component as unknown as ComponentType;
  } catch {
    return null;
  }
}

export default async function PluginUcPage({ params }: Props) {
  const session = await auth();
  if (!session?.user?.id) redirect('/signin?redirect=/uc');

  const route = await resolveRoute(params);
  if (!route) notFound();

  // 插件页面必须显式声明权限点，未声明时默认不开放（不能默认对所有人可见）
  if (!route.permission) {
    return (
      <UcForbidden
        title="页面未开放"
        message="该插件页面尚未声明访问权限点，默认不开放。请在插件的 customUcRoutes 中补充 permission 并登记到 plugin.json。"
      />
    );
  }

  // 服务端权限校验：权限点由插件在 plugin.json 中声明，后台角色里分配
  if (!hasPermission(session, route.permission)) {
    return <UcForbidden permission={route.permission} />;
  }

  const Comp = await loadComponent(route);
  if (!Comp) notFound();

  return (
    <div className="anim-fade-in-up">
      <div className="mb-4">
        <h1 className="text-xl font-bold">{route.title}</h1>
        {route.description && <p className="mt-1 text-sm text-fg-muted">{route.description}</p>}
      </div>
      <Comp />
    </div>
  );
}
