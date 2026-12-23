// lib/upload/providers/http.ts — 内置存储驱动共用的网络 / 对象键工具
import { randomBytes } from 'node:crypto';

/** 单个驱动调用超时：云端无响应时不能把上传请求一直挂住 */
export const DRIVER_TIMEOUT_MS = 30_000;

/** 规范化 Endpoint：补协议、去掉尾部斜杠 */
export function normalizeEndpoint(raw: string): string {
  const value = (raw || '').trim();
  if (!value) throw new Error('缺少 Endpoint');
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  return withScheme.replace(/\/+$/, '');
}

/** 公开访问域名同样去掉尾部斜杠 */
export function trimBase(raw: string | undefined): string {
  return (raw || '').trim().replace(/\/+$/, '');
}

/** 对象键按段编码：保留 / 分隔，中文与空格正确转义 */
export function encodeKey(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/** RFC3986 严格编码（AWS / COS 签名要求额外转义 ! ' ( ) *） */
export function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** 生成远端对象键：年/月/随机名.扩展名，避免同名覆盖 */
export function buildObjectKey(filename: string): string {
  const now = new Date();
  const folder = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}`;
  const ext = (filename.split('.').pop() || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 10);
  const random = `${Date.now().toString(36)}${randomBytes(4).toString('hex')}`;
  return `${folder}/${random}${ext ? `.${ext}` : ''}`;
}

/** 带超时的 fetch，网络层异常统一转成可读错误 */export async function driverFetch(url: string, init: RequestInit, label: string): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      cache: 'no-store',
      signal: AbortSignal.timeout(DRIVER_TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(`${label} 请求失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

/** 把 Uint8Array 转成 fetch 可用的 ArrayBuffer（Node 与 DOM 的 body 类型不完全兼容） */
export function toBody(buffer: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(buffer.byteLength);
  new Uint8Array(copy).set(buffer);
  return copy;
}

/** 状态码不在白名单时抛出，附带响应体片段便于排查 */
export async function assertOk(res: Response, label: string, okCodes: number[]): Promise<void> {
  if (okCodes.includes(res.status)) return;
  let detail = '';
  try {
    detail = (await res.text()).slice(0, 200);
  } catch {
    detail = '';
  }
  throw new Error(`${label} 返回 ${res.status}${detail ? `：${detail}` : ''}`);
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** 把已存库的地址还原成对象键：支持自定义公开域名与 path / virtual 两种风格 */
export function keyFromUrl(
  rawUrl: string,
  options: { bucket: string; style: 'virtual' | 'path'; publicBaseUrl?: string }
): string | null {
  const base = trimBase(options.publicBaseUrl);
  if (base && rawUrl.startsWith(`${base}/`)) return safeDecode(rawUrl.slice(base.length + 1));
  try {
    const parsed = new URL(rawUrl);
    let pathname = parsed.pathname.replace(/^\/+/, '');
    if (options.style === 'path' && pathname.startsWith(`${options.bucket}/`)) {
      pathname = pathname.slice(options.bucket.length + 1);
    }
    return pathname ? safeDecode(pathname) : null;
  } catch {
    return null;
  }
}
