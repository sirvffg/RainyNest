// lib/cloud/aliyun.ts — 阿里云 OpenAPI（RPC 签名）：邮件推送 DirectMail + 短信 SendSms
// 只实现发信/发短信两个 Action，签名按阿里云 RPC 规范 HMAC-SHA1
import 'server-only';
import { createHmac, randomUUID } from 'node:crypto';

type RpcParams = Record<string, string>;

function percentEncode(value: string): string {
  return encodeURIComponent(value).replace(/\+/g, '%20').replace(/\*/g, '%2A').replace(/%7E/g, '~');
}

/** 调用阿里云 RPC 接口，返回解析后的 JSON；网络/签名失败抛错 */
async function aliyunRpc(
  endpoint: string,
  params: RpcParams,
  accessKeyId: string,
  accessKeySecret: string
): Promise<Record<string, unknown>> {
  const common: RpcParams = {
    Format: 'JSON',
    AccessKeyId: accessKeyId,
    SignatureMethod: 'HMAC-SHA1',
    SignatureVersion: '1.0',
    SignatureNonce: randomUUID(),
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    ...params,
  };

  const canonical = Object.keys(common)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(common[key])}`)
    .join('&');
  const stringToSign = `GET&%2F&${percentEncode(canonical)}`;
  const signature = createHmac('sha1', `${accessKeySecret}&`).update(stringToSign).digest('base64');

  // 支持通过环境变量把 RPC 地址指向本地模拟服务，便于无真实账号时联调与测试
  const baseOverride = (process.env.ALIYUN_RPC_BASE_URL || '').trim().replace(/\/+$/, '');
  const baseUrl = baseOverride || `https://${endpoint}`;
  const res = await fetch(`${baseUrl}/?Signature=${percentEncode(signature)}&${canonical}`, {
    method: 'GET',
    cache: 'no-store',
  });
  const text = await res.text();
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`阿里云接口返回异常 ${res.status} ${text.slice(0, 160)}`);
  }
  const code = typeof data.Code === 'string' ? data.Code : '';
  if (!res.ok || (code && code !== 'OK')) {
    throw new Error(`阿里云 ${String(data.Code ?? res.status)} ${String(data.Message ?? '调用失败')}`);
  }
  return data;
}

export interface AliyunMailConfig {
  accessKeyId: string;
  accessKeySecret: string;
  /** DirectMail 控制台里的发信地址 */
  accountName: string;
  /** 发件人显示名称：对应 SingleSendMail 的 FromAlias */
  fromName?: string | null;
}

/** 阿里云邮件推送：单发邮件 */
export async function sendAliyunMail(
  config: AliyunMailConfig,
  to: string,
  opts: { subject: string; html?: string; text?: string }
): Promise<void> {
  // 发件人昵称会剔除破坏请求参数的字符，留空时不传 FromAlias
  const fromAlias = (config.fromName || '').replace(/[\r\n]/g, '').trim();
  await aliyunRpc(
    'dm.aliyuncs.com',
    {
      Action: 'SingleSendMail',
      Version: '2015-11-23',
      RegionId: 'cn-hangzhou',
      AccountName: config.accountName,
      AddressType: '1',
      ReplyToAddress: 'false',
      ToAddress: to,
      Subject: opts.subject,
      HtmlBody: opts.html ?? '',
      TextBody: opts.text ?? opts.subject,
      ...(fromAlias ? { FromAlias: fromAlias } : {}),
    },
    config.accessKeyId,
    config.accessKeySecret
  );
}

export interface AliyunSmsConfig {
  accessKeyId: string;
  accessKeySecret: string;
  signName: string;
}

/** 阿里云短信：按模板发送，templateParam 为模板变量对象 */
export async function sendAliyunSms(
  config: AliyunSmsConfig,
  phone: string,
  templateCode: string,
  templateParam: Record<string, string>
): Promise<void> {
  await aliyunRpc(
    'dysmsapi.aliyuncs.com',
    {
      Action: 'SendSms',
      Version: '2017-05-25',
      RegionId: 'cn-hangzhou',
      PhoneNumbers: phone,
      SignName: config.signName,
      TemplateCode: templateCode,
      TemplateParam: JSON.stringify(templateParam),
    },
    config.accessKeyId,
    config.accessKeySecret
  );
}
