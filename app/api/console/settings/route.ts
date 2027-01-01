// app/api/console/settings/route.ts — 站点设置读取 / 保存
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requireSession, requirePermission, hasPermission } from '@/lib/api-auth';
import { getSiteSetting, saveSiteSetting, normalizeVerificationFiles } from '@/lib/site';
import { db } from '@/lib/prisma';
import { clearThemeCache } from '@/lib/theme';
import { normalizeCommentConfig, maskCommentConfig } from '@/lib/comment/config';
import { normalizePathRedirectRules } from '@/lib/seo/redirect';
import { syncFixedOriginEnv } from '@/lib/site-origin';
import {
  ALLOWED_UPLOAD_EXTS,
  normalizeCustomUploadExtsInput,
} from '@/lib/upload/policy';
import type { SiteSetting } from '@prisma/client';

// 密钥字段：GET 一律脱敏为空串 + hasXxx 标记；PUT 传空 / 掩码时保留数据库原值
const SECRET_FIELDS = [
  'smtpPass',
  'mailApiKey',
  'aliyunAccessKeySecret',
  'aliyunSmsAccessKeySecret',
  'tencentSecretKey',
  'tencentSmsSecretKey',
  'turnstileSecretKey',
  'oauthGithubSecret',
  'oauthGoogleSecret',
  'oauthWechatSecret',
  'oauthWechatMpSecret',
  'oauthWecomSecret',
  'oauthWecomThirdSuiteSecret',
  'oauthWecomThirdEncodingAesKey',
  'oauthQqKey',
  'oauthDingtalkClientSecret',
  'oauthFeishuAppSecret',
  'oauthBaiduSecretKey',
  'oauthWeiboClientSecret',
  'oauthAliyunClientSecret',
  'ldapBindPassword',
  // 扩展开发令牌：CLI ext dev 热更新鉴权用，后台「设置 → 站点 → 运维」配置
  'extDevToken',
  // 微信公众号分享的 AppSecret
  'wechatAppSecret',
  // 企业微信分享的应用 Secret / 钉钉分享的 AppSecret
  'wecomSecret',
  'dingtalkAppSecret',
  // 私有附件签名密钥：由系统自动生成，不允许后台直接读写
  'uploadSignSecret',
] as const;

/** 返回给前端的设置：密钥字段置空，仅暴露是否已设置 */
function maskSecrets(site: SiteSetting) {
  const payload: Record<string, unknown> = { ...site };
  for (const key of SECRET_FIELDS) {
    payload[`has${key.charAt(0).toUpperCase()}${key.slice(1)}`] = Boolean(site[key]);
    payload[key] = '';
  }
  return payload;
}

/** 附件相关的运行时信息：存储用量与提供者状态，供「附件」页展示 */
async function uploadExtras() {
  const [{ getStorageUsage, getStorageProviderStatuses }, { listStoragePolicies }] = await Promise.all([
    import('@/lib/upload/service'),
    import('@/lib/upload/storage-policy'),
  ]);
  const [usage, providers, policies] = await Promise.all([
    getStorageUsage().catch(() => ({ usedBytes: 0, quotaMb: 0 })),
    getStorageProviderStatuses().catch(() => []),
    listStoragePolicies().catch(() => []),
  ]);
  return {
    storageUsage: usage,
    storageProviders: providers,
    storagePolicies: policies,
    // 内置支持的扩展名清单：设置页展示，前端不再硬编码
    builtinUploadExts: ALLOWED_UPLOAD_EXTS,
  };
}

/** 注册默认角色可选项：排除超级管理员，避免开放注册误授最高权限 */
async function registerRoleOptions() {
  try {
    const roles = await db.role.findMany({
      select: { name: true, displayName: true },
      orderBy: { createdAt: 'asc' },
    });
    return roles.filter((role) => role.name !== 'administrator');
  } catch {
    return [];
  }
}

// GET（需访问设置界面权限 settings:view），附带 canEdit 标记供前端做只读渲染
export async function GET() {
  const check = await requirePermission('settings:view');
  if (check) return check;
  const session = await requireSession();
  const canEdit = hasPermission(session, 'settings:update');
  const site = await getSiteSetting();
  return NextResponse.json({
    ...maskSecrets(site),
    // 评论配置以对象返回，Turnstile 密钥脱敏
    commentConfig: maskCommentConfig(normalizeCommentConfig(site.commentConfig)),
    canEdit,
    // 环境变量强制开启防盗链时，前端开关置灰并提示
    hotlinkEnvForced: process.env.UPLOAD_HOTLINK_PROTECTION === '1',
    registerRoles: await registerRoleOptions(),
    ...(await uploadExtras()),
  });
}

// PUT（需更改设置权限 settings:update）— 只允许 SiteSetting 已有字段，多余字段直接丢弃
const settingSchema = z
  .object({
    title: z.string().max(100).optional(),
    subtitle: z.string().max(200).optional().nullable(),
    description: z.string().max(500).optional(),
    url: z.string().max(500).optional(),
    logo: z.string().optional().nullable(),
    favicon: z.string().optional().nullable(),
    icp: z.string().optional().nullable(),
    // 公安网备案号（如 京公网安备 11010502030146号）
    policeRecord: z.string().max(100).optional().nullable(),
    footerText: z.string().optional().nullable(),
    // 代码注入：站长粘贴的 HTML 片段（前台原样插入 head / body）
    codeInjectionGlobalHead: z.string().max(50000).optional().nullable(),
    codeInjectionContentHead: z.string().max(50000).optional().nullable(),
    codeInjectionFooter: z.string().max(50000).optional().nullable(),
    siteVerifications: z.string().max(4000).optional().nullable(),
    // 根目录验证文件：JSON 数组 [{ name, content }]，前台按文件名直接返回
    siteVerificationFiles: z.string().max(8000).optional().nullable(),
    // SEO 基本：屏蔽搜索引擎开关与站点关键词
    seoBlockSpiders: z.boolean().optional(),
    keywords: z.string().max(500).optional().nullable(),
    // 结构化数据：总开关与发布者实体（名称/链接/Logo 留空时回落站点信息）
    enableStructuredData: z.boolean().optional(),
    seoPublisherType: z.enum(['Organization', 'Person']).optional(),
    seoPublisherName: z.string().max(100).optional().nullable(),
    seoPublisherUrl: z.string().max(500).optional().nullable(),
    seoPublisherLogo: z.string().max(500).optional().nullable(),
    // 规范域名重定向：旧域名 / www 变体 301 到站点 URL 的主域名
    siteRedirectEnabled: z.boolean().optional(),
    siteRedirectHosts: z.string().max(2000).optional(),
    // 路径重定向：死链跳转规则（JSON 数组，保存前校验）
    pathRedirectEnabled: z.boolean().optional(),
    pathRedirectRules: z.string().max(20000).optional(),
    // 社交卡片：Open Graph 与 X（Twitter）卡片
    openGraphEnabled: z.boolean().optional(),
    openGraphImage: z.string().max(500).optional().nullable(),
    twitterCardEnabled: z.boolean().optional(),
    twitterCardType: z.enum(['summary', 'summary_large_image']).optional(),
    twitterImage: z.string().max(500).optional().nullable(),
    twitterCreator: z.string().max(50).optional().nullable(),
    // 微信公众号自定义分享：开关 + 公众号凭据（签名由服务端签发）
    wechatShareEnabled: z.boolean().optional(),
    wechatShareDebugMode: z.boolean().optional(),
    wechatAppId: z.string().max(100).optional().nullable(),
    wechatAppSecret: z.string().max(200).optional().nullable(),
    // 企业微信 / 钉钉自定义分享：开关 + 应用凭据（签名由服务端签发）
    wecomShareEnabled: z.boolean().optional(),
    wecomCorpId: z.string().max(100).optional().nullable(),
    wecomAgentId: z.string().max(100).optional().nullable(),
    wecomSecret: z.string().max(300).optional().nullable(),
    dingtalkShareEnabled: z.boolean().optional(),
    dingtalkCorpId: z.string().max(100).optional().nullable(),
    dingtalkAgentId: z.string().max(100).optional().nullable(),
    dingtalkAppKey: z.string().max(200).optional().nullable(),
    dingtalkAppSecret: z.string().max(300).optional().nullable(),
    // QQ 分享：文章页分享按钮开关（官方分享组件，无需凭据）
    githubUrl: z.string().optional().nullable(),
    twitterUrl: z.string().optional().nullable(),
    email: z.string().optional().nullable(),
    allowRegister: z.boolean().optional(),
    commentModeration: z.boolean().optional(),
    commentsEnabled: z.boolean().optional(),
    // 留言板（独立于评论系统）
    guestbookEnabled: z.boolean().optional(),
    guestbookModeration: z.boolean().optional(),
    guestbookAllowAnonymous: z.boolean().optional(),
    guestbookCaptchaEnabled: z.boolean().optional(),
    guestbookPageTitle: z.string().max(50).optional(),
    guestbookPageSubtitle: z.string().max(100).optional(),
    // 评论功能配置（对象形式提交，服务端归一化后存为 JSON 文本）
    commentConfig: z.record(z.unknown()).optional(),
    enableSitemap: z.boolean().optional(),
    enableRss: z.boolean().optional(),
    sitemapDisabledSources: z.string().max(2000).optional(),
    sitemapCustomUrls: z.string().max(20000).optional(),
    sitemapExcludedUrls: z.string().max(20000).optional(),
    usernameHistoryKeepDays: z.number().int().min(0).max(3650).optional(),
    enableWikiLink: z.boolean().optional(),
    enableEmailProtection: z.boolean().optional(),
    linkPageTitle: z.string().max(50).optional(),
    linkPageSubtitle: z.string().max(100).optional(),
    linkApplicationEnabled: z.boolean().optional(),
    linkApplicationCapacity: z.number().int().min(1).max(10000).optional(),
    linkSelfSubmissionEnabled: z.boolean().optional(),
    linkApplyRequireLogin: z.boolean().optional(),
    linkApplyRequireContact: z.boolean().optional(),
    linkApplyAutoCreateAccount: z.boolean().optional(),
    // 友链申请邮箱遵守注册邮箱策略
    linkApplyEmailPolicy: z.boolean().optional(),
    linkApplicationNotify: z.boolean().optional(),
    linkNotifyApplicantOnApprove: z.boolean().optional(),
    linkNotifyApplicantOnReject: z.boolean().optional(),
    linkVerifyEnabled: z.boolean().optional(),
    linkVerifyIntervalHours: z.number().int().min(1).max(720).optional(),
    linkVerifyMaxPerRun: z.number().int().min(1).max(500).optional(),
    linkVerifyCheckBacklink: z.boolean().optional(),
    linkBacklinkSiteUrl: z.string().max(500).optional().nullable(),
    linkVerifyCheckReachable: z.boolean().optional(),
    linkVerifyDiscoverBacklink: z.boolean().optional(),
    linkDiscoverPaths: z.string().max(2000).optional(),
    linkRssEnabled: z.boolean().optional(),
    linkRssIntervalHours: z.number().int().min(1).max(720).optional(),
    linkRssMaxPerRun: z.number().int().min(1).max(500).optional(),
    linkRssPublic: z.boolean().optional(),
    linkFeedDiscoverPaths: z.string().max(2000).optional(),
    linkCommentApplyEnabled: z.boolean().optional(),
    linkCommentsEnabled: z.boolean().optional(),
    captchaEnabled: z.boolean().optional(),
    captchaType: z.enum(['ALPHANUMERIC', 'ARITHMETIC', 'TURNSTILE']).optional(),
    captchaLength: z.number().int().min(3).max(8).optional(),
    captchaArithmeticRange: z.number().int().min(5).max(99).optional(),
    captchaCaseSensitive: z.boolean().optional(),
    commentCaptchaEnabled: z.boolean().optional(),
    linkApplyCaptchaEnabled: z.boolean().optional(),
    loginCaptchaEnabled: z.boolean().optional(),
    registerCaptchaEnabled: z.boolean().optional(),
    forgotPasswordCaptchaEnabled: z.boolean().optional(),
    banAppealCaptchaEnabled: z.boolean().optional(),
    turnstileSiteKey: z.string().max(200).optional().nullable(),
    turnstileSecretKey: z.string().max(300).optional().nullable(),
    // 附件设置：上传大小上限 / 自定义扩展名 / 秒传去重 / 回收站与孤儿附件保留时长
    uploadMaxSizeMb: z.number().int().min(1).max(512).optional(),
    // 夜间统计维护任务的高峰阈值（最近 15 分钟前台 PV）
    analyticsBusyPvThreshold: z.number().int().min(1).max(1000).optional(),
    // 自定义扩展名（逗号/空格分隔，只校验后缀不做内容检测）
    uploadExtraExts: z.string().max(500).optional().nullable(),
    // 秒传范围：all 跨后端复用 | policy 仅同一后端
    uploadDedupeScope: z.enum(['all', 'policy']).optional(),
    // 默认存储库：空串 / null 表示按策略优先级
    // 按场景指定存储库：留空表示按优先级（0 最高）自动选
    storagePolicyGallery: z.string().max(64).optional().nullable(),
    storagePolicyFriendLink: z.string().max(64).optional().nullable(),
    storagePolicyMoment: z.string().max(64).optional().nullable(),
    storagePolicyPost: z.string().max(64).optional().nullable(),
    // 普通附件（附件库上传 / 页面图片）单独指定的存储库
    storagePolicyOther: z.string().max(64).optional().nullable(),
    // 评论图片单独指定的存储库
    storagePolicyComment: z.string().max(64).optional().nullable(),
    // 用户头像单独指定的存储库
    storagePolicyAvatar: z.string().max(64).optional().nullable(),
    // 插件页面场景指定的存储库：JSON 对象（sceneKey → 存储库 ID）
    storagePolicyScenes: z.string().max(8000).optional().nullable(),
    // 全站附件存储配额（MB，0 表示不限制）
    storageQuotaMb: z.number().int().min(0).max(1048576).optional(),
    uploadDedupeEnabled: z.boolean().optional(),
    attachmentTrashRetentionHours: z.number().int().min(1).max(720).optional(),
    attachmentOrphanRetentionHours: z.number().int().min(1).max(720).optional(),
    // 防盗链：后台开关 + 换行分隔的豁免域名
    hotlinkProtectionEnabled: z.boolean().optional(),
    hotlinkAllowlist: z.string().max(2000).optional().nullable(),
    // 上传病毒扫描（ClamAV）
    virusScanEnabled: z.boolean().optional(),
    virusScanHost: z.string().max(200).optional().nullable(),
    virusScanPort: z.number().int().min(1).max(65535).optional(),
    // clamd 的 unix socket 路径，填了优先于 TCP
    virusScanSocket: z.string().max(300).optional().nullable(),
    virusScanRequired: z.boolean().optional(),
    virusScanTimeoutMs: z.number().int().min(1000).max(60000).optional(),
    linkApplyLogoField: z.enum(['hidden', 'optional', 'required']).optional(),
    linkApplyBacklinkField: z.enum(['hidden', 'optional', 'required']).optional(),
    linkApplyEmailField: z.enum(['hidden', 'optional', 'required']).optional(),
    linkApplyDescriptionField: z.enum(['hidden', 'optional', 'required']).optional(),
    linkApplyFeedField: z.enum(['hidden', 'optional', 'required']).optional(),
    smtpHost: z.string().optional().nullable(),
    smtpPort: z.number().int().min(0).max(65535).optional().nullable(),
    smtpUser: z.string().optional().nullable(),
    smtpPass: z.string().optional().nullable(),
    smtpFrom: z.string().optional().nullable(),
    mailEnabled: z.boolean().optional(),
    mailProvider: z.enum(['smtp', 'aliyun', 'tencent', 'api']).optional(),
    mailApiUrl: z.string().max(500).optional().nullable(),
    mailApiKey: z.string().max(500).optional().nullable(),
    mailApiFrom: z.string().max(200).optional().nullable(),
    mailFromName: z.string().max(100).optional().nullable(),
    aliyunAccessKeyId: z.string().max(200).optional().nullable(),
    aliyunAccessKeySecret: z.string().max(300).optional().nullable(),
    aliyunMailAccount: z.string().max(200).optional().nullable(),
    aliyunSmsSignName: z.string().max(100).optional().nullable(),
    aliyunSmsTemplateCode: z.string().max(100).optional().nullable(),
    aliyunSmsNotifyTemplate: z.string().max(100).optional().nullable(),
    tencentSecretId: z.string().max(200).optional().nullable(),
    tencentSecretKey: z.string().max(300).optional().nullable(),
    tencentMailFrom: z.string().max(200).optional().nullable(),
    tencentRegion: z.string().max(50).optional().nullable(),
    tencentSmsSdkAppId: z.string().max(50).optional().nullable(),
    tencentSmsSign: z.string().max(100).optional().nullable(),
    tencentSmsTemplateId: z.string().max(50).optional().nullable(),
    tencentSmsNotifyTemplate: z.string().max(50).optional().nullable(),
    smsEnabled: z.boolean().optional(),
    aliyunSmsAccessKeyId: z.string().max(200).optional().nullable(),
    aliyunSmsAccessKeySecret: z.string().max(300).optional().nullable(),
    tencentSmsSecretId: z.string().max(200).optional().nullable(),
    tencentSmsSecretKey: z.string().max(300).optional().nullable(),
    smsProvider: z.enum(['none', 'aliyun', 'tencent']).optional(),
    smsNotifyEnabled: z.boolean().optional(),
    smsUserNotifyEnabled: z.boolean().optional(),
    adminPhone: z.string().max(20).optional().nullable(),
    registerRequirePhone: z.boolean().optional(),
    // 用户注册设置（后台「设置 → 用户」）
    registerRequireEmail: z.boolean().optional(),
    allowedEmailDomains: z.string().max(2000).optional().nullable(),
    qqEmailDigitsOnly: z.boolean().optional(),
    blockEmailPlusAlias: z.boolean().optional(),
    blockGmailDotAlias: z.boolean().optional(),
    unverifiedRestriction: z.enum(['none', 'readonly', 'blocked']).optional(),
    reservedUsernames: z.string().max(5000).optional().nullable(),
    defaultRegisterRole: z.string().max(50).optional(),
    registerAgreementEnabled: z.boolean().optional(),
    registerAgreementTitle: z.string().max(100).optional().nullable(),
    registerAgreementContent: z.string().max(20000).optional().nullable(),
    linkApplyPhoneField: z.enum(['hidden', 'optional', 'required']).optional(),
    linkApplyTermsEnabled: z.boolean().optional(),
    linkApplyTerms: z.string().max(20000).optional().nullable(),
    linkApplyMode: z.enum(['page', 'modal']).optional(),
    primaryColor: z.string().optional().nullable(),
    ipSource: z.enum(['auto', 'x-forwarded-for', 'x-real-ip', 'cf-connecting-ip', 'direct', 'custom']).optional(),
    ipCustomHeader: z.string().max(100).optional().nullable(),
    // 运维 / 第三方登录 / LDAP
    autoBackupCron: z.string().max(120).optional().nullable(),
    autoBackupKeep: z.number().int().min(1).max(365).optional(),
    allowThemeGitInstall: z.boolean().optional(),
    // 扩展开发令牌（运维页），留空表示关闭 ext dev 热更新通道
    extDevToken: z.string().max(200).optional().nullable(),
    oauthGithubId: z.string().max(200).optional().nullable(),
    oauthGithubSecret: z.string().max(300).optional().nullable(),
    oauthGoogleId: z.string().max(200).optional().nullable(),
    oauthGoogleSecret: z.string().max(300).optional().nullable(),
    oauthWechatId: z.string().max(200).optional().nullable(),
    oauthWechatSecret: z.string().max(300).optional().nullable(),
    // 内置社交登录配置
    oauthWechatMpId: z.string().max(200).optional().nullable(),
    oauthWechatMpSecret: z.string().max(300).optional().nullable(),
    oauthWecomCorpId: z.string().max(200).optional().nullable(),
    oauthWecomAgentId: z.string().max(100).optional().nullable(),
    oauthWecomSecret: z.string().max(300).optional().nullable(),
    oauthWecomThirdSuiteId: z.string().max(200).optional().nullable(),
    oauthWecomThirdSuiteSecret: z.string().max(300).optional().nullable(),
    oauthWecomThirdToken: z.string().max(200).optional().nullable(),
    oauthWecomThirdEncodingAesKey: z.string().max(200).optional().nullable(),
    oauthQqId: z.string().max(200).optional().nullable(),
    oauthQqKey: z.string().max(300).optional().nullable(),
    oauthDingtalkClientId: z.string().max(200).optional().nullable(),
    oauthDingtalkClientSecret: z.string().max(300).optional().nullable(),
    oauthFeishuAppId: z.string().max(200).optional().nullable(),
    oauthFeishuAppSecret: z.string().max(300).optional().nullable(),
    oauthBaiduApiKey: z.string().max(200).optional().nullable(),
    oauthBaiduSecretKey: z.string().max(300).optional().nullable(),
    oauthWeiboClientId: z.string().max(200).optional().nullable(),
    oauthWeiboClientSecret: z.string().max(300).optional().nullable(),
    oauthAliyunClientId: z.string().max(200).optional().nullable(),
    oauthAliyunClientSecret: z.string().max(300).optional().nullable(),
    enableLdap: z.boolean().optional(),
    enablePasskey: z.boolean().optional(),
    enableAuthenticator: z.boolean().optional(),
    loginTwoFactorEnabled: z.boolean().optional(),
    rememberMeDays: z.number().int().min(1).max(365).optional(),
    loginLockMinutes: z.number().int().min(1).max(1440).optional(),
    enableOAuthGithub: z.boolean().optional(),
    enableOAuthGoogle: z.boolean().optional(),
    enableOAuthWechat: z.boolean().optional(),
    enableOAuthWechatMp: z.boolean().optional(),
    enableOAuthWecom: z.boolean().optional(),
    enableOAuthWecomThird: z.boolean().optional(),
    enableOAuthQq: z.boolean().optional(),
    enableOAuthDingtalk: z.boolean().optional(),
    enableOAuthFeishu: z.boolean().optional(),
    enableOAuthBaidu: z.boolean().optional(),
    enableOAuthWeibo: z.boolean().optional(),
    enableOAuthAliyun: z.boolean().optional(),
    oauthGithubRequireTwoFactor: z.boolean().optional(),
    oauthGoogleRequireTwoFactor: z.boolean().optional(),
    oauthWechatRequireTwoFactor: z.boolean().optional(),
    oauthWechatMpRequireTwoFactor: z.boolean().optional(),
    oauthWecomRequireTwoFactor: z.boolean().optional(),
    oauthWecomThirdRequireTwoFactor: z.boolean().optional(),
    oauthQqRequireTwoFactor: z.boolean().optional(),
    oauthDingtalkRequireTwoFactor: z.boolean().optional(),
    oauthFeishuRequireTwoFactor: z.boolean().optional(),
    oauthBaiduRequireTwoFactor: z.boolean().optional(),
    oauthWeiboRequireTwoFactor: z.boolean().optional(),
    oauthAliyunRequireTwoFactor: z.boolean().optional(),
    enableEmailCode: z.boolean().optional(),
    enableSmsCode: z.boolean().optional(),
    ldapUrl: z.string().max(300).optional().nullable(),
    ldapBindDn: z.string().max(300).optional().nullable(),
    ldapBindPassword: z.string().max(300).optional().nullable(),
    ldapBaseDn: z.string().max(300).optional().nullable(),
    ldapUserFilter: z.string().max(300).optional().nullable(),
    ldapSearchScope: z.enum(['sub', 'one']).optional().nullable(),
    ldapUsernameAttr: z.string().max(100).optional().nullable(),
    ldapEmailAttr: z.string().max(100).optional().nullable(),
    ldapDisplayNameAttr: z.string().max(100).optional().nullable(),
    ldapAutoCreate: z.boolean().optional(),
    ldapDefaultRole: z.string().max(50).optional().nullable(),
  })
  .strip();

export async function PUT(req: NextRequest) {
  const check = await requirePermission('settings:update');
  if (check) return check;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = settingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  try {
    const data = { ...parsed.data } as Record<string, unknown>;
    // 密钥字段：空串 / null 视为「未修改」，保留数据库已有值，避免脱敏导致密钥被清空
    for (const key of SECRET_FIELDS) {
      const value = data[key];
      if (value === undefined) continue;
      if (value === null || (typeof value === 'string' && value.trim() === '')) delete data[key];
    }

    // 友链自动建号跟随「申请需要验证联系方式」：未开启联系方式验证时不允许保留建号
    if (data.linkApplyRequireContact === false) data.linkApplyAutoCreateAccount = false;
    else if (data.linkApplyRequireContact === true && data.linkApplyAutoCreateAccount === undefined) {
      data.linkApplyAutoCreateAccount = true;
    }

    // 自定义上传扩展名：规范化去重，非法/危险后缀直接拒绝
    if (data.uploadExtraExts !== undefined) {
      const normalized = normalizeCustomUploadExtsInput(data.uploadExtraExts);
      if (!normalized.ok) {
        return NextResponse.json({ error: normalized.error }, { status: 400 });
      }
      data.uploadExtraExts = normalized.value;
    }

    // 场景存储库：空串统一存 null，表示按优先级自动选
    for (const key of [
      'storagePolicyGallery',
      'storagePolicyFriendLink',
      'storagePolicyMoment',
      'storagePolicyPost',
      'storagePolicyOther',
      'storagePolicyComment',
      'storagePolicyAvatar',
      'storagePolicyScenes',
    ] as const) {
      if (data[key] === '') data[key] = null;
    }

    // 路径重定向规则：丢弃空行并校验来源 / 目标 / 状态码
    if (data.pathRedirectRules !== undefined) {
      const normalized = normalizePathRedirectRules(String(data.pathRedirectRules ?? ''));
      if (!normalized.ok) return NextResponse.json({ error: normalized.error }, { status: 400 });
      data.pathRedirectRules = normalized.value;
    }

    // 根目录验证文件：丢弃空行并校验文件名（防路径穿越）与内容长度
    if (data.siteVerificationFiles !== undefined) {
      const normalized = normalizeVerificationFiles(String(data.siteVerificationFiles ?? ''));
      if (!normalized.ok) return NextResponse.json({ error: normalized.error }, { status: 400 });
      data.siteVerificationFiles = normalized.value;
    }

    // 评论配置：与现有配置深度合并，Turnstile 密钥留空时保留原值
    const incoming = parsed.data.commentConfig as Record<string, unknown> | undefined;
    if (incoming) {
      const current = normalizeCommentConfig((await getSiteSetting()).commentConfig);
      const merged = normalizeCommentConfig(
        JSON.stringify({
          ...current,
          ...incoming,
          captcha: {
            ...current.captcha,
            ...((incoming.captcha as Record<string, unknown>) ?? {}),
            turnstileSecret: '',
          },
          avatar: {
            ...current.avatar,
            ...((incoming.avatar as Record<string, unknown>) ?? {}),
          },
        })
      );
      const incomingSecret = (incoming.captcha as Record<string, unknown> | undefined)?.turnstileSecret;
      merged.captcha.turnstileSecret =
        typeof incomingSecret === 'string' && incomingSecret.trim()
          ? merged.captcha.turnstileSecret
          : current.captcha.turnstileSecret;
      data.commentConfig = JSON.stringify(merged);
    }

    const site = await saveSiteSetting(data as Partial<SiteSetting>);

    // 主色同步写入当前主题配置：外观页改色后刷新依然生效（SSR 由主题 cssVars 注入）
    const color = parsed.data.primaryColor;
    if (typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color)) {
      try {
        const active = await db.theme.findFirst({ where: { isActive: true } });
        if (active) {
          let cfg: Record<string, unknown> = {};
          try {
            cfg = active.config ? (JSON.parse(active.config) as Record<string, unknown>) : {};
          } catch {
            cfg = {};
          }
          cfg.basic = { ...((cfg.basic as Record<string, unknown>) ?? {}), primaryColor: color };
          await db.theme.update({ where: { id: active.id }, data: { config: JSON.stringify(cfg) } });
          clearThemeCache();
        }
      } catch (err) {
        console.error('[api/console/settings] sync theme primary color failed:', err);
      }
    }

    revalidatePath('/', 'layout');
    // sitemap 有独立的 1 小时 ISR 缓存，设置改动后立即重建
    revalidatePath('/sitemap.xml');

    // 安装时关掉「自动识别访问地址」的站点，.env 里固定了 NEXTAUTH_URL：
    // 这里跟着站点地址同步，改了就提示需要重启进程
    let restartRequired = false;
    try {
      restartRequired = syncFixedOriginEnv(site.url);
    } catch (err) {
      console.error('[api/console/settings] 同步 NEXTAUTH_URL 失败:', err);
    }

    return NextResponse.json({
      ...maskSecrets(site),
      commentConfig: maskCommentConfig(normalizeCommentConfig(site.commentConfig)),
      canEdit: true,
      restartRequired,
      hotlinkEnvForced: process.env.UPLOAD_HOTLINK_PROTECTION === '1',
      registerRoles: await registerRoleOptions(),
      ...(await uploadExtras()),
    });
  } catch (err) {
    console.error('[api/console/settings] save failed:', err);
    return NextResponse.json({ error: '保存站点设置失败' }, { status: 500 });
  }
}
