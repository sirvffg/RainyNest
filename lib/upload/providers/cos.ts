// lib/upload/providers/cos.ts — 腾讯云 COS 原生签名（XML API，q-sign-algorithm=sha1）
// 直接按 COS 官方签名算法计算 Authorization，不依赖 SDK。
import { createHash, createHmac } from 'node:crypto';
import {
  assertOk,
  buildObjectKey,
  driverFetch,
  encodeKey,
  encodeRfc3986,
  keyFromUrl,
  normalizeEndpoint,
  toBody,
  trimBase,
} from './http';
import type { AttachmentStorageResult, AttachmentUploadInput, StorageProviderInstance } from './types';

export interface CosProviderOptions {
  bucket: string;
  region: string;
  /** 自定义 Endpoint（可选）：默认按 bucket.cos.<region>.myqcloud.com 生成 */
  endpoint?: string;
  accessKeyId: string;
  accessKeySecret: string;
  publicBaseUrl?: string;
}

function sha1Hex(data: string): string {
  return createHash('sha1').update(data).digest('hex');
}

function hmacSha1Hex(key: string, data: string): string {
  return createHmac('sha1', key).update(data).digest('hex');
}

export function createCosProvider(name: string, options: CosProviderOptions): StorageProviderInstance {
  const origin = new URL(normalizeEndpoint(options.endpoint || `https://${options.bucket}.cos.${options.region}.myqcloud.com`));
  if (!origin.host.startsWith(`${options.bucket}.`)) {
    origin.host = `${options.bucket}.${origin.host}`;
  }
  const host = origin.host;
  const objectUrl = (key: string): string => `${origin.origin}/${encodeKey(key)}`;

  /**
   * COS 签名：
   * SignKey = HMAC-SHA1(SecretKey, KeyTime)
   * HttpString = method\npath\nparams\nheaders\n
   * Signature = HMAC-SHA1(SignKey, "sha1\nSignTime\nSHA1(HttpString)\n")
   */
  function authorization(method: 'put' | 'delete', pathname: string): string {
    const now = Math.floor(Date.now() / 1000);
    const signTime = `${now};${now + 3600}`;
    const keyTime = signTime;
    const signKey = hmacSha1Hex(options.accessKeySecret, keyTime);
    const headerList = 'host';
    const headers = `${headerList}=${encodeRfc3986(host.toLowerCase())}`;
    const httpString = `${method}\n${pathname}\n\n${headers}\n`;
    const stringToSign = `sha1\n${signTime}\n${sha1Hex(httpString)}\n`;
    const signature = hmacSha1Hex(signKey, stringToSign);
    return [
      'q-sign-algorithm=sha1',
      `q-ak=${options.accessKeyId}`,
      `q-sign-time=${signTime}`,
      `q-key-time=${keyTime}`,
      `q-header-list=${headerList}`,
      'q-url-param-list=',
      `q-signature=${signature}`,
    ].join('&');
  }

  async function upload(input: AttachmentUploadInput): Promise<AttachmentStorageResult> {
    const key = buildObjectKey(input.filename);
    const pathname = `/${encodeKey(key)}`;
    const res = await driverFetch(
      objectUrl(key),
      {
        method: 'PUT',
        headers: {
          authorization: authorization('put', pathname),
          'content-type': input.mimeType || 'application/octet-stream',
        },
        body: toBody(input.buffer),
      },
      `${name} 上传`
    );
    await assertOk(res, `${name} 上传`, [200, 201]);
    const base = trimBase(options.publicBaseUrl);
    return { url: base ? `${base}/${encodeKey(key)}` : objectUrl(key) };
  }

  async function remove(urlOrId: string): Promise<boolean> {
    const key = keyFromUrl(urlOrId, {
      bucket: options.bucket,
      style: 'virtual',
      publicBaseUrl: options.publicBaseUrl,
    });
    if (!key) return false;
    const res = await driverFetch(
      objectUrl(key),
      { method: 'DELETE', headers: { authorization: authorization('delete', `/${encodeKey(key)}`) } },
      `${name} 删除`
    );
    return res.status === 200 || res.status === 204 || res.status === 404;
  }

  return { name, upload, delete: remove };
}
