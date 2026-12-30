// lib/comment/types.ts — 评论配置与视图类型（纯类型/常量，可安全被客户端引用）

export type CommentCaptchaType = 'ALPHANUMERIC' | 'ARITHMETIC' | 'TURNSTILE';
export type CommentCaptchaAudience = 'ALL' | 'ANONYMOUS' | 'ROLES';
export type CommentAvatarProvider = 'gravatar' | 'custom';
export type CommentAvatarPolicy = 'anonymousUser' | 'allUser' | 'noAvatarUser';

export interface CommentCaptchaConfig {
  enable: boolean;
  audience: CommentCaptchaAudience;
  roles: string[];
  includeAnonymous: boolean;
  type: CommentCaptchaType;
  length: number;
  ignoreCase: boolean;
  arithmeticRange: number;
  turnstileSiteKey: string;
  turnstileSecret: string;
}

export interface CommentAvatarConfig {
  enable: boolean;
  provider: CommentAvatarProvider;
  mirror: string;
  /** 自定义服务的查询参数模板，支持 {hash} 与 {seed} */
  params: string;
  policy: CommentAvatarPolicy;
  /** QQ 邮箱（QQ 号@qq.com 等）且无站内头像时使用 QQ 头像，独立开关 */
  qqAvatar: boolean;
}

export interface CommentConfig {
  /** 允许未登录访客评论 */
  allowAnonymous: boolean;
  /** 评论每页条数（顶级评论） */
  pageSize: number;
  /** 回复每页条数 */
  replyPageSize: number;
  /** 默认展开回复 */
  loadReplies: boolean;
  /** 同时预加载的回复条数 */
  preloadReplyCount: number;
  /** 显示评论者设备信息 */
  showUa: boolean;
  /** 显示 IP 属地 */
  showIpLocation: boolean;
  /** 允许评论者自行关闭回复通知 */
  allowNotificationToggle: boolean;
  /** 发送评论通知：新评论提醒站长 回复通知 审核通过通知 关闭后一律不再发送 */
  notifyEnabled: boolean;
  /** 新评论通知站长 */
  notifyAdminNew: boolean;
  /** 新评论通知文章 / 页面作者 */
  notifyPostAuthor: boolean;
  /** 回复时通知被回复者 */
  notifyReply: boolean;
  /** 审核通过时通知评论作者 */
  notifyApproved: boolean;
  /** 支持私密评论/回复 */
  enablePrivate: boolean;
  /** 显示私密状态标识 */
  showPrivateBadge: boolean;
  /** 启用表情选择器 */
  enableEmoji: boolean;
  /** 启用 SSE 实时评论推送 */
  enableSse: boolean;
  /** 启用图片上传 */
  enableUpload: boolean;
  /** 允许匿名上传图片 */
  uploadAnonymous: boolean;
  /** 单图大小上限（MiB） */
  uploadMaxSize: number;
  /** 评论框占位符 */
  placeholder: string;
  captcha: CommentCaptchaConfig;
  avatar: CommentAvatarConfig;
}

export const DEFAULT_COMMENT_CONFIG: CommentConfig = {
  allowAnonymous: true,
  pageSize: 20,
  replyPageSize: 10,
  loadReplies: true,
  preloadReplyCount: 5,
  showUa: false,
  showIpLocation: false,
  allowNotificationToggle: true,
  notifyEnabled: true,
  notifyAdminNew: true,
  notifyPostAuthor: true,
  notifyReply: true,
  notifyApproved: true,
  enablePrivate: true,
  showPrivateBadge: true,
  enableEmoji: true,
  enableSse: true,
  enableUpload: false,
  uploadAnonymous: false,
  uploadMaxSize: 10,
  placeholder: '',
  captcha: {
    enable: false,
    audience: 'ANONYMOUS',
    roles: [],
    includeAnonymous: false,
    type: 'ALPHANUMERIC',
    length: 4,
    ignoreCase: true,
    arithmeticRange: 90,
    turnstileSiteKey: '',
    turnstileSecret: '',
  },
  avatar: {
    enable: false,
    provider: 'gravatar',
    mirror: '',
    params: '',
    policy: 'anonymousUser',
    qqAvatar: false,
  },
};

/** 评论作者（登录用户或访客） */
export interface CommentAuthor {
  name: string;
  avatar?: string | null;
  website?: string | null;
  isGuest: boolean;
  userId?: string | null;
  /** 站长标识：前台评论里的站长评论会挂一个站长标 */
  siteOwner?: boolean;
}

/** 前端渲染用评论节点 */
export interface CommentView {
  id: string;
  content: string;
  /** 内容格式：markdown | html */
  contentFormat: 'markdown' | 'html';
  /** 服务端渲染后的 HTML（Markdown 白名单） */
  contentHtml?: string;
  createdAt: string;
  editedAt?: string | null;
  author: CommentAuthor;
  hidden: boolean;
  pinned: boolean;
  upvotes: number;
  status: string;
  ua?: string | null;
  ipLocation?: string | null;
  allowNotification: boolean;
  /** 当前查看者能否编辑/删除 */
  canEdit: boolean;
  canDelete: boolean;
  replies: CommentView[];
  /** 回复总数（含未加载） */
  replyCount: number;
  /** 是否还有更多回复未加载 */
  hasMoreReplies: boolean;
  /** 被引用的回复摘要 */
  quote?: { name: string; content: string } | null;
}

/** 公开接口返回的评论列表分页 */
export interface CommentPage {
  list: CommentView[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  config: PublicCommentConfig;
  viewer: { loggedIn: boolean; name?: string; canManage: boolean };
}

/** 下发给前端的配置（不含任何密钥） */
export interface PublicCommentConfig {
  /** 全站评论总开关：关闭后前台只读展示历史评论 不再显示表单 */
  commentsEnabled: boolean;
  allowAnonymous: boolean;
  pageSize: number;
  replyPageSize: number;
  loadReplies: boolean;
  preloadReplyCount: number;
  showUa: boolean;
  showIpLocation: boolean;
  allowNotificationToggle: boolean;
  enablePrivate: boolean;
  showPrivateBadge: boolean;
  enableEmoji: boolean;
  enableSse: boolean;
  enableUpload: boolean;
  canUpload: boolean;
  uploadMaxSize: number;
  placeholder: string;
  captcha: {
    required: boolean;
    type: CommentCaptchaType;
    length: number;
    ignoreCase: boolean;
    arithmeticRange: number;
    turnstileSiteKey: string;
  };
}
