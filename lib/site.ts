// lib/site.ts — 站点设置读写（带缓存）
// 前台/插件所有配置读取都走这里，避免每次请求都查库
import { db } from './prisma';
import type { SiteSetting } from '@prisma/client';
import { DEFAULT_DISCOVER_PATHS_TEXT } from './link/discover-paths';

// 默认值（数据库为空 / 首次构建时兜底，保证 build 不炸）
export const DEFAULT_SITE_SETTING: SiteSetting = {
  id: 'default',
  title: 'RainyNest',
  subtitle: null,
  description: '一个关于技术与生活的博客',
  url: 'http://localhost:3000',
  logo: null,
  favicon: null,
  icp: null,
  policeRecord: null,
  footerText: null,
  // 代码注入：全局 head / 内容页 head / 页脚
  codeInjectionGlobalHead: null,
  codeInjectionContentHead: null,
  codeInjectionFooter: null,
  siteVerifications: null,
  siteVerificationFiles: null,
  seoBlockSpiders: false,
  keywords: null,
  enableStructuredData: true,
  seoPublisherType: 'Organization',
  seoPublisherName: null,
  seoPublisherUrl: null,
  seoPublisherLogo: null,
  siteRedirectEnabled: false,
  siteRedirectHosts: '',
  pathRedirectEnabled: false,
  pathRedirectRules: '',
  openGraphEnabled: true,
  openGraphImage: null,
  twitterCardEnabled: true,
  twitterCardType: 'summary_large_image',
  twitterImage: null,
  twitterCreator: null,
  // 微信公众号自定义分享（JS-SDK 服务端签名）
  wechatShareEnabled: false,
  wechatShareDebugMode: false,
  wechatAppId: null,
  wechatAppSecret: null,
  // 企业微信 / 钉钉自定义分享（JS-SDK 服务端签名）
  wecomShareEnabled: false,
  wecomCorpId: null,
  wecomAgentId: null,
  wecomSecret: null,
  dingtalkShareEnabled: false,
  dingtalkCorpId: null,
  dingtalkAgentId: null,
  dingtalkAppKey: null,
  dingtalkAppSecret: null,
  // QQ 分享按钮（前台入口已下线，仅保留字段避免默认值缺项）
  qqShareEnabled: false,
  // QQ 分享按钮
  githubUrl: null,
  twitterUrl: null,
  email: null,
  allowRegister: false,
  commentModeration: true,
  commentsEnabled: true,
  guestbookEnabled: true,
  guestbookModeration: true,
  guestbookAllowAnonymous: true,
  guestbookCaptchaEnabled: true,
  guestbookPageTitle: '留言板',
  guestbookPageSubtitle: '想说什么都可以留在这里',
  enableSitemap: true,
  enableRss: true,
  sitemapDisabledSources: '',
  sitemapCustomUrls: '',
  sitemapExcludedUrls: '',
  linkPageTitle: '链接',
  linkPageSubtitle: '每一条链接 都是一次相遇',
  linkApplicationEnabled: true,
  linkApplicationCapacity: 100,
  linkSelfSubmissionEnabled: true,
  linkApplyRequireLogin: false,
  linkApplyRequireContact: false,
  linkApplyCaptchaEnabled: true,
  linkApplyAutoCreateAccount: false,
  // 友链申请邮箱遵守注册邮箱策略（QQ 纯数字 / 禁止 + 别名 / 禁止 Gmail 点号变体）
  linkApplyEmailPolicy: true,
  linkApplicationNotify: true,
  linkNotifyApplicantOnApprove: true,
  linkNotifyApplicantOnReject: true,
  linkVerifyEnabled: true,
  linkVerifyCheckReachable: true,
  linkVerifyDiscoverBacklink: true,
  linkBacklinkSiteUrl: null,
  linkDiscoverPaths: DEFAULT_DISCOVER_PATHS_TEXT,
  linkVerifyIntervalHours: 24,
  linkVerifyMaxPerRun: 50,
  linkVerifyCheckBacklink: true,
  linkRssEnabled: true,
  linkRssIntervalHours: 6,
  linkRssMaxPerRun: 20,
  linkRssPublic: false,
  linkFeedDiscoverPaths:
    '/feed\n/rss\n/rss.xml\n/atom.xml\n/feed.xml\n/index.xml\n/feed/\n/rss/\n/blog/feed\n/posts/index.xml',
  linkCommentApplyEnabled: false,
  captchaEnabled: true,
  captchaType: 'ALPHANUMERIC',
  captchaLength: 4,
  captchaArithmeticRange: 10,
  captchaCaseSensitive: false,
  commentCaptchaEnabled: true,
  loginCaptchaEnabled: false,
  registerCaptchaEnabled: false,
  forgotPasswordCaptchaEnabled: false,
  banAppealCaptchaEnabled: true,
  turnstileSiteKey: null,
  turnstileSecretKey: null,
  // 附件设置（后台「设置 → 附件」）
  uploadMaxSizeMb: 50,
  uploadExtraExts: null,
  uploadDedupeEnabled: true,
  uploadDedupeScope: 'policy',
  // 按场景指定存储库：null 表示按优先级（0 最高）自动选
  storagePolicyGallery: null,
  storagePolicyFriendLink: null,
  storagePolicyMoment: null,
  storagePolicyPost: null,
  storagePolicyOther: null,
  storagePolicyComment: null,
  storagePolicyAvatar: null,
  storagePolicyScenes: null,
  storageQuotaMb: 0,
  uploadSignSecret: null,
  attachmentTrashRetentionHours: 48,
  attachmentOrphanRetentionHours: 24,
  hotlinkProtectionEnabled: false,
  hotlinkAllowlist: null,
  virusScanEnabled: false,
  virusScanHost: null,
  virusScanPort: 3310,
  virusScanSocket: null,
  virusScanRequired: false,
  virusScanTimeoutMs: 10000,
  linkCommentsEnabled: true,
  linkApplyLogoField: 'optional',
  linkApplyBacklinkField: 'optional',
  linkApplyEmailField: 'optional',
  linkApplyDescriptionField: 'optional',
  linkApplyFeedField: 'hidden',
  linkApplyPhoneField: 'hidden',
  linkApplyTermsEnabled: false,
  linkApplyTerms: null,
  linkApplyMode: 'page',
  usernameHistoryKeepDays: 10,
  enableWikiLink: false,
  enableEmailProtection: true,
  smtpHost: null,
  smtpPort: null,
  smtpUser: null,
  smtpPass: null,
  smtpFrom: null,
  mailEnabled: true,
  mailProvider: 'smtp',
  mailApiUrl: null,
  mailApiKey: null,
  mailApiFrom: null,
  mailFromName: null,
  aliyunAccessKeyId: null,
  aliyunAccessKeySecret: null,
  aliyunMailAccount: null,
  aliyunSmsSignName: null,
  aliyunSmsTemplateCode: null,
  aliyunSmsNotifyTemplate: null,
  tencentSecretId: null,
  tencentSecretKey: null,
  tencentMailFrom: null,
  tencentRegion: null,
  tencentSmsSdkAppId: null,
  tencentSmsSign: null,
  tencentSmsTemplateId: null,
  tencentSmsNotifyTemplate: null,
  smsEnabled: false,
  aliyunSmsAccessKeyId: null,
  aliyunSmsAccessKeySecret: null,
  tencentSmsSecretId: null,
  tencentSmsSecretKey: null,
  smsProvider: 'none',
  smsNotifyEnabled: false,
  smsUserNotifyEnabled: false,
  adminPhone: null,
  registerRequirePhone: false,
  registerRequireEmail: false,
  allowedEmailDomains: [
    'qq.com', 'foxmail.com', 'vip.qq.com', '163.com', '126.com', 'vip.163.com',
    'vip.126.com', '188.com', 'yeah.net', 'sina.com', 'sina.cn', 'sohu.com',
    '189.cn', '139.com', 'aliyun.com', 'gmail.com', 'googlemail.com', 'outlook.com',
    'hotmail.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'yahoo.com',
    'proton.me', 'protonmail.com',
  ].join('\n'),
  qqEmailDigitsOnly: true,
  blockEmailPlusAlias: true,
  blockGmailDotAlias: true,
  unverifiedRestriction: 'none',
  reservedUsernames: [
    'admin', 'administrator', 'root', 'system', 'superuser', 'guest', 'test', 'demo',
    'user', 'backup', 'ftp', 'www', 'manager', 'support', 'service', 'api',
    '管理员', '超级管理员', '系统管理员', '超级用户', '站长', '官方', '官方账号',
    '管理', '版主', '系统', '游客', '访客', '测试', '演示', '示例', '用户', '会员',
    '匿名', '备份', '客服', '支持', '服务', '经理', '接口', '机器人', '助手',
  ].join('\n'),
  defaultRegisterRole: 'viewer',
  registerAgreementEnabled: false,
  registerAgreementTitle: null,
  registerAgreementContent: null,
  autoBackupCron: null,
  autoBackupKeep: 7,
  analyticsBusyPvThreshold: 50,
  allowThemeGitInstall: true,
  extDevToken: null,
  versionSeal: null,
  upgradeKey: null,
  oauthGithubId: null,
  oauthGithubSecret: null,
  oauthGoogleId: null,
  oauthGoogleSecret: null,
  oauthWechatId: null,
  oauthWechatSecret: null,
  oauthWechatMpId: null,
  oauthWechatMpSecret: null,
  oauthWecomCorpId: null,
  oauthWecomAgentId: null,
  oauthWecomSecret: null,
  oauthWecomThirdSuiteId: null,
  oauthWecomThirdSuiteSecret: null,
  oauthWecomThirdToken: null,
  oauthWecomThirdEncodingAesKey: null,
  oauthQqId: null,
  oauthQqKey: null,
  oauthDingtalkClientId: null,
  oauthDingtalkClientSecret: null,
  oauthFeishuAppId: null,
  oauthFeishuAppSecret: null,
  oauthBaiduApiKey: null,
  oauthBaiduSecretKey: null,
  oauthWeiboClientId: null,
  oauthWeiboClientSecret: null,
  oauthAliyunClientId: null,
  oauthAliyunClientSecret: null,
  enableLdap: false,
  enablePasskey: true,
  enableAuthenticator: true,
  loginTwoFactorEnabled: false,
  // 各第三方 OAuth2 登录方式二次验证开关默认开启
  oauthGithubRequireTwoFactor: true,
  oauthGoogleRequireTwoFactor: true,
  oauthWechatRequireTwoFactor: true,
  oauthWechatMpRequireTwoFactor: true,
  oauthWecomRequireTwoFactor: true,
  oauthWecomThirdRequireTwoFactor: true,
  oauthQqRequireTwoFactor: true,
  oauthDingtalkRequireTwoFactor: true,
  oauthFeishuRequireTwoFactor: true,
  oauthBaiduRequireTwoFactor: true,
  oauthWeiboRequireTwoFactor: true,
  oauthAliyunRequireTwoFactor: true,
  rememberMeDays: 30,
  loginLockMinutes: 15,
  enableOAuthGithub: true,
  enableOAuthGoogle: true,
  enableOAuthWechat: true,
  enableOAuthWechatMp: true,
  enableOAuthWecom: true,
  enableOAuthWecomThird: true,
  enableOAuthQq: true,
  enableOAuthDingtalk: true,
  enableOAuthFeishu: true,
  enableOAuthBaidu: true,
  enableOAuthWeibo: true,
  enableOAuthAliyun: true,
  enableEmailCode: true,
  enableSmsCode: true,
  ldapUrl: null,
  ldapBindDn: null,
  ldapBindPassword: null,
  ldapBaseDn: null,
  ldapUserFilter: null,
  ldapSearchScope: null,
  ldapUsernameAttr: null,
  ldapEmailAttr: null,
  ldapDisplayNameAttr: null,
  ldapAutoCreate: false,
  ldapDefaultRole: null,
  primaryColor: '#3b82f6',
  ipSource: 'auto',
  ipCustomHeader: null,
  commentConfig: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const CACHE_KEY = Symbol.for('rainynest.siteSetting');

type CacheStore = { [CACHE_KEY]?: { value: SiteSetting; at: number } };
const g = globalThis as unknown as CacheStore;

const CACHE_TTL_MS = 60_000; // 60s 软缓存，后台保存时主动清除

/** 解析站点验证配置（JSON：meta name -> 验证码），过滤空值与非法项 */
export function parseSiteVerifications(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const result: Record<string, string> = {};
    for (const [key, item] of Object.entries(parsed || {})) {
      const name = key.trim();
      const content = typeof item === 'string' ? item.trim() : '';
      if (name && content) result[name] = content;
    }
    return result;
  } catch {
    return {};
  }
}

/** 根目录验证文件名：只允许字母数字点下划线中划线，避免路径穿越与非法路径 */
export const VERIFICATION_FILE_NAME_RE = /^[A-Za-z0-9._-]{1,80}$/;

export interface VerificationFile {
  name: string;
  content: string;
}

/** 解析根目录验证文件（JSON 数组：[{ name, content }]），过滤非法项，异常返回空数组 */
export function parseVerificationFiles(raw: string | null | undefined): VerificationFile[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const list: VerificationFile[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      const name = String(record.name ?? '').trim().replace(/^\/+/, '');
      const content = String(record.content ?? '');
      if (!VERIFICATION_FILE_NAME_RE.test(name) || !content.trim()) continue;
      list.push({ name, content });
    }
    return list;
  } catch {
    return [];
  }
}

/** 保存前归一化：丢弃空行，校验文件名与内容长度 */
export function normalizeVerificationFiles(
  raw: string
): { ok: true; value: string } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || '[]');
  } catch {
    return { ok: false, error: '验证文件格式错误' };
  }
  if (!Array.isArray(parsed)) return { ok: false, error: '验证文件格式错误' };

  const list: VerificationFile[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const name = String(record.name ?? '').trim().replace(/^\/+/, '');
    const content = String(record.content ?? '');
    if (!name && !content.trim()) continue;
    if (!VERIFICATION_FILE_NAME_RE.test(name)) {
      return { ok: false, error: `文件名只能包含字母 数字 点 下划线 中划线（1-80 字符）：${name || '(空)'}` };
    }
    if (content.length > 2000) return { ok: false, error: `文件内容不能超过 2000 字符：${name}` };
    if (seen.has(name)) return { ok: false, error: `文件名重复：${name}` };
    seen.add(name);
    list.push({ name, content });
  }
  if (list.length > 20) return { ok: false, error: '验证文件最多 20 条' };
  return { ok: true, value: JSON.stringify(list) };
}

/** 解析允许注册的邮箱域名（换行 / 逗号 / 分号分隔 忽略 @ 前缀 不区分大小写） */
export function parseAllowedEmailDomains(raw: string | null | undefined): Set<string> {
  const set = new Set<string>();
  for (const item of String(raw ?? '').split(/[\r\n,，;；\s]+/)) {
    const value = item.trim().toLowerCase().replace(/^@+/, '');
    if (value) set.add(value);
  }
  return set;
}

/** 邮箱域名是否在允许名单内（名单为空表示不限制） */
export function isEmailDomainAllowed(email: string, raw: string | null | undefined): boolean {
  const allowed = parseAllowedEmailDomains(raw);
  if (allowed.size === 0) return true;
  const domain = email.trim().toLowerCase().split('@').pop() || '';
  return domain !== '' && allowed.has(domain);
}

export async function getSiteSetting(): Promise<SiteSetting> {
  const cached = g[CACHE_KEY];
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;

  try {
    const site = await db.siteSetting.findUnique({ where: { id: 'default' } });
    // 保留用户名 / 邮箱域名未配置（null）时使用内置初始值；管理员显式清空（空串）表示不限制
    const value = site
      ? {
          ...site,
          reservedUsernames: site.reservedUsernames ?? DEFAULT_SITE_SETTING.reservedUsernames,
          allowedEmailDomains: site.allowedEmailDomains ?? DEFAULT_SITE_SETTING.allowedEmailDomains,
          // 没配置过（null）时用内置候选路径；管理员显式清空（空串）表示只从首页里找
          linkDiscoverPaths: site.linkDiscoverPaths ?? DEFAULT_SITE_SETTING.linkDiscoverPaths,
        }
      : DEFAULT_SITE_SETTING;
    g[CACHE_KEY] = { value, at: Date.now() };
    return value;
  } catch {
    // 数据库不可用（首次构建等）→ 返回默认值
    return DEFAULT_SITE_SETTING;
  }
}

export async function saveSiteSetting(data: Partial<SiteSetting>): Promise<SiteSetting> {
  const site = await db.siteSetting.upsert({
    where: { id: 'default' },
    update: data,
    create: { id: 'default', ...data },
  });
  clearSiteSettingCache();
  return site;
}

export function clearSiteSettingCache() {
  delete g[CACHE_KEY];
}
