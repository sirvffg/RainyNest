// lib/comment/targets.ts — 评论挂载点注册表
// 文章、独立页面之外的评论宿主（如友链墙）在这里登记，前后端共用。
// 服务端只接受已登记的 key，避免评论被挂到任意虚拟位置。

export const COMMENT_TARGETS = {
  links: { label: '友链', path: '/links' },
} as const;

export type CommentTargetKey = keyof typeof COMMENT_TARGETS;

/** 校验来自请求的挂载点 key 是否已登记 */
export function isCommentTargetKey(value: string | null | undefined): value is CommentTargetKey {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(COMMENT_TARGETS, value);
}

/** 挂载点展示名（后台列表、邮件通知用） */
export function commentTargetLabel(key: string): string {
  return isCommentTargetKey(key) ? COMMENT_TARGETS[key].label : '未知来源';
}

/** 评论所在页面的站内路径：文章 /blog/<slug>、页面 /pages/<slug>、挂载点取注册表 path */
export function commentTargetPath(
  target: {
    post?: { slug?: string | null } | null;
    page?: { slug?: string | null } | null;
    targetKey?: string | null;
  },
  commentId?: string
): string {
  const base = target.post?.slug
    ? `/blog/${encodeURIComponent(target.post.slug)}`
    : target.page?.slug
      ? `/pages/${encodeURIComponent(target.page.slug)}`
      : target.targetKey && isCommentTargetKey(target.targetKey)
        ? COMMENT_TARGETS[target.targetKey].path
        : '/';
  if (!commentId) return base;
  const id = encodeURIComponent(commentId);
  return `${base}?comment=${id}#comment-${id}`;
}
