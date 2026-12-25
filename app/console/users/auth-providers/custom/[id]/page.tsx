// app/console/users/auth-providers/custom/[id]/page.tsx — 编辑自定义 OAuth2 / OIDC 登录提供方
import { notFound } from 'next/navigation';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import CustomOAuthProviderForm from '../CustomOAuthProviderForm';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export default async function EditCustomOAuthProviderPage({ params }: Params) {
  const { id } = await params;
  const [session, provider] = await Promise.all([
    auth(),
    db.oAuthProvider.findUnique({ where: { id } }).catch(() => null),
  ]);
  if (!provider) notFound();
  const permissions = session?.user?.permissions ?? [];
  const canEdit = permissions.includes('*') || permissions.includes('settings:update');

  return (
    <CustomOAuthProviderForm
      mode="edit"
      providerId={provider.id}
      canEdit={canEdit}
      hasClientSecret={Boolean(provider.clientSecret)}
      initial={{
        slug: provider.slug,
        displayName: provider.displayName,
        description: provider.description ?? '',
        logoUrl: provider.logoUrl ?? '',
        enabled: provider.enabled,
        clientId: provider.clientId,
        authorizationUrl: provider.authorizationUrl,
        tokenUrl: provider.tokenUrl,
        userInfoUrl: provider.userInfoUrl,
        scopes: provider.scopes,
        scopeSeparator: provider.scopeSeparator,
        userInfoMethod:
          provider.userInfoMethod === 'query' || provider.userInfoMethod === 'form'
            ? provider.userInfoMethod
            : 'header',
        userIdAttribute: provider.userIdAttribute,
        emailAttribute: provider.emailAttribute ?? '',
        nameAttribute: provider.nameAttribute ?? '',
        avatarAttribute: provider.avatarAttribute ?? '',
        proxyUrl: provider.proxyUrl ?? '',
        ignoreSsl: provider.ignoreSsl === true,
        extraAuthParams: provider.extraAuthParams ?? '',
        helpUrl: provider.helpUrl ?? '',
        sortOrder: provider.sortOrder ?? 0,
      }}
    />
  );
}
