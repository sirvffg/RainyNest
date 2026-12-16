// lib/comment/emoji-store.ts — 表情库读取层（Server-only）
// 数据来源：内置库来自 lib/comment/lottie-emojis.ts 的静态清单（只读内容），
// 后台只保存内置库的开关 / 排序；自建库的库信息与表情条目全部存数据库。
import 'server-only';
import { db } from '@/lib/prisma';
import { LOTTIE_LIBRARIES } from './lottie-emojis';

export interface EmojiItemView {
  /** 自建库条目才有数据库 id */
  id?: string;
  name: string;
  label: string;
  char: string;
  thumb?: string;
  src?: string;
  /** lottie=动画 JSON（前端懒加载播放），image=GIF / WebP 动图（直接 img 渲染） */
  kind: 'lottie' | 'image';
  enabled: boolean;
}

export interface EmojiLibraryView {
  slug: string;
  name: string;
  license?: string;
  homepage?: string;
  source: 'builtin' | 'custom';
  enabled: boolean;
  sortOrder: number;
  emojis: EmojiItemView[];
}

/** 渲染评论时使用的表情索引项 */
export interface EmojiIndexEntry {
  name: string;
  char: string;
  label: string;
  src: string;
  kind: 'lottie' | 'image';
}

/** 按文件扩展名判断表情类型 */
export function emojiKindOf(file: string): 'lottie' | 'image' {
  return file.toLowerCase().endsWith('.json') ? 'lottie' : 'image';
}

interface CacheValue {
  libraries: EmojiLibraryView[];
  index: Record<string, EmojiIndexEntry>;
}

const CACHE_KEY = Symbol.for('rainynest.emojiLibraries');
const CACHE_TTL_MS = 60_000;

type CacheStore = { [CACHE_KEY]?: { value: CacheValue; at: number } };
const g = globalThis as unknown as CacheStore;

/** 内置库资源地址：public/lottie-emoji/{库标识}/{name}.json */
export function builtinEmojiSrc(libSlug: string, name: string): string {
  return `/lottie-emoji/${libSlug}/${name}.json`;
}

/** 首次访问时补齐内置库记录，之后只读
 *  查询不限定 source：已被删除的内置库会留下 builtin-removed 占位记录，这里不能把它当成缺失重建
 */
async function ensureBuiltinLibraries(): Promise<void> {
  const existing = await db.emojiLibrary.findMany({
    where: { slug: { in: LOTTIE_LIBRARIES.map((lib) => lib.id) } },
    select: { slug: true },
  });
  const exists = new Set(existing.map((row) => row.slug));
  const missing = LOTTIE_LIBRARIES.filter((lib) => !exists.has(lib.id));
  if (missing.length === 0) return;

  for (const [index, lib] of LOTTIE_LIBRARIES.entries()) {
    if (exists.has(lib.id)) continue;
    await db.emojiLibrary.create({
      data: {
        slug: lib.id,
        name: lib.label,
        license: lib.license,
        homepage: lib.homepage,
        source: 'builtin',
        enabled: true,
        sortOrder: index,
      },
    });
  }
}

async function load(): Promise<CacheValue> {
  await ensureBuiltinLibraries();

  const rows = await db.emojiLibrary.findMany({
    include: {
      emojis: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
    },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });

  const libraries: EmojiLibraryView[] = [];
  const index: Record<string, EmojiIndexEntry> = {};

  // 内置库：内容以静态清单为准，库里只记录名称 / 开关 / 排序
  for (const row of rows) {
    if (row.source !== 'builtin') continue;
    const builtin = LOTTIE_LIBRARIES.find((lib) => lib.id === row.slug);
    if (!builtin) continue;
    const emojis: EmojiItemView[] = builtin.emojis.map((emoji) => {
      const src = builtinEmojiSrc(builtin.id, emoji.name);
      index[emoji.name] = { name: emoji.name, char: emoji.char, label: emoji.label, src, kind: 'lottie' };
      return {
        name: emoji.name,
        label: emoji.label,
        char: emoji.char,
        thumb: emoji.thumb,
        src,
        kind: 'lottie',
        enabled: true,
      };
    });
    libraries.push({
      slug: row.slug,
      name: row.name || builtin.label,
      license: row.license || builtin.license,
      homepage: row.homepage || builtin.homepage,
      source: 'builtin',
      enabled: row.enabled,
      sortOrder: row.sortOrder,
      emojis,
    });
  }

  // 自建库：全部来自数据库（builtin-removed 占位记录跳过）
  for (const row of rows) {
    if (row.source !== 'custom') continue;
    const emojis: EmojiItemView[] = row.emojis.map((item) => {
      const kind = emojiKindOf(item.file);
      index[item.name] = { name: item.name, char: item.char, label: item.label, src: item.file, kind };
      return {
        id: item.id,
        name: item.name,
        label: item.label,
        char: item.char,
        thumb: item.thumb ?? undefined,
        src: item.file,
        kind,
        enabled: item.enabled,
      };
    });
    libraries.push({
      slug: row.slug,
      name: row.name,
      license: row.license ?? undefined,
      homepage: row.homepage ?? undefined,
      source: 'custom',
      enabled: row.enabled,
      sortOrder: row.sortOrder,
      emojis,
    });
  }

  // 兜底：表里完全没有记录（异常空库）时才用静态清单，避免已删除的内置库被重新放出
  if (libraries.length === 0 && rows.length === 0) {
    for (const [i, lib] of LOTTIE_LIBRARIES.entries()) {
      libraries.push({
        slug: lib.id,
        name: lib.label,
        license: lib.license,
        homepage: lib.homepage,
        source: 'builtin',
        enabled: true,
        sortOrder: i,
        emojis: lib.emojis.map((emoji) => {
          const src = builtinEmojiSrc(lib.id, emoji.name);
          index[emoji.name] = {
            name: emoji.name,
            char: emoji.char,
            label: emoji.label,
            src,
            kind: 'lottie',
          };
          return {
            name: emoji.name,
            label: emoji.label,
            char: emoji.char,
            thumb: emoji.thumb,
            src,
            kind: 'lottie' as const,
            enabled: true,
          };
        }),
      });
    }
  }

  libraries.sort((a, b) => a.sortOrder - b.sortOrder);
  return { libraries, index };
}

async function getCache(): Promise<CacheValue> {
  const cached = g[CACHE_KEY];
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;
  try {
    const value = await load();
    g[CACHE_KEY] = { value, at: Date.now() };
    return value;
  } catch {
    // 数据库异常（如首次构建）时退回静态清单
    const libraries: EmojiLibraryView[] = LOTTIE_LIBRARIES.map((lib, i) => ({
      slug: lib.id,
      name: lib.label,
      license: lib.license,
      homepage: lib.homepage,
      source: 'builtin',
      enabled: true,
      sortOrder: i,
      emojis: lib.emojis.map((emoji) => ({
        name: emoji.name,
        label: emoji.label,
        char: emoji.char,
        thumb: emoji.thumb,
        src: builtinEmojiSrc(lib.id, emoji.name),
        kind: 'lottie' as const,
        enabled: true,
      })),
    }));
    const index: Record<string, EmojiIndexEntry> = {};
    for (const lib of libraries) {
      for (const emoji of lib.emojis) {
        index[emoji.name] = {
          name: emoji.name,
          char: emoji.char,
          label: emoji.label,
          src: emoji.src as string,
          kind: emoji.kind,
        };
      }
    }
    return { libraries, index };
  }
}

/** 前台表情面板使用的库列表（仅启用的库与条目） */
export async function getEmojiLibraries(): Promise<EmojiLibraryView[]> {
  const { libraries } = await getCache();
  return libraries
    .filter((lib) => lib.enabled)
    .map((lib) => ({
      ...lib,
      emojis: lib.emojis.filter((item) => item.enabled),
    }))
    .filter((lib) => lib.emojis.length > 0);
}

/** 后台管理使用的完整库列表（含已关闭的库与条目） */
export async function getAllEmojiLibraries(): Promise<EmojiLibraryView[]> {
  const { libraries } = await getCache();
  return libraries;
}

/** 评论渲染使用的短代码索引（停用的库仍然保留，避免历史评论表情失效） */
export async function getEmojiIndex(): Promise<Record<string, EmojiIndexEntry>> {
  const { index } = await getCache();
  return index;
}

/** 后台写操作后清缓存 */
export function invalidateEmojiCache(): void {
  delete g[CACHE_KEY];
}
