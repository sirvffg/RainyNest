import { Suspense } from 'react';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import SignInForm from './SignInForm';

export const metadata = { title: '登录' };

export default async function SignInPage() {
  const site = await getSiteSetting();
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
          oauth2: Boolean(
            site.enableOAuth2 !== false &&
              site.oauth2ClientId &&
              site.oauth2ClientSecret &&
              site.oauth2AuthorizeUrl &&
              site.oauth2TokenUrl &&
              site.oauth2UserInfoUrl
          ),
          oauth2Name: site.oauth2Name?.trim() || 'OAuth2',
        }}
      />
    </Suspense>
  );
}
