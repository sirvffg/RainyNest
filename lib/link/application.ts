// lib/link/application.ts — 友链申请：创建、去重、容量控制与审核
import 'server-only';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { mailScenes } from '@/lib/mailer';
import { canonicalUrlKey, normalizeHttpUrl } from './url';

export const APPLICATION_STATUS = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
} as const;

export interface ApplicationInput {
  name?: string | null;
  url?: string | null;
  logo?: string | null;
  description?: string | null;
  email?: string | null;
  feedUrls?: string[] | null;
  source?: 'FORM' | 'ADMIN' | 'COMMENT';
  ip?: string | null;
  userAgent?: string | null;
}

export type CreateApplicationResult =
  | { status: 'CREATED'; id: string }
  | { status: 'DISABLED' }
  | { status: 'DUPLICATE' }
  | { status: 'FULL' }
  | { status: 'INVALID'; message: string };

function shorten(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  const text = value.trim();
  return text ? text.slice(0, max) : null;
}

/** 访客/后台创建申请：校验 → 去重 → 容量 → 落库 → 通知 */
export async function createLinkApplication(input: ApplicationInput): Promise<CreateApplicationResult> {
  const site = await getSiteSetting();
  if (!site.linkApplicationEnabled) return { status: 'DISABLED' };
  // 访客自助提交受独立开关控制；管理员补录不受限
  if (input.source !== 'ADMIN' && !site.linkSelfSubmissionEnabled) return { status: 'DISABLED' };

  const url = normalizeHttpUrl(input.url);
  if (!url) return { status: 'INVALID', message: '请输入合法的站点地址（如 example.com）' };
  const name = shorten(input.name, 100);
  if (!name) return { status: 'INVALID', message: '请填写站点名称' };
  const logo = normalizeHttpUrl(input.logo) ?? null;
  if (input.logo && !logo) return { status: 'INVALID', message: 'Logo 地址格式不正确' };

  const key = canonicalUrlKey(url);
  if (!key) return { status: 'INVALID', message: '请输入合法的站点地址（如 example.com）' };

  const [links, pending] = await Promise.all([
    db.link.findMany({ select: { url: true } }),
    db.linkApplication.findMany({
      where: { status: APPLICATION_STATUS.PENDING },
      select: { url: true },
    }),
  ]);
  const duplicated =
    links.some((row) => canonicalUrlKey(row.url) === key) ||
    pending.some((row) => canonicalUrlKey(row.url) === key);
  if (duplicated) return { status: 'DUPLICATE' };

  if (pending.length >= site.linkApplicationCapacity) return { status: 'FULL' };

  const application = await db.linkApplication.create({
    data: {
      name,
      url,
      logo,
      description: shorten(input.description, 500),
      email: shorten(input.email, 200),
      feedUrls: input.feedUrls?.length ? JSON.stringify(input.feedUrls.slice(0, 5)) : null,
      source: input.source ?? 'FORM',
      ip: shorten(input.ip, 100),
      userAgent: shorten(input.userAgent, 300),
    },
  });

  // 通知失败不影响申请落库
  if (site.linkApplicationNotify && site.email) {
    mailScenes
      .newLinkApplication(name, url)
      .catch((err) => console.error('[Link] 申请通知发送失败:', err));
  }

  return { status: 'CREATED', id: application.id };
}

export interface ApproveOptions {
  groupId?: string | null;
  name?: string | null;
  url?: string | null;
  logo?: string | null;
  description?: string | null;
}

/** 通过申请：写入正式友链并把申请标记为已通过（重复审批返回已有链接） */
export async function approveLinkApplication(
  id: string,
  options: ApproveOptions = {}
): Promise<{ ok: true; linkId: string } | { ok: false; message: string; code: number }> {
  const application = await db.linkApplication.findUnique({ where: { id } });
  if (!application) return { ok: false, message: '申请不存在', code: 404 };
  if (application.status === APPLICATION_STATUS.APPROVED) {
    return { ok: false, message: '该申请已通过审核', code: 409 };
  }

  const url = normalizeHttpUrl(options.url ?? application.url);
  if (!url) return { ok: false, message: '申请中的链接地址不合法', code: 400 };
  const name = shorten(options.name, 100) ?? application.name;
  const groupId = options.groupId ?? null;

  const maxOrder = await db.link.aggregate({
    where: groupId ? { groupId } : {},
    _max: { order: true },
  });

  const link = await db.$transaction(async (tx) => {
    const created = await tx.link.create({
      data: {
        name,
        url,
        logo: normalizeHttpUrl(options.logo) ?? application.logo,
        description: shorten(options.description, 500) ?? application.description,
        contact: application.email,
        groupId,
        order: (maxOrder._max.order ?? -1) + 1,
        status: 'PUBLISHED',
      },
    });
    await tx.linkApplication.update({
      where: { id },
      data: { status: APPLICATION_STATUS.APPROVED, reviewedAt: new Date() },
    });
    return created;
  });

  return { ok: true, linkId: link.id };
}

/** 拒绝申请（保留记录） */
export async function rejectLinkApplication(
  id: string,
  note?: string | null
): Promise<{ ok: boolean; message?: string }> {
  const application = await db.linkApplication.findUnique({ where: { id } });
  if (!application) return { ok: false, message: '申请不存在' };
  if (application.status === APPLICATION_STATUS.REJECTED) return { ok: true };
  await db.linkApplication.update({
    where: { id },
    data: {
      status: APPLICATION_STATUS.REJECTED,
      reviewedAt: new Date(),
      reviewNote: shorten(note, 300),
    },
  });
  return { ok: true };
}

/** 待审核数量（后台徽标与容量判断） */
export function countPendingApplications(): Promise<number> {
  return db.linkApplication.count({ where: { status: APPLICATION_STATUS.PENDING } });
}
