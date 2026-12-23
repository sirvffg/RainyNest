// lib/upload/providers/oss.ts — 阿里云 OSS 原生签名（V1，HMAC-SHA1）
// 走 OSS 自己的 Authorization 方案，不经过 S3 兼容层。
import { createHmac } from 'node:crypto';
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

export interface OssProviderOptions {
  bucket: string;
  endpoint: string;
  accessKeyId: string;
  accessKeySecret: string;
  publicBaseUrl?: string;
}

function hmacSha1Base64(secret: string, data: string): string {
  return createHmac('sha1', secret).update(data).digest('base64');
}

export function createOssProvider(name: string, options: OssProviderOptions): StorageProviderInstance {
  const origin = new URL(normalizeEndpoint(options.endpoint));
  if (!origin.host.startsWith(`${options.bucket}.`)) {
    origin.host = `${options.bucket}.${origin.host}`;
  }
  const objectUrl = (key: string): string => `${origin.origin}/${encodeKey(key)}`;

  /**
   * OSS V1 签名：StringToSign = VERB\nContent-MD5\nContent-Type\nDate\nCanonicalizedResource
   * CanonicalizedResource 用未编码的 /bucket/key 计算。
   */
  function authorization(method: 'PUT' | 'DELETE', key: string, contentType: string): Record<string, string> {
    const date = new Date().toUTCString();
    const stringToSign = `${method}\n\n${contentType}\n${date}\n/${options.bucket}/${key}`;
    const signature = hmacSha1Base64(options.accessKeySecret, stringToSign);
    return {
      date,
      authorization: `OSS ${options.accessKeyId}:${signature}`,
      ...(contentType ? { 'content-type': contentType } : {}),
    };
  }

  async function upload(input: AttachmentUploadInput): Promise<AttachmentStorageResult> {
    const key = buildObjectKey(input.filename);
    const contentType = input.mimeType || 'application/octet-stream';
    const res = await driverFetch(
      objectUrl(key),
      { method: 'PUT', headers: authorization('PUT', key, contentType), body: toBody(input.buffer) },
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
      { method: 'DELETE', headers: authorization('DELETE', key, '') },
      `${name} 删除`
    );
    return res.status === 200 || res.status === 204 || res.status === 404;
  }

  return { name, upload, delete: remove };
}
