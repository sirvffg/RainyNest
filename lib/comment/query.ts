// lib/comment/query.ts — 评论可见性过滤、树形组装、分页（Server-only）
import 'server-only';
import type { Comment as CommentRow, Prisma, User } from '@prisma/client';
import { db } from '@/lib/prisma';
import { renderCommentContent } from '@/lib/markdown/comment';
import { resolveCommentAvatar } from './avatar';
import { resolveUserAvatars } from '@/lib/avatar';
import type { CommentConfig, CommentView } from './types';

export interface CommentViewer {
  id?: string;
  canManage: boolean;
  /** 匿名访客的 guestId 哈希（来自 cookie），用于判断访客能否编辑自己的评论 */
  guestId?: string | null;
}

export type CommentTarget = { postId: string } | { pageId: string } | { targetKey: string };

type RowWithUser = CommentRow & {
  user: Pick<User, 'id' | 'username' | 'displayName' | 'avatar' | 'email' | 'siteOwner'> | null;
};

const USER_SELECT = {
  user: {
    select: { id: true, username: true, displayName: true, avatar: true, email: true, siteOwner: true },
  },
} satisfies Prisma.CommentInclude;

function visibleStatus(viewer: CommentViewer): Prisma.CommentWhereInput {
  if (viewer.canManage) return {};
  // 登录用户与带 guestId 的匿名访客都可能在列表里看到自己的待审评论
  if (viewer.id || viewer.guestId) return { status: { in: ['APPROVED', 'PENDING'] } };
  return { status: 'APPROVED' };
}

/** 顶级评论可见性条件：私密评论仅作者与管理员可见 */
function rootWhere(target: CommentTarget, viewer: CommentViewer): Prisma.CommentWhereInput {
  const base: Prisma.CommentWhereInput = { ...target, parentId: null, ...visibleStatus(viewer) };
  if (viewer.canManage) return base;
  if (viewer.id) {
    // 待审评论只有作者本人可见；私密评论同理
    return {
      ...base,
      OR: [
        { status: 'APPROVED', hidden: false },
        { status: 'APPROVED', hidden: true, userId: viewer.id },
        { status: 'PENDING', userId: viewer.id },
      ],
    };
  }
  if (viewer.guestId) {
    // 匿名访客：用 cookie 里的 guestId 哈希认定本人，刷新后仍能看到自己的待审评论
    return {
      ...base,
      OR: [
        { status: 'APPROVED', hidden: false },
        { status: 'APPROVED', hidden: true, userId: null, guestId: viewer.guestId },
        { status: 'PENDING', userId: null, guestId: viewer.guestId },
      ],
    };
  }
  return { ...base, hidden: false };
}

/** 单条评论可见性：私密评论仅作者（回复场景含被回复者）与管理员可见 */
function canSeeComment(
  row: RowWithUser,
  parentUserId: string | null,
  viewer: CommentViewer
): boolean {
  if (viewer.canManage) return true;
  if (row.status === 'REJECTED') return false;
  const isAuthor =
    (Boolean(row.userId) && row.userId === viewer.id) ||
    (!row.userId && Boolean(viewer.guestId) && row.guestId === viewer.guestId);
  // 待审评论只有作者本人（含匿名访客）可见
  if (row.status === 'PENDING' && !isAuthor) return false;
  if (row.hidden) {
    return Boolean(isAuthor || (viewer.id && viewer.id === parentUserId));
  }
  return true;
}

function canSeeReply(reply: RowWithUser, rootUserId: string | null, viewer: CommentViewer): boolean {
  return canSeeComment(reply, rootUserId, viewer);
}

/** 批量解析评论用户的头像：用户没配置头像时回退到已绑定第三方账号的头像 */
async function buildAvatarMap(rows: RowWithUser[]): Promise<Map<string, string | null>> {
  const users = rows
    .filter((row) => row.userId && row.user)
    .map((row) => ({ id: row.userId as string, avatar: row.user?.avatar ?? null }));
  if (users.length === 0) return new Map();
  return resolveUserAvatars(users);
}

async function toView(
  row: RowWithUser,
  config: CommentConfig,
  viewer: CommentViewer,
  avatarMap: Map<string, string | null>
): Promise<CommentView> {
  const isGuest = !row.userId;
  const email = row.user?.email ?? row.guestEmail ?? null;
  const avatar = resolveCommentAvatar(config.avatar, {
    avatar: (row.userId ? avatarMap.get(row.userId) : null) ?? null,
    email,
    isGuest,
  });
  const contentFormat = row.contentFormat === 'html' ? 'html' : 'markdown';
  const contentHtml = await renderCommentContent(row.content, contentFormat);

  return {
    id: row.id,
    content: row.content,
    contentFormat,
    contentHtml,
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt ? row.editedAt.toISOString() : null,
    author: {
      name:
        (row.user?.displayName || row.user?.username || row.guestName || '匿名访客').trim() ||
        '匿名访客',
      avatar,
      website: row.guestWebsite || null,
      isGuest,
      userId: row.userId ?? null,
      siteOwner: Boolean(row.user?.siteOwner),
    },
    hidden: row.hidden,
    pinned: row.pinned,
    upvotes: row.upvotes,
    status: row.status,
    ua: config.showUa ? row.userAgent : null,
    ipLocation: config.showIpLocation ? row.ipLocation : null,
    allowNotification: row.allowNotification,
    canEdit: Boolean(
      (viewer.id && (viewer.id === row.userId || viewer.canManage)) ||
        // 匿名评论没有 userId，用 guestId 认定作者本人
        (viewer.guestId && !row.userId && row.guestId === viewer.guestId)
    ),
    canDelete: viewer.canManage || Boolean(viewer.id && viewer.id === row.userId),
    replies: [],
    replyCount: 0,
    hasMoreReplies: false,
  };
}

export interface LoadedPage {
  list: CommentView[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

/** 读取顶级评论分页（回复预加载按配置） */
export async function loadCommentPage(
  target: CommentTarget,
  config: CommentConfig,
  viewer: CommentViewer,
  page = 1
): Promise<LoadedPage> {
  const pageSize = config.pageSize;
  const where = rootWhere(target, viewer);

  const [total, roots] = await Promise.all([
    db.comment.count({ where }),
    db.comment.findMany({
      where,
      include: USER_SELECT,
      orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }],
      skip: (Math.max(1, page) - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  const rootIds = roots.map((r) => r.id);
  const replies = rootIds.length
    ? await db.comment.findMany({
        where: { parentId: { in: rootIds } },
        include: USER_SELECT,
        orderBy: { createdAt: 'asc' },
      })
    : [];

  const repliesByRoot = new Map<string, RowWithUser[]>();
  for (const reply of replies as RowWithUser[]) {
    const list = repliesByRoot.get(reply.parentId || '') ?? [];
    list.push(reply);
    repliesByRoot.set(reply.parentId || '', list);
  }

  const avatarMap = await buildAvatarMap([...(roots as RowWithUser[]), ...(replies as RowWithUser[])]);

  const list: CommentView[] = [];
  for (const root of roots as RowWithUser[]) {
    const view = await toView(root, config, viewer, avatarMap);
    const allReplies = (repliesByRoot.get(root.id) ?? []).filter((r) =>
      canSeeReply(r, root.userId, viewer)
    );
    const preload = config.loadReplies
      ? allReplies.slice(0, Math.min(config.preloadReplyCount, config.replyPageSize))
      : [];
    view.replyCount = allReplies.length;
    view.replies = await Promise.all(preload.map((r) => toView(r, config, viewer, avatarMap)));
    view.hasMoreReplies = view.replies.length < allReplies.length;
    list.push(view);
  }

  return {
    list,
    total,
    page: Math.max(1, page),
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/** 加载某个评论的回复分页 */
export async function loadReplyPage(
  commentId: string,
  config: CommentConfig,
  viewer: CommentViewer,
  page = 1
): Promise<{ list: CommentView[]; total: number; page: number; pageSize: number; totalPages: number } | null> {
  const root = await db.comment.findUnique({ where: { id: commentId }, include: USER_SELECT });
  if (!root) return null;
  if (!canSeeComment(root as RowWithUser, null, viewer)) return null;

  const rows = await db.comment.findMany({
    where: { parentId: commentId },
    include: USER_SELECT,
    orderBy: { createdAt: 'asc' },
  });
  const visible = (rows as RowWithUser[]).filter((r) => canSeeReply(r, root.userId, viewer));
  const pageSize = config.replyPageSize;
  const start = (Math.max(1, page) - 1) * pageSize;
  const slice = visible.slice(start, start + pageSize);
  const avatarMap = await buildAvatarMap([root as RowWithUser, ...slice]);

  return {
    list: await Promise.all(slice.map((r) => toView(r, config, viewer, avatarMap))),
    total: visible.length,
    page: Math.max(1, page),
    pageSize,
    totalPages: Math.max(1, Math.ceil(visible.length / pageSize)),
  };
}

/** 固定链接：读取单条评论（含可见性校验） */
export async function loadCommentDetail(
  id: string,
  config: CommentConfig,
  viewer: CommentViewer
): Promise<CommentView | null> {
  const row = await db.comment.findUnique({ where: { id }, include: USER_SELECT });
  if (!row) return null;

  // 回复需要连带校验所属顶级评论（被回复者）的可见性
  if (row.parentId) {
    const parent = await db.comment.findUnique({
      where: { id: row.parentId },
      include: USER_SELECT,
    });
    if (
      !parent ||
      !canSeeComment(parent as RowWithUser, null, viewer) ||
      !canSeeComment(row as RowWithUser, parent.userId, viewer)
    ) {
      return null;
    }
  } else if (!canSeeComment(row as RowWithUser, null, viewer)) {
    return null;
  }

  const avatarMap = await buildAvatarMap([row as RowWithUser]);
  return toView(row as RowWithUser, config, viewer, avatarMap);
}
