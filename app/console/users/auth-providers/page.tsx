// app/console/users/auth-providers/page.tsx — 身份认证（仿 Halo 身份认证页）
import { auth } from '@/lib/auth';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import AuthProvidersClient from './AuthProvidersClient';

export const dynamic = 'force-dynamic';

export default async function AuthProvidersPage() {
  const [session, site] = await Promise.all([auth(), getSiteSetting()]);
  const permissions = session?.user?.permissions ?? [];
  const canEdit = permissions.includes('*') || permissions.includes('settings:update');

  const initial = {
    enablePasskey: site.enablePasskey !== false,
    enableAuthenticator: site.enableAuthenticator !== false,
    enableLdap: site.enableLdap === true,
    loginTwoFactorEnabled: site.loginTwoFactorEnabled === true,
    mailEnabled: isMailChannelEnabled(site),
    smsEnabled: isSmsChannelEnabled(site),
    githubConfigured: Boolean(site.oauthGithubId && site.oauthGithubSecret),
    googleConfigured: Boolean(site.oauthGoogleId && site.oauthGoogleSecret),
    wechatConfigured: Boolean(site.oauthWechatId && site.oauthWechatSecret),
    oauth2Configured: Boolean(
      site.oauth2ClientId &&
        site.oauth2ClientSecret &&
        site.oauth2AuthorizeUrl &&
        site.oauth2TokenUrl &&
        site.oauth2UserInfoUrl
    ),
    oauth2Name: site.oauth2Name?.trim() || 'OAuth2',
    ldapUrl: site.ldapUrl?.trim() || '',
  };

  return <AuthProvidersClient initial={initial} canEdit={canEdit} />;
}
