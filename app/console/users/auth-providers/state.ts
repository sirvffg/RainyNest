// 身份认证页初始状态计算（服务端使用）
import type { SiteSetting } from '@prisma/client';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import type { AuthProviderState } from './meta';

export function buildAuthProviderState(site: SiteSetting): AuthProviderState {
  return {
    toggles: {
      enablePasskey: site.enablePasskey === true,
      enableAuthenticator: site.enableAuthenticator === true,
      loginTwoFactorEnabled: site.loginTwoFactorEnabled === true,
      enableEmailCode: site.enableEmailCode !== false,
      enableSmsCode: site.enableSmsCode !== false,
      enableLdap: site.enableLdap === true,
      enableOAuthGithub: site.enableOAuthGithub !== false,
      enableOAuthGoogle: site.enableOAuthGoogle !== false,
      enableOAuthWechat: site.enableOAuthWechat !== false,
      enableOAuth2: site.enableOAuth2 !== false,
    },
    mailReady: isMailChannelEnabled(site),
    smsReady: isSmsChannelEnabled(site),
    oauthConfigured: {
      github: Boolean(site.oauthGithubId && site.oauthGithubSecret),
      google: Boolean(site.oauthGoogleId && site.oauthGoogleSecret),
      wechat: Boolean(site.oauthWechatId && site.oauthWechatSecret),
      oauth2: Boolean(
        site.oauth2ClientId &&
          site.oauth2ClientSecret &&
          site.oauth2AuthorizeUrl &&
          site.oauth2TokenUrl &&
          site.oauth2UserInfoUrl
      ),
    },
    oauth2Name: site.oauth2Name?.trim() || 'OAuth2',
  };
}
