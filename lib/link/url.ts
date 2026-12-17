// lib/link/url.ts — 友链 URL 校验与规范化（去重、排序、抓取共用）
export const MAX_URL_LENGTH = 2048;

/**
 * 补全协议：允许直接填写域名（lygalaxy.cn、www.a.com/path、a.com:8080/x）
 * - 已带 http(s):// 或 // 前缀时原样使用
 * - 其它带协议头的（mailto:、javascript: 等）保留，交给后续协议校验拒绝
 */
export function withProtocol(raw: string): string {
  const value = raw.trim();
  if (/^\/\//.test(value)) return `https:${value}`;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(value)) return value;
  return `https://${value}`;
}

/** 是否为可用的 http(s) 地址（允许省略协议） */
export function isHttpUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const value = raw.trim();
  if (!value || /\s/.test(value)) return false;
  try {
    const url = new URL(withProtocol(value));
    return (url.protocol === 'http:' || url.protocol === 'https:') && Boolean(url.hostname);
  } catch {
    return false;
  }
}

/** 去掉末尾斜杠、锚点与常见跟踪参数，用于判断「同一个站点」 */
export function canonicalUrlKey(raw: string | null | undefined): string | null {
  if (!isHttpUrl(raw)) return null;
  const url = new URL(withProtocol((raw as string).trim()));
  url.hash = '';
  const drop = [...url.searchParams.keys()].filter((key) =>
    /^(utm_|spm$|from$|ref$|source$)/i.test(key)
  );
  drop.forEach((key) => url.searchParams.delete(key));
  const path = url.pathname.replace(/\/+$/, '');
  const search = url.searchParams.toString();
  return `${url.protocol}//${url.host}${path}${search ? `?${search}` : ''}`.toLowerCase();
}

/** 只允许 http(s) 且长度受控，返回补全协议后的地址或 null */
export function normalizeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (value.length === 0 || value.length > MAX_URL_LENGTH) return null;
  if (!isHttpUrl(value)) return null;
  return withProtocol(value);
}
