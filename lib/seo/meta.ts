// lib/seo/meta.ts — Open Graph / Twitter 卡片元数据（受后台开关控制）
import type { Metadata } from 'next';
import type { SiteSetting } from '@prisma/client';

/** 站内相对路径补成绝对地址（社交卡片要求绝对 URL） */
function absolute(base: string, value: string | null | undefined): string | undefined {
  const raw = (value || '').trim();
  if (!raw) return undefined;
  if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) return raw;
  return `${base}${raw.startsWith('/') ? '' : '/'}${raw}`;
}

/**
 * 生成 openGraph / twitter 元数据：开关关闭时对应字段直接不返回，
 * 图片优先用页面自身的图，其次用后台配置的默认图，最后回落站点 Logo。
 */
export function socialMeta(
  site: SiteSetting,
  input: {
    title?: string;
    description?: string;
    image?: string | null;
    type?: 'website' | 'article';
    /** 追加字段（如 publishedTime / authors），仅 Open Graph 生效 */
    openGraphExtra?: Record<string, unknown>;
  }
): Pick<Metadata, 'openGraph' | 'twitter'> {
  const base = (site.url || '').replace(/\/+$/, '');
  const result: Pick<Metadata, 'openGraph' | 'twitter'> = {};

  if (site.openGraphEnabled !== false) {
    const image = absolute(base, input.image) || absolute(base, site.openGraphImage) || absolute(base, site.logo);
    result.openGraph = {
      type: input.type ?? 'website',
      siteName: site.title,
      title: input.title,
      description: input.description,
      url: base || undefined,
      images: image ? [image] : undefined,
      ...(input.openGraphExtra ?? {}),
    } as Metadata['openGraph'];
  }

  if (site.twitterCardEnabled !== false) {
    const image = absolute(base, input.image) || absolute(base, site.twitterImage) || absolute(base, site.logo);
    result.twitter = {
      card: site.twitterCardType === 'summary' ? 'summary' : 'summary_large_image',
      title: input.title,
      description: input.description,
      images: image ? [image] : undefined,
      creator: site.twitterCreator?.trim() || undefined,
    };
  }

  return result;
}
