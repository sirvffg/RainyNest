// app/console/users/auth-providers/page.tsx — 身份认证（仿 Halo 身份认证页）
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { isOAuthProviderComplete } from '@/lib/oauth-providers';
import { buildAuthProviderState } from './state';
import AuthProvidersClient from './AuthProvidersClient';

export const dynamic = 'force-dynamic';

export default async function AuthProvidersPage() {
  const [session, site, customRows] = await Promise.all([
    auth(),
    getSiteSetting(),
    db.oAuthProvider.findMany({ orderBy: { createdAt: 'asc' } }).catch(() => []),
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

  return (
    <AuthProvidersClient
      initial={buildAuthProviderState(site)}
      canEdit={canEdit}
      customProviders={customProviders}
    />
  );
}
