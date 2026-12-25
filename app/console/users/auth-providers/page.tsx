// app/console/users/auth-providers/page.tsx — 身份认证（仿 Halo 身份认证页）
import { auth } from '@/lib/auth';
import { getSiteSetting } from '@/lib/site';
import { buildAuthProviderState } from './state';
import AuthProvidersClient from './AuthProvidersClient';

export const dynamic = 'force-dynamic';

export default async function AuthProvidersPage() {
  const [session, site] = await Promise.all([auth(), getSiteSetting()]);
  const permissions = session?.user?.permissions ?? [];
  const canEdit = permissions.includes('*') || permissions.includes('settings:update');

  return <AuthProvidersClient initial={buildAuthProviderState(site)} canEdit={canEdit} />;
}
