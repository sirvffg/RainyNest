// lib/social-providers.ts — 内置社交登录（微信公众号 / 企业微信 2 种 / QQ / 钉钉 / 飞书 / 百度 / 微博 / 阿里云）
// 统一封装授权地址拼装、换取 Token、拉取用户信息与字段归一化
import type { SiteSetting } from '@prisma/client';
import {
  getWecomSuiteTicket,
  getWecomSuiteToken,
  setWecomSuiteToken,
  type SocialProfile,
} from './social-oauth-store';

export type SocialSigninId =
  | 'wechat-mp'
  | 'wecom'
  | 'wecom-third'
  | 'qq'
  | 'dingtalk'
  | 'feishu'
  | 'baidu'
  | 'weibo'
  | 'aliyun';

type ToggleField =
  | 'enableOAuthWechatMp'
  | 'enableOAuthWecom'
  | 'enableOAuthWecomThird'
  | 'enableOAuthQq'
  | 'enableOAuthDingtalk'
  | 'enableOAuthFeishu'
  | 'enableOAuthBaidu'
  | 'enableOAuthWeibo'
  | 'enableOAuthAliyun';

export const SOCIAL_SIGNIN_PROVIDERS: ReadonlyArray<{
  id: SocialSigninId;
  title: string;
  icon: string;
  toggleKey: ToggleField;
}> = [
  { id: 'wechat-mp', title: '微信公众号', icon: 'MessageSquare', toggleKey: 'enableOAuthWechatMp' },
  { id: 'wecom', title: '企业微信', icon: 'Building2', toggleKey: 'enableOAuthWecom' },
  { id: 'wecom-third', title: '企业微信第三方', icon: 'Briefcase', toggleKey: 'enableOAuthWecomThird' },
  { id: 'qq', title: 'QQ', icon: 'Send', toggleKey: 'enableOAuthQq' },
  { id: 'dingtalk', title: '钉钉', icon: 'MessageCircle', toggleKey: 'enableOAuthDingtalk' },
  { id: 'feishu', title: '飞书', icon: 'Share2', toggleKey: 'enableOAuthFeishu' },
  { id: 'baidu', title: '百度', icon: 'Globe', toggleKey: 'enableOAuthBaidu' },
  { id: 'weibo', title: '微博', icon: 'AtSign', toggleKey: 'enableOAuthWeibo' },
  { id: 'aliyun', title: '阿里云', icon: 'Cloud', toggleKey: 'enableOAuthAliyun' },
];

export function isKnownSocialProvider(id: string): id is SocialSigninId {
  return SOCIAL_SIGNIN_PROVIDERS.some((item) => item.id === id);
}

/** 该提供方在 Identity 表中的 provider 前缀 */
export function buildSocialIdentityProvider(id: string): string {
  return `OAUTH2_${id.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
}

function str(value: string | null | undefined): string {
  return (value ?? '').trim();
}

export function isSocialProviderConfigured(site: SiteSetting, id: SocialSigninId): boolean {
  switch (id) {
    case 'wechat-mp':
      return Boolean(str(site.oauthWechatMpId) && str(site.oauthWechatMpSecret));
    case 'wecom':
      return Boolean(
        str(site.oauthWecomCorpId) && str(site.oauthWecomAgentId) && str(site.oauthWecomSecret)
      );
    case 'wecom-third':
      return Boolean(
        str(site.oauthWecomThirdSuiteId) &&
          str(site.oauthWecomThirdSuiteSecret) &&
          str(site.oauthWecomThirdToken) &&
          str(site.oauthWecomThirdEncodingAesKey)
      );
    case 'qq':
      return Boolean(str(site.oauthQqId) && str(site.oauthQqKey));
    case 'dingtalk':
      return Boolean(str(site.oauthDingtalkClientId) && str(site.oauthDingtalkClientSecret));
    case 'feishu':
      return Boolean(str(site.oauthFeishuAppId) && str(site.oauthFeishuAppSecret));
    case 'baidu':
      return Boolean(str(site.oauthBaiduApiKey) && str(site.oauthBaiduSecretKey));
    case 'weibo':
      return Boolean(str(site.oauthWeiboClientId) && str(site.oauthWeiboClientSecret));
    case 'aliyun':
      return Boolean(str(site.oauthAliyunClientId) && str(site.oauthAliyunClientSecret));
    default:
      return false;
  }
}

export function isSocialProviderReady(site: SiteSetting, id: SocialSigninId): boolean {
  const meta = SOCIAL_SIGNIN_PROVIDERS.find((item) => item.id === id);
  if (!meta) return false;
  if ((site[meta.toggleKey] as boolean | undefined) === false) return false;
  return isSocialProviderConfigured(site, id);
}

/** 登录页展示用：已启用且配置完整的提供方 */
export function listReadySocialProviders(
  site: SiteSetting
): Array<{ id: SocialSigninId; title: string; icon: string }> {
  return SOCIAL_SIGNIN_PROVIDERS.filter((item) => isSocialProviderReady(site, item.id)).map(
    (item) => ({ id: item.id, title: item.title, icon: item.icon })
  );
}

/** 构造第三方授权跳转地址 */
export function buildSocialAuthorizeUrl(
  site: SiteSetting,
  id: SocialSigninId,
  opts: { state: string; redirectUri: string; userAgent?: string }
): string {
  const { state, redirectUri } = opts;
  const enc = encodeURIComponent;
  const ua = (opts.userAgent ?? '').toLowerCase();
  switch (id) {
    case 'wechat-mp': {
      const appId = str(site.oauthWechatMpId);
      return `https://open.weixin.qq.com/connect/oauth2/authorize?appid=${enc(appId)}&redirect_uri=${enc(redirectUri)}&response_type=code&scope=snsapi_userinfo&state=${enc(state)}#wechat_redirect`;
    }
    case 'wecom': {
      const corpId = str(site.oauthWecomCorpId);
      const agentId = str(site.oauthWecomAgentId);
      if (ua.includes('wxwork')) {
        return `https://open.weixin.qq.com/connect/oauth2/authorize?appid=${enc(corpId)}&redirect_uri=${enc(redirectUri)}&response_type=code&scope=snsapi_base&state=${enc(state)}&agentid=${enc(agentId)}#wechat_redirect`;
      }
      return `https://login.work.weixin.qq.com/wwlogin/sso/login?login_type=CorpApp&appid=${enc(corpId)}&agentid=${enc(agentId)}&redirect_uri=${enc(redirectUri)}&state=${enc(state)}`;
    }
    case 'wecom-third': {
      const suiteId = str(site.oauthWecomThirdSuiteId);
      return `https://login.work.weixin.qq.com/wwlogin/sso/login?login_type=ServiceApp&appid=${enc(suiteId)}&redirect_uri=${enc(redirectUri)}&state=${enc(state)}`;
    }
    case 'qq': {
      const appId = str(site.oauthQqId);
      return `https://graph.qq.com/oauth2.0/authorize?response_type=code&client_id=${enc(appId)}&redirect_uri=${enc(redirectUri)}&scope=get_user_info&state=${enc(state)}`;
    }
    case 'dingtalk': {
      const clientId = str(site.oauthDingtalkClientId);
      return `https://login.dingtalk.com/oauth2/auth?redirect_uri=${enc(redirectUri)}&response_type=code&client_id=${enc(clientId)}&scope=openid&state=${enc(state)}&prompt=consent`;
    }
    case 'feishu': {
      const appId = str(site.oauthFeishuAppId);
      return `https://open.feishu.cn/open-apis/authen/v1/authorize?app_id=${enc(appId)}&redirect_uri=${enc(redirectUri)}&state=${enc(state)}`;
    }
    case 'baidu': {
      const apiKey = str(site.oauthBaiduApiKey);
      return `https://openapi.baidu.com/oauth/2.0/authorize?response_type=code&client_id=${enc(apiKey)}&redirect_uri=${enc(redirectUri)}&scope=basic&state=${enc(state)}`;
    }
    case 'weibo': {
      const clientId = str(site.oauthWeiboClientId);
      return `https://api.weibo.com/oauth2/authorize?client_id=${enc(clientId)}&redirect_uri=${enc(redirectUri)}&response_type=code&state=${enc(state)}`;
    }
    case 'aliyun': {
      const clientId = str(site.oauthAliyunClientId);
      return `https://signin.aliyun.com/oauth2/v1/auth?response_type=code&client_id=${enc(clientId)}&redirect_uri=${enc(redirectUri)}&scope=openid&state=${enc(state)}`;
    }
    default:
      throw new Error('不支持的登录方式');
  }
}

async function readResponse(res: Response): Promise<{ text: string; json: any }> {
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { text, json };
}

async function requestJson(
  url: string,
  init?: RequestInit
): Promise<any> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  const { json, text } = await readResponse(res);
  if (!res.ok) {
    const message =
      (json && (json.errmsg || json.error_description || json.msg || json.message)) ||
      json?.error ||
      `请求失败 HTTP ${res.status}`;
    throw new Error(String(message));
  }
  return json ?? text;
}

/** 从回调 code 换取第三方用户资料 统一为 SocialProfile */
export async function completeSocialLogin(
  site: SiteSetting,
  id: SocialSigninId,
  opts: { code: string; redirectUri: string; params: URLSearchParams }
): Promise<SocialProfile> {
  const { code, redirectUri, params } = opts;
  if (!code) throw new Error('缺少授权码');

  switch (id) {
    /* ───────── 微信公众号网页授权 ───────── */
    case 'wechat-mp': {
      const appId = str(site.oauthWechatMpId);
      const secret = str(site.oauthWechatMpSecret);
      const tokenRes = await requestJson(
        `https://api.weixin.qq.com/sns/oauth2/access_token?appid=${encodeURIComponent(appId)}&secret=${encodeURIComponent(secret)}&code=${encodeURIComponent(code)}&grant_type=authorization_code`
      );
      if (!tokenRes?.access_token || !tokenRes?.openid) {
        throw new Error(tokenRes?.errmsg || '获取微信公众号 access_token 失败');
      }
      const info = await requestJson(
        `https://api.weixin.qq.com/sns/userinfo?access_token=${encodeURIComponent(tokenRes.access_token)}&openid=${encodeURIComponent(tokenRes.openid)}&lang=zh_CN`
      );
      if (!info?.openid) throw new Error(info?.errmsg || '获取微信用户信息失败');
      return {
        id: String(info.openid),
        name: String(info.nickname || info.openid),
        image: typeof info.headimgurl === 'string' ? info.headimgurl : undefined,
        unionId: typeof info.unionid === 'string' ? info.unionid : undefined,
        gender: info.sex,
        province: typeof info.province === 'string' ? info.province : undefined,
        city: typeof info.city === 'string' ? info.city : undefined,
        country: typeof info.country === 'string' ? info.country : undefined,
        raw: { userinfo: info },
      };
    }

    /* ───────── 企业微信（自建应用） ───────── */
    case 'wecom': {
      const corpId = str(site.oauthWecomCorpId);
      const secret = str(site.oauthWecomSecret);
      const tokenRes = await requestJson(
        `https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${encodeURIComponent(corpId)}&corpsecret=${encodeURIComponent(secret)}`
      );
      if (!tokenRes?.access_token) {
        throw new Error(tokenRes?.errmsg || '获取企业微信 access_token 失败');
      }
      const authRes = await requestJson(
        `https://qyapi.weixin.qq.com/cgi-bin/auth/getuserinfo?access_token=${encodeURIComponent(tokenRes.access_token)}&code=${encodeURIComponent(code)}`
      );
      const userid = authRes?.userid || authRes?.UserId;
      if (!userid) throw new Error(authRes?.errmsg || '获取企业微信用户身份失败');
      let profile: SocialProfile = { id: String(userid), name: String(userid) };
      try {
        const detail = await requestJson(
          `https://qyapi.weixin.qq.com/cgi-bin/user/get?access_token=${encodeURIComponent(tokenRes.access_token)}&userid=${encodeURIComponent(userid)}`
        );
        if (detail && !detail.errcode) {
          profile = {
            id: String(userid),
            name: String(detail.name || userid),
            email: detail.biz_mail || detail.email || undefined,
            image: detail.avatar || detail.thumb_avatar || undefined,
            phone: detail.mobile || undefined,
            gender: detail.gender,
            raw: { auth: authRes, userinfo: detail },
          };
        }
      } catch {
        /* 无通讯录读取权限时仅使用 userid 作为身份 */
      }
      return profile;
    }

    /* ───────── 企业微信（第三方应用 / 服务商代开发） ───────── */
    case 'wecom-third': {
      const suiteId = str(site.oauthWecomThirdSuiteId);
      const suiteSecret = str(site.oauthWecomThirdSuiteSecret);
      let suiteToken = getWecomSuiteToken(suiteId);
      if (!suiteToken) {
        const suiteTicket = getWecomSuiteTicket(suiteId);
        if (!suiteTicket) {
          throw new Error('尚未收到企业微信 suite_ticket 请检查数据回调地址配置');
        }
        const tokenRes = await requestJson(
          'https://qyapi.weixin.qq.com/cgi-bin/service/get_suite_token',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              suite_id: suiteId,
              suite_secret: suiteSecret,
              suite_ticket: suiteTicket,
            }),
          }
        );
        if (!tokenRes?.suite_access_token) {
          throw new Error(tokenRes?.errmsg || '获取企业微信 suite_access_token 失败');
        }
        suiteToken = String(tokenRes.suite_access_token);
        setWecomSuiteToken(suiteId, suiteToken, Number(tokenRes.expires_in) || 7200);
      }
      const authCode = code;
      const authRes = await requestJson(
        `https://qyapi.weixin.qq.com/cgi-bin/service/auth/getuserinfo3rd?suite_access_token=${encodeURIComponent(suiteToken)}&auth_code=${encodeURIComponent(authCode)}`
      );
      const userid = authRes?.open_userid || authRes?.userid;
      if (!userid) throw new Error(authRes?.errmsg || '获取企业微信第三方用户身份失败');
      let profile: SocialProfile = { id: String(userid), name: String(authRes?.userid || userid) };
      const userTicket = typeof authRes?.user_ticket === 'string' ? authRes.user_ticket : '';
      if (userTicket) {
        try {
          const detail = await requestJson(
            `https://qyapi.weixin.qq.com/cgi-bin/service/auth/getuserdetail3rd?suite_access_token=${encodeURIComponent(suiteToken)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ user_ticket: userTicket }),
            }
          );
          if (detail && !detail.errcode) {
            profile = {
              id: String(userid),
              name: String(detail.name || authRes?.userid || userid),
              email: detail.biz_mail || detail.email || undefined,
              image: detail.avatar || undefined,
              phone: detail.mobile || undefined,
              gender: detail.gender,
              raw: { auth: authRes, userinfo: detail },
            };
          }
        } catch {
          /* 获取详情失败时仅使用 open_userid 作为身份 */
        }
      }
      return profile;
    }

    /* ───────── QQ 互联 ───────── */
    case 'qq': {
      const appId = str(site.oauthQqId);
      const appKey = str(site.oauthQqKey);
      const tokenRaw = await requestJson(
        `https://graph.qq.com/oauth2.0/token?grant_type=authorization_code&client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appKey)}&code=${encodeURIComponent(code)}&redirect_uri=${encodeURIComponent(redirectUri)}&fmt=json`
      );
      let tokenRes = tokenRaw;
      if (typeof tokenRaw === 'string') {
        try {
          const m = tokenRaw.trim().match(/^callback\(([\s\S]*)\);?$/);
          tokenRes = m ? JSON.parse(m[1]) : Object.fromEntries(new URLSearchParams(tokenRaw));
        } catch {
          tokenRes = null;
        }
      }
      if (!tokenRes?.access_token) {
        throw new Error(tokenRes?.error_description || tokenRes?.error || '获取 QQ access_token 失败');
      }
      const meRaw = await requestJson(
        `https://graph.qq.com/oauth2.0/me?access_token=${encodeURIComponent(tokenRes.access_token)}&fmt=json`
      );
      let me = meRaw;
      if (typeof meRaw === 'string') {
        try {
          const m = meRaw.trim().match(/^callback\(([\s\S]*)\);?$/);
          me = m ? JSON.parse(m[1]) : null;
        } catch {
          me = null;
        }
      }
      const openid = me?.openid;
      if (!openid) throw new Error(me?.error_description || '获取 QQ openid 失败');
      let profile: SocialProfile = { id: String(openid), name: `QQ用户_${String(openid).slice(-6)}` };
      try {
        const info = await requestJson(
          `https://graph.qq.com/user/get_user_info?access_token=${encodeURIComponent(tokenRes.access_token)}&oauth_consumer_key=${encodeURIComponent(appId)}&openid=${encodeURIComponent(openid)}&fmt=json`
        );
        if (info && info.ret === 0) {
          profile = {
            id: String(openid),
            name: String(info.nickname || profile.name),
            image: info.figureurl_qq_2 || info.figureurl_qq_1 || undefined,
            unionId:
              typeof me?.unionid === 'string'
                ? me.unionid
                : typeof info.unionid === 'string'
                  ? info.unionid
                  : undefined,
            gender: info.gender,
            province: typeof info.province === 'string' ? info.province : undefined,
            city: typeof info.city === 'string' ? info.city : undefined,
            raw: { me, userinfo: info },
          };
        }
      } catch {
        /* 获取昵称失败时保留 openid 身份 */
      }
      return profile;
    }

    /* ───────── 钉钉 ───────── */
    case 'dingtalk': {
      const clientId = str(site.oauthDingtalkClientId);
      const clientSecret = str(site.oauthDingtalkClientSecret);
      const tokenRes = await requestJson('https://api.dingtalk.com/v1.0/oauth2/userAccessToken', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId,
          clientSecret,
          code,
          grantType: 'authorization_code',
        }),
      });
      if (!tokenRes?.accessToken) throw new Error(tokenRes?.message || '获取钉钉用户 Token 失败');
      const info = await requestJson('https://api.dingtalk.com/v1.0/contact/users/me', {
        headers: { 'x-acs-dingtalk-access-token': String(tokenRes.accessToken) },
      });
      const dingId = info?.unionId || info?.openId;
      if (!dingId) throw new Error(info?.message || '获取钉钉用户信息失败');
      return {
        id: String(dingId),
        name: String(info.nick || info.mobile || dingId),
        email: typeof info.email === 'string' && info.email ? info.email : undefined,
        image: typeof info.avatarUrl === 'string' ? info.avatarUrl : undefined,
        unionId: typeof info.unionId === 'string' ? info.unionId : undefined,
        phone: typeof info.mobile === 'string' ? info.mobile : undefined,
        raw: { userinfo: info },
      };
    }

    /* ───────── 飞书（自建应用） ───────── */
    case 'feishu': {
      const appId = str(site.oauthFeishuAppId);
      const appSecret = str(site.oauthFeishuAppSecret);
      const appTokenRes = await requestJson(
        'https://open.feishu.cn/open-apis/auth/v3/app_access_token/internal',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
        }
      );
      if (!appTokenRes?.app_access_token) {
        throw new Error(appTokenRes?.msg || '获取飞书 app_access_token 失败');
      }
      const userTokenRes = await requestJson('https://open.feishu.cn/open-apis/authen/v1/access_token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${appTokenRes.app_access_token}`,
        },
        body: JSON.stringify({ grant_type: 'authorization_code', code }),
      });
      const tokenData = userTokenRes?.data ?? userTokenRes;
      if (!tokenData?.access_token) {
        throw new Error(userTokenRes?.msg || '获取飞书用户 Token 失败');
      }
      let data = tokenData;
      let rawUserInfo: Record<string, unknown> | null = null;
      try {
        const infoRes = await requestJson('https://open.feishu.cn/open-apis/authen/v1/user_info', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        if (infoRes?.data) {
          data = { ...tokenData, ...infoRes.data };
          rawUserInfo = infoRes.data;
        }
      } catch {
        /* 获取用户详情失败时回退到 Token 返回的 open_id */
      }
      const openId = data.open_id || data.union_id || data.user_id;
      if (!openId) throw new Error('获取飞书用户标识失败');
      return {
        id: String(openId),
        name: String(data.name || data.en_name || openId),
        email:
          typeof data.email === 'string' && data.email
            ? data.email
            : typeof data.enterprise_email === 'string' && data.enterprise_email
              ? data.enterprise_email
              : undefined,
        image: typeof data.avatar_url === 'string' ? data.avatar_url : undefined,
        unionId: typeof data.union_id === 'string' ? data.union_id : undefined,
        phone: typeof data.mobile === 'string' && data.mobile ? data.mobile : undefined,
        raw: {
          userinfo:
            rawUserInfo ??
            ({
              open_id: data.open_id,
              union_id: data.union_id,
              user_id: data.user_id,
              name: data.name,
              en_name: data.en_name,
              email: data.email,
              enterprise_email: data.enterprise_email,
              mobile: data.mobile,
              avatar_url: data.avatar_url,
              avatar_thumb: data.avatar_thumb,
              avatar_middle: data.avatar_middle,
              avatar_big: data.avatar_big,
              tenant_key: data.tenant_key,
            } as Record<string, unknown>),
        },
      };
    }

    /* ───────── 百度开放平台 ───────── */
    case 'baidu': {
      const apiKey = str(site.oauthBaiduApiKey);
      const secretKey = str(site.oauthBaiduSecretKey);
      const tokenRes = await requestJson(
        `https://openapi.baidu.com/oauth/2.0/token?grant_type=authorization_code&code=${encodeURIComponent(code)}&client_id=${encodeURIComponent(apiKey)}&client_secret=${encodeURIComponent(secretKey)}&redirect_uri=${encodeURIComponent(redirectUri)}`
      );
      if (!tokenRes?.access_token) {
        throw new Error(tokenRes?.error_description || '获取百度 access_token 失败');
      }
      const info = await requestJson(
        `https://openapi.baidu.com/rest/2.0/passport/users/getInfo?access_token=${encodeURIComponent(tokenRes.access_token)}&get_unionid=1`
      );
      if (info?.error_msg || info?.error_code) {
        throw new Error(String(info.error_msg || '获取百度用户信息失败'));
      }
      const baiduId = info?.openid || info?.unionid;
      if (!baiduId) throw new Error('获取百度用户标识失败');
      return {
        id: String(baiduId),
        name: String(info.uname || info.username || baiduId),
        image:
          typeof info.portrait === 'string' && /^https?:\/\//i.test(info.portrait)
            ? info.portrait
            : undefined,
        unionId: typeof info.unionid === 'string' ? info.unionid : undefined,
        raw: { userinfo: info },
      };
    }

    /* ───────── 微博开放平台 ───────── */
    case 'weibo': {
      const clientId = str(site.oauthWeiboClientId);
      const clientSecret = str(site.oauthWeiboClientSecret);
      const tokenRes = await requestJson('https://api.weibo.com/oauth2/access_token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
        }).toString(),
      });
      if (!tokenRes?.access_token || !tokenRes?.uid) {
        throw new Error(tokenRes?.error_description || '获取微博 access_token 失败');
      }
      const info = await requestJson(
        `https://api.weibo.com/2/users/show.json?access_token=${encodeURIComponent(tokenRes.access_token)}&uid=${encodeURIComponent(String(tokenRes.uid))}`
      );
      if (info?.error || info?.error_code) {
        throw new Error(String(info.error || '获取微博用户信息失败'));
      }
      const weiboId = info?.idstr || String(tokenRes.uid);
      return {
        id: weiboId,
        name: String(info.screen_name || info.name || weiboId),
        image: info.avatar_large || info.profile_image_url || undefined,
        unionId: typeof info.unionid === 'string' ? info.unionid : undefined,
        gender: info.gender,
        province: typeof info.province === 'string' ? info.province : undefined,
        city: typeof info.city === 'string' ? info.city : undefined,
        raw: { userinfo: info },
      };
    }

    /* ───────── 阿里云 ───────── */
    case 'aliyun': {
      const clientId = str(site.oauthAliyunClientId);
      const clientSecret = str(site.oauthAliyunClientSecret);
      const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
      const tokenRes = await requestJson('https://oauth.aliyun.com/v1/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          Authorization: `Basic ${basic}`,
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          client_id: clientId,
        }).toString(),
      });
      if (!tokenRes?.access_token) {
        throw new Error(tokenRes?.error_description || '获取阿里云 access_token 失败');
      }
      const info = await requestJson('https://oauth.aliyun.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokenRes.access_token}` },
      });
      const aliId = info?.aid || info?.sub || info?.uid || info?.login_name;
      if (!aliId) throw new Error('获取阿里云用户标识失败');
      return {
        id: String(aliId),
        name: String(info.login_name || info.name || aliId),
        email: typeof info.email === 'string' && info.email ? info.email : undefined,
        image:
          typeof info.avatar === 'string'
            ? info.avatar
            : typeof info.avatar_url === 'string'
              ? info.avatar_url
              : undefined,
        unionId: typeof info.sub === 'string' ? info.sub : undefined,
        phone:
          typeof info.mobile === 'string'
            ? info.mobile
            : typeof info.phone === 'string'
              ? info.phone
              : undefined,
        raw: { userinfo: info },
      };
    }

    default:
      throw new Error('不支持的登录方式');
  }
}

/** 供回调路由读取额外参数（企业微信可能返回 auth_code） */
export function pickSocialCode(params: URLSearchParams): string {
  return params.get('code') || params.get('auth_code') || '';
}
