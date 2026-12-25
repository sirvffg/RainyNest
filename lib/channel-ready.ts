// lib/channel-ready.ts — 邮件 / 短信通道是否已配置完成（纯函数，可用于中间件与客户端无关逻辑）
// 用于让「注册需验证邮箱/手机」「登录双重验证」等开关在通道未开启或未配置时自动失效 直接放行

export interface MailChannelConfig {
  mailProvider?: string | null;
  smtpHost?: string | null;
  smtpFrom?: string | null;
  smtpUser?: string | null;
  mailApiUrl?: string | null;
  mailApiFrom?: string | null;
  aliyunAccessKeyId?: string | null;
  aliyunAccessKeySecret?: string | null;
  aliyunMailAccount?: string | null;
  tencentSecretId?: string | null;
  tencentSecretKey?: string | null;
  tencentMailFrom?: string | null;
}

export interface SmsChannelConfig {
  smsProvider?: string | null;
  aliyunAccessKeyId?: string | null;
  aliyunAccessKeySecret?: string | null;
  aliyunSmsAccessKeyId?: string | null;
  aliyunSmsAccessKeySecret?: string | null;
  aliyunSmsSignName?: string | null;
  aliyunSmsTemplateCode?: string | null;
  tencentSecretId?: string | null;
  tencentSecretKey?: string | null;
  tencentSmsSecretId?: string | null;
  tencentSmsSecretKey?: string | null;
  tencentSmsSdkAppId?: string | null;
  tencentSmsSign?: string | null;
  tencentSmsTemplateId?: string | null;
}

function filled(value: string | null | undefined): boolean {
  return Boolean(value && value.trim());
}

/** 邮件发件通道是否已配置（与 mailEnabled 开关分开判断） */
export function isMailConfigured(settings: MailChannelConfig): boolean {
  const provider = (settings.mailProvider || 'smtp').trim();
  if (provider === 'api') {
    return (
      filled(settings.mailApiUrl) &&
      (filled(settings.mailApiFrom) || filled(settings.smtpFrom) || filled(settings.smtpUser))
    );
  }
  if (provider === 'aliyun') {
    return (
      filled(settings.aliyunAccessKeyId) &&
      filled(settings.aliyunAccessKeySecret) &&
      filled(settings.aliyunMailAccount)
    );
  }
  if (provider === 'tencent') {
    return (
      filled(settings.tencentSecretId) &&
      filled(settings.tencentSecretKey) &&
      filled(settings.tencentMailFrom)
    );
  }
  // 默认 SMTP：至少填写服务器地址
  return filled(settings.smtpHost);
}

/** 短信验证码通道是否已配置（与 smsEnabled 开关分开判断） */
export function isSmsConfigured(settings: SmsChannelConfig): boolean {
  const provider = (settings.smsProvider || 'none').trim();
  if (provider === 'aliyun') {
    const keyId = settings.aliyunSmsAccessKeyId || settings.aliyunAccessKeyId;
    const keySecret = settings.aliyunSmsAccessKeySecret || settings.aliyunAccessKeySecret;
    return (
      filled(keyId) &&
      filled(keySecret) &&
      filled(settings.aliyunSmsSignName) &&
      filled(settings.aliyunSmsTemplateCode)
    );
  }
  if (provider === 'tencent') {
    const secretId = settings.tencentSmsSecretId || settings.tencentSecretId;
    const secretKey = settings.tencentSmsSecretKey || settings.tencentSecretKey;
    return (
      filled(secretId) &&
      filled(secretKey) &&
      filled(settings.tencentSmsSdkAppId) &&
      filled(settings.tencentSmsSign) &&
      filled(settings.tencentSmsTemplateId)
    );
  }
  return false;
}
