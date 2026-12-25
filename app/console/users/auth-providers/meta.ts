// 身份认证方式元数据（服务端与客户端共用）
// 新增认证方式只需在这里登记 列表页与详情设置页自动生成

export type ProviderKey =
  | 'password'
  | 'passkey'
  | 'authenticator'
  | 'two-factor'
  | 'email-code'
  | 'sms-code'
  | 'ldap'
  | 'github'
  | 'google'
  | 'wechat'
  | 'oauth2';

export type AuthToggleKey =
  | 'enablePasskey'
  | 'enableAuthenticator'
  | 'loginTwoFactorEnabled'
  | 'enableEmailCode'
  | 'enableSmsCode'
  | 'enableLdap'
  | 'enableOAuthGithub'
  | 'enableOAuthGoogle'
  | 'enableOAuthWechat'
  | 'enableOAuth2';

export type OAuthProviderKey = 'github' | 'google' | 'wechat' | 'oauth2';

/** 身份认证页初始状态（服务端计算后传入客户端） */
export interface AuthProviderState {
  toggles: Record<AuthToggleKey, boolean>;
  mailReady: boolean;
  smsReady: boolean;
  oauthConfigured: Record<OAuthProviderKey, boolean>;
  oauth2Name: string;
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
  /** 详情页补充说明 */
  notes?: string[];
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
    key: 'two-factor',
    title: '登录双重验证',
    description: '密码或 LDAP 登录成功后需再输入 Authenticator 动态码或邮箱 / 短信验证码',
    group: 'form',
    toggleKey: 'loginTwoFactorEnabled',
    notes: [
      '已绑定 Authenticator 验证器时优先使用验证器动态码',
      '未绑定验证器时按邮箱、短信的顺序选择可用通道',
      '未配置任何可用验证通道时该开关不生效 避免锁死登录',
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
    fields: [
      { key: 'oauthGithubId', label: 'Client ID' },
      { key: 'oauthGithubSecret', label: 'Client Secret', secret: true },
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
    fields: [
      { key: 'oauthGoogleId', label: 'Client ID' },
      { key: 'oauthGoogleSecret', label: 'Client Secret', secret: true },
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
    fields: [
      { key: 'oauthWechatId', label: '微信 AppID' },
      { key: 'oauthWechatSecret', label: '微信 AppSecret', secret: true },
    ],
    notes: [
      '在微信开放平台创建网站应用并将回调地址填写为上面的地址',
      '首次登录需要先使用本地账号登录并在个人中心完成绑定',
    ],
  },
  {
    key: 'oauth2',
    title: '通用 OAuth2',
    description: '可对接任意标准 OAuth2 身份提供方 按用户信息匹配已存在的本地账号',
    group: 'oauth2',
    toggleKey: 'enableOAuth2',
    callbackPath: '/api/auth/callback/oauth2',
    fields: [
      { key: 'oauth2Name', label: '显示名称', placeholder: 'OAuth2', half: true },
      { key: 'oauth2Scope', label: 'Scope', placeholder: 'openid profile email', half: true },
      { key: 'oauth2ClientId', label: 'Client ID', half: true },
      { key: 'oauth2ClientSecret', label: 'Client Secret', secret: true, half: true },
      { key: 'oauth2AuthorizeUrl', label: '授权地址', placeholder: 'https://example.com/oauth/authorize' },
      { key: 'oauth2TokenUrl', label: 'Token 地址', placeholder: 'https://example.com/oauth/token' },
      { key: 'oauth2UserInfoUrl', label: '用户信息地址', placeholder: 'https://example.com/oauth/userinfo' },
    ],
    notes: [
      '会自动读取用户信息中的 sub / id / user_id、email、name / preferred_username、picture / avatar_url',
      '仅允许已存在的本地账号登录 首次登录前请先在个人中心完成绑定',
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
