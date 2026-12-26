// 身份认证方式元数据（服务端与客户端共用）
// 新增认证方式只需在这里登记 列表页与详情设置页自动生成

export type ProviderKey =
  | 'password'
  | 'passkey'
  | 'authenticator'
  | 'email-code'
  | 'sms-code'
  | 'ldap'
  | 'github'
  | 'google'
  | 'wechat'
  | 'wechat-mp'
  | 'wecom'
  | 'wecom-third'
  | 'qq'
  | 'dingtalk'
  | 'feishu'
  | 'baidu'
  | 'weibo'
  | 'aliyun';

export type AuthToggleKey =
  | 'enablePasskey'
  | 'enableAuthenticator'
  | 'enableEmailCode'
  | 'enableSmsCode'
  | 'enableLdap'
  | 'enableOAuthGithub'
  | 'enableOAuthGoogle'
  | 'enableOAuthWechat'
  | 'enableOAuthWechatMp'
  | 'enableOAuthWecom'
  | 'enableOAuthWecomThird'
  | 'enableOAuthQq'
  | 'enableOAuthDingtalk'
  | 'enableOAuthFeishu'
  | 'enableOAuthBaidu'
  | 'enableOAuthWeibo'
  | 'enableOAuthAliyun';

export type OAuthProviderKey =
  | 'github'
  | 'google'
  | 'wechat'
  | 'wechat-mp'
  | 'wecom'
  | 'wecom-third'
  | 'qq'
  | 'dingtalk'
  | 'feishu'
  | 'baidu'
  | 'weibo'
  | 'aliyun';

/** 身份认证页初始状态（服务端计算后传入客户端） */
export interface AuthProviderState {
  toggles: Record<AuthToggleKey, boolean>;
  mailReady: boolean;
  smsReady: boolean;
  oauthConfigured: Record<OAuthProviderKey, boolean>;
}

export interface ProviderFieldDef {
  key: string;
  label: string;
  placeholder?: string;
  /** 密钥字段：服务端脱敏不下发，留空保存表示保留原值 */
  secret?: boolean;
  hint?: string;
  /** 与其它字段并排显示（两列网格） */
  half?: boolean;
  textarea?: boolean;
  /** 字段类型：text 默认 | select 下拉 | switch 开关 */
  type?: 'text' | 'select' | 'switch';
  options?: Array<{ value: string; label: string }>;
  /** 动态选项来源：roles 表示后台角色列表 */
  optionsSource?: 'roles';
  /** 数据库为空时的初始值 */
  defaultValue?: string;
}

export interface ProviderMeta {
  key: ProviderKey;
  title: string;
  description: string;
  group: 'form' | 'oauth2';
  /** 该认证方式的启停开关字段，没有表示始终启用不可停用 */
  toggleKey?: AuthToggleKey;
  /** 开关依赖的通知通道（未就绪时开关禁用） */
  requireChannel?: 'mail' | 'sms';
  fields?: ProviderFieldDef[];
  /** OAuth2 回调地址路径 */
  callbackPath?: string;
  /** 第三方平台应用申请 / 开发者后台地址 */
  applyUrl?: string;
  /** 详情页补充说明 */
  notes?: string[];
}

/** 第三方 OAuth2 登录方式通用的「登录二次验证」开关字段 默认开启 */
function oauthTwoFactorField(key: string): ProviderFieldDef {
  return {
    key,
    label: '登录二次验证',
    type: 'switch',
    defaultValue: 'true',
    hint: '仅在「设置 → 用户 → 登录」的登录双重验证总开关开启时生效 开启后该方式登录需要再完成二次验证 默认开启',
  };
}

export const AUTH_PROVIDERS: ProviderMeta[] = [
  {
    key: 'password',
    title: '密码登录',
    description: '使用用户名或邮箱与密码登录 站点基础登录方式始终可用',
    group: 'form',
    notes: ['密码登录是全站基础认证方式 无法停用', '忘记密码可通过邮箱或短信验证码重置'],
  },
  {
    key: 'passkey',
    title: '通行密钥',
    description: '使用 WebAuthn / Passkey（指纹、面容、安全密钥）免密登录 需在 HTTPS 或 localhost 下使用',
    group: 'form',
    toggleKey: 'enablePasskey',
    notes: [
      '关闭后登录页不再显示通行密钥入口 个人中心不再支持添加与查看',
      '已绑定的通行密钥会保留 重新开启后即可继续使用',
    ],
  },
  {
    key: 'authenticator',
    title: 'Authenticator 验证器',
    description: '使用 Google Authenticator 等验证器应用生成的一次性验证码登录 也可作为密码登录的双重验证',
    group: 'form',
    toggleKey: 'enableAuthenticator',
    notes: [
      '关闭后登录页不再显示验证器登录入口 个人中心不再支持绑定与查看',
      '已绑定的验证器会保留 一个密钥可同时绑定多个设备',
    ],
  },
  {
    key: 'email-code',
    title: '邮箱验证码',
    description: '使用邮箱验证码快捷登录 需要先在通知设置中配置可用的邮件通道',
    group: 'form',
    toggleKey: 'enableEmailCode',
    requireChannel: 'mail',
    notes: ['邮件通道在「设置 → 通知」中配置', '关闭后登录页不再显示邮箱验证码登录入口 不影响邮件通知发送'],
  },
  {
    key: 'sms-code',
    title: '短信验证码',
    description: '使用手机短信验证码快捷登录 需要先在通知设置中配置可用的短信通道',
    group: 'form',
    toggleKey: 'enableSmsCode',
    requireChannel: 'sms',
    notes: ['短信通道在「设置 → 通知」中配置', '关闭后登录页不再显示短信验证码登录入口 不影响短信通知发送'],
  },
  {
    key: 'ldap',
    title: 'LDAP 认证',
    description: '使用目录服务账号密码登录 支持在个人中心绑定 LDAP 账号',
    group: 'form',
    toggleKey: 'enableLdap',
    fields: [
      { key: 'ldapUrl', label: 'LDAP 地址', placeholder: 'ldap://127.0.0.1:389' },
      {
        key: 'ldapSearchScope',
        label: '搜索范围',
        type: 'select',
        defaultValue: 'sub',
        half: true,
        options: [
          { value: 'sub', label: '子树（包含所有下级目录）' },
          { value: 'one', label: '仅一级（不递归下级）' },
        ],
        hint: '从 Base DN 向下搜索用户时的范围',
      },
      { key: 'ldapBindDn', label: 'Bind DN', placeholder: 'cn=admin,dc=example,dc=com', half: true },
      { key: 'ldapBindPassword', label: 'Bind 密码', secret: true, half: true },
      { key: 'ldapBaseDn', label: 'Base DN', placeholder: 'ou=users,dc=example,dc=com' },
      {
        key: 'ldapUserFilter',
        label: '用户过滤器',
        placeholder: '(uid={username})',
        hint: '{username} 会被替换为登录时输入的用户名 留空时按用户名属性自动生成',
      },
      {
        key: 'ldapUsernameAttr',
        label: '用户名属性',
        placeholder: 'uid',
        half: true,
        hint: '登录名与身份标识对应属性 如 uid / sAMAccountName / cn 默认 uid',
      },
      { key: 'ldapEmailAttr', label: '邮箱属性', placeholder: 'mail', half: true, hint: '默认 mail' },
      {
        key: 'ldapDisplayNameAttr',
        label: '显示名属性',
        placeholder: 'cn',
        half: true,
        hint: '默认 cn 如 displayName',
      },
      {
        key: 'ldapAutoCreate',
        label: '自动创建本地账号',
        type: 'switch',
        half: true,
        hint: 'LDAP 验证通过但站内没有对应账号时 自动创建并绑定',
      },
      {
        key: 'ldapDefaultRole',
        label: '自动创建默认角色',
        type: 'select',
        optionsSource: 'roles',
        defaultValue: '',
        half: true,
        hint: '留空使用注册默认角色 不允许授予超级管理员',
      },
    ],
    notes: [
      '支持在登录页使用 LDAP 账号密码登录 并自动绑定同名的本地账号',
      '开启自动创建本地账号后 首次登录会按 LDAP 属性建号并授予默认角色',
      '关闭开关后登录页不再显示 LDAP 入口 已绑定的身份保留',
    ],
  },
  {
    key: 'github',
    title: 'GitHub',
    description: '使用 GitHub 账号 OAuth2 授权登录 仅允许已存在的本地账号登录',
    group: 'oauth2',
    toggleKey: 'enableOAuthGithub',
    callbackPath: '/api/auth/callback/github',
    applyUrl: 'https://github.com/settings/developers',
    fields: [
      { key: 'oauthGithubId', label: 'Client ID' },
      { key: 'oauthGithubSecret', label: 'Client Secret', secret: true },
      oauthTwoFactorField('oauthGithubRequireTwoFactor'),
    ],
    notes: [
      '在 GitHub 开发者设置中创建 OAuth App 并将回调地址填写为上面的地址',
      '首次登录需要先使用本地账号登录并在个人中心完成绑定',
    ],
  },
  {
    key: 'google',
    title: 'Google',
    description: '使用 Google 账号 OAuth2 授权登录 按邮箱匹配已存在的本地账号',
    group: 'oauth2',
    toggleKey: 'enableOAuthGoogle',
    callbackPath: '/api/auth/callback/google',
    applyUrl: 'https://console.cloud.google.com/apis/credentials',
    fields: [
      { key: 'oauthGoogleId', label: 'Client ID' },
      { key: 'oauthGoogleSecret', label: 'Client Secret', secret: true },
      oauthTwoFactorField('oauthGoogleRequireTwoFactor'),
    ],
    notes: [
      '在 Google Cloud Console 创建 OAuth 2.0 客户端并将回调地址填写为上面的地址',
      '仅允许邮箱与本地账号一致的用户登录',
    ],
  },
  {
    key: 'wechat',
    title: '微信',
    description: '使用微信开放平台网站应用 OAuth2 授权登录',
    group: 'oauth2',
    toggleKey: 'enableOAuthWechat',
    callbackPath: '/api/auth/callback/wechat',
    applyUrl: 'https://open.weixin.qq.com/',
    fields: [
      { key: 'oauthWechatId', label: '微信 AppID' },
      { key: 'oauthWechatSecret', label: '微信 AppSecret', secret: true },
      oauthTwoFactorField('oauthWechatRequireTwoFactor'),
    ],
    notes: [
      '在微信开放平台创建网站应用并将回调地址填写为上面的地址',
      '首次登录需要先使用本地账号登录并在个人中心完成绑定',
    ],
  },
  {
    key: 'wechat-mp',
    title: '微信公众号',
    description: '使用已认证公众号的网页授权登录 仅支持在微信客户端内打开登录页',
    group: 'oauth2',
    toggleKey: 'enableOAuthWechatMp',
    callbackPath: '/api/auth/social/callback/wechat-mp',
    applyUrl: 'https://mp.weixin.qq.com/',
    fields: [
      { key: 'oauthWechatMpId', label: '公众号 AppID' },
      { key: 'oauthWechatMpSecret', label: '公众号 AppSecret', secret: true },
      oauthTwoFactorField('oauthWechatMpRequireTwoFactor'),
    ],
    notes: [
      '在微信公众平台 设置与开发 → 公众号设置 → 功能设置 中配置网页授权域名',
      '公众号网页授权需要在微信客户端内访问登录页 电脑端扫码登录请使用微信开放平台方式',
    ],
  },
  {
    key: 'wecom',
    title: '企业微信',
    description: '企业微信自建应用登录 支持企业微信内静默授权与电脑端扫码登录',
    group: 'oauth2',
    toggleKey: 'enableOAuthWecom',
    callbackPath: '/api/auth/social/callback/wecom',
    applyUrl: 'https://work.weixin.qq.com/',
    fields: [
      { key: 'oauthWecomCorpId', label: '企业 ID（CorpID）' },
      { key: 'oauthWecomAgentId', label: '应用 AgentId', half: true },
      { key: 'oauthWecomSecret', label: '应用 Secret', secret: true, half: true },
      oauthTwoFactorField('oauthWecomRequireTwoFactor'),
    ],
    notes: [
      '在企业微信管理后台创建自建应用 并配置可信域名与网页授权域名',
      '回调地址填写为上面的地址 用户标识使用成员 UserID 有通讯录权限时同步姓名与邮箱',
    ],
  },
  {
    key: 'wecom-third',
    title: '企业微信第三方',
    description: '企业微信第三方应用 / 服务商代开发登录 通过 suite_ticket 换取授权',
    group: 'oauth2',
    toggleKey: 'enableOAuthWecomThird',
    callbackPath: '/api/auth/social/callback/wecom-third',
    applyUrl: 'https://open.work.weixin.qq.com/',
    fields: [
      { key: 'oauthWecomThirdSuiteId', label: 'SuiteID' },
      { key: 'oauthWecomThirdSuiteSecret', label: 'SuiteSecret', secret: true },
      { key: 'oauthWecomThirdToken', label: '回调 Token', half: true },
      { key: 'oauthWecomThirdEncodingAesKey', label: '回调 EncodingAESKey', secret: true, half: true },
      oauthTwoFactorField('oauthWecomThirdRequireTwoFactor'),
    ],
    notes: [
      '在企业微信服务商后台把数据回调 URL 设置为站点地址 + /api/auth/social/wecom-third/notify',
      '需要企业微信成功推送 suite_ticket 后才能登录 回调 Token 与 EncodingAESKey 需与后台一致',
      '用户标识使用 open_userid 有 user_ticket 时同步姓名与邮箱',
    ],
  },
  {
    key: 'qq',
    title: 'QQ',
    description: '使用 QQ 互联 OAuth2 登录 用户标识为 openid',
    group: 'oauth2',
    toggleKey: 'enableOAuthQq',
    callbackPath: '/api/auth/social/callback/qq',
    applyUrl: 'https://connect.qq.com/',
    fields: [
      { key: 'oauthQqId', label: 'QQ AppID' },
      { key: 'oauthQqKey', label: 'QQ AppKey', secret: true },
      oauthTwoFactorField('oauthQqRequireTwoFactor'),
    ],
    notes: [
      '在 QQ 互联创建网站应用并将回调地址填写为上面的地址',
      'QQ 用户信息不包含邮箱 需要已有对应第三方绑定才能登录',
    ],
  },
  {
    key: 'dingtalk',
    title: '钉钉',
    description: '使用钉钉开放平台 OAuth2 登录 支持内部应用与扫码授权',
    group: 'oauth2',
    toggleKey: 'enableOAuthDingtalk',
    callbackPath: '/api/auth/social/callback/dingtalk',
    applyUrl: 'https://open.dingtalk.com/',
    fields: [
      { key: 'oauthDingtalkClientId', label: 'Client ID（AppKey）' },
      { key: 'oauthDingtalkClientSecret', label: 'Client Secret（AppSecret）', secret: true },
      oauthTwoFactorField('oauthDingtalkRequireTwoFactor'),
    ],
    notes: [
      '在钉钉开发者后台创建应用 并配置回调域名为站点地址',
      '回调地址填写为上面的地址 用户标识优先 unionId',
    ],
  },
  {
    key: 'feishu',
    title: '飞书',
    description: '使用飞书自建应用 OAuth2 登录 支持获取姓名 邮箱与头像',
    group: 'oauth2',
    toggleKey: 'enableOAuthFeishu',
    callbackPath: '/api/auth/social/callback/feishu',
    applyUrl: 'https://open.feishu.cn/app',
    fields: [
      { key: 'oauthFeishuAppId', label: 'App ID' },
      { key: 'oauthFeishuAppSecret', label: 'App Secret', secret: true },
      oauthTwoFactorField('oauthFeishuRequireTwoFactor'),
    ],
    notes: [
      '在飞书开放平台创建自建应用 开启网页授权并配置重定向 URL 为上面的地址',
      '用户标识使用 open_id 需要通讯录权限时才能读取邮箱',
    ],
  },
  {
    key: 'baidu',
    title: '百度',
    description: '使用百度开放平台 OAuth2 授权登录',
    group: 'oauth2',
    toggleKey: 'enableOAuthBaidu',
    callbackPath: '/api/auth/social/callback/baidu',
    applyUrl: 'https://developer.baidu.com/',
    fields: [
      { key: 'oauthBaiduApiKey', label: 'API Key（Client ID）' },
      { key: 'oauthBaiduSecretKey', label: 'Secret Key', secret: true },
      oauthTwoFactorField('oauthBaiduRequireTwoFactor'),
    ],
    notes: [
      '在百度开发者中心创建应用并将回调地址填写为上面的地址',
      '百度基础权限不返回邮箱 需要已有对应第三方绑定才能登录',
    ],
  },
  {
    key: 'weibo',
    title: '微博',
    description: '使用微博开放平台 OAuth2 登录',
    group: 'oauth2',
    toggleKey: 'enableOAuthWeibo',
    callbackPath: '/api/auth/social/callback/weibo',
    applyUrl: 'https://open.weibo.com/',
    fields: [
      { key: 'oauthWeiboClientId', label: 'App Key' },
      { key: 'oauthWeiboClientSecret', label: 'App Secret', secret: true },
      oauthTwoFactorField('oauthWeiboRequireTwoFactor'),
    ],
    notes: [
      '在微博开放平台创建网站应用并将回调地址填写为上面的地址',
      '微博用户信息不包含邮箱 需要已有对应第三方绑定才能登录',
    ],
  },
  {
    key: 'aliyun',
    title: '阿里云',
    description: '使用阿里云 OAuth2 授权登录',
    group: 'oauth2',
    toggleKey: 'enableOAuthAliyun',
    callbackPath: '/api/auth/social/callback/aliyun',
    applyUrl: 'https://ram.console.aliyun.com/oauth2/apps',
    fields: [
      { key: 'oauthAliyunClientId', label: 'Client ID' },
      { key: 'oauthAliyunClientSecret', label: 'Client Secret', secret: true },
      oauthTwoFactorField('oauthAliyunRequireTwoFactor'),
    ],
    notes: [
      '在阿里云 RAM 访问控制中创建 OAuth 应用并将回调地址填写为上面的地址',
      '用户标识使用 aid 返回邮箱时按邮箱匹配本地账号并自动绑定',
    ],
  },
];

export const PROVIDER_MAP: Record<ProviderKey, ProviderMeta> = AUTH_PROVIDERS.reduce(
  (acc, item) => {
    acc[item.key] = item;
    return acc;
  },
  {} as Record<ProviderKey, ProviderMeta>
);

export function isProviderKey(value: string): value is ProviderKey {
  return value in PROVIDER_MAP;
}
