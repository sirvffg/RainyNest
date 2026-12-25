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
      enableOAuthWechatMp: site.enableOAuthWechatMp !== false,
      enableOAuthWecom: site.enableOAuthWecom !== false,
      enableOAuthWecomThird: site.enableOAuthWecomThird !== false,
      enableOAuthQq: site.enableOAuthQq !== false,
      enableOAuthDingtalk: site.enableOAuthDingtalk !== false,
      enableOAuthFeishu: site.enableOAuthFeishu !== false,
      enableOAuthBaidu: site.enableOAuthBaidu !== false,
      enableOAuthWeibo: site.enableOAuthWeibo !== false,
      enableOAuthAliyun: site.enableOAuthAliyun !== false,
    },
    mailReady: isMailChannelEnabled(site),
    smsReady: isSmsChannelEnabled(site),
    oauthConfigured: {
      github: Boolean(site.oauthGithubId && site.oauthGithubSecret),
      google: Boolean(site.oauthGoogleId && site.oauthGoogleSecret),
      wechat: Boolean(site.oauthWechatId && site.oauthWechatSecret),
      'wechat-mp': Boolean(site.oauthWechatMpId && site.oauthWechatMpSecret),
      wecom: Boolean(site.oauthWecomCorpId && site.oauthWecomAgentId && site.oauthWecomSecret),
      'wecom-third': Boolean(
        site.oauthWecomThirdSuiteId &&
          site.oauthWecomThirdSuiteSecret &&
          site.oauthWecomThirdToken &&
          site.oauthWecomThirdEncodingAesKey
      ),
      qq: Boolean(site.oauthQqId && site.oauthQqKey),
      dingtalk: Boolean(site.oauthDingtalkClientId && site.oauthDingtalkClientSecret),
      feishu: Boolean(site.oauthFeishuAppId && site.oauthFeishuAppSecret),
      baidu: Boolean(site.oauthBaiduApiKey && site.oauthBaiduSecretKey),
      weibo: Boolean(site.oauthWeiboClientId && site.oauthWeiboClientSecret),
      aliyun: Boolean(site.oauthAliyunClientId && site.oauthAliyunClientSecret),
    },
  };
}
