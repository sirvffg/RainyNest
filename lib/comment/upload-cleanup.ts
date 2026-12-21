// lib/comment/upload-cleanup.ts — 评论删除后清理正文引用的上传图片
// 统一复用 lib/upload/cleanup.ts 的 cleanupDeletedUploads：
// 引用检查 → 移入回收站（48 小时后由回收站任务物理删除）→ 期间可恢复。
// 保留原导出名 removeCommentUploads，调用方（单条删除 / 批量删除）无需改动。
import { cleanupDeletedUploads } from '@/lib/upload/cleanup';

/**
 * 清理评论正文引用的图片（本地与插件存储）。
 * 图片仍被文章 / 页面 / 说说 / 其它评论引用时保留，避免误删被复用的图。
 */
export async function removeCommentUploads(contents: string[]): Promise<void> {
  await cleanupDeletedUploads(contents);
}
