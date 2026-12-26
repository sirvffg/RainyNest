// lib/link/safe-fetch.ts — SSRF 安全抓取：只允许公网 http(s)，手动跟随有限次重定向
// 友链的站点信息抓取、可达性检测、反链检测都走这里，避免后台被用于探测内网。
import 'server-only';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Agent } from 'undici';

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;
const USER_AGENT =
  'Mozilla/5.0 (compatible; RainyNestBot/1.0; +https://github.com/rainynest) link-check';

/**
 * 连接超时单独放宽：个别站点 TLS 握手就要 10 秒以上，Node/undici 默认连接超时正好 10 秒，
 * 会在握手完成前直接判失败。整体耗时仍由每次请求的 AbortSignal 控制，不会无限等待。
 */
const linkAgent = new Agent({ connect: { timeout: 15_000 } });

export class UnsafeUrlError extends Error {}

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  accept?: string;
  method?: 'GET' | 'HEAD';
  /** 额外请求头（如条件请求的 If-None-Match / If-Modified-Since） */
  headers?: Record<string, string>;
}

export interface SafeFetchResult {
  /** 跟随重定向后的最终地址 */
  url: string;
  status: number;
  body: string;
  contentType: string;
  truncated: boolean;
  /** 响应里的缓存验证器，供下一次条件请求使用 */
  etag: string | null;
  lastModified: string | null;
}

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version !== 6) return true;
  const value = ip.toLowerCase();
  if (value === '::1' || value === '::') return true;
  if (value.startsWith('fc') || value.startsWith('fd')) return true;
  if (value.startsWith('fe80')) return true;
  // IPv4-mapped：::ffff:127.0.0.1
  const mapped = value.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIPv4(mapped[1]);
  return false;
}

/** 校验协议、主机名并解析 DNS，拒绝内网/回环地址 */
export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new UnsafeUrlError('链接地址格式不正确');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UnsafeUrlError('只支持 http 或 https 地址');
  }
  const host = url.hostname.toLowerCase();
  if (!host) throw new UnsafeUrlError('链接地址缺少主机名');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) {
    throw new UnsafeUrlError('不允许抓取内网地址');
  }
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new UnsafeUrlError('不允许抓取内网地址');
    return url;
  }
  let addresses: { address: string }[];
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new UnsafeUrlError('域名无法解析');
  }
  if (addresses.length === 0 || addresses.some((item) => isPrivateAddress(item.address))) {
    throw new UnsafeUrlError('不允许抓取内网地址');
  }
  return url;
}

function decodeBody(bytes: Uint8Array, contentType: string): string {
  let charset = 'utf-8';
  const matched = contentType.match(/charset=([^;]+)/i);
  if (matched) charset = matched[1].trim().replace(/["']/g, '');
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

async function readLimited(
  response: Response,
  maxBytes: number
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (!response.body) return { bytes: new Uint8Array(), truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      chunks.push(value.slice(0, Math.max(0, maxBytes - (total - value.byteLength))));
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, truncated };
}

/** 安全抓取：每一跳都重新校验地址，最多 3 次重定向 */
export async function safeFetch(
  input: string,
  options: SafeFetchOptions = {}
): Promise<SafeFetchResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const method = options.method ?? 'GET';
  const accept = options.accept ?? 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

  let current = await assertPublicHttpUrl(input);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetch(current, {
      method,
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
      // 使用放开连接超时的 dispatcher（Node 运行时专属参数，类型里没有）
      dispatcher: linkAgent,
      headers: {
        'user-agent': USER_AGENT,
        accept,
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
        ...(options.headers ?? {}),
      },
    } as RequestInit & { dispatcher: Agent });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error('重定向缺少 Location 响应头');
      if (hop === MAX_REDIRECTS) throw new Error('重定向次数过多');
      current = await assertPublicHttpUrl(new URL(location, current).toString());
      continue;
    }

    const contentType = response.headers.get('content-type') ?? '';
    const etag = response.headers.get('etag');
    const lastModified = response.headers.get('last-modified');
    if (method === 'HEAD' || response.status === 304) {
      return {
        url: current.toString(),
        status: response.status,
        body: '',
        contentType,
        truncated: false,
        etag,
        lastModified,
      };
    }
    const { bytes, truncated } = await readLimited(response, maxBytes);
    return {
      url: current.toString(),
      status: response.status,
      body: decodeBody(bytes, contentType),
      contentType,
      truncated,
      etag,
      lastModified,
    };
  }
  throw new Error('重定向次数过多');
}
