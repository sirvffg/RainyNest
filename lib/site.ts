// lib/site.ts — 站点设置读写（带缓存）
// 前台/插件所有配置读取都走这里，避免每次请求都查库
import { db } from './prisma';
import type { SiteSetting } from '@prisma/client';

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
  footerText: null,
  keywords: null,
  author: null,
  googleVerification: null,
  baiduVerification: null,
  githubUrl: null,
  twitterUrl: null,
  email: null,
  allowRegister: false,
  commentModeration: true,
  enableRss: true,
  enableSitemap: true,
  linkPageTitle: '链接',
  linkApplicationEnabled: true,
  linkApplicationCapacity: 100,
  linkSelfSubmissionEnabled: true,
  linkApplyRequireLogin: false,
  linkApplyCaptchaEnabled: true,
  linkApplicationNotify: true,
  linkNotifyApplicantOnApprove: true,
  linkNotifyApplicantOnReject: true,
  linkVerifyEnabled: true,
  linkVerifyIntervalHours: 24,
  linkVerifyMaxPerRun: 50,
  linkVerifyCheckBacklink: true,
  linkRssEnabled: true,
  linkRssIntervalHours: 6,
  linkRssMaxPerRun: 20,
  linkRssPublic: false,
  linkCommentApplyEnabled: false,
  captchaEnabled: true,
  captchaType: 'ALPHANUMERIC',
  captchaLength: 4,
  captchaArithmeticRange: 10,
  captchaCaseSensitive: false,
  commentCaptchaEnabled: true,
  turnstileSiteKey: null,
  turnstileSecretKey: null,
  // 附件设置（后台「设置 → 附件」）
  uploadMaxSizeMb: 50,
  uploadDedupeEnabled: true,
  uploadDedupeScope: 'policy',
  // 按场景指定存储库：null 表示按优先级（0 最高）自动选
  storagePolicyGallery: null,
  storagePolicyFriendLink: null,
  storagePolicyMoment: null,
  storagePolicyPost: null,
  storagePolicyOther: null,
  storagePolicyComment: null,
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
  linkApplyEmailField: 'optional',
  linkApplyDescriptionField: 'optional',
  linkApplyFeedField: 'hidden',
  linkApplyEmailVerify: false,
  linkApplyPhoneField: 'hidden',
  linkApplyContactVerify: 'none',
  usernameHistoryKeepDays: 10,
  codeLanguageBadge: true,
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
  autoBackupCron: null,
  autoBackupKeep: 7,
  allowThemeGitInstall: true,
  oauthGithubId: null,
  oauthGithubSecret: null,
  oauthGoogleId: null,
  oauthGoogleSecret: null,
  oauthWechatId: null,
  oauthWechatSecret: null,
  enableLdap: false,
  ldapUrl: null,
  ldapBindDn: null,
  ldapBindPassword: null,
  ldapBaseDn: null,
  ldapUserFilter: null,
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

export async function getSiteSetting(): Promise<SiteSetting> {
  const cached = g[CACHE_KEY];
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;

  try {
    const site = await db.siteSetting.findUnique({ where: { id: 'default' } });
    const value = site ?? DEFAULT_SITE_SETTING;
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
