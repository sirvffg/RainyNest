// lib/comment/upload-cleanup.ts — 评论删除后清理正文里的本地上传图片
// 只处理 /uploads/comments/{yyyyMM}/{id}.{ext} 这类本地文件；插件对象存储的外链不清理
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { db } from '@/lib/prisma';

// 只匹配站内相对路径：前面紧跟域名 / 字母数字的（如 CDN 外链）不算本地文件
const UPLOAD_URL_RE =
  /(?<![\w.:/-])\/uploads\/comments\/\d{6}\/[A-Za-z0-9_-]+\.(?:jpe?g|png|gif|webp|avif|svg)/gi;

function extractUploadUrls(contents: string[]): string[] {
  const urls = new Set<string>();
  for (const content of contents) {
    for (const match of content.matchAll(UPLOAD_URL_RE)) urls.add(match[0]);
  }
  return [...urls];
}

/**
 * 清理评论正文引用的本地图片文件与对应附件记录。
 * 图片仍被其它评论引用时保留，避免误删被复用的图。
 */
export async function removeCommentUploads(contents: string[]): Promise<void> {
  const urls = extractUploadUrls(contents);
  if (urls.length === 0) return;

  const root = path.join(process.cwd(), 'public', 'uploads', 'comments');
  for (const url of urls) {
    try {
      const used = await db.comment.count({ where: { content: { contains: url } } });
      if (used > 0) continue;

      const file = path.resolve(root, ...url.replace('/uploads/comments/', '').split('/'));
      if (!file.startsWith(root + path.sep)) continue;

      await unlink(file).catch(() => {});
      await db.attachment.deleteMany({ where: { url } }).catch(() => {});
    } catch {
      // 清理失败不影响评论删除结果
    }
  }
}
