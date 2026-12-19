// lib/sms.ts — 统一短信发送入口（阿里云短信 / 腾讯云短信）
// 验证码模板变量固定为 code；通知模板变量顺序为 name、url
import 'server-only';
import { randomInt } from 'node:crypto';
import { getSiteSetting } from './site';
import { sendAliyunSms } from './cloud/aliyun';
import { sendTencentSms } from './cloud/tencent';

export type SmsResult = { ok: true } | { ok: false; error: string };

/** 短信模板类型：verify 验证码模板（变量 code）/ notice 通知模板（变量 name、url） */
export type SmsTemplateKind = 'verify' | 'notice';

/** 手机号标准化：去掉空格与横线，+86 前缀归一成 11 位 */
export function normalizePhone(input: string | null | undefined): string | null {
  const raw = String(input ?? '').replace(/[\s-]/g, '');
  if (!raw) return null;
  const local = raw.replace(/^\+?86/, '');
  return /^1[3-9]\d{9}$/.test(local) ? local : null;
}

/** 短信专用密钥优先，未配置时回退邮件通道的密钥 */
function smsCredentials(site: Awaited<ReturnType<typeof getSiteSetting>>) {
  return {
    aliyunAccessKeyId: site.aliyunSmsAccessKeyId || site.aliyunAccessKeyId,
    aliyunAccessKeySecret: site.aliyunSmsAccessKeySecret || site.aliyunAccessKeySecret,
    tencentSecretId: site.tencentSmsSecretId || site.tencentSecretId,
    tencentSecretKey: site.tencentSmsSecretKey || site.tencentSecretKey,
  };
}

/** 发送验证码短信 */
export async function sendVerifySms(phone: string, code: string): Promise<SmsResult> {
  const site = await getSiteSetting();
  const cred = smsCredentials(site);
  try {
    if (site.smsProvider === 'aliyun') {
      if (!cred.aliyunAccessKeyId || !cred.aliyunAccessKeySecret) {
        return { ok: false, error: '阿里云短信 AccessKey 未配置' };
      }
      if (!site.aliyunSmsSignName || !site.aliyunSmsTemplateCode) {
        return { ok: false, error: '阿里云短信签名或验证码模板未配置' };
      }
      await sendAliyunSms(
        {
          accessKeyId: cred.aliyunAccessKeyId,
          accessKeySecret: cred.aliyunAccessKeySecret,
          signName: site.aliyunSmsSignName,
        },
        phone,
        site.aliyunSmsTemplateCode,
        { code }
      );
      return { ok: true };
    }

    if (site.smsProvider === 'tencent') {
      if (!cred.tencentSecretId || !cred.tencentSecretKey) {
        return { ok: false, error: '腾讯云短信 SecretId / SecretKey 未配置' };
      }
      if (!site.tencentSmsSdkAppId || !site.tencentSmsSign || !site.tencentSmsTemplateId) {
        return { ok: false, error: '腾讯云短信应用或模板未配置' };
      }
      await sendTencentSms(
        {
          secretId: cred.tencentSecretId,
          secretKey: cred.tencentSecretKey,
          sdkAppId: site.tencentSmsSdkAppId,
          signName: site.tencentSmsSign,
          region: site.tencentRegion,
        },
        phone,
        site.tencentSmsTemplateId,
        [code]
      );
      return { ok: true };
    }

    return { ok: false, error: '短信通道未开启' };
  } catch (err) {
    console.error('[Sms] ✗ 验证码发送失败:', err);
    return { ok: false, error: (err as Error).message };
  }
}

/** 站长通知短信：模板变量顺序 name、url */
export async function sendNoticeSms(phone: string, name: string, url: string): Promise<SmsResult> {
  const site = await getSiteSetting();
  const cred = smsCredentials(site);
  try {
    if (site.smsProvider === 'aliyun') {
      if (!cred.aliyunAccessKeyId || !cred.aliyunAccessKeySecret || !site.aliyunSmsSignName) {
        return { ok: false, error: '阿里云短信配置不完整' };
      }
      if (!site.aliyunSmsNotifyTemplate) return { ok: false, error: '阿里云通知模板未配置' };
      await sendAliyunSms(
        {
          accessKeyId: cred.aliyunAccessKeyId,
          accessKeySecret: cred.aliyunAccessKeySecret,
          signName: site.aliyunSmsSignName,
        },
        phone,
        site.aliyunSmsNotifyTemplate,
        { name, url }
      );
      return { ok: true };
    }

    if (site.smsProvider === 'tencent') {
      if (!cred.tencentSecretId || !cred.tencentSecretKey || !site.tencentSmsSdkAppId || !site.tencentSmsSign) {
        return { ok: false, error: '腾讯云短信配置不完整' };
      }
      if (!site.tencentSmsNotifyTemplate) return { ok: false, error: '腾讯云通知模板未配置' };
      await sendTencentSms(
        {
          secretId: cred.tencentSecretId,
          secretKey: cred.tencentSecretKey,
          sdkAppId: site.tencentSmsSdkAppId,
          signName: site.tencentSmsSign,
          region: site.tencentRegion,
        },
        phone,
        site.tencentSmsNotifyTemplate,
        [name, url]
      );
      return { ok: true };
    }

    return { ok: false, error: '短信通道未开启' };
  } catch (err) {
    console.error('[Sms] ✗ 通知短信发送失败:', err);
    return { ok: false, error: (err as Error).message };
  }
}

/**
 * 统一短信入口：业务侧只调这个函数，不直接碰服务商
 * 1. 插件 notifier 扩展点优先（channel: 'sms'），插件可接入自定义短信服务商
 * 2. 回退内置阿里云 / 腾讯云通道
 * 发送结果统一落一条通知记录（后台「通知记录」可查）
 */
export async function sendSms(options: {
  phone: string;
  template: SmsTemplateKind;
  vars: Record<string, string>;
  scene?: string;
}): Promise<SmsResult> {
  const result = await sendSmsCore(options);
  // 短信总开关关闭属于预期跳过，不写入记录
  if (!result.ok && result.error === '短信通知已关闭') return result;
  try {
    const site = await getSiteSetting();
    const { recordNotifyLog } = await import('./notify/log');
    void recordNotifyLog({
      channel: 'SMS',
      scene: options.scene ?? null,
      target: normalizePhone(options.phone) || options.phone,
      subject: options.template === 'verify' ? '验证码模板' : '通知模板',
      body: JSON.stringify(options.vars),
      provider: site.smsProvider,
      status: result.ok ? 'SENT' : 'FAILED',
      error: result.ok ? null : result.error,
    });
  } catch {
    // 记录失败不影响发送结果
  }
  return result;
}

async function sendSmsCore(options: {
  phone: string;
  template: SmsTemplateKind;
  vars: Record<string, string>;
  scene?: string;
}): Promise<SmsResult> {
  const phone = normalizePhone(options.phone);
  if (!phone) return { ok: false, error: '手机号格式不正确' };

  // 总开关关闭时直接跳过，不发短信也不走插件通道
  const site = await getSiteSetting();
  if (!site.smsEnabled) return { ok: false, error: '短信通知已关闭' };

  try {
    const { getPluginNotifier } = await import('./plugin/engine');
    const notifier = (await getPluginNotifier()) as unknown as {
      send: (message: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
    } | null;
    if (notifier) {
      const r = await notifier.send({
        channel: 'sms',
        to: phone,
        scene: options.scene,
        template: options.template,
        vars: options.vars,
        text: Object.values(options.vars).join(' '),
      });
      if (r.ok) return { ok: true };
    }
  } catch {
    /* 插件系统未就绪 → 回退内置通道 */
  }

  return options.template === 'verify'
    ? sendVerifySms(phone, options.vars.code ?? '')
    : sendNoticeSms(phone, options.vars.name ?? '', options.vars.url ?? '');
}

/** 短信通道连通性测试：发一条验证码测试短信到站长手机号 */
export async function testSmsChannel(): Promise<{ ok: boolean; message: string }> {
  const site = await getSiteSetting();
  if (!site.smsEnabled) return { ok: false, message: '短信通知未开启' };
  if (site.smsProvider === 'none') return { ok: false, message: '未选择短信服务商' };

  const phone = normalizePhone(site.adminPhone);
  if (!phone) return { ok: false, message: '请先填写站长手机号 用于接收测试短信' };

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const result = await sendSms({ phone, template: 'verify', vars: { code }, scene: 'test' });
  return result.ok
    ? { ok: true, message: '测试短信已发送 请查收' }
    : { ok: false, message: result.error || '短信发送失败' };
}
