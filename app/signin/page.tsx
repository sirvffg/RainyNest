import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import { listPublicOAuthProviders } from '@/lib/oauth-providers';
import { listReadySocialProviders } from '@/lib/social-providers';
import { bootPlugins } from '@/lib/plugin/engine';
import { listPublicPluginAuthProviders } from '@/lib/plugin/auth-providers';
import { auth } from '@/lib/auth';
import { safeRedirectPath } from '@/lib/safe-redirect';
import SignInForm from './SignInForm';

export const metadata = { title: '登录' };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string; callbackUrl?: string }>;
}) {
  const sp = await searchParams;
  const redirectTarget = safeRedirectPath(sp?.redirect || sp?.callbackUrl);

  // 已登录用户访问登录页直接回到目标页面 不允许再次看到登录表单
  const session = await auth();
  if (session?.user?.id) {
    redirect(redirectTarget);
  }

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
        rememberMeDays={site.rememberMeDays ?? 30}
      />
    </Suspense>
  );
}
