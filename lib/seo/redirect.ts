// lib/seo/redirect.ts — 路径重定向规则：解析 / 校验 / 匹配（后台与中间件共用）
export interface PathRedirectRule {
  from: string;
  to: string;
  type: number;
}

export const REDIRECT_STATUSES = [301, 302, 303, 307, 308] as const;

/** 读取规则：JSON 数组，非法时返回空数组 */
export function parsePathRedirectRules(raw: string | null | undefined): PathRedirectRule[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) => ({
        from: String(item.from ?? '').trim(),
        to: String(item.to ?? '').trim(),
        type: Number(item.type ?? 301) || 301,
      }))
      // 保留尚未填完的行（新增规则时目标为空） 只丢弃完全空白的行
      .filter((item) => item.from || item.to);
  } catch {
    return [];
  }
}

/** 保存前归一化：丢弃空行，校验来源 / 目标 / 状态码 */
export function normalizePathRedirectRules(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || '[]');
  } catch {
    return { ok: false, error: '重定向规则格式错误' };
  }
  if (!Array.isArray(parsed)) return { ok: false, error: '重定向规则格式错误' };

  const list: PathRedirectRule[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const from = String(record.from ?? '').trim();
    const to = String(record.to ?? '').trim();
    if (!from && !to) continue;
    if (!from.startsWith('/')) return { ok: false, error: `重定向来源必须以 / 开头：${from || '(空)'}` };
    if (!to) return { ok: false, error: `重定向目标不能为空：${from}` };
    if (!to.startsWith('/') && !/^https?:\/\//i.test(to)) {
      return { ok: false, error: `重定向目标必须是站内路径或完整地址：${to}` };
    }
    const type = Number(record.type ?? 301) || 301;
    if (!REDIRECT_STATUSES.includes(type as (typeof REDIRECT_STATUSES)[number])) {
      return { ok: false, error: `不支持的重定向类型：${type}` };
    }
    list.push({ from, to, type });
  }
  if (list.length > 100) return { ok: false, error: '重定向规则最多 100 条' };
  return { ok: true, value: JSON.stringify(list) };
}

/**
 * 路径匹配：支持 * (单段任意) 与 ** (任意多段)。
 * 无通配时按精确路径比较（末尾斜杠不计差异）。
 */
export function matchPathRule(pattern: string, pathname: string): boolean {
  const source = pattern.trim();
  if (!source) return false;
  const strip = (value: string) => (value.length > 1 ? value.replace(/\/+$/, '') : value);

  if (!source.includes('*')) return strip(source) === strip(pathname);

  const escaped = source
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '@@')
    .replace(/\*/g, '[^/]*')
    .replace(/@@/g, '.*');
  // /old/** 同时匹配 /old 与 /old/xxx
  const body = escaped.endsWith('/.*') ? `${escaped.slice(0, -3)}(?:/.*)?` : escaped;
  try {
    return new RegExp(`^${body}$`).test(pathname);
  } catch {
    return false;
  }
}
