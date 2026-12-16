// lib/link/bookmarks.ts — 解析浏览器导出的书签（Netscape HTML）或 JSON 列表
import { isHttpUrl } from './url';

export interface ImportedBookmark {
  name: string;
  url: string;
  description: string | null;
  /** 书签文件夹名，导入时作为分组依据 */
  group: string | null;
}

function decode(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseJson(text: string): ImportedBookmark[] {
  const data = JSON.parse(text) as unknown;
  const rows = Array.isArray(data)
    ? data
    : Array.isArray((data as { items?: unknown[] }).items)
      ? ((data as { items: unknown[] }).items as unknown[])
      : [];
  const out: ImportedBookmark[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, unknown>;
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    if (!isHttpUrl(url)) continue;
    out.push({
      name: String(item.name ?? item.title ?? url).slice(0, 100),
      url,
      description: item.description ? String(item.description).slice(0, 500) : null,
      group: item.group ? String(item.group).slice(0, 50) : null,
    });
  }
  return out;
}

/** 解析书签文件文本；不合法条目会被跳过 */
export function parseBookmarks(text: string): ImportedBookmark[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      return parseJson(trimmed);
    } catch {
      return [];
    }
  }

  const out: ImportedBookmark[] = [];
  const folders: string[] = [];
  let pending: ImportedBookmark | null = null;

  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();

    if (/^<DT>\s*<H3/i.test(line)) {
      const name = decode(line.replace(/^<DT>\s*<H3[^>]*>/i, '').replace(/<\/H3>$/i, ''));
      folders.push(name || '未命名');
      continue;
    }
    if (/^<\/DL>/i.test(line)) {
      folders.pop();
      continue;
    }
    if (/^<DT>\s*<A/i.test(line)) {
      const href = line.match(/href\s*=\s*"([^"]+)"/i)?.[1];
      const name = decode(
        line.replace(/^<DT>\s*<A[^>]*>/i, '').replace(/<\/A>.*$/i, '')
      );
      if (href && isHttpUrl(href)) {
        pending = {
          name: (name || href).slice(0, 100),
          url: href.trim(),
          description: null,
          group: folders.length > 0 ? folders[folders.length - 1].slice(0, 50) : null,
        };
        out.push(pending);
      } else {
        pending = null;
      }
      continue;
    }
    if (/^<DD>/i.test(line) && pending) {
      const desc = decode(line.replace(/^<DD>/i, ''));
      pending.description = desc ? desc.slice(0, 500) : null;
    }
  }

  // 同一 URL 只保留第一条
  const seen = new Set<string>();
  return out.filter((item) => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
}
