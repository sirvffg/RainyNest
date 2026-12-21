// lib/upload/cleanup.ts — 内容变化后的附件清理（Server-only）
// 主操作（文章 / 页面 / 说说 / 评论的更新与删除）成功之后调用：
// 把「内容里被移除的图片与附件」移入回收站，48 小时后由回收站任务物理删除。
// 防误删：先按 URL 精确比对，再查附件记录，最后做全站引用检查，仍被别处引用的一律保留；
// 草稿自动保存等短暂缺失引用的场景，图片仍可在保护期内恢复。
import 'server-only';
import { db } from '@/lib/prisma';
import { deleteAttachment, findAttachmentReferences } from '@/lib/upload/service';

/** HTML 属性里的地址：单引号与双引号都要兼容 */
const ATTR_URL_RE = /(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;

/** 纯文本 / Markdown / 说说 images JSON 里直接出现的站内上传地址 */
const BARE_UPLOAD_RE = /(?<![\w.:/%+-])\/uploads\/[A-Za-z0-9._~%/-]+/g;

/** 只保留站内上传地址与 http(s) 外链，过滤 data: / javascript: 之类的属性值 */
function isUsableUrl(url: string): boolean {
  return url.startsWith('/uploads/') || /^https?:\/\//i.test(url);
}

/**
 * 提取文本里出现的附件地址（去重）：
 * 1. HTML 的 src / href 属性值（单双引号都识别）；
 * 2. 纯文本、Markdown、JSON 字符串里裸露的 /uploads/... 地址。
 */
export function extractUploadUrls(text?: string | null): string[] {
  if (!text) return [];
  const urls = new Set<string>();
  for (const match of text.matchAll(ATTR_URL_RE)) {
    const url = (match[1] ?? match[2] ?? '').trim();
    if (url && isUsableUrl(url)) urls.add(url);
  }
  for (const match of text.matchAll(BARE_UPLOAD_RE)) urls.add(match[0]);
  return [...urls];
}

/**
 * 逐条移入回收站：没有附件记录（外链 / 未走统一上传）直接跳过，
 * 仍被任何内容引用则保留；单条失败只记日志，不中断整体清理。
 * 物理删除交给回收站任务（48 小时后引用复查通过才删盘）。
 */
async function trashUnreferenced(urls: string[]): Promise<number> {
  if (urls.length === 0) return 0;

  let rows: { id: string; url: string }[] = [];
  try {
    rows = await db.attachment.findMany({
      where: { url: { in: urls } },
      select: { id: true, url: true },
    });
  } catch (err) {
    console.error('[upload-cleanup] 查询附件记录失败:', err);
    return 0;
  }

  let removed = 0;
  for (const row of rows) {
    try {
      // 引用检查决定是否真的没人用了（同一张图可能被多篇内容复用）
      const references = await findAttachmentReferences(row.url);
      if (references.length > 0) continue;
      // 引用已在上一步检查，force 跳过重复扫描；默认软删除，保留 48 小时恢复窗口
      const out = await deleteAttachment(row.id, { force: true });
      if (out.ok) removed += 1;
      else console.error('[upload-cleanup] 删除附件失败:', row.url, out.error);
    } catch (err) {
      console.error('[upload-cleanup] 删除附件异常:', row.url, err);
    }
  }
  return removed;
}

/**
 * 清理「更新前后差异里被移除」的附件。
 * before：更新前的内容文本（正文 / 封面 / images JSON 等）；
 * after：更新后的内容文本，其中仍出现的地址不会进入候选。
 */
export async function cleanupRemovedUploads(
  before: Array<string | null | undefined>,
  after: Array<string | null | undefined>
): Promise<number> {
  const beforeUrls = new Set<string>();
  for (const text of before) {
    for (const url of extractUploadUrls(text)) beforeUrls.add(url);
  }
  if (beforeUrls.size === 0) return 0;

  const kept = new Set<string>();
  for (const text of after) {
    for (const url of extractUploadUrls(text)) kept.add(url);
  }
  // 再兜一层文本包含判断：地址换了书写位置（例如写进 CSS、作为纯文本说明）也不会误删
  const afterText = after.filter(Boolean).join('\n');

  const candidates = [...beforeUrls].filter((url) => !kept.has(url) && !afterText.includes(url));
  return trashUnreferenced(candidates);
}

/** 清理「内容被整条删除」的附件：等价于 after 为空 */
export async function cleanupDeletedUploads(
  texts: Array<string | null | undefined>
): Promise<number> {
  return cleanupRemovedUploads(texts, []);
}
