// lib/link/application.ts — 友链申请：创建、去重、容量控制与审核
import 'server-only';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { notifyAdmins, notifyContact, notifyUser, getSiteOwnerContact, createInAppNotification, findUserByEmail } from '@/lib/notify';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import { normalizePhone } from '@/lib/sms';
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
  /** 联系手机号（联系方式短信验证使用） */
  phone?: string | null;
  feedUrls?: string[] | null;
  /** 联系邮箱是否已通过邮箱验证码验证（服务端校验后写入） */
  emailVerified?: boolean;
  /** 联系手机号是否已通过短信验证码验证 */
  phoneVerified?: boolean;
  /** 申请人已登录（身份可信，免联系方式验证码） */
  identityVerified?: boolean;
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

/** 有效联系方式验证方式：后台所选通道未开启时降级为不验证，避免申请表单无法提交 */
export function resolveContactVerify(site: {
  linkApplyContactVerify?: string | null;
  mailEnabled?: boolean | null;
  smsEnabled?: boolean | null;
  smsProvider?: string | null;
}): 'none' | 'email' | 'sms' {
  if (site.linkApplyContactVerify === 'email' && isMailChannelEnabled(site)) return 'email';
  if (site.linkApplyContactVerify === 'sms' && isSmsChannelEnabled(site)) return 'sms';
  return 'none';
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

  // 前台表单字段规则（hidden 不接收 / optional 选填 / required 必填）；管理员补录不做限制
  const visitor = input.source !== 'ADMIN';
  const mode = (value: string) => (value === 'required' ? 'required' : value === 'hidden' ? 'hidden' : 'optional');
  const logoMode = mode(site.linkApplyLogoField);
  const emailMode = mode(site.linkApplyEmailField);
  const descriptionMode = mode(site.linkApplyDescriptionField);
  const feedMode = mode(site.linkApplyFeedField);
  // 联系方式验证方式：none 不验证 | email 邮箱验证码 | sms 短信验证码
  const contactVerify = resolveContactVerify(site);
  // 短信验证时手机号强制必填（已登录用户免验证，不再强制）
  const phoneMode =
    contactVerify === 'sms' && !input.identityVerified ? 'required' : mode(site.linkApplyPhoneField);
  const email = shorten(input.email, 200);
  const phoneRaw = shorten(input.phone, 20);
  const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
  const description = shorten(input.description, 500);
  const feedUrls = input.feedUrls?.length ? input.feedUrls.slice(0, 5) : null;

  if (visitor) {
    if (logoMode === 'required' && !logo) return { status: 'INVALID', message: '请填写站点图标地址' };
    if ((contactVerify === 'email' || emailMode === 'required') && !email) {
      return { status: 'INVALID', message: '请填写联系邮箱' };
    }
    if (emailMode !== 'hidden' && email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { status: 'INVALID', message: '邮箱格式不正确' };
    }
    if (contactVerify === 'email' && !input.emailVerified && !input.identityVerified) {
      return { status: 'INVALID', message: '请先完成邮箱验证' };
    }
    if (phoneMode === 'required' && !phoneRaw) {
      return { status: 'INVALID', message: '请填写手机号' };
    }
    if (phoneRaw && !phone) return { status: 'INVALID', message: '手机号格式不正确' };
    if (contactVerify === 'sms' && !input.phoneVerified && !input.identityVerified) {
      return { status: 'INVALID', message: '请先完成短信验证' };
    }
    if (descriptionMode === 'required' && !description) {
      return { status: 'INVALID', message: '请填写站点描述' };
    }
    if (feedMode === 'required' && !feedUrls) return { status: 'INVALID', message: '请填写订阅地址' };
  }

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
      logo: logoMode === 'hidden' ? null : logo,
      description: descriptionMode === 'hidden' ? null : description,
      email: emailMode === 'hidden' ? null : email,
      emailVerified: Boolean(input.emailVerified || input.identityVerified),
      phone: phoneMode === 'hidden' && contactVerify !== 'sms' ? null : phone,
      phoneVerified: Boolean(input.phoneVerified || input.identityVerified),
      feedUrls:
        feedMode === 'hidden' || !feedUrls
          ? null
          : (() => {
              const list = feedUrls
                .map((item) => normalizeHttpUrl(item))
                .filter((item): item is string => Boolean(item));
              return list.length > 0 ? JSON.stringify(list) : null;
            })(),
      source: input.source ?? 'FORM',
      ip: shorten(input.ip, 100),
      userAgent: shorten(input.userAgent, 300),
    },
  });

  // 通知站长（邮件 + 短信，统一通知层内部按开关分发，失败不影响申请落库）
  if (site.linkApplicationNotify) {
    notifyAdmins({ scene: 'link-application', name, url }).catch((err) =>
      console.error('[Link] 申请通知发送失败:', err)
    );
    // 站内消息：站长收件箱
    void (async () => {
      try {
        const owner = await getSiteOwnerContact();
        if (!owner.userId) return;
        await createInAppNotification({
          userId: owner.userId,
          type: 'link-application',
          title: `新的友链申请：${name}`,
          content: url,
          url: '/console/links/applications',
        });
      } catch {
        /* 站内消息失败不影响申请落库 */
      }
    })();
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

  // 申请里填了订阅地址就带到正式友链上 省去后台再配一次
  let applicationFeed: string | null = null;
  if (application.feedUrls) {
    try {
      const list = JSON.parse(application.feedUrls);
      if (Array.isArray(list)) applicationFeed = normalizeHttpUrl(String(list[0] ?? '')) ?? null;
    } catch {
      applicationFeed = normalizeHttpUrl(application.feedUrls) ?? null;
    }
  }

  const link = await db.$transaction(async (tx) => {
    const created = await tx.link.create({
      data: {
        name,
        url,
        logo: normalizeHttpUrl(options.logo) ?? application.logo,
        description: shorten(options.description, 500) ?? application.description,
        contact: application.email || application.phone,
        rssUrl: applicationFeed,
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

  // 审核通过通知申请人（开关关闭或未留联系方式时跳过，失败不影响审核结果）
  const site = await getSiteSetting();
  // 注册用户走 notifyUser，尊重其「友链审核结果」渠道偏好；游客走 notifyContact
  void (async () => {
    try {
      const user = await findUserByEmail(application.email);
      if (site.linkNotifyApplicantOnApprove && (application.email || application.phone)) {
        const message = { scene: 'link-application-approved' as const, name, url };
        const targets = { email: application.email, phone: application.phone, userId: user?.id };
        const sending = user ? notifyUser(message, targets) : notifyContact(message, targets);
        sending.catch((err) => console.error('[Link] 通过通知发送失败:', err));
      }
      // 站内消息：申请人是注册用户时写入收件箱（不受联系方式开关影响）
      if (user) {
        await createInAppNotification({
          userId: user.id,
          type: 'link-result',
          title: '友链申请已通过',
          content: `${name} 已加入友链`,
          url: '/links',
        });
      }
    } catch {
      /* 通知失败不影响审核结果 */
    }
  })();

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

  // 审核拒绝通知申请人（附带拒绝理由，失败不影响审核结果）
  const site = await getSiteSetting();
  // 注册用户尊重其「友链审核结果」渠道偏好；游客直接按填写联系方式发送
  void (async () => {
    try {
      const user = await findUserByEmail(application.email);
      if (site.linkNotifyApplicantOnReject && (application.email || application.phone)) {
        const message = {
          scene: 'link-application-rejected' as const,
          name: application.name,
          url: application.url,
          note: shorten(note, 300) ?? undefined,
        };
        const targets = { email: application.email, phone: application.phone, userId: user?.id };
        const sending = user ? notifyUser(message, targets) : notifyContact(message, targets);
        sending.catch((err) => console.error('[Link] 拒绝通知发送失败:', err));
      }
      // 站内消息：申请人是注册用户时写入收件箱
      if (user) {
        await createInAppNotification({
          userId: user.id,
          type: 'link-result',
          title: '友链申请未通过',
          content: shorten(note, 200) || `${application.name} 的友链申请未通过`,
          url: '/links',
        });
      }
    } catch {
      /* 通知失败不影响审核结果 */
    }
  })();

  return { ok: true };
}

/** 待审核数量（后台徽标与容量判断） */
export function countPendingApplications(): Promise<number> {
  return db.linkApplication.count({ where: { status: APPLICATION_STATUS.PENDING } });
}
