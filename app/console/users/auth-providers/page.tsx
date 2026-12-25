// app/console/users/auth-providers/page.tsx — 身份认证（仿 Halo 身份认证页）
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { isOAuthProviderComplete } from '@/lib/oauth-providers';
import { bootPlugins } from '@/lib/plugin/engine';
import { listEffectivePluginAuthProviders } from '@/lib/plugin/auth-providers';
import { buildAuthProviderState } from './state';
import AuthProvidersClient from './AuthProvidersClient';

export const dynamic = 'force-dynamic';

export default async function AuthProvidersPage() {
  await bootPlugins();
  const [session, site, customRows, pluginRows] = await Promise.all([
    auth(),
    getSiteSetting(),
    db.oAuthProvider.findMany({ orderBy: { createdAt: 'asc' } }).catch(() => []),
    listEffectivePluginAuthProviders(),
  ]);
  const permissions = session?.user?.permissions ?? [];
  const canEdit = permissions.includes('*') || permissions.includes('settings:update');
  const customProviders = customRows.map((row) => ({
    id: row.id,
    slug: row.slug,
    displayName: row.displayName,
    description: row.description,
    logoUrl: row.logoUrl,
    enabled: row.enabled,
    configured: isOAuthProviderComplete(row),
  }));

  const pluginProviders = pluginRows.map((item) => ({
    id: item.id,
    slug: item.pluginSlug,
    key: item.key,
    title: item.def.title,
    description: item.def.description ?? null,
    logo: item.def.logo ?? null,
    group: item.group,
    pluginName: item.pluginName,
    enabled: item.enabled,
    ready: item.ready,
    supportsBinding: item.def.supportsBinding === true,
    priority: item.priority,
  }));

  return (
    <AuthProvidersClient
      initial={buildAuthProviderState(site)}
      canEdit={canEdit}
      customProviders={customProviders}
      pluginProviders={pluginProviders}
    />
  );
}
