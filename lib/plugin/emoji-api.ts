// lib/plugin/emoji-api.ts — 插件只读表情库接口（ctx.emojis）
// 类型与 @rainynest/plugin-types 0.3.8 的 PluginEmojiApi 对齐，仅读不写，不涉及权限校验
import {
  getAllEmojiLibraries,
  type EmojiItemView,
  type EmojiLibraryView,
} from '@/lib/comment/emoji-store';

export interface PluginEmojiItem {
  name: string;
  label: string;
  char: string;
  kind: 'lottie' | 'image';
  src: string;
  thumb?: string;
  libraryId: string;
  libraryLabel: string;
}

export interface PluginEmojiLibrary {
  id: string;
  label: string;
  license?: string;
  homepage?: string;
  source: 'builtin' | 'custom';
  emojis: PluginEmojiItem[];
}

export interface PluginEmojiApi {
  listLibraries(options?: { includeDisabled?: boolean }): Promise<PluginEmojiLibrary[]>;
  listEmojis(options?: { includeDisabled?: boolean }): Promise<PluginEmojiItem[]>;
  resolve(name: string): Promise<PluginEmojiItem | null>;
}

function toPluginItem(lib: EmojiLibraryView, item: EmojiItemView): PluginEmojiItem {
  return {
    name: item.name,
    label: item.label,
    char: item.char,
    kind: item.kind,
    src: item.src ?? '',
    thumb: item.thumb,
    libraryId: lib.slug,
    libraryLabel: lib.name,
  };
}

/** 插件使用的表情库视图：默认过滤掉关闭的库与表情 */
function toPluginLibraries(
  libraries: EmojiLibraryView[],
  includeDisabled?: boolean
): PluginEmojiLibrary[] {
  return libraries
    .filter((lib) => includeDisabled || lib.enabled)
    .map((lib) => ({
      id: lib.slug,
      label: lib.name,
      license: lib.license,
      homepage: lib.homepage,
      source: lib.source,
      emojis: lib.emojis
        .filter((item) => includeDisabled || item.enabled)
        .map((item) => toPluginItem(lib, item)),
    }))
    .filter((lib) => lib.emojis.length > 0);
}

export function createPluginEmojiApi(): PluginEmojiApi {
  return {
    async listLibraries(options) {
      return toPluginLibraries(await getAllEmojiLibraries(), options?.includeDisabled);
    },

    async listEmojis(options) {
      const libraries = await getAllEmojiLibraries();
      return libraries.flatMap((lib) =>
        lib.emojis
          .filter((item) => options?.includeDisabled || (lib.enabled && item.enabled))
          .map((item) => toPluginItem(lib, item))
      );
    },

    async resolve(name) {
      const key = name.trim().toLowerCase();
      if (!key) return null;
      const libraries = await getAllEmojiLibraries();
      for (const lib of libraries) {
        const item = lib.emojis.find((emoji) => emoji.name === key);
        if (item) return toPluginItem(lib, item);
      }
      return null;
    },
  };
}
