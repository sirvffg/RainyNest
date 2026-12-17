// lib/link/comment-apply.ts — 从评论中识别友链申请
// 访客在评论区留下自己站点地址时，自动生成一条待审核申请（可开关，默认关）
import 'server-only';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { createLinkApplication } from './application';
import { canonicalUrlKey, isHttpUrl, normalizeHttpUrl } from './url';

const URL_PATTERN = /https?:\/\/[^\s<>"'）)】\]]+/gi;

/** 取评论正文里第一个「不是本站」的站外链接 */
function pickExternalUrl(content: string, siteUrl: string): string | null {
  const siteHost = (() => {
    try {
      return new URL(siteUrl).host.replace(/^www\./, '');
    } catch {
      return null;
    }
  })();

  for (const raw of content.match(URL_PATTERN) ?? []) {
    const cleaned = raw.replace(/[.,;:!?]+$/, '');
    if (!isHttpUrl(cleaned)) continue;
    try {
      const host = new URL(cleaned).host.replace(/^www\./, '');
      if (siteHost && host === siteHost) continue;
    } catch {
      continue;
    }
    return normalizeHttpUrl(cleaned);
  }
  return null;
}

export interface CommentApplicationInput {
  content: string;
  nickname?: string | null;
  email?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  /** 评论挂载点：只有友链墙（links）的评论才识别申请 */
  targetKey?: string | null;
}

/**
 * 评论触发器：识别评论中的站外链接并生成待审核申请。
 * 只处理友链墙（targetKey=links）的评论，文章/页面评论区不参与。
 * 全程 fire-and-forget，失败只记日志，不影响评论发表。
 */
export async function recognizeLinkApplicationFromComment(input: CommentApplicationInput): Promise<void> {
  try {
    if (input.targetKey !== 'links') return;
    const site = await getSiteSetting();
    if (!site.linkCommentApplyEnabled) return;
    if (!site.linkApplicationEnabled || !site.linkSelfSubmissionEnabled) return;

    const url = pickExternalUrl(input.content, site.url);
    if (!url) return;

    // 同名待审核申请已存在时直接跳过，避免同一人反复评论刷申请
    const key = canonicalUrlKey(url);
    if (key) {
      const pending = await db.linkApplication.findMany({
        where: { status: 'PENDING' },
        select: { url: true },
      });
      if (pending.some((row) => canonicalUrlKey(row.url) === key)) return;
    }

    const fallbackName = (() => {
      try {
        return new URL(url).host.replace(/^www\./, '');
      } catch {
        return '评论申请';
      }
    })();

    await createLinkApplication({
      name: (input.nickname || '').trim() || fallbackName,
      url,
      description: `来自评论：${input.content.slice(0, 200)}`,
      email: input.email ?? null,
      source: 'COMMENT',
      ip: input.ip ?? null,
      userAgent: input.userAgent ?? null,
    });
  } catch (err) {
    console.error('[Link] 评论识别友链申请失败:', err);
  }
}
