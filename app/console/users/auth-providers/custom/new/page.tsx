// app/console/users/auth-providers/custom/new/page.tsx — 添加自定义 OAuth2 / OIDC 登录提供方
import { auth } from '@/lib/auth';
import CustomOAuthProviderForm from '../CustomOAuthProviderForm';

export const dynamic = 'force-dynamic';

export default async function NewCustomOAuthProviderPage() {
  const session = await auth();
  const permissions = session?.user?.permissions ?? [];
  const canEdit = permissions.includes('*') || permissions.includes('settings:update');
  return <CustomOAuthProviderForm mode="create" canEdit={canEdit} />;
}
