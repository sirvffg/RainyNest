import { Suspense } from 'react';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import { listPublicOAuthProviders } from '@/lib/oauth-providers';
import { listReadySocialProviders } from '@/lib/social-providers';
import { bootPlugins } from '@/lib/plugin/engine';
import { listPublicPluginAuthProviders } from '@/lib/plugin/auth-providers';
import SignInForm from './SignInForm';

export const metadata = { title: '登录' };

export default async function SignInPage() {
  await bootPlugins();
  const [site, customOAuthProviders, pluginProviders] = await Promise.all([
    getSiteSetting(),
    listPublicOAuthProviders(),
    listPublicPluginAuthProviders(),
  ]);
  return (
    <Suspense fallback={null}>
      <SignInForm
        mailEnabled={isMailChannelEnabled(site) && site.enableEmailCode !== false}
        smsEnabled={isSmsChannelEnabled(site) && site.enableSmsCode !== false}
        allowRegister={site.allowRegister === true}
        ldapEnabled={site.enableLdap === true}
        passkeyEnabled={site.enablePasskey === true}
        authenticatorEnabled={site.enableAuthenticator === true}
        oauth={{
          github: Boolean(site.oauthGithubId && site.oauthGithubSecret && site.enableOAuthGithub !== false),
          google: Boolean(site.oauthGoogleId && site.oauthGoogleSecret && site.enableOAuthGoogle !== false),
          wechat: Boolean(site.oauthWechatId && site.oauthWechatSecret && site.enableOAuthWechat !== false),
          custom: customOAuthProviders,
          more: listReadySocialProviders(site),
        }}
        pluginProviders={pluginProviders}
      />
    </Suspense>
  );
}
