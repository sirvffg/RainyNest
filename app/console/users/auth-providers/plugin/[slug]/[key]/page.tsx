// app/console/users/auth-providers/plugin/[slug]/[key]/page.tsx — 插件登录方式配置页
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { auth } from '@/lib/auth';
import { bootPlugins } from '@/lib/plugin/engine';
import {
  getEffectivePluginAuthProvider,
  maskPluginAuthProviderConfig,
} from '@/lib/plugin/auth-providers';
import PluginAuthProviderDetailClient from './PluginAuthProviderDetailClient';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string; key: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug, key } = await params;
  await bootPlugins();
  const provider = await getEffectivePluginAuthProvider(slug, key);
  return { title: provider ? `${provider.def.title} · 身份认证` : '身份认证' };
}

export default async function PluginAuthProviderDetailPage({ params }: Params) {
  const { slug, key } = await params;
  await bootPlugins();
  const provider = await getEffectivePluginAuthProvider(slug, key);
  if (!provider) notFound();

  const session = await auth();
  const permissions = session?.user?.permissions ?? [];
  const canEdit = permissions.includes('*') || permissions.includes('settings:update');
  const masked = maskPluginAuthProviderConfig(provider);

  return (
    <PluginAuthProviderDetailClient
      slug={provider.pluginSlug}
      providerKey={provider.key}
      title={provider.def.title}
      description={provider.def.description ?? null}
      logo={provider.def.logo ?? null}
      pluginName={provider.pluginName}
      group={provider.group}
      supportsBinding={provider.def.supportsBinding === true}
      autoCreate={provider.def.autoCreate === true}
      loginFields={provider.loginFields}
      fields={provider.fields}
      initialValues={masked.values}
      initialHasSecret={masked.hasSecret}
      initialEnabled={provider.enabled}
      initialPriority={provider.priority}
      initialRequireTwoFactor={provider.requireTwoFactor}
      initialReady={provider.ready}
      canEdit={canEdit}
    />
  );
}
