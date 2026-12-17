// lib/cloud/tencent.ts — 腾讯云 API 3.0（TC3-HMAC-SHA256 签名）：邮件推送 SES + 短信 SendSms
import 'server-only';
import { createHash, createHmac } from 'node:crypto';

function sha256hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

/** 调用腾讯云 API 3.0，返回 Response 对象；接口报错抛错 */
async function tencentApi(
  service: string,
  version: string,
  action: string,
  region: string,
  payload: Record<string, unknown>,
  secretId: string,
  secretKey: string
): Promise<Record<string, unknown>> {
  const host = `${service}.tencentcloudapi.com`;
  const timestamp = Math.floor(Date.now() / 1000);
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
  const body = JSON.stringify(payload);
  const contentType = 'application/json; charset=utf-8';

  const canonicalRequest = [
    'POST',
    '/',
    '',
    `content-type:${contentType}\nhost:${host}\n`,
    'content-type;host',
    sha256hex(body),
  ].join('\n');
  const scope = `${date}/${service}/tc3_request`;
  const stringToSign = ['TC3-HMAC-SHA256', String(timestamp), scope, sha256hex(canonicalRequest)].join('\n');
  const kDate = hmac(`TC3${secretKey}`, date);
  const kService = hmac(kDate, service);
  const kSigning = hmac(kService, 'tc3_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const res = await fetch(`https://${host}/`, {
    method: 'POST',
    cache: 'no-store',
    headers: {
      Authorization: `TC3-HMAC-SHA256 Credential=${secretId}/${scope}, SignedHeaders=content-type;host, Signature=${signature}`,
      'Content-Type': contentType,
      Host: host,
      'X-TC-Action': action,
      'X-TC-Version': version,
      'X-TC-Timestamp': String(timestamp),
      'X-TC-Region': region,
    },
    body,
  });

  const text = await res.text();
  let data: { Response?: Record<string, unknown> };
  try {
    data = JSON.parse(text) as { Response?: Record<string, unknown> };
  } catch {
    throw new Error(`腾讯云接口返回异常 ${res.status} ${text.slice(0, 160)}`);
  }
  const response = data.Response ?? {};
  const error = response.Error as { Code?: string; Message?: string } | undefined;
  if (!res.ok || error) {
    throw new Error(`腾讯云 ${error?.Code ?? res.status} ${error?.Message ?? '调用失败'}`);
  }
  return response;
}

export interface TencentMailConfig {
  secretId: string;
  secretKey: string;
  from: string;
  region?: string | null;
}

/** 腾讯云邮件推送：简单正文发信（Html/Text 需 base64） */
export async function sendTencentMail(
  config: TencentMailConfig,
  to: string | string[],
  opts: { subject: string; html?: string; text?: string }
): Promise<void> {
  await tencentApi(
    'ses',
    '2020-10-02',
    'SendEmail',
    config.region?.trim() || 'ap-guangzhou',
    {
      FromEmailAddress: config.from,
      Destination: Array.isArray(to) ? to : [to],
      Subject: opts.subject,
      Simple: {
        Html: Buffer.from(opts.html ?? `<p>${opts.subject}</p>`, 'utf8').toString('base64'),
        Text: Buffer.from(opts.text ?? opts.subject, 'utf8').toString('base64'),
      },
    },
    config.secretId,
    config.secretKey
  );
}

export interface TencentSmsConfig {
  secretId: string;
  secretKey: string;
  sdkAppId: string;
  signName: string;
  region?: string | null;
}

/** 腾讯云短信：按模板发送，参数按模板变量顺序传入 */
export async function sendTencentSms(
  config: TencentSmsConfig,
  phone: string,
  templateId: string,
  params: string[]
): Promise<void> {
  const response = await tencentApi(
    'sms',
    '2021-01-11',
    'SendSms',
    config.region?.trim() || 'ap-guangzhou',
    {
      PhoneNumberSet: [phone.startsWith('+') ? phone : `+86${phone}`],
      SmsSdkAppId: config.sdkAppId,
      SignName: config.signName,
      TemplateId: templateId,
      TemplateParamSet: params,
    },
    config.secretId,
    config.secretKey
  );

  const status = (response.SendStatusSet as Array<{ Code?: string; Message?: string }> | undefined)?.[0];
  if (status && status.Code && status.Code !== 'Ok') {
    throw new Error(`腾讯云短信 ${status.Code} ${status.Message ?? ''}`.trim());
  }
}
