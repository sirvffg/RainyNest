// lib/upload/providers/s3v4.ts — AWS Signature V4（S3 协议）
// 雨云对象存储（ROSS）与华为云 OBS 都兼容 S3 协议，直接按官方 V4 签名调用原生接口。
import { createHash, createHmac } from 'node:crypto';
import {
  assertOk,
  buildObjectKey,
  driverFetch,
  encodeKey,
  keyFromUrl,
  normalizeEndpoint,
  toBody,
  trimBase,
} from './http';
import type { AttachmentStorageResult, AttachmentUploadInput, StorageProviderInstance } from './types';

export interface S3ProviderOptions {
  bucket: string;
  region: string;
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** 访问风格：virtual（bucket.endpoint） | path（endpoint/bucket） */
  style?: 'virtual' | 'path';
  /** 公开访问域名（CDN 等），留空返回对象直链 */
  publicBaseUrl?: string;
}

const EMPTY_SHA256 = createHash('sha256').update('').digest('hex');
const S3_SERVICE = 's3';

function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

/** AWS 要求的时间格式：20130524T000000Z */
function amzTimestamp(now = new Date()): string {
  return now.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

/** 生成签名请求头（host 与 x-amz-* 参与签名） */
function signHeaders(
  options: S3ProviderOptions,
  method: 'PUT' | 'DELETE',
  target: URL,
  payloadHash: string
): Record<string, string> {
  const amzDate = amzTimestamp();
  const dateStamp = amzDate.slice(0, 8);
  const canonicalHeaders = `host:${target.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = [method, target.pathname, '', canonicalHeaders, signedHeaders, payloadHash].join(
    '\n'
  );
  const scope = `${dateStamp}/${options.region}/${S3_SERVICE}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = hmacSha256(
    hmacSha256(hmacSha256(hmacSha256(`AWS4${options.secretAccessKey}`, dateStamp), options.region), S3_SERVICE),
    'aws4_request'
  );
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  return {
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    authorization: `AWS4-HMAC-SHA256 Credential=${options.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export function createS3Provider(name: string, options: S3ProviderOptions): StorageProviderInstance {
  const endpoint = normalizeEndpoint(options.endpoint);
  const style: 'virtual' | 'path' = options.style === 'path' ? 'path' : 'virtual';

  /** 远端对象地址：virtual 风格把 bucket 拼进域名，path 风格拼进路径 */
  const objectUrl = (key: string): URL => {
    const url = new URL(endpoint);
    if (style === 'path') {
      url.pathname = `${url.pathname.replace(/\/$/, '')}/${encodeURIComponent(options.bucket)}/${encodeKey(key)}`;
      return url;
    }
    url.host = `${options.bucket}.${url.host}`;
    url.pathname = `/${encodeKey(key)}`;
    return url;
  };

  async function upload(input: AttachmentUploadInput): Promise<AttachmentStorageResult> {
    const key = buildObjectKey(input.filename);
    const target = objectUrl(key);
    const payloadHash = sha256Hex(input.buffer);
    const res = await driverFetch(
      target.toString(),
      {
        method: 'PUT',
        headers: {
          ...signHeaders(options, 'PUT', target, payloadHash),
          'content-type': input.mimeType || 'application/octet-stream',
        },
        body: toBody(input.buffer),
      },
      `${name} 上传`
    );
    await assertOk(res, `${name} 上传`, [200, 201]);
    const base = trimBase(options.publicBaseUrl);
    return { url: base ? `${base}/${encodeKey(key)}` : target.toString() };
  }

  async function remove(urlOrId: string): Promise<boolean> {
    const key = keyFromUrl(urlOrId, {
      bucket: options.bucket,
      style,
      publicBaseUrl: options.publicBaseUrl,
    });
    if (!key) return false;
    const target = objectUrl(key);
    const res = await driverFetch(
      target.toString(),
      { method: 'DELETE', headers: signHeaders(options, 'DELETE', target, EMPTY_SHA256) },
      `${name} 删除`
    );
    // 404 视为对象已不存在，删除目标达成
    return res.status === 200 || res.status === 204 || res.status === 404;
  }

  return { name, upload, delete: remove };
}
