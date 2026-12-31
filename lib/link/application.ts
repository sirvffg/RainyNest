// lib/link/application.ts — 友链申请：创建、去重、容量控制与审核
import 'server-only';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { notifyAdmins, notifyContact, notifyUser, getSiteOwnerContact, createInAppNotification, findUserByEmail, renderSceneMail } from '@/lib/notify';
import { isMailChannelEnabled, isSmsChannelEnabled } from '@/lib/notify/inbox';
import { sendMail } from '@/lib/mailer';
import { normalizeEmail, resolveUserIdByEmail, isUsernameTaken } from '@/lib/user-lookup';
import { validateEmailPolicy } from '@/lib/email-policy';
import { grantLinkOwnerRole } from './owner-role';
import { discoverBacklinkPage } from './backlink';
import { parseDiscoverPaths } from './discover-paths';
import { resolveBacklinkSiteUrl } from './verify';
import type { SiteSetting } from '@prisma/client';
import { normalizePhone } from '@/lib/sms';
import { canonicalUrlKey, normalizeHttpUrl } from './url';
import { renderRichText } from '@/lib/markdown/comment';

/**
 * 渲染友链申请条款：支持变量替换 + Markdown / HTML。
 * 可用变量：{站点名称} {站点地址} {友链页} {站长邮箱}（站长邮箱取「站长」账号邮箱，未设置时回退站点联系邮箱）
 * 开关关闭或内容为空时返回 null（前台不展示条款，直接显示表单）
 */
export async function renderApplyTerms(site: SiteSetting): Promise<string | null> {
  if (!site.linkApplyTermsEnabled) return null;
  const raw = site.linkApplyTerms?.trim() || '';
  if (!raw) return null;

  const owner = await getSiteOwnerContact();
  const base = (site.url || '').replace(/\/+$/, '');
  const vars: Record<string, string> = {
    '{站点名称}': site.title || '',
    '{站点地址}': base,
    '{友链页}': base ? `${base}/links` : '',
    '{站长邮箱}': owner.email || site.email || '',
  };
  let text = raw;
  for (const [key, value] of Object.entries(vars)) text = text.split(key).join(value);
  return renderRichText(text);
}

export const APPLICATION_STATUS = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
} as const;

export interface ApplicationInput {
  name?: string | null;
  url?: string | null;
  /** 友链页面（申请人放置本站链接的页面） */
  backlinkUrl?: string | null;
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
  /** 强制所有申请人验证联系方式（「申请需要验证联系方式」开启时为 true） */
  requireContact?: boolean;
  /** 提交申请时已登录的用户（审核通过优先按此绑定友链归属） */
  applicantUserId?: string | null;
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

/** 有效联系方式验证方式：由「申请需要验证联系方式」开关决定 优先邮箱验证码 其次短信验证码 通道都没开则不验证 */
export function resolveContactVerify(site: {
  linkApplyRequireLogin?: boolean | null;
  linkApplyRequireContact?: boolean | null;
  linkApplyEmailField?: string | null;
  linkApplyPhoneField?: string | null;
  mailEnabled?: boolean | null;
  smsEnabled?: boolean | null;
  smsProvider?: string | null;
}): 'none' | 'email' | 'sms' {
  if (!requiresContactVerification(site)) return 'none';
  // 字段设为「不显示」时不使用该验证方式，避免前台看不到却强制填写
  if (site.linkApplyEmailField !== 'hidden' && isMailChannelEnabled(site)) return 'email';
  if (site.linkApplyPhoneField !== 'hidden' && isSmsChannelEnabled(site)) return 'sms';
  return 'none';
}

/** 是否强制所有申请人填写并验证联系方式（与「申请需要登录」互斥，登录优先） */
export function requiresContactVerification(site: {
  linkApplyRequireLogin?: boolean | null;
  linkApplyRequireContact?: boolean | null;
}): boolean {
  return Boolean(site.linkApplyRequireContact) && !site.linkApplyRequireLogin;
}

/** 访客/后台创建申请：校验 → 去重 → 容量 → 落库 → 通知 */
export async function createLinkApplication(input: ApplicationInput): Promise<CreateApplicationResult> {
  const site = await getSiteSetting();
  if (!site.linkApplicationEnabled) return { status: 'DISABLED' };
  // 访客自助提交受独立开关控制；管理员补录不受限
  if (input.source !== 'ADMIN' && !site.linkSelfSubmissionEnabled) return { status: 'DISABLED' };

  // 前台表单字段规则（hidden 不接收 / optional 选填 / required 必填）；管理员补录不做限制
  const visitor = input.source !== 'ADMIN';
  const mode = (value: string) => (value === 'required' ? 'required' : value === 'hidden' ? 'hidden' : 'optional');
  // 站点地址固定必填：没有站点地址无法形成友链，后台不再提供三态
  const rawUrl = (input.url ?? '').trim();
  const url = normalizeHttpUrl(rawUrl) ?? '';
  if (!rawUrl) return { status: 'INVALID', message: '请填写站点地址' };
  if (!url) return { status: 'INVALID', message: '站点地址格式不正确（如 example.com）' };

  // 友链页面（反链页）：独立字段，审核通过后写入反链检测页，与站点地址互不影响
  const backlinkMode = mode(site.linkApplyBacklinkField);
  const rawBacklink =
    input.source === 'FORM' && backlinkMode === 'hidden' ? '' : (input.backlinkUrl ?? '').trim();
  const backlinkUrl = normalizeHttpUrl(rawBacklink) ?? '';
  if (visitor) {
    if (backlinkMode === 'required' && !rawBacklink) {
      return { status: 'INVALID', message: '请填写友链页面地址' };
    }
    if (rawBacklink && !backlinkUrl) {
      return { status: 'INVALID', message: '友链页面格式不正确（如 example.com/links）' };
    }
  } else if (rawBacklink && !backlinkUrl) {
    return { status: 'INVALID', message: '友链页面格式不正确（如 example.com/links）' };
  }

  const name = shorten(input.name, 100);
  if (!name) return { status: 'INVALID', message: '请填写站点名称' };
  const logo = normalizeHttpUrl(input.logo) ?? null;
  if (input.logo && !logo) return { status: 'INVALID', message: 'Logo 地址格式不正确' };

  const logoMode = mode(site.linkApplyLogoField);
  const emailMode = mode(site.linkApplyEmailField);
  const descriptionMode = mode(site.linkApplyDescriptionField);
  const feedMode = mode(site.linkApplyFeedField);
  // 联系方式验证方式：none 不验证 | email 邮箱验证码 | sms 短信验证码
  const contactVerify = resolveContactVerify(site);
  // 「申请需要验证联系方式」：强制保留联系方式字段并至少填写一项
  const requireContact = Boolean(input.requireContact);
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
    // 只有前台真的显示联系方式字段时才要求填写，两个字段都不显示时不再卡死访客
    const contactFieldVisible =
      emailMode !== 'hidden' || mode(site.linkApplyPhoneField) !== 'hidden';
    if (requireContact && contactFieldVisible && !email && !phone) {
      return { status: 'INVALID', message: '请填写联系邮箱或手机号' };
    }
  }

  // 友链地址为空时跳过去重校验（选填 / 不显示模式）
  const key = url ? canonicalUrlKey(url) : null;
  if (url && !key) return { status: 'INVALID', message: '请输入合法的站点地址（如 example.com）' };

  const [links, pending] = await Promise.all([
    db.link.findMany({ select: { url: true } }),
    db.linkApplication.findMany({
      where: { status: APPLICATION_STATUS.PENDING },
      select: { url: true },
    }),
  ]);
  const duplicated = Boolean(
    key &&
      (links.some((row) => canonicalUrlKey(row.url) === key) ||
        pending.some((row) => canonicalUrlKey(row.url) === key))
  );
  if (duplicated) return { status: 'DUPLICATE' };

  if (pending.length >= site.linkApplicationCapacity) return { status: 'FULL' };

  const application = await db.linkApplication.create({
    data: {
      name,
      url,
      backlinkUrl: backlinkUrl || null,
      logo: logoMode === 'hidden' ? null : logo,
      description: descriptionMode === 'hidden' ? null : description,
      email: emailMode === 'hidden' && !requireContact ? null : email,
      emailVerified: Boolean(input.emailVerified || input.identityVerified),
      phone: phoneMode === 'hidden' && contactVerify !== 'sms' && !requireContact ? null : phone,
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
      applicantUserId: input.applicantUserId ?? null,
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
  /** 友链页面（反链检测页），未传时用申请里填写的 */
  backlinkUrl?: string | null;
  logo?: string | null;
  description?: string | null;
}

/** 生成唯一用户名：邮箱前缀 + 随机串 */
async function generateOwnerUsername(email: string): Promise<string> {
  const base =
    (email.split('@')[0] || 'link')
      .replace(/[^a-zA-Z0-9_]/g, '')
      .toLowerCase()
      .slice(0, 12) || 'link';
  for (let i = 0; i < 8; i += 1) {
    const candidate = `${base}_${randomBytes(3).toString('hex')}`;
    if (!(await isUsernameTaken(candidate))) return candidate;
  }
  return `link_${randomBytes(6).toString('hex')}`;
}

/**
 * 审核通过时为申请人绑定站点账号：
 * - 已有账号（同邮箱）→ 直接绑定并追加「友链管理」角色
 * - 没有账号 → 自动建号（访客 + 友链管理），邮件告知账号与初始密码
 * 仅在开启「申请需要登录」或「申请需要验证联系方式」时生效；「审核通过自动建号」关闭时只绑定已有账号
 */
async function resolveApplicationOwner(
  application: { name: string; email: string | null; emailVerified: boolean; applicantUserId?: string | null },
  site: SiteSetting
): Promise<string | null> {
  if (!(site.linkApplyRequireLogin || requiresContactVerification(site))) return null;

  // 1) 提交时已登录：以登录身份为准，申请表里填的邮箱不参与归属判断
  if (application.applicantUserId) {
    const user = await db.user.findUnique({
      where: { id: application.applicantUserId },
      select: { id: true },
    });
    if (user) {
      await grantLinkOwnerRole(user.id);
      return user.id;
    }
  }

  // 2) 未登录提交：按已验证的联系邮箱匹配本地账号，没有则自动建号
  const email = normalizeEmail(application.email ?? '');
  if (!email) return null;

  const existingId = await resolveUserIdByEmail(email);
  if (existingId) {
    await grantLinkOwnerRole(existingId);
    return existingId;
  }

  // 只有强制验证联系方式（邮箱可信）且「审核通过自动建号」开启时才新建账号
  if (!requiresContactVerification(site) || !site.linkApplyAutoCreateAccount) return null;
  return createLinkOwnerAccount({ email, displayName: application.name, emailVerified: application.emailVerified });
}

/**
 * 为友链归属创建站点账号（访客 + 友链管理），并邮件告知账号与初始密码。
 * 邮件通道未开启时静默跳过通知；返回新用户 id，失败返回 null。
 */
export async function createLinkOwnerAccount(input: {
  email: string;
  displayName?: string | null;
  emailVerified?: boolean;
}): Promise<string | null> {
  const site = await getSiteSetting();
  // 兜底：申请邮箱必须符合站点邮箱策略，避免历史数据或后台改配置后建出违规账号
  if (site.linkApplyEmailPolicy !== false && validateEmailPolicy(input.email, site)) return null;
  const username = await generateOwnerUsername(input.email);
  const password = randomBytes(9).toString('base64url');
  try {
    const user = await db.user.create({
      data: {
        username,
        displayName: shorten(input.displayName, 50) ?? username,
        email: input.email,
        emailVerified: input.emailVerified ? new Date() : null,
        passwordHash: await bcrypt.hash(password, 10),
        bio: '通过友链申请自动创建的账号',
      },
    });
    const viewer = await db.role.findUnique({ where: { name: 'viewer' }, select: { id: true } });
    if (viewer) {
      await db.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: viewer.id } },
        update: {},
        create: { userId: user.id, roleId: viewer.id },
      });
    }
    await grantLinkOwnerRole(user.id);

    // 邮件告知账号与初始密码（未开启邮件通道时静默跳过，正文走后台「友链通过自动建号」模板）
    if (isMailChannelEnabled(site)) {
      const loginUrl = `${site.url || ''}/signin`;
      void (async () => {
        const rendered = await renderSceneMail('link-account-created', {
          siteName: site.title || 'RainyNest',
          siteUrl: site.url || '',
          username,
          password,
          loginUrl,
        });
        await sendMail(input.email, { ...rendered, scene: 'link-account-created' });
      })().catch(() => undefined);
    }
    return user.id;
  } catch {
    return null;
  }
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

  const site = await getSiteSetting();
  // 友链归属：开启「申请需要登录 / 验证联系方式」时，为申请人建立站点账号（访客 + 友链管理）
  const ownerUserId = await resolveApplicationOwner(application, site);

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
        // 反链检测页取申请里单独填写的「友链页面」，没有则留空由后台补
        backlinkScanUrl: normalizeHttpUrl(options.backlinkUrl ?? application.backlinkUrl) ?? null,
        ownerUserId,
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

  // 申请里没填友链页面时，开启反链检测的话自动去对方站点寻找友链页（后台异步执行，不影响审核结果）
  if (!link.backlinkScanUrl) {
    void (async () => {
      try {
        if (!site.linkVerifyDiscoverBacklink) return;
        const found = await discoverBacklinkPage(link.url, resolveBacklinkSiteUrl(site), {
          deadline: Date.now() + 20_000,
          maxCandidates: 8,
          timeoutMs: 5000,
          paths: parseDiscoverPaths(site.linkDiscoverPaths),
        });
        if (!found) return;
        await db.link.update({
          where: { id: link.id },
          data: {
            backlinkScanUrl: found.scanUrl,
            backlinkState: 'FOUND',
            backlinkMatchedUrl: found.matchedUrl,
            backlinkCheckedAt: new Date(),
          },
        });
      } catch {
        /* 自动寻找失败由定时任务重试 */
      }
    })();
  }

  // 审核通过通知申请人（开关关闭或未留联系方式时跳过，失败不影响审核结果）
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
